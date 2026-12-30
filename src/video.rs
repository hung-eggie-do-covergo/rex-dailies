use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::process::Stdio;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Serialize, Deserialize)]
pub struct Video {
    /// When each frame is shown, in seconds from the start of the file.
    pub times: Vec<f64>,
    pub width: u32,
    pub height: u32,
}

/// A place in the picture, as fractions of its width and height.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
}

/// Runs a program to its end. Returns what it wrote and logged, or the last line it complained with.
pub async fn run(program: &str, args: &[&str], input: Vec<u8>) -> Result<(Vec<u8>, String)> {
    // Homebrew's folder isn't in every PATH that a server is started with.
    let brewed = || ["/opt/homebrew/bin", "/usr/local/bin"].map(|place| Path::new(place).join(program)).into_iter().find(|file| file.is_file());
    let found = crate::queue::installed(program).or_else(brewed).unwrap_or_else(|| program.into());
    let mut child =
        Command::new(found).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).spawn().map_err(
            |error| match error.kind() {
                std::io::ErrorKind::NotFound => format!("{program} is missing on this Mac. It comes with ffmpeg: brew install ffmpeg"),
                _ => format!("{program}: {error}"),
            },
        )?;
    let mut stdin = child.stdin.take().expect("stdin is piped");
    // On the side, as a program that logs before it reads would wait for us, and we for it.
    tokio::spawn(async move { stdin.write_all(&input).await });
    let done = child.wait_with_output().await.map_err(|error| error.to_string())?;
    let log = String::from_utf8_lossy(&done.stderr).into_owned();
    if done.status.success() {
        return Ok((done.stdout, log));
    }
    Err(format!("{program}: {}", log.trim().lines().last().unwrap_or("it stopped")))
}

pub fn text(path: &Path) -> Result<&str> {
    path.to_str().ok_or_else(|| "The path is not plain text".into())
}

pub async fn probe(file: &Path) -> Result<Video> {
    let file = text(file)?;
    let show = "stream=width,height,time_base:stream_side_data=rotation:format=start_time:packet=pts,flags";
    let (out, _) = run("ffprobe", &["-v", "error", "-select_streams", "v:0", "-of", "json", "-show_entries", show, file], vec![]).await?;
    let found: Value = serde_json::from_slice(&out).map_err(|error| error.to_string())?;
    let video = &found["streams"][0];
    let base = video["time_base"].as_str().and_then(|base| base.split_once('/'));
    let Some((one, base)) = base.and_then(|(one, base)| Some((one.parse::<f64>().ok()?, base.parse::<f64>().ok()?))) else {
        return Err(format!("There is no video in {file}"));
    };
    let start: f64 = found["format"]["start_time"].as_str().and_then(|time| time.parse().ok()).unwrap_or(0.0);
    let mut times: Vec<f64> = found["packets"]
        .as_array()
        .into_iter()
        .flatten()
        // Packets flagged D are cut off by the file's edit list, so no player shows them.
        .filter(|packet| !packet["flags"].as_str().unwrap_or("").contains('D'))
        .filter_map(|packet| packet["pts"].as_f64())
        .map(|pts| ((pts * one / base - start) * 1e6).round() / 1e6)
        .collect();
    times.sort_by(f64::total_cmp);
    if times.is_empty() {
        return Err(format!("There are no frames in {file}"));
    }
    let size = |name: &str| video[name].as_u64().unwrap_or(0) as u32;
    let sides = video["side_data_list"].as_array().into_iter().flatten();
    let turned = sides.filter_map(|side| side["rotation"].as_i64()).any(|turn| turn.abs() % 180 == 90);
    let (width, height) = if turned { (size("height"), size("width")) } else { (size("width"), size("height")) };
    Ok(Video { times, width, height })
}

/// Makes a copy that any device plays and seeks quickly, and returns the frames, which are the same in both.
pub async fn light_copy(file: &Path, to: &Path) -> Result<Video> {
    let mut args: Vec<_> = "-v error -nostdin -y -i".split(' ').collect();
    args.push(text(file)?);
    let how = "-map 0:v:0 -map 0:a:0? -dn -sn -map_metadata -1 -fps_mode passthrough -enc_time_base:v demux -c:v libx264 -preset veryfast -crf 20 -g 30 \
        -c:a aac -b:a 160k -movflags +faststart -f mp4 -vf";
    args.extend(how.split_whitespace());
    args.extend(["scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p", text(to)?]);
    // Both read the whole draft, which takes a while from a network drive.
    let (video, made) = tokio::join!(probe(file), run("ffmpeg", &args, vec![]));
    let video = video?;
    made?;
    same_frames(&video.times, &probe(to).await?.times)?;
    Ok(video)
}

/// The page counts frames in the copy, so one frame more or less would put every note in the wrong place.
fn same_frames(draft: &[f64], copy: &[f64]) -> Result<()> {
    if copy.len() != draft.len() {
        return Err(format!("The copy to play doesn't match the draft: {} of {} frames", copy.len(), draft.len()));
    }
    match copy.iter().zip(draft).position(|(copy, draft)| (copy - draft).abs() > 0.002) {
        Some(frame) => Err(format!("The copy to play doesn't match the draft from frame {frame} on")),
        None => Ok(()),
    }
}

/// The corners of the box around a line.
pub fn bounds(line: &[Spot]) -> (Spot, Spot) {
    let fold = |pick: fn(f64, f64) -> f64, start: Spot| line.iter().fold(start, |far, spot| Spot { x: pick(far.x, spot.x), y: pick(far.y, spot.y) });
    (fold(f64::min, line[0]), fold(f64::max, line[0]))
}

/// A drawing to lay over a still, as raw RGBA, and where its left top corner goes.
struct Overlay {
    left: i64,
    top: i64,
    width: usize,
    height: usize,
    pixels: Vec<u8>,
}

/// Draws a line through points of the picture: light inside dark, to show on anything.
fn draw(line: &[Spot], video: &Video) -> Overlay {
    let thick = (f64::from(video.width.min(video.height)) * 0.003).max(1.0);
    let points: Vec<_> = line.iter().map(|spot| Spot { x: spot.x * f64::from(video.width), y: spot.y * f64::from(video.height) }).collect();
    let (low, high) = bounds(&points);
    let edge = thick * 2.0 + 2.0;
    let (left, top) = ((low.x - edge).floor(), (low.y - edge).floor());
    let (width, height) = ((high.x + edge - left).ceil() as usize, (high.y + edge - top).ceil() as usize);
    let mut pixels = vec![0; width * height * 4];
    for (radius, color) in [(thick * 1.8, [255, 255, 255, 217]), (thick, [255, 90, 31, 255])] {
        for ends in points.windows(2) {
            let (Spot { x, y }, Spot { x: to_x, y: to_y }) = (ends[0], ends[1]);
            let steps = (to_x - x).hypot(to_y - y).ceil().max(1.0);
            for step in 0..=steps as usize {
                let part = step as f64 / steps;
                let (x, y) = (x + (to_x - x) * part - left, y + (to_y - y) * part - top);
                for row in (y - radius) as usize..=(y + radius) as usize {
                    for column in (x - radius) as usize..=(x + radius) as usize {
                        if (column as f64 - x).hypot(row as f64 - y) <= radius {
                            let at = (row * width + column) * 4;
                            pixels[at..at + 4].copy_from_slice(&color);
                        }
                    }
                }
            }
        }
    }
    Overlay { left: left as i64, top: top as i64, width, height, pixels }
}

/// A ring around a spot, which leaves the spot itself free.
fn ring(spot: Spot, video: &Video) -> Vec<Spot> {
    let (width, height) = (f64::from(video.width), f64::from(video.height));
    let radius = (width.min(height) * 0.045).max(10.0);
    let turn = |step: i32| f64::from(step) * std::f64::consts::TAU / 48.0;
    (0..=48).map(|step| Spot { x: spot.x + turn(step).cos() * radius / width, y: spot.y + turn(step).sin() * radius / height }).collect()
}

/// Saves one frame, by its number, with a ring around a single spot, or a line through more.
pub async fn still(file: &Path, to: &Path, video: &Video, frame: usize, mark: &[Spot]) -> Result<()> {
    let line = match mark {
        [spot] => &ring(*spot, video),
        line => line,
    };
    let drawing = (!line.is_empty()).then(|| draw(line, video));
    let times = &video.times;
    if frame > 0 {
        // Between two frames, so that rounding can't land on the one before. The time then says which frame came out.
        let gap = (times[frame] - times[frame - 1]) / 2.0;
        let after = times.get(frame + 1).map_or(f64::INFINITY, |next| (next - times[frame]) / 2.0);
        let seek = format!("{:.6}", times[frame] - gap);
        if let Ok(at) = save_frame(file, to, &["-ss", &seek], "", drawing.as_ref()).await
            && (at - gap).abs() < gap.min(after)
        {
            return Ok(());
        }
    }
    // Some files, such as MPEG-TS, can't be seeked exactly. Counting from the start always works, but is slow.
    save_frame(file, to, &[], &format!("select=eq(n\\,{frame}),"), drawing.as_ref()).await.map(|_| ())
}

/// Sharp enough to find the spot. An agent pays for each pixel, and can cut the full frame from the draft itself.
const SMALL: &str = "scale=w='min(1024,iw)':h='min(1024,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";

/// Saves the first frame after the seek that the filter lets through, and returns its time.
async fn save_frame(file: &Path, to: &Path, seek: &[&str], choose: &str, drawing: Option<&Overlay>) -> Result<f64> {
    let size = drawing.map(|drawing| format!("{}x{}", drawing.width, drawing.height)).unwrap_or_default();
    let mut args = vec!["-hide_banner", "-nostats", "-y"];
    args.extend(seek);
    args.extend(["-i", text(file)?]);
    let (filter, input);
    match drawing {
        Some(Overlay { left, top, pixels, .. }) => {
            filter = format!("[0:v:0]{choose}showinfo[frame];[frame][1:v]overlay={left}:{top}:format=auto,{SMALL}");
            input = pixels.clone();
            args.extend(["-f", "rawvideo", "-pix_fmt", "rgba", "-s", &size, "-i", "-", "-filter_complex", &filter]);
        }
        None => {
            filter = format!("{choose}showinfo,{SMALL}");
            input = vec![];
            args.extend(["-map", "0:v:0", "-vf", &filter]);
        }
    }
    args.extend(["-frames:v", "1", "-q:v", "2", "-update", "1", "-f", "image2", text(to)?]);
    let (_, log) = run("ffmpeg", &args, input).await?;
    let time = log.split(" pts_time:").nth(1).and_then(|rest| rest.split_whitespace().next());
    time.and_then(|time| time.parse().ok()).ok_or_else(|| "ffmpeg didn't say which frame it saved".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Clips whose frames carry their own number as a barcode: 16 blocks along the top, the lowest bit first.
    async fn clip(folder: &Path, name: &str, rate: &str, filter: &str, more: &[&str]) -> PathBuf {
        let file = folder.join(name);
        let color = format!("color=s=320x180:r={rate}:d=4");
        let code = format!("{filter}geq=lum='if(lt(Y\\,H/8)\\,255*mod(floor(N/pow(2\\,floor(X*16/W)))\\,2)\\,90)':cb=128:cr=128");
        let mut args = vec![
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            &color,
            "-f",
            "lavfi",
            "-i",
            "sine=d=4",
            "-vf",
            &code,
            "-fps_mode",
            "passthrough",
            "-g",
            "250",
        ];
        args.extend(more);
        args.push(file.to_str().unwrap());
        run("ffmpeg", &args, vec![]).await.unwrap();
        file
    }

    async fn number_in(file: &Path) -> usize {
        let filter = "crop=iw:ih/16:0:0,scale=16:1:flags=area,format=gray";
        let (line, _) = run("ffmpeg", &["-v", "error", "-i", file.to_str().unwrap(), "-vf", filter, "-f", "rawvideo", "-"], vec![]).await.unwrap();
        line.iter().enumerate().map(|(bit, value)| usize::from(*value > 128) << bit).sum()
    }

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("rex-dailies-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    async fn check(name: &str, rate: &str, filter: &str, more: &[&str]) {
        let folder = folder(name);
        let file = clip(&folder, name, rate, filter, more).await;
        let (copy, to) = (folder.join("light.mp4"), folder.join("still.jpg"));
        let video = light_copy(&file, &copy).await.unwrap();
        for frame in [0, 1, 37, 52, 57, video.times.len() - 1] {
            for source in [&file, &copy] {
                still(source, &to, &video, frame, &[Spot { x: 0.5, y: 0.7 }]).await.unwrap();
                assert_eq!(number_in(&to).await, frame, "{source:?}");
            }
        }
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[tokio::test]
    async fn stills_of_even_frames() {
        check("30.mp4", "30", "", &[]).await;
        check("ntsc.mp4", "30000/1001", "", &[]).await;
        check("60.mp4", "60", "", &[]).await;
        check("film.mkv", "24000/1001", "", &[]).await;
    }

    #[tokio::test]
    async fn stills_of_uneven_frames() {
        check("uneven.mp4", "30", "select='not(eq(mod(n\\,7)\\,3)+between(mod(n\\,100)\\,50\\,58))',", &[]).await;
        let fine = ["-video_track_timescale", "90000", "-enc_time_base:v", "1/90000"];
        check("wobbly.mp4", "30", "settb=1/90000,setpts='PTS+1100*sin(N*1.7)',", &fine).await;
    }

    /// Seeking in MPEG-TS lands on a later frame without saying so.
    #[tokio::test]
    async fn stills_of_a_file_that_cannot_be_seeked() {
        check("late.ts", "25", "", &["-output_ts_offset", "7"]).await;
    }

    #[tokio::test]
    async fn a_turned_video_has_the_size_it_is_shown_at() {
        let folder = folder("turned");
        let file = clip(&folder, "a.mp4", "30", "", &[]).await;
        let turned = folder.join("turned.mp4");
        let args = ["-v", "error", "-y", "-display_rotation", "90", "-i", file.to_str().unwrap(), "-c", "copy", turned.to_str().unwrap()];
        run("ffmpeg", &args, vec![]).await.unwrap();
        let shown = probe(&turned).await.unwrap();
        assert_eq!((shown.width, shown.height), (180, 320));
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_copy_that_misses_or_moves_frames_is_refused() {
        let draft = [0.0, 0.1, 0.2];
        assert!(same_frames(&draft, &[0.0, 0.1, 0.201]).is_ok());
        assert!(same_frames(&draft, &[0.0, 0.1]).is_err());
        assert!(same_frames(&draft, &[0.0, 0.1, 0.21]).is_err());
    }

    #[test]
    fn a_line_is_drawn_where_it_was() {
        let video = Video { times: vec![], width: 1000, height: 500 };
        let at = |drawn: &Overlay, x: i64, y: i64| drawn.pixels[(((y - drawn.top) as usize) * drawn.width + (x - drawn.left) as usize) * 4 + 3];
        let around = draw(&ring(Spot { x: 0.5, y: 0.5 }, &video), &video);
        assert_eq!((at(&around, 500, 250), at(&around, 522, 250), at(&around, 500, 228)), (0, 255, 255));
        // Into the corner, where part of the line falls outside the picture.
        let corner = draw(&[Spot { x: 0.0, y: 0.0 }, Spot { x: 1.0, y: 1.0 }], &video);
        assert!(corner.left < 0 && corner.top < 0);
        assert_eq!((at(&corner, 0, 0), at(&corner, 500, 250), at(&corner, 500, 20)), (255, 255, 0));
    }
}
