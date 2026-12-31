//! What a filmed demo does and says, step by step, as the tool that filmed it knows. It names the notes, and moves old ones to where their line is now.
use crate::sound::Stretch;
use crate::video::Result;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Step {
    /// In seconds of the film, like `end`.
    pub at: f64,
    pub end: f64,
    pub text: String,
    /// Only for spoken words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
}

/// The steps in a file, in the order they come.
pub fn read(file: &Path) -> Result<Vec<Step>> {
    let wrong = |error: String| format!("{} can't be used as steps: {error}", file.display());
    let bytes = std::fs::read(file).map_err(|error| wrong(error.to_string()))?;
    let mut steps: Vec<Step> = serde_json::from_slice(&bytes).map_err(|error| wrong(error.to_string()))?;
    let bad = |step: &&Step| step.at < 0.0 || step.end < step.at || step.text.trim().is_empty();
    if let Some(step) = steps.iter().find(bad) {
        return Err(wrong(format!("the one at {} needs a text, and an end that is not before it", step.at)));
    }
    steps.sort_by(|a, b| a.at.total_cmp(&b.at));
    Ok(steps)
}

/// The last step that began by the time a frame leaves the screen. The page counts the same way.
pub fn step_at(steps: &[Step], times: &[f64], frame: usize) -> Option<usize> {
    let next = times.get(frame + 1).copied().unwrap_or(f64::INFINITY);
    steps.partition_point(|step| step.at + 0.006 < next).checked_sub(1)
}

/// The lines that a stretch covers at least half of. The page counts the same way.
pub fn lines_in(steps: &[Step], part: Stretch) -> Vec<&str> {
    let most = |step: &&Step| step.end.min(part.to) - step.at.max(part.from) >= (step.end - step.at) / 2.0;
    steps.iter().filter(most).filter_map(|step| step.line.as_deref()).collect()
}

/// Which new step each old one became, in the order they come, as a line can come twice. After that, what moved elsewhere.
fn pairs(old: &[Step], new: &[Step]) -> Vec<Option<usize>> {
    let same = |a: &Step, b: &Step| a.text == b.text || a.line.is_some() && a.line == b.line;
    // How many can still be matched from each pair on.
    let mut left = vec![vec![0; new.len() + 1]; old.len() + 1];
    for i in (0..old.len()).rev() {
        for j in (0..new.len()).rev() {
            left[i][j] = if same(&old[i], &new[j]) { left[i + 1][j + 1] + 1 } else { left[i + 1][j].max(left[i][j + 1]) };
        }
    }
    let (mut found, mut i, mut j) = (vec![None; old.len()], 0, 0);
    while i < old.len() && j < new.len() {
        if same(&old[i], &new[j]) {
            found[i] = Some(j);
            (i, j) = (i + 1, j + 1);
        } else if left[i + 1][j] >= left[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    for i in 0..old.len() {
        if found[i].is_none() {
            found[i] = (0..new.len()).find(|&j| !found.contains(&Some(j)) && same(&old[i], &new[j]));
        }
    }
    found
}

/// Where a note of the last draft belongs in this one.
#[derive(Debug, PartialEq)]
pub struct Moved {
    pub from: f64,
    pub to: Option<f64>,
    /// The step it was about, if that isn't there any more. It then stands where that was.
    pub gone: Option<String>,
}

/// Follows a note, at these seconds of the old film, whose first and last step are known by their place in `old`.
pub fn follow(old: &[Step], new: &[Step], note: (f64, Option<f64>), steps: (Option<usize>, Option<usize>)) -> Moved {
    // What comes before the first step is a step too, without words.
    let whole = |steps: &[Step]| [&[Step::default()], steps].concat();
    let (old, new, pairs) = (whole(old), whole(new), pairs(&whole(old), &whole(new)));
    let place = |step: Option<usize>| step.map_or(0, |step| step + 1);
    let (first, last) = (place(steps.0), place(steps.1.or(steps.0)));
    let kept: Vec<_> = (first..=last).filter_map(|i| Some((i, pairs[i]?))).collect();
    let (Some(&(a, start)), Some(&(b, stop))) = (kept.first(), kept.last()) else {
        let before = (0..first).rev().find_map(|i| pairs[i]).unwrap_or(0);
        return Moved { from: new[before].end, to: None, gone: Some(old[first].text.clone()) };
    };
    // Inside a line it keeps its share of it, and after the line its distance, but not into the next step.
    let moved = |time: f64, i: usize, j: usize| {
        let (was, is) = (&old[i], &new[j]);
        let time = if time < was.end { is.at + (time - was.at).max(0.0) / (was.end - was.at) * (is.end - is.at) } else { is.end + time - was.end };
        let time = time.min(new.get(j + 1).map_or(f64::INFINITY, |next| next.at.max(is.at)));
        (time * 1000.0).round() / 1000.0
    };
    let from = if a == first { moved(note.0, a, start) } else { new[start].at };
    let to = note.1.map(|to| if b == last { moved(to, b, stop) } else { new[stop].end });
    Moved { from, to: to.filter(|&to| to > from), gone: None }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Steps of 2 s with a second between them, one for each word.
    fn film(words: &str) -> Vec<Step> {
        let step = |(i, word): (usize, &str)| Step {
            at: 1.0 + i as f64 * 3.0,
            end: 3.0 + i as f64 * 3.0,
            text: format!("“{word}”"),
            line: Some(word.into()),
        };
        words.split(' ').enumerate().map(step).collect()
    }

    /// Where a note on these steps of the old film goes, a second into the first and the last of them.
    fn moved(old: &str, new: &str, first: usize, last: Option<usize>) -> Moved {
        let (old, new) = (film(old), film(new));
        follow(&old, &new, (old[first].at + 1.0, last.map(|last| old[last].at + 1.0)), (Some(first), last))
    }

    fn at(from: f64, to: Option<f64>) -> Moved {
        Moved { from, to, gone: None }
    }

    #[test]
    fn a_note_goes_where_its_line_is_now() {
        assert_eq!(moved("a b c", "a new b c", 1, None), at(8.0, None));
        assert_eq!(moved("a b c", "c a b", 2, None), at(2.0, None), "moved to the front");
        let gone = Moved { from: 3.0, to: None, gone: Some("“b”".into()) };
        assert_eq!(moved("a b c", "a c", 1, None), gone, "after the step before it");
    }

    #[test]
    fn of_a_line_that_comes_twice_each_note_finds_its_own() {
        for (new, first, second) in [("next a next b", 2.0, 8.0), ("new next a next", 5.0, 11.0), ("next new a next", 2.0, 11.0)] {
            assert_eq!((moved("next a next", new, 0, None), moved("next a next", new, 2, None)), (at(first, None), at(second, None)), "{new}");
        }
        assert_eq!(moved("a next b next", "b next", 3, None), at(5.0, None));
        assert_eq!(moved("a next b next", "b next", 1, None).gone, Some("“next”".into()));
    }

    #[test]
    fn both_ends_of_a_stretch_follow() {
        assert_eq!(moved("a b c", "a b new c", 0, Some(2)), at(2.0, Some(11.0)));
        assert_eq!(moved("a b c", "b c", 0, Some(2)), at(1.0, Some(5.0)), "from where what is left of it starts");
        assert_eq!(moved("a b c", "a b", 0, Some(2)), at(2.0, Some(6.0)));
        assert_eq!(moved("a b", "b a", 0, Some(1)), at(5.0, None), "turned around");
    }

    #[test]
    fn inside_a_line_it_keeps_its_share_and_after_it_its_distance() {
        let (old, mut new) = (film("a b"), film("a b"));
        (new[0].end, new[1].at, new[1].end) = (5.0, 5.5, 9.0);
        let to = |time: f64, step| follow(&old, &new, (time, None), (step, None)).from;
        assert_eq!([to(2.0, Some(0)), to(3.2, Some(0)), to(3.9, Some(0))], [3.0, 5.2, 5.5]);
        assert_eq!(to(0.5, None), 0.5, "before the first step");
    }

    #[test]
    fn a_frame_belongs_to_the_step_that_begins_on_it() {
        let (steps, times) = (film("a b"), [0.0, 0.99, 1.5, 3.98, 4.02]);
        assert_eq!([0, 1, 2, 3, 4].map(|frame| step_at(&steps, &times, frame)), [None, Some(0), Some(0), Some(1), Some(1)]);
    }
}
