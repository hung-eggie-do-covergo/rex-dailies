use crate::queue::{self, Queue, Waiting};
use crate::rex;
use crate::sound::{self, Place, Stretch};
use crate::steps::{Moved, Step, follow, lines_in, step_at};
use crate::store::{Address, Note, Review, Store, address, home, identify, now};
use crate::take::{self, Take, record};
use crate::video::{Result, Spot, Video, bounds, light_copy, still};
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::middleware::{Next, from_fn};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{any, get, post, put};
use axum::{Json, Router};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::os::unix::fs::MetadataExt;
use std::path::{Path as FilePath, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio::task::JoinSet;
use tokio_stream::{StreamExt, wrappers::UnboundedReceiverStream};
use tower_http::services::ServeFile;

const MINUTE: u64 = 60_000;
const HERE: &str = "Their page is open.";

/// One line to an agent's command: something to print or open, or what it ends with.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Line {
    Say(String),
    Open(String),
    /// Rex took the link, for the device with this name.
    Shown(String),
    Error(String),
    Result(Box<Outcome>),
}

#[derive(Serialize, Deserialize)]
pub struct Ask {
    pub path: PathBuf,
    pub after: Option<PathBuf>,
    #[serde(default)]
    pub steps: Option<Vec<Step>>,
    pub agent: String,
    pub again: bool,
    pub on: Option<String>,
    /// Open already, or for a person to open: it only needs the link.
    pub opened: bool,
}

/// What the agent gets. It pays for each character, so nothing is said twice.
#[derive(Serialize, Deserialize)]
pub struct Outcome {
    draft: PathBuf,
    /// Width and height of the draft, which `x`, `y` and `area` count in.
    size: [u32; 2],
    /// The folder that each `still` is in.
    stills: PathBuf,
    notes: Vec<Said>,
}

#[derive(Serialize, Deserialize)]
struct Said {
    text: String,
    #[serde(flatten)]
    at: Moment,
    #[serde(skip_serializing_if = "Option::is_none")]
    until: Option<Moment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    y: Option<u32>,
    /// The box around what they drew: left, top, width, height.
    #[serde(skip_serializing_if = "Option::is_none")]
    area: Option<[u32; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    still: Option<String>,
    /// The line they said for it, as rex-recorder gave it.
    #[serde(skip_serializing_if = "Option::is_none")]
    take: Option<Value>,
    /// The seconds of the draft that the take goes over.
    #[serde(skip_serializing_if = "Option::is_none")]
    replaces: Option<Stretch>,
}

#[derive(Serialize, Deserialize)]
struct Moment {
    time: f64,
    frame: usize,
    /// What the film does or says there. At the end of a stretch only if it is another step.
    #[serde(skip_serializing_if = "Option::is_none")]
    step: Option<String>,
}

fn name(path: &FilePath) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn sent<'a>(review: &'a Review, key: &str) -> Option<&'a Value> {
    if let Some(Take::Sent(line)) = review.takes.get(key) { Some(line) } else { None }
}

fn outcome(store: &Store, review: &Review) -> Outcome {
    let Video { times, width, height } = &review.video;
    let step = |frame: usize| step_at(&review.steps, times, frame);
    let moment = |frame: usize, step: Option<usize>| Moment {
        time: (times[frame] * 1000.0).round() / 1000.0,
        frame,
        step: step.map(|step| review.steps[step].text.clone()),
    };
    let pixel = |spot: Spot| [(spot.x * f64::from(*width)).round() as u32, (spot.y * f64::from(*height)).round() as u32];
    let mut notes: Vec<_> = review.notes.iter().collect();
    notes.sort_by_key(|(_, note)| note.from);
    let said = |(key, note): (&String, &Note)| {
        let replaces = sent(review, key).and_then(|_| {
            let own = note.to.map(|to| Stretch { from: times[note.from], to: times[to] });
            note.replaces.or(own).or_else(|| Some(review.places.get(key)?.old))
        });
        let mut take = sent(review, key).cloned();
        // One take over several lines: the agent has to know which.
        let lines = replaces.map(|part| lines_in(&review.steps, part)).filter(|lines| lines.len() > 1);
        if let (Some(Value::Object(take)), Some(lines)) = (&mut take, lines) {
            take.insert("lines".into(), json!(lines));
        }
        let spot = if let [spot] = note.mark[..] { Some(pixel(spot)) } else { None };
        let area = (note.mark.len() > 1).then(|| {
            let (low, high) = bounds(&note.mark);
            let ([left, top], [right, bottom]) = (pixel(low), pixel(high));
            [left, top, right - left, bottom - top]
        });
        Said {
            text: note.text.clone(),
            at: moment(note.from, step(note.from)),
            until: note.to.map(|to| moment(to, step(to).filter(|_| step(to) != step(note.from)))),
            x: spot.map(|[x, _]| x),
            y: spot.map(|[_, y]| y),
            area,
            still: store.still(&review.id, key).exists().then(|| format!("{key}.jpg")),
            take,
            replaces,
        }
    };
    let notes = notes.into_iter().map(said).collect();
    Outcome { draft: review.path.clone(), size: [*width, *height], stills: store.folder(&review.id), notes }
}

/// A note as the page sends it, or what doesn't fit the video.
fn checked(mut note: Note, frames: usize) -> Result<Note> {
    note.text = note.text.trim().to_string();
    if note.text.is_empty() || note.from >= frames {
        return Err("Not a note".into());
    }
    if note.to.is_some_and(|to| to <= note.from || to >= frames) {
        return Err("A stretch ends after it starts".into());
    }
    let end = |place: Stretch| place.from < 0.0 || place.to - place.from < 0.05;
    if note.replaces.is_some_and(end) {
        return Err("Not a place for a take".into());
    }
    let outside = |spot: &Spot| !(0.0..=1.0).contains(&spot.x) || !(0.0..=1.0).contains(&spot.y);
    if note.mark.len() > 1000 || note.mark.iter().any(outside) {
        return Err("The mark is outside the picture".into());
    }
    Ok(note)
}

struct Client {
    tell: UnboundedSender<Line>,
    on: Option<String>,
    page: Page,
}

/// What an agent knows of its page. Rex says that it took a link, but only the page itself shows that it arrived.
#[derive(Clone, Copy, PartialEq)]
enum Page {
    Waits,
    /// Waits for a device too, which its agent was told.
    Nobody,
    Opening,
    Sent(u64),
    Open,
}

impl Client {
    fn waits(&self) -> bool {
        matches!(self.page, Page::Waits | Page::Nobody)
    }

    fn say(&self, text: &str) {
        let _ = self.tell.send(Line::Say(text.into()));
    }
}

/// What is only true while the server runs: who waits, and when the page was last open and last used.
struct Entry {
    id: String,
    clients: Vec<Client>,
    seen: u64,
    used: u64,
    /// When the first of its agents began to wait.
    since: u64,
}

struct Server {
    store: Store,
    address: Address,
    live: Mutex<Vec<Entry>>,
    queue: Mutex<Queue>,
    /// The recorder's server, once it was needed.
    recorder: Mutex<Option<(String, String)>>,
    /// One heavy job at a time, whoever asks.
    work: tokio::sync::Mutex<()>,
}

type Shared = Arc<Server>;

fn entry<'a>(live: &'a mut Vec<Entry>, id: &str) -> &'a mut Entry {
    let at = live.iter().position(|entry| entry.id == id).unwrap_or_else(|| {
        live.push(Entry { id: id.into(), clients: vec![], seen: 0, used: 0, since: 0 });
        live.len() - 1
    });
    &mut live[at]
}

impl Server {
    /// What is live, without the agents that are gone.
    fn live(&self) -> MutexGuard<'_, Vec<Entry>> {
        let mut live = self.live.lock().unwrap();
        for entry in live.iter_mut() {
            entry.clients.retain(|client| !client.tell.is_closed());
        }
        live
    }

    /// Only for who holds `work`. Returns what is known about the video.
    async fn prepare(&self, id: &str, path: &FilePath, tell: &UnboundedSender<Line>) -> Result<Video> {
        let copy = self.store.copy(id);
        if let Some(review) = self.store.load(id).filter(|_| copy.exists()) {
            return Ok(review.video);
        }
        let _ = tell.send(Line::Say("Making a copy to play, about 10 seconds per minute of video".into()));
        std::fs::create_dir_all(self.store.folder(id)).map_err(|error| error.to_string())?;
        let fresh = copy.with_extension("part");
        let video = light_copy(path, &fresh).await?;
        std::fs::rename(fresh, copy).map_err(|error| error.to_string())?;
        Ok(video)
    }

    /// Gets a draft ready and lists its agent as waiting. The agent's line stays open until the person is done.
    async fn ask(self: &Arc<Self>, mut ask: Ask, tell: &UnboundedSender<Line>) -> Result<()> {
        let id = identify(&ask.path)?;
        let before = self.store.last_of(ask.after.as_ref().unwrap_or(&ask.path), &id);
        if let (Some(after), None) = (&ask.after, &before) {
            return Err(format!("{} was not shown here, so it has no earlier notes", after.display()));
        }
        let finished = || self.store.load(&id).filter(|review| review.done && !ask.again);
        let mut ready = finished();
        let _one = if ready.is_none() { Some(self.work.lock().await) } else { None };
        // Again, as the person may have sent their notes while this one waited for its turn.
        ready = ready.or_else(finished);
        if let Some(review) = ready {
            let _ = tell.send(Line::Result(Box::new(outcome(&self.store, &review))));
            return Ok(());
        }
        let video = self.prepare(&id, &ask.path, tell).await?;
        // Whoever filmed it may have counted on a little longer than the film is.
        let length = video.times[video.times.len() - 1];
        for step in ask.steps.iter_mut().flatten() {
            (step.at, step.end) = (step.at.min(length), step.end.min(length));
        }
        let mut live = self.live();
        // Read only now, as notes may have come in meanwhile.
        let known = self.store.load(&id);
        let review = Review {
            started: known.as_ref().map_or_else(now, |known| known.started),
            before: before.map(|before| before.id).or_else(|| known.as_ref()?.before.clone()),
            places: known.as_ref().map(|known| known.places.clone()).unwrap_or_default(),
            former: known.as_ref().map(|known| known.former.clone()).unwrap_or_default(),
            takes: known.as_ref().map(|known| known.takes.clone()).unwrap_or_default(),
            steps: ask.steps.or_else(|| Some(known.as_ref()?.steps.clone())).unwrap_or_default(),
            notes: known.map(|known| known.notes).unwrap_or_default(),
            id: id.clone(),
            path: ask.path,
            video,
            agent: ask.agent,
            done: false,
        };
        self.store.save(&review)?;
        let waits = entry(&mut live, &id);
        if waits.clients.is_empty() {
            waits.since = now();
        }
        waits.clients.push(Client { tell: tell.clone(), on: ask.on, page: if ask.opened { Page::Open } else { Page::Waits } });
        if ask.opened {
            let _ = tell.send(Line::Open(self.link(&id)));
        }
        self.open_waiting(&mut live);
        if entry(&mut live, &id).clients.iter().any(Client::waits) {
            let _ = tell.send(Line::Say("They are busy with something else. This opens after it.".into()));
        }
        Ok(())
    }

    fn link(&self, id: &str) -> String {
        format!("http://localhost:{}/{}/r/{id}/", self.address.port, self.address.token)
    }

    /// Tells the other tools what waits here, and whether they are busy with it.
    fn publish(&self, live: &[Entry]) {
        let waits = live.iter().filter(|entry| !entry.clients.is_empty()).filter_map(|entry| {
            let review = self.store.load(&entry.id)?;
            Some(Waiting {
                app: queue::APP.into(),
                id: review.id,
                title: format!("Watch {}", name(&review.path)),
                from: review.agent,
                since: entry.since,
                active: entry.used,
                opened: entry.clients.iter().any(|client| matches!(client.page, Page::Sent(_) | Page::Open)),
            })
        });
        let mut all: Vec<_> = waits.collect();
        // Writing without an agent, or done a moment ago: then they have a minute to choose what comes next.
        let active = live.iter().filter(|entry| entry.clients.is_empty()).map(|entry| entry.used).max().unwrap_or(0);
        if now() < active + MINUTE {
            let (id, none) = (queue::IN_USE.into(), String::new());
            all.push(Waiting { app: queue::APP.into(), id, title: none.clone(), from: none, since: active, active, opened: true });
        }
        self.queue.lock().unwrap().write(all);
    }

    /// Opens what waits, but never over another draft that the person is busy with. That page links to it instead.
    fn open_waiting(self: &Arc<Self>, live: &mut [Entry]) {
        live.sort_by_key(|entry| entry.since);
        // Written before the others are read: of two tools at the same moment, at least one then sees the other.
        self.publish(live);
        let (now, others) = (now(), self.queue.lock().unwrap().others());
        for at in 0..live.len() {
            let opening = |other: &Entry| other.clients.iter().any(|client| client.page == Page::Opening);
            let here = |other: &Entry| (now < other.used + MINUTE || opening(other)) && self.store.load(&other.id).is_some_and(|review| !review.done);
            let busy = live.iter().enumerate().any(|(i, other)| i != at && here(other));
            let Entry { id, clients, seen, used, since } = &mut live[at];
            for client in clients {
                // In front of them already, as when an agent was cut off and asks again.
                if client.waits() && now < *seen + 15_000 && now < *used + MINUTE {
                    client.page = Page::Open;
                    client.say(HERE);
                } else if client.waits() && !busy && queue::my_turn(&others, *since, id) {
                    tokio::spawn(self.clone().open(id.clone(), client.tell.clone(), client.on.clone(), client.page));
                    client.page = Page::Opening;
                } else if matches!(client.page, Page::Sent(at) if at + MINUTE / 2 < now) {
                    client.page = Page::Open;
                    let link = self.link(id);
                    client.say(&format!("No page has loaded on their device yet. They can open this link from a Rex terminal: {link}"));
                }
            }
        }
        self.publish(live);
    }

    /// Opens a draft for one agent, whose page was `before` until now.
    async fn open(self: Arc<Self>, id: String, tell: UnboundedSender<Line>, on: Option<String>, before: Page) {
        let opened = rex::show(&id, &self.link(&id), on.as_deref()).await;
        let mut live = self.live();
        let entry = entry(&mut live, &id);
        let Some(client) = entry.clients.iter_mut().find(|client| client.tell.same_channel(&tell)) else { return };
        match opened {
            Ok(device) => {
                // It may have loaded already.
                if client.page == Page::Opening {
                    client.page = Page::Sent(now());
                }
                entry.used = now();
                let _ = tell.send(Line::Shown(device));
            }
            Err(error) if error == rex::NOBODY => {
                if before != Page::Nobody {
                    client.say("No device is connected to Rex. This opens as soon as one is.");
                }
                client.page = Page::Nobody;
            }
            Err(error) => {
                let (link, path) = (self.link(&id), self.store.load(&id).map(|review| review.path).unwrap_or_default());
                let _ = tell.send(Line::Error(format!(
                    "{error}\nThey can also open this link from a Rex terminal: {link}\nThen wait for them with: rex-dailies {path:?} --no-open"
                )));
            }
        }
        self.publish(&live);
    }

    /// Changes what is saved of a review, unless it is gone.
    fn change(&self, id: &str, change: impl FnOnce(&mut Review)) -> Result<()> {
        let _live = self.live();
        let Some(mut review) = self.store.load(id) else { return Ok(()) };
        change(&mut review);
        self.store.save(&review)
    }

    /// Waits for a line that is being said, and keeps what came of it, unless the note is gone by then.
    fn follow(self: Arc<Self>, id: String, key: String, folder: PathBuf, args: Vec<String>) {
        tokio::spawn(async move {
            let named = |name| {
                let _ = self.change(&id, |review| {
                    if let Some(take) = review.takes.get_mut(&key) {
                        *take = Take::Open(Some(name));
                    }
                });
            };
            let args: Vec<_> = args.iter().map(String::as_str).collect();
            let take = match record(&args, &folder, named).await {
                Ok(line) => line.map(Take::Sent),
                Err(error) => Some(Take::Failed(error)),
            };
            let place = if let Some(Take::Sent(line)) = &take { self.place(&id, &key, sound::words(line).await).await } else { None };
            let _ = self.change(&id, |review| {
                let former = review.former.remove(&key);
                // Nothing new keeps the take they had, and a note that was removed keeps nothing.
                let take = if let Some(Take::Sent(_)) = take { take } else { former.or(take) };
                if let (Some(_), Some(take)) = (review.takes.remove(&key), take) {
                    review.takes.insert(key.clone(), take);
                    review.places.extend(place.map(|place| (key.clone(), place)));
                }
            });
        });
    }

    /// Where a take with these words goes in the draft.
    async fn place(&self, id: &str, key: &str, words: Stretch) -> Option<Place> {
        let Review { video: Video { times, .. }, notes, .. } = self.store.load(id)?;
        let Note { from, to, .. } = notes.get(key)?;
        Some(sound::place(&self.store.copy(id), times[times.len() - 1], times[*from], to.map(|to| times[to]), words).await)
    }

    /// Goes on with the lines that were being said when the last server stopped.
    fn follow_again(self: &Arc<Self>) {
        for review in self.store.all() {
            for (key, take) in review.takes {
                match take {
                    Take::Open(Some(name)) => {
                        let folder = review.path.parent().unwrap_or(FilePath::new("/")).into();
                        self.clone().follow(review.id.clone(), key, folder, vec!["wait".into(), name]);
                    }
                    // Without its name, waiting could end with a line that somebody else asked for.
                    Take::Open(None) => {
                        let lost = Take::Failed("It was cut off before the recorder opened".into());
                        let _ = self.change(&review.id, |review| drop(review.takes.insert(key, lost)));
                    }
                    _ => {}
                }
            }
        }
    }

    /// What the page asks for every few seconds.
    fn for_page(&self, live: &[Entry], review: &Review) -> Value {
        let waiting = |id: &str| live.iter().any(|entry| entry.id == id && !entry.clients.is_empty());
        let others = live.iter().filter(|entry| entry.id != review.id && waiting(&entry.id)).filter_map(|entry| self.store.load(&entry.id));
        let others: Vec<_> = others.map(|other| json!({ "id": other.id, "name": name(&other.path) })).collect();
        let elsewhere = self.queue.lock().unwrap().others().into_iter().filter(|one| one.id != queue::IN_USE);
        let elsewhere: Vec<_> = elsewhere.map(|one| json!({ "app": one.app, "id": one.id, "title": one.title })).collect();
        json!({ "name": name(&review.path), "agent": review.agent, "done": review.done, "waiting": waiting(&review.id), "others": others, "elsewhere": elsewhere, "takes": review.takes, "places": review.places })
    }

    async fn finish(&self, id: &str) -> Result<()> {
        let _one = self.work.lock().await;
        let review = self.store.load(id).ok_or("The review is gone")?;
        if !review.done {
            let unchanged = identify(&review.path).is_ok_and(|now| now == id);
            let file = if unchanged { review.path.clone() } else { self.store.copy(id) };
            let video = Arc::new(review.video);
            let mut jobs = JoinSet::new();
            for (key, note) in review.notes {
                if jobs.len() == 4 {
                    jobs.join_next().await;
                }
                let (file, to, video) = (file.clone(), self.store.still(id, &key), video.clone());
                jobs.spawn(async move {
                    // The words matter more than the picture, so a failed still must not hold them back.
                    if still(&file, &to, &video, note.from, &note.mark).await.is_err() {
                        let _ = std::fs::remove_file(to);
                    }
                });
            }
            jobs.join_all().await;
        }
        let mut live = self.live();
        let review = Review { done: true, ..self.store.load(id).ok_or("The review is gone")? };
        self.store.save(&review)?;
        let _ = std::fs::remove_file(self.store.copy(id));
        let entry = entry(&mut live, id);
        entry.used = now();
        for client in entry.clients.drain(..) {
            let _ = client.tell.send(Line::Result(Box::new(outcome(&self.store, &review))));
        }
        self.publish(&live);
        Ok(())
    }
}

type Failure = (StatusCode, String);
type Answer<T> = std::result::Result<T, Failure>;

fn bad(error: String) -> Failure {
    (StatusCode::BAD_REQUEST, error)
}

fn missing() -> Failure {
    (StatusCode::NOT_FOUND, "Not here".into())
}

fn found(server: &Server, id: &str) -> Answer<Review> {
    server.store.load(id).ok_or_else(missing)
}

async fn asked(State(server): State<Shared>, Json(ask): Json<Ask>) -> Body {
    let (tell, lines) = unbounded_channel();
    tokio::spawn(async move {
        if let Err(error) = server.ask(ask, &tell).await {
            let _ = tell.send(Line::Error(error));
        }
    });
    Body::from_stream(UnboundedReceiverStream::new(lines).map(|line| serde_json::to_string(&line).map(|line| line + "\n")))
}

async fn page(State(server): State<Shared>, Path(id): Path<String>) -> Answer<impl IntoResponse> {
    found(&server, &id)?;
    let headers = [(header::REFERRER_POLICY, "no-referrer"), (header::CACHE_CONTROL, "no-store")];
    Ok((headers, Html(include_str!("page.html"))))
}

async fn info(State(server): State<Shared>, Path(id): Path<String>) -> Answer<Json<Value>> {
    let review = found(&server, &id)?;
    let mut live = server.live();
    if !review.done {
        // They just opened it, so nothing else may open on top from now on.
        let entry = entry(&mut live, &id);
        (entry.seen, entry.used) = (now(), now());
        for client in entry.clients.iter_mut().filter(|client| client.page != Page::Open) {
            client.page = Page::Open;
            client.say(HERE);
        }
        server.publish(&live);
    }
    let mut info = server.for_page(&live, &review);
    drop(live);
    info["video"] = json!(review.video);
    info["notes"] = json!(review.notes);
    info["steps"] = json!(review.steps);
    info["recorder"] = json!(queue::installed("rex-recorder").is_some());
    if let Some(before) = review.before.as_ref().and_then(|before| server.store.load(before)) {
        let (was, is) = (&before.steps, &review.steps);
        // Without steps on both sides nothing says where things went.
        let moved = |from: usize, to: Option<usize>| {
            let (times, step) = (&before.video.times, |frame| step_at(was, &before.video.times, frame));
            let known = !was.is_empty() && !is.is_empty();
            known.then(|| follow(was, is, (times[from], to.map(|to| times[to])), (step(from), to.and_then(step))))
        };
        let shown = |note: Said| {
            let (time, until) = (note.at.time, note.until.as_ref().map(|until| until.time));
            let to = moved(note.at.frame, note.until.map(|until| until.frame)).unwrap_or(Moved { from: time, to: until, gone: None });
            json!({ "text": note.text, "time": to.from, "until": to.to, "gone": to.gone, "still": note.still })
        };
        let notes = outcome(&server.store, &before).notes.into_iter().map(shown);
        info["before"] = json!({ "id": before.id, "notes": notes.collect::<Vec<_>>() });
    }
    Ok(Json(info))
}

async fn state(State(server): State<Shared>, Path(id): Path<String>, uri: Uri) -> Answer<Json<Value>> {
    let review = found(&server, &id)?;
    let mut live = server.live();
    let entry = entry(&mut live, &id);
    entry.seen = now();
    // The page that says "sent" is still open for a while, but they are done with it.
    if uri.query() == Some("used") && !review.done {
        entry.used = entry.seen;
    }
    server.open_waiting(&mut live);
    Ok(Json(server.for_page(&live, &review)))
}

async fn file(path: PathBuf, request: Request) -> Response {
    match ServeFile::new(path).try_call(request).await {
        Ok(response) => response.into_response(),
        Err(error) => bad(error.to_string()).into_response(),
    }
}

async fn video(State(server): State<Shared>, Path(id): Path<String>, request: Request) -> Answer<Response> {
    found(&server, &id)?;
    Ok(file(server.store.copy(&id), request).await)
}

/// What the recorder's page in a note may ask of its own server. Its other addresses are for agents.
fn is_open(method: &Method, rest: &str) -> bool {
    match method.as_str() {
        "GET" => rest.is_empty() || rest == "events" || rest.starts_with("take/") && rest.ends_with(".wav") && !rest.contains(".."),
        "PUT" => rest == "take",
        "POST" => ["busy", "choose", "accept", "words", "finish"].contains(&rest),
        _ => false,
    }
}

/// Passes the recorder's page on, as Rex brings only this port to the device. Sound and live news go through as they come.
async fn recorder(State(server): State<Shared>, id: Path<Vec<(String, String)>>, mut request: Request) -> Answer<Response> {
    let part = |name: &str| id.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str()).unwrap_or_default();
    found(&server, part("id"))?;
    if !is_open(request.method(), part("rest")) {
        return Err(missing());
    }
    let away = |error: String| (StatusCode::BAD_GATEWAY, json!({ "error": error }).to_string());
    let known = server.recorder.lock().unwrap().clone();
    let connect = async |at: Option<(String, String)>| Some((TcpStream::connect(&at.as_ref()?.0).await.ok()?, at?));
    let (stream, (host, path)) = match connect(known).await {
        Some(found) => found,
        // It starts again on another port when its own was taken.
        None => {
            let at = take::address().await.map_err(away)?;
            *server.recorder.lock().unwrap() = Some(at.clone());
            connect(Some(at)).await.ok_or_else(|| away("The recorder doesn't answer".into()))?
        }
    };
    let query = request.uri().query().map(|query| format!("?{query}")).unwrap_or_default();
    *request.uri_mut() = format!("{path}{}{query}", part("rest")).parse().map_err(|_| missing())?;
    request.headers_mut().insert(header::HOST, host.parse().map_err(|_| missing())?);
    let failed = |error: hyper::Error| away(format!("The recorder doesn't answer: {error}"));
    let (mut send, link) = hyper::client::conn::http1::handshake(TokioIo::new(stream)).await.map_err(failed)?;
    // Ends by itself once the page has the answer, or is gone.
    tokio::spawn(link);
    Ok(send.send_request(request).await.map_err(failed)?.into_response())
}

/// Where a take goes that isn't sent yet, for them to hear it there first.
async fn place(State(server): State<Shared>, Path((id, key)): Path<(String, String)>, Query(words): Query<Stretch>) -> Answer<Json<Place>> {
    found(&server, &id)?;
    server.place(&id, &key, words).await.map(Json).ok_or_else(missing)
}

/// The sound of a take. Only a file that rex-recorder gave for this note.
async fn take(State(server): State<Shared>, Path((id, key)): Path<(String, String)>, request: Request) -> Answer<Response> {
    let review = found(&server, &id)?;
    let path = sent(&review, &key).and_then(|line| line["file"].as_str()).ok_or_else(missing)?;
    Ok(file(path.into(), request).await)
}

/// How loud a part of the draft is, for the person to see where its lines are.
async fn levels(State(server): State<Shared>, Path(id): Path<String>, Query(part): Query<Stretch>) -> Answer<Json<Vec<i64>>> {
    found(&server, &id)?;
    if !(0.0..=120.0).contains(&(part.to - part.from)) {
        return Err(bad("That part is too long".into()));
    }
    let levels = sound::levels(&server.store.copy(&id), part.from, part.to).await.map_err(bad)?;
    Ok(Json(levels.into_iter().map(|level| level.round() as i64).collect()))
}

fn is_key(key: &str) -> bool {
    (1..=64).contains(&key.len()) && key.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

async fn picture(State(server): State<Shared>, Path((id, name)): Path<(String, String)>, request: Request) -> Answer<Response> {
    let review = found(&server, &id)?;
    let (of, name) = match name.strip_prefix("before-") {
        Some(name) => (review.before.ok_or_else(missing)?, name),
        None => (id, name.as_str()),
    };
    let key = name.strip_suffix(".jpg").filter(|key| is_key(key)).ok_or_else(missing)?;
    Ok(file(server.store.still(&of, key), request).await)
}

async fn note(State(server): State<Shared>, Path((id, key)): Path<(String, String)>, Json(note): Json<Option<Note>>) -> Answer<()> {
    // Held while it is read and written, or two notes that arrive together could lose one.
    let _live = server.live();
    let mut review = found(&server, &id)?;
    if !is_key(&key) {
        return Err(missing());
    }
    match note {
        Some(note) => review.notes.insert(key, checked(note, review.video.times.len()).map_err(bad)?),
        None => {
            review.takes.remove(&key);
            review.former.remove(&key);
            review.places.remove(&key);
            review.notes.remove(&key)
        }
    };
    server.store.save(&review).map_err(bad)
}

#[derive(Deserialize)]
struct Say {
    text: String,
}

/// Lets them say a line for a note. The recorder opens in the note itself, so it shows nothing of its own.
async fn say(State(server): State<Shared>, Path((id, key)): Path<(String, String)>, Json(say): Json<Say>) -> Answer<()> {
    let text = say.text.trim();
    if !is_key(&key) || text.is_empty() {
        return Err(bad("There is no line to say".into()));
    }
    let review = found(&server, &id)?;
    if !review.notes.contains_key(&key) {
        return Err(missing());
    }
    let mut open = false;
    let begin = |review: &mut Review| match review.takes.get(&key) {
        Some(Take::Open(_)) => open = true,
        _ => {
            let former = review.takes.insert(key.clone(), Take::Open(None)).filter(|take| matches!(take, Take::Sent(_)));
            review.former.extend(former.map(|take| (key.clone(), take)));
        }
    };
    server.change(&id, begin).map_err(bad)?;
    if open {
        return Err((StatusCode::CONFLICT, "That line is being said already".into()));
    }
    // After "--" a line that starts with a dash is still a line.
    let args = ["ask", "--inside", "--", text].map(String::from).into();
    let folder = review.path.parent().unwrap_or(FilePath::new("/")).into();
    server.follow(id, key, folder, args);
    Ok(())
}

#[derive(Deserialize)]
struct Other {
    app: String,
    id: String,
    on: Option<String>,
}

/// Opens what waits in another tool, on the device they are on.
async fn next(State(server): State<Shared>, Path(id): Path<String>, Json(other): Json<Other>) -> Answer<()> {
    found(&server, &id)?;
    let program = queue::command(&other.app, &other.id).ok_or_else(missing)?;
    let mut args = vec!["show-waiting", &other.id];
    args.extend(other.on.iter().flat_map(|on| ["--on", on]));
    rex::run(program, &args).await.map(|_| ()).ok_or_else(|| bad(format!("{} couldn't open it", other.app)))
}

#[derive(Deserialize)]
struct Show {
    id: String,
    on: Option<String>,
}

/// For `rex-dailies show-waiting`: opens a draft that waits, whatever else is going on.
async fn show(State(server): State<Shared>, Json(show): Json<Show>) -> Json<Line> {
    let waits = |entry: &&mut Entry| entry.id == show.id && !entry.clients.is_empty();
    if server.live().iter_mut().find(waits).is_none() {
        return Json(Line::Error("No draft with that id waits for them".into()));
    }
    let device = match rex::show(&show.id, &server.link(&show.id), show.on.as_deref()).await {
        Ok(device) => device,
        Err(error) => return Json(Line::Error(error)),
    };
    let mut live = server.live();
    if let Some(entry) = live.iter_mut().find(waits) {
        entry.used = now();
        for client in entry.clients.iter_mut().filter(|client| client.waits()) {
            client.page = Page::Sent(now());
            let _ = client.tell.send(Line::Shown(device.clone()));
        }
    }
    server.publish(&live);
    Json(Line::Shown(device))
}

/// They are done. With a line still being said this is refused, unless they choose to go without it.
async fn done(State(server): State<Shared>, Path(id): Path<String>, uri: Uri) -> Answer<()> {
    let open = |take: &Take| matches!(take, Take::Open(_));
    if found(&server, &id)?.takes.values().any(open) {
        if uri.query() != Some("without") {
            return Err((StatusCode::CONFLICT, "A line is still being said".into()));
        }
        let without = |review: &mut Review| {
            review.takes.retain(|_, take| !open(take));
            review.takes.append(&mut review.former);
        };
        server.change(&id, without).map_err(bad)?;
    }
    // On its own, so that closing the page right after doesn't stop it halfway.
    tokio::spawn(async move { server.finish(&id).await }).await.map_err(|error| bad(error.to_string()))?.map_err(bad)
}

/// Keeps out a website whose own name was pointed at this Mac. The port may differ: Rex picks one on the device.
async fn local_only(headers: HeaderMap, request: Request, next: Next) -> Response {
    let host = headers.get(header::HOST).and_then(|host| host.to_str().ok()).unwrap_or("");
    match host.split(':').next() {
        Some("localhost" | "127.0.0.1") => next.run(request).await,
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Whether a server of this tool listens at an address.
pub async fn answers(address: &Address) -> bool {
    let ask = async {
        let mut lines = crate::request(address, "GET", "ping", "").await.ok()?;
        lines.next_line().await.ok()?
    };
    tokio::time::timeout(Duration::from_secs(2), ask).await.ok().flatten().as_deref() == Some(queue::APP)
}

/// Serves the page, the video and the notes, for every draft that waits. Ends itself when nobody needs it.
pub async fn serve() -> std::io::Result<()> {
    let mut address = address(&home(), None)?;
    let listener = loop {
        match tokio::net::TcpListener::bind(("127.0.0.1", address.port)).await {
            Ok(listener) => break listener,
            // Another rex-dailies got there first, or a stranger has the port.
            Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
                if answers(&address).await {
                    return Ok(());
                }
                address = self::address(&home(), Some(address.port))?;
            }
            Err(error) => return Err(error),
        }
    };
    let server = Arc::new(Server {
        store: Store { home: home() },
        address,
        live: Mutex::default(),
        queue: Mutex::new(Queue::open()),
        recorder: Mutex::default(),
        work: Default::default(),
    });
    server.store.drop_old_copies();
    server.follow_again();
    let routes = Router::new()
        .route("/ping", get(|| async { "rex-dailies\n" }))
        .route("/ask", post(asked))
        .route("/show", post(show))
        .route("/r/{id}/", get(page))
        .route("/r/{id}/logo.svg", get(|| async { ([(header::CONTENT_TYPE, "image/svg+xml")], include_str!("../docs/logo.svg")) }))
        .route("/r/{id}/info", get(info))
        .route("/r/{id}/state", get(state))
        .route("/r/{id}/video", get(video))
        .route("/r/{id}/still/{name}", get(picture))
        .route("/r/{id}/notes/{key}", put(note))
        .route("/r/{id}/notes/{key}/take", post(say).get(take))
        .route("/r/{id}/notes/{key}/place", get(place))
        .route("/r/{id}/recorder/", any(recorder))
        .route("/r/{id}/recorder/{*rest}", any(recorder))
        .route("/r/{id}/levels", get(levels))
        .route("/r/{id}/next", post(next))
        .route("/r/{id}/done", post(done))
        .with_state(server.clone());
    let app = Router::new().nest(&format!("/{}", server.address.token), routes).layer(from_fn(local_only));
    let started = now();
    // After an update another file is in the place of this one. Whoever waits starts that, and open pages go on with it.
    let own = || std::env::current_exe().and_then(std::fs::metadata).ok().map(|file| (file.ino(), file.mtime()));
    let (first, mut last) = (own(), own());
    let idle = async {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let file = own();
            if file.is_some() && file != first && file == last {
                return Ok(());
            }
            last = file;
            let mut live = server.live();
            server.open_waiting(&mut live);
            let needed = live.iter().map(|entry| if entry.clients.is_empty() { entry.seen } else { now() }).max().unwrap_or(0);
            if now() - needed.max(started) > 10 * MINUTE {
                return Ok(());
            }
        }
    };
    tokio::select! {
        ended = async { axum::serve(listener, app).await } => ended,
        ended = idle => ended,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn notes_are_checked() {
        let read = |text: &str| serde_json::from_str::<Note>(text).map_err(|error| error.to_string()).and_then(|note| checked(note, 10));
        let good = read(r#"{"text":" hi ","from":3,"to":9,"mark":[{"x":0,"y":1}],"more":1}"#).unwrap();
        assert_eq!((good.text.as_str(), good.from, good.to), ("hi", 3, Some(9)));
        for bad in [
            r#"{"text":" ","from":1}"#,
            r#"{"text":"a","from":10}"#,
            r#"{"text":"a","from":1.5}"#,
            r#"{"text":"a","from":-1}"#,
            r#"{"text":"a","from":4,"to":4}"#,
            r#"{"text":"a","from":4,"to":10}"#,
            r#"{"text":"a","from":1,"mark":[{"x":2,"y":0}]}"#,
            r#"{"text":"a","from":1,"mark":[{"x":0,"y":0},{"x":0,"y":2}]}"#,
        ] {
            assert!(read(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn what_the_agent_gets() {
        let note = |text: &str, from, to, mark: &[(f64, f64)]| Note {
            text: text.into(),
            from,
            to,
            mark: mark.iter().map(|&(x, y)| Spot { x, y }).collect(),
            replaces: None,
        };
        let notes = [
            ("a".into(), note("around", 1, None, &[(0.1, 0.5), (0.4, 0.2), (0.3, 0.9)])),
            ("b".into(), note("late", 2, None, &[])),
            ("c".into(), note("early", 0, Some(1), &[(0.5, 0.25)])),
        ];
        let video = Video { times: vec![0.0, 0.5, 1.0], width: 200, height: 100 };
        let mut review = Review {
            id: "0".repeat(12),
            path: "/d.mp4".into(),
            started: 0,
            video,
            notes: notes.into(),
            takes: [("b".into(), Take::Sent(json!({ "heard": "hi" }))), ("c".into(), Take::Open(None))].into(),
            places: [("b".into(), Place { old: Stretch { from: 0.4, to: 1.0 }, words: Stretch { from: 0.0, to: 0.5 } })].into(),
            former: BTreeMap::new(),
            agent: "a".into(),
            done: true,
            before: None,
            steps: vec![],
        };
        let store = Store { home: "/nowhere".into() };
        assert_eq!(
            json!(outcome(&store, &review)),
            json!({ "draft": "/d.mp4", "size": [200, 100], "stills": "/nowhere/reviews/000000000000", "notes": [
            { "text": "early", "time": 0.0, "frame": 0, "until": { "time": 0.5, "frame": 1 }, "x": 100, "y": 25 },
            { "text": "around", "time": 0.5, "frame": 1, "area": [20, 20, 60, 70] },
            { "text": "late", "time": 1.0, "frame": 2, "take": { "heard": "hi" }, "replaces": { "from": 0.4, "to": 1.0 } },
        ] })
        );

        // With steps: a name for each note, and which lines one take goes over.
        let step = |at, end, line: &str| Step { at, end, text: format!("“{line}”"), line: Some(line.into()) };
        review.steps = vec![step(0.2, 0.5, "One."), step(0.5, 0.9, "Two.")];
        let named = json!(outcome(&store, &review));
        let part = |note: usize, path: &str| named["notes"][note].pointer(path).cloned().unwrap_or_default();
        assert_eq!([part(0, "/step"), part(0, "/until/step"), part(2, "/step")], ["“One.”", "“Two.”", "“Two.”"]);
        assert_eq!(part(2, "/take"), json!({ "heard": "hi" }));
        review.places.get_mut("b").unwrap().old.from = 0.1;
        assert_eq!(json!(outcome(&store, &review))["notes"][2]["take"]["lines"], json!(["One.", "Two."]));
    }
}
