use crate::sound::{Place, Stretch};
use crate::steps::Step;
use crate::take::Take;
use crate::video::{Result, Spot, Video};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub text: String,
    /// The frame it is about, or the first of a stretch.
    pub from: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<usize>,
    /// What it points at: nothing is the whole moment, one point a spot, and more a line around an area.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mark: Vec<Spot>,
    /// Where their take goes, if they moved it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces: Option<Stretch>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Review {
    pub id: String,
    pub path: PathBuf,
    pub started: u64,
    pub video: Video,
    pub notes: BTreeMap<String, Note>,
    /// Lines they said again, by the key of the note that asks for it.
    #[serde(default)]
    pub takes: BTreeMap<String, Take>,
    /// The takes from before, while a line is being said once more.
    #[serde(default)]
    pub former: BTreeMap<String, Take>,
    /// Where the line of each take is, as far as it could be found.
    #[serde(default)]
    pub places: BTreeMap<String, Place>,
    pub agent: String,
    pub done: bool,
    /// The review whose notes are shown as the earlier ones.
    pub before: Option<String>,
    /// What the film does and says, if whoever made it told.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<Step>,
}

/// Where the server listens and the secret in its links.
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Address {
    pub port: u16,
    pub token: String,
}

pub fn home() -> PathBuf {
    std::env::var_os("REX_DAILIES_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Library/Application Support/rex-dailies"))
}

fn read<T: DeserializeOwned>(file: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

/// Written in full and on disk before it takes the old one's place.
pub fn write(file: &Path, value: &impl Serialize) -> std::io::Result<PathBuf> {
    let fresh = file.with_extension(format!("{}.new", std::process::id()));
    let mut to = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&fresh)?;
    to.write_all(&serde_json::to_vec(value)?)?;
    to.sync_all()?;
    Ok(fresh)
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    fs::File::open("/dev/urandom").and_then(|mut from| from.read_exact(&mut bytes)).expect("/dev/urandom gives bytes");
    bytes
}

/// The same address each time, so an open page survives a restart. A new port only in place of one that is taken.
pub fn address(home: &Path, taken: Option<u16>) -> std::io::Result<Address> {
    let file = home.join("server.json");
    fs::DirBuilder::new().recursive(true).mode(0o700).create(home.join("reviews"))?;
    let known: Option<Address> = read(&file);
    if let Some(known) = &known
        && Some(known.port) != taken
    {
        return Ok(known.clone());
    }
    let port = 20_000 + u16::from_le_bytes(random()) % 29_000;
    let token = known.as_ref().map_or_else(|| BASE64_URL_SAFE_NO_PAD.encode(random::<24>()), |known| known.token.clone());
    let fresh = write(&file, &Address { port, token })?;
    if known.is_some() {
        fs::rename(fresh, &file)?;
    } else {
        // Of two that start at once, only one can link its file, and both then read that one.
        let _ = fs::hard_link(&fresh, &file);
        let _ = fs::remove_file(fresh);
    }
    read(&file).ok_or_else(|| std::io::Error::other(format!("{} can't be read. Remove it and try again", file.display())))
}

pub struct Store {
    pub home: PathBuf,
}

impl Store {
    pub fn folder(&self, id: &str) -> PathBuf {
        self.home.join("reviews").join(id)
    }

    pub fn copy(&self, id: &str) -> PathBuf {
        self.folder(id).join("light.mp4")
    }

    pub fn still(&self, id: &str, key: &str) -> PathBuf {
        self.folder(id).join(format!("{key}.jpg"))
    }

    pub fn load(&self, id: &str) -> Option<Review> {
        let known = id.len() == 12 && id.bytes().all(|byte| byte.is_ascii_hexdigit());
        if known { read(&self.folder(id).join("review.json")) } else { None }
    }

    pub fn save(&self, review: &Review) -> Result<()> {
        let file = self.folder(&review.id).join("review.json");
        write(&file, review).and_then(|fresh| fs::rename(fresh, &file)).map_err(|error| format!("The notes can't be saved: {error}"))
    }

    pub fn all(&self) -> Vec<Review> {
        let folders = fs::read_dir(self.home.join("reviews")).into_iter().flatten().flatten();
        folders.filter_map(|folder| self.load(folder.file_name().to_str()?)).collect()
    }

    /// The last review of the file at a path, whatever was in it then.
    pub fn last_of(&self, path: &Path, not: &str) -> Option<Review> {
        self.all().into_iter().filter(|review| review.path == path && review.id != not).max_by_key(|review| review.started)
    }

    /// Copies to play are large. The notes and stills stay.
    pub fn drop_old_copies(&self) {
        for review in self.all() {
            let copy = self.copy(&review.id);
            let age = fs::metadata(&copy).and_then(|found| found.modified()).ok().and_then(|at| at.elapsed().ok());
            if age.is_some_and(|age| age > Duration::from_secs(7 * 86_400)) {
                let _ = fs::remove_file(copy);
            }
        }
    }
}

/// Stands for a file with exactly this content: a new render at the same path is another draft.
pub fn identify(path: &Path) -> Result<String> {
    let found = fs::metadata(path).map_err(|error| format!("{}: {error}", path.display()))?;
    let facts = format!("{}\n{}\n{}.{}", path.display(), found.len(), found.mtime(), found.mtime_nsec());
    Ok(Sha256::digest(facts).iter().take(6).map(|byte| format!("{byte:02x}")).collect())
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reviews_are_kept_per_version_of_a_file_and_the_address_stays() {
        let home = std::env::temp_dir().join(format!("rex-dailies-{}-store", std::process::id()));
        let first = address(&home, None).unwrap();
        assert_eq!(address(&home, None).unwrap(), first);
        let moved = address(&home, Some(first.port)).unwrap();
        assert_eq!(moved.token, first.token);
        assert_eq!(address(&home, Some(first.port)).unwrap(), moved);

        let (store, file) = (Store { home: home.clone() }, home.join("draft.mp4"));
        fs::write(&file, "one").unwrap();
        let id = identify(&file).unwrap();
        fs::create_dir_all(store.folder(&id)).unwrap();
        let video = Video { times: vec![0.0], width: 1, height: 1 };
        store
            .save(&Review {
                id: id.clone(),
                path: file.clone(),
                started: 1,
                video,
                notes: BTreeMap::new(),
                takes: BTreeMap::new(),
                former: BTreeMap::new(),
                places: BTreeMap::new(),
                agent: "a".into(),
                done: false,
                before: None,
                steps: vec![],
            })
            .unwrap();
        fs::write(&file, "two and longer").unwrap();
        let next = identify(&file).unwrap();
        assert_ne!(next, id);
        assert_eq!(store.last_of(&file, &next).unwrap().id, id);
        assert!(store.last_of(&file, &id).is_none());
        assert!(store.load("../../etc").is_none());
        fs::remove_dir_all(home).unwrap();
    }
}
