//! Lines that the person says again while they review a draft. rex-recorder asks for them, and what it answers goes to the agent as it is.
use crate::queue::installed;
use crate::video::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Take {
    /// rex-recorder's name for the request, to find it again after a restart.
    Open(Option<String>),
    Sent(Value),
    Failed(String),
}

/// Runs rex-recorder until they sent the line. `None`: they didn't want to. `named` gets the request's name as soon as it is known.
pub async fn record(args: &[&str], folder: &Path, named: impl Fn(String)) -> Result<Option<Value>> {
    let program = installed("rex-recorder").ok_or("rex-recorder is not installed on this Mac")?;
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // It is the person who asked, not the agent whose terminal this server was started from.
    command.env_remove("REX_BLOCK").current_dir(if folder.is_dir() { folder } else { Path::new("/") });
    let mut child = command.spawn().map_err(|error| format!("rex-recorder: {error}"))?;
    let (mut out, mut log) = (child.stdout.take().expect("piped"), BufReader::new(child.stderr.take().expect("piped")).lines());
    let words = async {
        let mut last = String::new();
        while let Ok(Some(line)) = log.next_line().await {
            if let Some(name) = line.strip_prefix("Request ").and_then(|rest| rest.split('.').next()) {
                named(name.into());
            }
            last = line;
        }
        last
    };
    let mut answer = String::new();
    let (_, last) = tokio::join!(out.read_to_string(&mut answer), words);
    let code = child.wait().await.map_err(|error| error.to_string())?.code();
    let line = serde_json::from_str::<Value>(&answer).ok().and_then(|mut answer| Some(answer["lines"].get_mut(0)?.take()));
    match (code, line) {
        (Some(3), _) => Ok(None),
        (_, Some(line)) => Ok(Some(line)),
        _ => Err(if last.is_empty() { "rex-recorder stopped".into() } else { last }),
    }
}

/// Where the recorder's own server listens, which starts if it doesn't run. As host with port, and the path of its page.
pub async fn address() -> Result<(String, String)> {
    let program = installed("rex-recorder").ok_or("rex-recorder is not installed on this Mac")?;
    let link = crate::rex::run(program, &["link"]).await.ok_or("The recorder doesn't start")?;
    let (host, path) = link.trim().strip_prefix("http://").and_then(|rest| rest.split_once('/')).ok_or("The recorder gave no address")?;
    Ok((host.into(), format!("/{path}")))
}
