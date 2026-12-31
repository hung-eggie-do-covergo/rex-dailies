# Build and test rex-dailies

## Build it

This needs [Rust](https://rustup.rs). `./package.sh` makes the package in `dist`. [Install](install.md#from-the-source) says how to go on.

## Test it

These also need Node, Google Chrome and ffmpeg. They use homes of their own and a pretend `rex`, so nothing opens on a real device. Chrome runs without a window or sound.

```sh
cargo test                       # the logic, and every kind of frame rate
cargo build --release && node --test test/flow.test.mjs   # the whole way
node test/sync.mjs               # whether a take plays where it belongs, measured
./package.sh && node test/package.mjs   # the lines under Install, in an empty home and from a server here, then an update with a draft open
```

With the other tools, whose code is expected in `../rex-recorder` and `../rex-browser`:

```sh
node test/with-recorder.mjs      # a line said again, with the real rex-recorder
node test/with-browser.mjs       # a draft as a tab in the page of the real rex-browser
node test/with-steps.mjs         # a spoken line of a film said again, and two of them in one take
node test/sizes.mjs              # how the picture and the notes share the window, from a phone to a big screen, and finger drags
```

Finger drags in WebKit need Xcode, and the folders of the other two. They run on a simulated iPad with a made-up microphone (WORK is an empty folder):

```sh
SIM=$(xcrun simctl create test com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro) && xcrun simctl boot $SIM
xcodebuild build-for-testing -quiet -project test/webkit/Drag.xcodeproj -scheme Drag -destination 'generic/platform=iOS Simulator' -derivedDataPath WORK/dd
node test/ipad.mjs ../rex-browser $SIM WORK; xcrun simctl delete $SIM
```

## The pictures

They are made from the real page and a made-up film, `docs/banner/scene.svg`:

```sh
node docs/banner/page.mjs WORK && node docs/banner/banner.mjs docs/logo.svg rex-dailies "Point at the frame." "Your agent gets the note." "Draft videos, on your iPad or laptop." WORK/page.png docs/banner.png
node docs/banner/clips.mjs point WORK/point.gif       # in Chrome
node docs/banner/clips.mjs say WORK/say-again.gif     # also the draft with the recorder, for a badge
node docs/banner/clips.mjs film WORK/film.mp4 && node docs/banner/tab.mjs ../rex-browser WORK/film.mp4 WORK/tab.png     # a draft in rex-browser, for a badge
```

`docs/point.gif` was filmed on a real iPad, and the waiting was cut out. The first command for a clip makes the same scene in Chrome.
