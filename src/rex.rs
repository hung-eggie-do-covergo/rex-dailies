use crate::queue::{APP, installed};
use crate::video::Result;
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::Value;
use std::io::Write;
use std::time::Duration;
use tokio::process::Command;

pub async fn run(program: impl AsRef<std::ffi::OsStr>, args: &[&str]) -> Option<String> {
    let running = Command::new(program).args(args).stdin(std::process::Stdio::null()).kill_on_drop(true).output();
    let done = tokio::time::timeout(Duration::from_secs(10), running).await.ok()?.ok()?;
    done.status.success().then(|| String::from_utf8_lossy(&done.stdout).into_owned())
}

/// The id and name of the device named, else of the one that connected last.
fn choose<'a>(listed: &'a Value, wanted: Option<&str>) -> Result<(&'a str, &'a str)> {
    let plain = |text: &str| text.to_lowercase().replace('’', "'");
    let mut connected = listed["clients"].as_array().into_iter().flatten().filter(|device| device["connection_state"] == "connected").peekable();
    let nobody = connected.peek().is_none();
    let device = connected
        .filter_map(|device| {
            let name = device["info"]["label"].as_str()?;
            // The exact name first, as "iPad" is also a part of "Old iPad".
            let exact = wanted.is_some_and(|wanted| plain(name) == plain(wanted));
            Some((exact, device["connected_at"].as_str()?, device["client_id"].as_str()?, name))
        })
        .filter(|(_, _, id, name)| wanted.is_none_or(|wanted| id.ends_with(wanted) || plain(name).contains(&plain(wanted))))
        .max();
    device
        .map(|(_, _, id, name)| (id, name))
        .ok_or_else(|| if nobody { NOBODY.into() } else { format!("{} is not connected to Rex", wanted.unwrap_or("It")) })
}

/// Shows a draft as a tab of rex-browser's page, so that they have one page for everything. Without it, on a page of its own.
pub async fn show(id: &str, link: &str, wanted: Option<&str>) -> Result<String> {
    if let Some(browser) = installed("rex-browser-do") {
        let mut args = vec!["show-tab", APP, id];
        args.extend(wanted.iter().flat_map(|on| ["--on", on]));
        // It may have to start first.
        if let Ok(Some(said)) = tokio::time::timeout(Duration::from_secs(40), run(browser, &args)).await {
            return Ok(said.trim().strip_prefix("Opened on ").or(wanted).unwrap_or("their rex-browser page").into());
        }
    }
    open_on(link, wanted).await
}

/// Opens a link on a device through Rex, which forwards the port. The one named, else the one that connected last.
/// The page learns the device's name, so that it can open what comes next there too.
async fn open_on(link: &str, wanted: Option<&str>) -> Result<String> {
    let rex = installed("rex").ok_or("The rex command is missing on this Mac. It comes with Rex: https://www.superlogical.com/rex")?;
    let listed = run(&rex, &["client", "ls", "--json"]).await.ok_or("Rex is not running here")?;
    let listed: Value = serde_json::from_str(&listed).map_err(|_| "Rex gave an unknown answer")?;
    let (device, name) = choose(&listed, wanted)?;
    match run(rex, &["-C", device, "do", "client.url.open", &format!("url={link}#on={}", encoded(name))]).await {
        Some(_) => Ok(name.into()),
        None => Err(format!("Rex couldn't open it on {name}. Is Remote Control on there, and Rex on screen?")),
    }
}

/// Then there is nothing to do but wait for one.
pub const NOBODY: &str = "No device is connected to Rex";

fn encoded(name: &str) -> String {
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte);
    name.bytes().map(|byte| if plain(byte) { char::from(byte).to_string() } else { format!("%{byte:02X}") }).collect()
}

/// While it lives, Rex shows that the agent in a terminal waits for its user, and why.
pub struct Flag {
    tty: String,
}

impl Flag {
    pub async fn raise(block: &str, message: &str) -> Option<Flag> {
        let found: Value = serde_json::from_str(&run("rex", &["block", "call", "-b", block, "process"]).await?).ok()?;
        let tty = run("ps", &["-o", "tty=", "-p", &found["child"]["pid"].as_u64()?.to_string()]).await?.trim().to_string();
        if !tty.strip_prefix("ttys").is_some_and(|number| number.bytes().all(|byte| byte.is_ascii_digit())) {
            return None;
        }
        let flag = Flag { tty };
        let message: String = message.chars().filter(|letter| !letter.is_control()).take(300).collect();
        flag.report(&format!(
            "state=blocked:id=rex-dailies:app=rex-dailies:title={}:msg={}",
            BASE64_STANDARD.encode("Draft"),
            BASE64_STANDARD.encode(message)
        ));
        Some(flag)
    }

    fn report(&self, state: &str) {
        if let Ok(mut tty) = std::fs::OpenOptions::new().write(true).open(format!("/dev/{}", self.tty)) {
            let _ = write!(tty, "\x1b]7501;{state}\x1b\\");
        }
    }
}

impl Drop for Flag {
    fn drop(&mut self) {
        self.report("state=clear:id=rex-dailies");
    }
}
