mod queue;
mod rex;
mod server;
mod sound;
mod steps;
mod store;
mod take;
mod video;

use rex::Flag;
use server::{Ask, Line};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Stdio, exit};
use std::time::{Duration, Instant};
use store::Address;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::net::TcpStream;
use tokio::signal::unix::{SignalKind, signal};

const USAGE: &str = r#"Usage: rex-dailies DRAFT [--after EARLIER] [--steps FILE] [--on DEVICE]

Opens a draft video on a person's device through Rex, waits until they are done, and prints their notes as JSON.
It can take them hours, so run it in the background.

  --after EARLIER   also show them their notes on this earlier draft. Not needed if DRAFT has the same path as before.
  --steps FILE      what the film does and says, as JSON: [{"at":2.9,"end":5.1,"text":"“It is wrong.”","line":"It is wrong."}]
                    In seconds, and "line" only for spoken words. They jump by it, and each note names its step.
  --on DEVICE       part of a name from "rex client ls". Without it, the device that connected last.
  --no-open         only print the link, for a person to open
  --again           ask again about a draft they already finished. Their notes are still there.

If it is cut off, run the same command again: no note is lost, and notes that are ready are printed at once."#;

#[derive(Default)]
struct Options {
    draft: PathBuf,
    after: Option<PathBuf>,
    steps: Option<PathBuf>,
    on: Option<String>,
    no_open: bool,
    again: bool,
}

fn options(args: impl Iterator<Item = String>) -> Option<Options> {
    let (mut found, mut words, mut args) = (Options::default(), vec![], args);
    while let Some(arg) = args.next() {
        let (name, inline) = match arg.split_once('=') {
            Some((name, value)) if name.starts_with("--") => (name.to_string(), Some(value.to_string())),
            _ => (arg, None),
        };
        match (name.as_str(), inline) {
            ("--no-open", None) => found.no_open = true,
            ("--again", None) => found.again = true,
            ("--after", inline) => found.after = Some(full(Path::new(&inline.or_else(|| args.next())?))),
            ("--steps", inline) => found.steps = Some(full(Path::new(&inline.or_else(|| args.next())?))),
            ("--on", inline) => found.on = Some(inline.or_else(|| args.next())?),
            (word, None) if !word.starts_with("--") => words.push(word.to_string()),
            _ => return None,
        }
    }
    let [draft] = words.try_into().ok()?;
    found.draft = full(Path::new(&draft));
    Some(found)
}

/// The same path whatever folder it is written from. The file itself may be a link, or gone.
fn full(path: &Path) -> PathBuf {
    let whole = std::path::absolute(path).unwrap_or_else(|_| path.into());
    match (whole.parent().and_then(|parent| parent.canonicalize().ok()), whole.file_name()) {
        (Some(parent), Some(name)) => parent.join(name),
        _ => whole,
    }
}

/// Asks the server, in HTTP/1.0 so that the answer is plain lines until it closes. Returns the lines of the answer.
async fn request(address: &Address, method: &str, path: &str, body: &str) -> std::io::Result<Lines<BufReader<TcpStream>>> {
    let mut stream = TcpStream::connect(("127.0.0.1", address.port)).await?;
    let head = format!(
        "{method} /{}/{path} HTTP/1.0\r\nhost: localhost\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n",
        address.token,
        body.len()
    );
    stream.write_all((head + body).as_bytes()).await?;
    let mut lines = BufReader::new(stream).lines();
    while lines.next_line().await?.is_some_and(|line| !line.is_empty()) {}
    Ok(lines)
}

/// The server outlives this command, so that the page still works if the agent is stopped.
async fn running() -> Result<Address, String> {
    for turn in 0..60 {
        let address = store::address(&store::home(), None).map_err(|error| error.to_string())?;
        if server::answers(&address).await {
            return Ok(address);
        }
        if turn % 20 == 0 {
            let me = std::env::current_exe().map_err(|error| error.to_string())?;
            let mut serve = std::process::Command::new(me);
            serve.arg("--serve").current_dir("/").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            // In a group of its own, or stopping the agent's command would stop it too.
            serve.process_group(0).spawn().map_err(|error| error.to_string())?;
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    Err("rex-dailies's server didn't start".into())
}

async fn ask(options: Options) -> Result<String, String> {
    let Options { draft, after, steps, on, no_open, again } = options;
    if !draft.is_file() {
        return Err(format!("There is no file {}", draft.display()));
    }
    let steps = steps.map(|file| steps::read(&file)).transpose()?;
    let agent =
        std::env::current_dir().ok().and_then(|folder| Some(folder.file_name()?.to_string_lossy().into_owned())).unwrap_or_else(|| "An agent".into());
    let mut ask = Ask { path: draft.clone(), after, steps, agent, again, on, opened: no_open };
    let (mut opened, mut flag, mut failed) = (false, None, 0);
    loop {
        let (address, since) = (running().await?, Instant::now());
        let body = serde_json::to_string(&ask).map_err(|error| error.to_string())?;
        if let Ok(mut lines) = request(&address, "POST", "ask", &body).await {
            while let Ok(Some(line)) = lines.next_line().await {
                match serde_json::from_str(&line).map_err(|_| "rex-dailies's server gave an unknown answer")? {
                    Line::Say(text) => eprintln!("{text}"),
                    Line::Error(error) => return Err(error),
                    Line::Result(outcome) => return serde_json::to_string(&outcome).map_err(|error| error.to_string()),
                    // After a restart of the server, the person's page is still open or was closed by them.
                    Line::Open(_) | Line::Shown(_) if opened => {}
                    line => {
                        opened = true;
                        match line {
                            Line::Shown(device) => eprintln!("Sent to {device}. Waiting for the page to load there"),
                            Line::Open(link) => eprintln!("Waiting. The link, for this Mac or through a Rex terminal: {link}"),
                            _ => {}
                        }
                        if let Ok(block) = std::env::var("REX_BLOCK") {
                            let name = draft.file_name().unwrap_or_default().to_string_lossy();
                            flag = Flag::raise(&block, &format!("Your notes on {name}")).await;
                        }
                    }
                }
            }
        }
        // Its server ended. All of it is on disk, so start it again and go on waiting.
        ask.again = false;
        ask.opened |= opened;
        failed = if since.elapsed() > Duration::from_secs(10) { 1 } else { failed + 1 };
        if failed > 5 {
            drop(flag);
            return Err("rex-dailies's server keeps stopping".into());
        }
    }
}

/// For a tap on Next in another tool: opens a draft that waits, whatever else is going on.
async fn show(args: &[String]) -> Result<String, String> {
    let (id, on) = match args {
        [id] => (id, None),
        [id, flag, on] if flag == "--on" => (id, Some(on.as_str())),
        _ => return Err("Usage: rex-dailies show-waiting ID [--on DEVICE]".into()),
    };
    let body = serde_json::json!({ "id": id, "on": on }).to_string();
    let mut lines = request(&running().await?, "POST", "show", &body).await.map_err(|error| error.to_string())?;
    match lines.next_line().await.ok().flatten().and_then(|line| serde_json::from_str(&line).ok()) {
        Some(Line::Shown(device)) => Ok(format!("Shown on {device}")),
        Some(Line::Error(error)) => Err(error),
        _ => Err("rex-dailies's server gave an unknown answer".into()),
    }
}

/// An agent's command. A signal drops the ask, and with it the flag in Rex.
async fn wait(options: Options) -> Result<String, String> {
    let stopped = |kind| async move { signal(kind).expect("signals can be heard").recv().await };
    tokio::select! {
        result = ask(options) => result,
        _ = stopped(SignalKind::interrupt()) => exit(130),
        _ = stopped(SignalKind::terminate()) => exit(143),
        _ = stopped(SignalKind::hangup()) => exit(129),
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let words: Vec<_> = args.iter().map(String::as_str).collect();
    let result = match words[..] {
        ["--serve", ..] => match server::serve().await {
            Ok(()) => return,
            Err(error) => Err(error.to_string()),
        },
        // For rex-browser, whose page has the others as tabs.
        ["link"] => running().await.map(|Address { port, token }| format!("http://localhost:{port}/{token}/")),
        ["show-waiting", ..] => show(&args[1..]).await,
        ["--version"] => Ok(concat!("rex-dailies ", env!("CARGO_PKG_VERSION")).into()),
        _ if words.contains(&"--help") || words.contains(&"-h") => Ok(USAGE.into()),
        _ => match options(args.into_iter()) {
            Some(options) => wait(options).await,
            None => {
                eprintln!("{USAGE}");
                exit(2)
            }
        },
    };
    match result {
        Ok(text) => println!("{text}"),
        Err(error) => {
            eprintln!("{error}");
            exit(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments() {
        let read = |line: &str| options(line.split(' ').map(String::from));
        let found = read("/x/b.mp4 --after /x/a.mp4 --steps /x/s.json --on=iPad --again").unwrap();
        assert_eq!(
            (found.draft, found.after, found.steps, found.on.as_deref(), found.again, found.no_open),
            ("/x/b.mp4".into(), Some("/x/a.mp4".into()), Some("/x/s.json".into()), Some("iPad"), true, false)
        );
        for wrong in ["--again", "a b", "a --what", "a --after", "a --steps", "a --again=no"] {
            assert!(read(wrong).is_none(), "{wrong}");
        }
    }
}
