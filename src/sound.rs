//! Where a line is in the sound of a draft, so that the person can hear their new take in its place.
use crate::video::{Result, run, text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

/// From one second to another.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stretch {
    pub from: f64,
    pub to: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Place {
    /// The old line, in the draft.
    pub old: Stretch,
    /// The words, in the file of the take.
    pub words: Stretch,
}

/// How long each level is, in seconds.
pub const STEP: f64 = 0.02;
const RATE: usize = 8000;

/// How loud a part of a file is, in dB, step by step.
pub async fn levels(file: &Path, from: f64, to: f64) -> Result<Vec<f64>> {
    let (from, length, rate) = (from.max(0.0).to_string(), (to - from.max(0.0)).to_string(), RATE.to_string());
    let args = ["-v", "error", "-ss", &from, "-t", &length, "-i", text(file)?, "-map", "0:a:0", "-ac", "1", "-ar", &rate, "-f", "s16le", "-"];
    let (sound, _) = run("ffmpeg", &args, vec![]).await?;
    let samples: Vec<_> = sound.as_chunks::<2>().0.iter().map(|two| f64::from(i16::from_le_bytes(*two)) / 32768.0).collect();
    let loud = |part: &[f64]| 10.0 * (part.iter().map(|one| one * one).sum::<f64>() / part.len() as f64 + 1e-9).log10();
    Ok(samples.chunks((RATE as f64 * STEP) as usize).map(loud).collect())
}

/// The parts with somebody speaking, by step. None if nothing is clearly quieter than the rest, as with music under it.
fn spoken(levels: &[f64]) -> Vec<(usize, usize)> {
    let mut sorted = levels.to_vec();
    sorted.sort_by(f64::total_cmp);
    let share = |part: f64| sorted.get((sorted.len() as f64 * part) as usize).copied().unwrap_or(0.0);
    let (quiet, loud) = (share(0.05), share(0.98));
    if loud - quiet < 15.0 {
        return vec![];
    }
    let edge = (quiet + (loud - quiet) * 0.35).max(loud - 32.0);
    let mut parts: Vec<(usize, usize)> = vec![];
    for at in (0..levels.len()).filter(|&at| levels[at] > edge) {
        match parts.last_mut() {
            // A shorter gap is inside a word, as before a "p".
            Some((_, to)) if at - *to < 8 => *to = at + 1,
            _ => parts.push((at, at + 1)),
        }
    }
    // Shorter is a click.
    parts.retain(|(from, to)| to - from > 3);
    parts
}

/// The line around a step that is nearest to the length wanted, as a pause can also be inside a line.
fn line(levels: &[f64], at: usize, wanted: usize, open: (bool, bool)) -> Option<(usize, usize)> {
    let parts = spoken(levels);
    let away = |(from, to): (usize, usize)| if at < from { from - at } else { at.saturating_sub(to) };
    let near = (0..parts.len()).min_by_key(|&i| away(parts[i])).filter(|&i| away(parts[i]) < 100)?;
    let joined = |from: usize, to: usize| parts[from..=to].windows(2).all(|two| two[1].0 - two[0].1 < 50);
    let lines = (0..=near).flat_map(|from| (near..parts.len()).map(move |to| (from, to))).filter(|&(from, to)| joined(from, to));
    let (from, to) = lines.map(|(from, to)| (parts[from].0, parts[to].1)).min_by_key(|(from, to)| (to - from).abs_diff(wanted))?;
    // It goes on outside of what was listened to, so its end isn't known.
    let cut = (open.0 && from == 0) || (open.1 && to == levels.len());
    (!cut).then_some((from, to))
}

/// Soft sounds just before and after the loud part still belong to the words.
fn roomy(words: Stretch) -> Stretch {
    Stretch { from: (words.from - 0.1).max(0.0), to: words.to + 0.1 }
}

/// The words in a take, as rex-recorder found them, or else as loudness shows them.
pub async fn words(take: &Value) -> Stretch {
    if let Ok(words) = serde_json::from_value(take["speech"].clone()) {
        return words;
    }
    let levels = levels(Path::new(take["file"].as_str().unwrap_or_default()), 0.0, 600.0).await.unwrap_or_default();
    let parts = spoken(&levels);
    let (from, to) = parts.first().zip(parts.last()).map_or((0, levels.len()), |(first, last)| (first.0, last.1));
    Stretch { from: from as f64 * STEP, to: to as f64 * STEP }
}

/// Finds the old line for the words of a take. `at` is the moment of the note, `until` its end if it has one.
pub async fn place(draft: &Path, end: f64, at: f64, until: Option<f64>, words: Stretch) -> Place {
    let time = |step: usize| step as f64 * STEP;
    let words = roomy(words);
    let length = words.to - words.from;
    let (from, to) = ((at - 20.0).max(0.0), (at + 20.0).min(end));
    let old = match until {
        Some(until) => Stretch { from: at, to: until },
        None => {
            let levels = levels(draft, from, to).await.unwrap_or_default();
            let step = |time: f64| (time / STEP) as usize;
            let found = line(&levels, step(at - from), step(length), (from > 0.0, to < end));
            found.map_or(Stretch { from: at, to: at + length }, |(a, b)| roomy(Stretch { from: from + time(a), to: from + time(b) }))
        }
    };
    let whole = |time: f64| (time.clamp(0.0, end) * 1000.0).round() / 1000.0;
    Place { old: Stretch { from: whole(old.from), to: whole(old.to) }, words }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Seconds of speech and of silence in turn, starting with silence.
    fn talk(parts: &[f64], quiet: f64) -> Vec<f64> {
        let part = |(i, length): (usize, &f64)| vec![if i % 2 == 1 { -20.0 } else { quiet }; (length / STEP).round() as usize];
        parts.iter().enumerate().flat_map(part).collect()
    }

    #[test]
    fn the_line_around_a_moment_is_found() {
        // Lines of 2 s, then 1 + 1 s with a pause inside, then 3 s.
        let levels = talk(&[1.0, 2.0, 1.5, 1.0, 0.4, 1.0, 1.5, 3.0, 1.0], -60.0);
        let at = |time: f64, length: f64| {
            let step = |time: f64| (time / STEP).round() as usize;
            line(&levels, step(time), step(length), (true, true)).map(|(from, to)| (from as f64 * STEP, to as f64 * STEP))
        };
        let near = |found: Option<(f64, f64)>, from: f64, to: f64| found.is_some_and(|(a, b)| (a - from).abs() < 0.021 && (b - to).abs() < 0.021);
        assert!(near(at(2.0, 2.2), 1.0, 3.0));
        assert!(near(at(3.2, 2.2), 1.0, 3.0), "just after it");
        assert!(near(at(5.0, 2.6), 4.5, 6.9), "both parts");
        assert!(near(at(5.0, 0.9), 4.5, 5.5), "one of them");
        assert!(near(at(9.0, 9.0), 8.4, 11.4), "not over a long pause");
    }

    #[test]
    fn without_a_clear_pause_nothing_is_found() {
        assert_eq!(line(&talk(&[1.0, 2.0, 1.0], -30.0), 100, 100, (true, true)), None);
        assert_eq!(line(&talk(&[0.0, 2.0, 1.0], -60.0), 50, 100, (true, true)), None);
        assert_eq!(line(&talk(&[0.0, 2.0, 1.0], -60.0), 50, 100, (false, true)), Some((0, 100)));
        assert_eq!(line(&[], 0, 0, (true, true)), None);
    }

    /// An iPad's microphone gives a take that is about 25 dB quieter than a MacBook's.
    #[tokio::test]
    async fn words_are_found_in_a_quiet_take_too() {
        for quieter in [0, 25, 40] {
            let file = std::env::temp_dir().join(format!("rex-dailies-quiet-{}-{quieter}.wav", std::process::id()));
            let sound = format!("aevalsrc='(0.0003*random(0)+between(t,1.5,3.7)*0.2*sin(1400*t))*pow(10,-{quieter}/20)':d=6:s=48000");
            run("ffmpeg", &["-v", "error", "-y", "-f", "lavfi", "-i", &sound, "-c:a", "pcm_s24le", text(&file).unwrap()], vec![]).await.unwrap();
            let found = words(&serde_json::json!({ "file": file })).await;
            std::fs::remove_file(&file).unwrap();
            assert!((found.from - 1.5).abs() < 0.05 && (found.to - 3.7).abs() < 0.05, "{quieter} dB: {found:?}");
        }
    }
}
