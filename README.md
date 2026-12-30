![rex-dailies: point at the frame, your agent gets the note](docs/banner.png)

# rex-dailies

Show a draft video to a person on the device they are holding, and get back what is wrong, with the exact frame and spot.

```sh
rex-dailies draft.mp4
```

It opens the draft on their iPad or laptop through [Rex](https://www.superlogical.com/rex), and waits. They play it, pause, tap a spot or draw around it, type, and press **Send**. The command then ends with their notes:

```json
{"draft":"/videos/draft.mp4","size":[1920,1080],"stills":"/…/reviews/37d7bbe1cad0","notes":[
{"text":"Too long without anything moving","time":133.333,"frame":4000,"until":{"time":146.667,"frame":4400},"still":"n1.jpg"},
{"text":"Wrong logo","time":303.333,"frame":9100,"x":1343,"y":646,"still":"n2.jpg"}]}
```

With `rex-recorder` installed, they can also say a line again inside a note, and hear it in the draft at once. That note has `take`, as `rex-recorder` answers it, and `replaces`: the seconds of the draft it goes over.

It is one line without spaces, as an agent pays for each character.

| | |
| --- | --- |
| `size` | Width and height of the draft. `x`, `y` and `area` count in its pixels |
| `time` | Seconds from the start of the draft |
| `frame` | The first frame is 0, as in ffmpeg's `select=eq(n\,9100)` |
| `until` | Only when the note is about a stretch: the last frame they marked. They mark by hand, so your cut may be a little before or after |
| `x`, `y` | Only when they tapped a spot |
| `area` | Only when they drew around something: the box around it, as left, top, width, height |
| `still` | A file in the folder `stills`: that frame, at most 1024 pixels wide or high, with the ring or their drawing on it. Missing if it couldn't be made |

An empty `notes` means they looked and it is good. Only notes on this draft are in it: what is still wrong from an earlier one, they write again.

## For agents

1. **Run it in the background.** It ends when the person is done, which can take hours. Before it opens, it makes a copy to play: about 10 seconds for each minute of video. It says "Their page is open" on stderr once the page has really loaded on their device. With no device connected, it waits for one.
2. **Open the `still`** of a note with a spot or an area, or when the words aren't enough. "This" and "here" in a note mean what is ringed or drawn around, or without that the whole moment.
3. **Show the next draft with their earlier notes**, so that they can see what was dealt with. If you rendered over the same file, that happens by itself. If it has a new name, say which one came before:

   ```sh
   rex-dailies draft-17.mp4 --after draft-16.mp4
   ```

   Their old notes are shown at their old times. If your cut moved things, say so in your own chat with them: the page has no place for it.
4. **If it was cut off, run the same command again.** Their page keeps working meanwhile and no note is lost. If they were done in the meantime, the notes are printed at once.

Results go to stdout, everything else to stderr. Exit code 0: they are done. 1: it didn't work, and stderr says why. 2: wrong use.

| Option | |
| --- | --- |
| `--on DEVICE` | Part of a name from `rex client ls`. Without it, the device that connected last |
| `--no-open` | Only print the link, for a person to open from a Rex terminal, or for a test on this Mac |
| `--again` | Ask again about a draft they already finished. Their notes are still there |

## For the person

- Tap the picture to pause. Tap it again to mark a spot, or draw around an area, and write.
- **Note here** is for a note about the whole moment.
- For a stretch, start a note where it begins and press **Until…**: it plays on. Press **Until here** where it ends, or drag there first. The button then shows the end: press it to change that, or × to take it away.
- With a keyboard: space plays, the arrows go one frame, with Shift one second.
- Notes save while you type. **Send** only tells the agent that you are done.

## Install

You need a Mac with Apple silicon, [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg`), and [Rex](https://www.superlogical.com/rex) on the Mac and on the device, with **Remote Control** on in its settings there. It was tried on macOS 27.

With the package `rex-dailies-macos-arm64.tar.gz` in Downloads:

```sh
mkdir -p ~/.local/share/rex-dailies && cd ~/.local/share/rex-dailies
tar xzf ~/Downloads/rex-dailies-macos-arm64.tar.gz
```

Then let your agent use it, here Claude Code:

```sh
mkdir -p ~/.local/bin ~/.claude/skills
ln -s "$PWD/rex-dailies" ~/.local/bin/
ln -s "$PWD/skill/rex-dailies" ~/.claude/skills/
```

If your browser downloaded the package, macOS blocks the program until you allow it once: run `rex-dailies --help` and click **Done**, then open **System Settings > Privacy & Security**, scroll down to the message about rex-dailies, click **Open Anyway**, and run it again. Do that before an agent uses it, as its command would only wait.

`~/.local/bin` has to be in your `PATH`. An agent that is already running may need a new session to see the skill.

- **Update:** unpack the new package in the same folder. What runs changes over by itself within 15 seconds, also with a draft open.
- **Uninstall:** `rm ~/.local/bin/rex-dailies ~/.claude/skills/rex-dailies`, then delete `~/.local/share/rex-dailies`.
- Notes and stills are kept in `~/Library/Application Support/rex-dailies`. Delete it to forget everything.

### Build it yourself

This needs [Rust](https://rustup.rs). `./package.sh` makes the package in `dist`; then go on as above.

## How it works

[docs/design.md](docs/design.md)

```sh
cargo test                       # the logic, and every kind of frame rate
cargo build --release && node --test test/flow.test.mjs   # the whole way, in a real Chrome without a window or sound
node test/sync.mjs               # whether a take plays where it belongs, measured
node test/with-browser.mjs       # a draft as a tab in the page of the real rex-browser
node test/sizes.mjs              # how the picture and the notes share the window, from a phone to a big screen, and finger drags
./package.sh && node test/package.mjs   # the lines under Install, word for word, in an empty home, then an update with a draft open
node test/with-recorder.mjs      # with the real rex-recorder, whose code is expected in ../rex-recorder
```

Finger drags in WebKit, on a simulated iPad with a made-up microphone (WORK is an empty folder):

```sh
SIM=$(xcrun simctl create test com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro) && xcrun simctl boot $SIM
xcodebuild build-for-testing -quiet -project test/webkit/Drag.xcodeproj -scheme Drag -destination 'generic/platform=iOS Simulator' -derivedDataPath WORK/dd
node test/ipad.mjs ../rex-browser $SIM WORK; xcrun simctl delete $SIM
```

The banner, from the real page and a made-up film (`docs/banner/scene.svg`):

```sh
node docs/banner/page.mjs WORK && node docs/banner/banner.mjs docs/logo.svg rex-dailies "Point at the frame." "Your agent gets the note." "Draft videos, on your iPad or laptop." WORK/page.png docs/banner.png
```
