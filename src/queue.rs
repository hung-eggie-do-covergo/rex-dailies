//! What waits for the person in all of the tools: rex-browser, rex-recorder and rex-dailies. Each keeps a small file for each of its own
//! requests in a shared folder and reads those of the others, so that no page opens on top of what they are doing.
use crate::store::{now, write};
use serde::{Deserialize, Serialize};
use std::fs;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub const APP: &str = "rex-dailies";
/// Busy without a request. The others respect its `active`, and never list it.
pub const IN_USE: &str = "in-use";
const MINUTE: u64 = 60_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Waiting {
    pub app: String,
    pub id: String,
    pub title: String,
    pub from: String,
    /// When it was ready to open.
    pub since: u64,
    /// When they were last busy with it.
    pub active: u64,
    /// Whether a page was opened for it already.
    pub opened: bool,
}

impl Waiting {
    fn file(&self) -> String {
        format!("{}-{}.json", self.app, self.id)
    }
}

/// The program that opens a request of that tool.
fn program(app: &str) -> Option<&'static str> {
    ["rex-browser-do", "rex-recorder", "rex-dailies"].into_iter().find(|program| program.trim_end_matches("-do") == app)
}

fn is_id(id: &str) -> bool {
    !id.is_empty() && !id.starts_with('-') && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

/// The command that shows a request, unless its tool is unknown or not installed.
pub fn command(app: &str, id: &str) -> Option<PathBuf> {
    installed(program(app).filter(|_| is_id(id))?)
}

/// PATH goes first, so that a test's pretend program always wins. A server has the PATH of whichever agent started it, which may miss one.
pub fn installed(program: &str) -> Option<PathBuf> {
    let beside = std::env::current_exe().ok().and_then(|own| Some(own.parent()?.to_path_buf()));
    let path = std::env::var_os("PATH").unwrap_or_default();
    let home = std::env::home_dir().map(|home| home.join(".local/bin"));
    std::env::split_paths(&path).chain(beside).chain(home).map(|place| place.join(program)).find(|file| file.is_file())
}

/// The shared folder, and what this server wrote there last, and when.
pub struct Queue {
    folder: PathBuf,
    wrote: Vec<(Waiting, u64)>,
}

impl Queue {
    pub fn open() -> Queue {
        let home = std::env::home_dir().unwrap_or_default();
        let folder = std::env::var_os("REX_WAITING_HOME").map(PathBuf::from);
        let queue = Queue { folder: folder.unwrap_or_else(|| home.join("Library/Application Support/rex-waiting")), wrote: vec![] };
        // Left behind by an earlier server that was killed.
        for (file, one) in queue.files() {
            if one.app == APP && !fresh(&file) {
                let _ = fs::remove_file(file);
            }
        }
        queue
    }

    fn files(&self) -> Vec<(PathBuf, Waiting)> {
        let all = fs::read_dir(&self.folder).into_iter().flatten().flatten().map(|file| file.path());
        all.filter(|file| file.extension().is_some_and(|end| end == "json"))
            .filter_map(|file| Some((file.clone(), serde_json::from_slice(&fs::read(&file).ok()?).ok()?)))
            .collect()
    }

    /// What the other tools say, the oldest first.
    pub fn others(&self) -> Vec<Waiting> {
        let all = self.files().into_iter().filter(|(file, one)| one.app != APP && program(&one.app).is_some() && is_id(&one.id) && fresh(file));
        let mut all: Vec<_> = all.map(|(_, one)| one).collect();
        all.sort_by_key(|one| (one.since, one.file()));
        all
    }

    /// Makes this tool's files what `next` says. Every 15 seconds they are written whole, as that is how the others see that it runs.
    pub fn write(&mut self, next: Vec<Waiting>) {
        for (old, _) in &self.wrote {
            if !next.iter().any(|one| one.id == old.id) {
                let _ = fs::remove_file(self.folder.join(old.file()));
            }
        }
        let mut wrote = vec![];
        for one in next {
            let same = |(old, at): &&(Waiting, u64)| now() < at + 15_000 && one == Waiting { active: one.active, ..old.clone() };
            if let Some(same) = self.wrote.iter().find(same) {
                wrote.push(same.clone());
                continue;
            }
            let file = self.folder.join(one.file());
            let made = fs::DirBuilder::new().recursive(true).mode(0o700).create(&self.folder);
            // Without the queue this tool still works alone, so a failure is only tried again.
            if made.and_then(|()| write(&file, &one)).and_then(|new| fs::rename(new, file)).is_ok() {
                wrote.push((one, now()));
            }
        }
        self.wrote = wrote;
    }
}

/// Whether the owner still runs. A time ahead of the clock is one that was just set back.
fn fresh(file: &Path) -> bool {
    let at = fs::metadata(file).and_then(|about| about.modified());
    at.is_ok_and(|at| SystemTime::now().duration_since(at).map_or(true, |age| age < Duration::from_millis(MINUTE)))
}

/// Whether a request of this tool may open by itself: they aren't busy in another tool, and nothing older still has to open there.
pub fn my_turn(others: &[Waiting], since: u64, id: &str) -> bool {
    others.iter().all(|one| {
        let first = one.id != IN_USE && !one.opened && (one.since, one.file()) < (since, format!("{APP}-{id}.json"));
        !first && one.active + MINUTE <= now()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(app: &str, id: &str, since: u64, active: u64, opened: bool) -> Waiting {
        Waiting { app: app.into(), id: id.into(), title: "t".into(), from: "f".into(), since, active, opened }
    }

    #[test]
    fn the_oldest_goes_first_and_never_on_top_of_them() {
        let turn = |other| my_turn(&[other], 2, "b");
        assert!(my_turn(&[], 2, "b"));
        assert!(!turn(one("rex-recorder", "a", 1, 0, false)));
        assert!(turn(one("rex-recorder", "a", 1, 0, true)));
        assert!(turn(one("rex-recorder", "c", 3, 0, false)));
        assert!(!turn(one("rex-recorder", "c", 3, now(), true)));
        assert!(!turn(one("rex-browser", IN_USE, 0, now(), true)));
        assert!(turn(one("rex-browser", IN_USE, 0, 0, false)));
        // At the same time, the lower file name is first.
        assert!(!turn(one("rex-browser", "z", 2, 0, false)));
    }

    #[test]
    fn files_of_others_are_read_and_only_own_ones_are_removed() {
        let folder = std::env::temp_dir().join(format!("rex-dailies-{}-queue", std::process::id()));
        let mut queue = Queue { folder: folder.clone(), wrote: vec![] };
        queue.write(vec![one(APP, "mine", 1, 0, false)]);
        for (name, text) in [
            ("a", serde_json::to_string(&one("rex-recorder", "a", 5, 0, false)).unwrap()),
            ("b", serde_json::to_string(&one("rex-browser", "b", 4, 0, false)).unwrap()),
            ("bad-id", serde_json::to_string(&one("rex-browser", "../b", 4, 0, false)).unwrap()),
            ("stranger", serde_json::to_string(&one("sh", "c", 1, 0, false)).unwrap()),
            ("broken", "{".into()),
        ] {
            fs::write(folder.join(format!("{name}.json")), text).unwrap();
        }
        let ids = |queue: &Queue| queue.others().into_iter().map(|one| one.id).collect::<Vec<_>>();
        assert_eq!(ids(&queue), ["b", "a"]);
        let old = SystemTime::now() - Duration::from_secs(61);
        fs::File::open(folder.join("b.json")).unwrap().set_modified(old).unwrap();
        assert_eq!(ids(&queue), ["a"]);
        queue.write(vec![]);
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 5);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_known_programs_run() {
        assert_eq!((program("rex-browser"), program("rex-dailies"), program("sh")), (Some("rex-browser-do"), Some("rex-dailies"), None));
        assert!(is_id("02f5-a_B"));
        for bad in ["", "../x", "a b", "-x", "a.json", "é"] {
            assert!(!is_id(bad));
        }
    }
}
