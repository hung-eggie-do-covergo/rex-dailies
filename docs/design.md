# How rex-dailies works

```
 agent ── rex-dailies ──────┐
                           ├── server ── light copy, notes, stills
 you ── page ── Rex ───────┘
```

1. The command starts a small server on `localhost`, if none runs, and asks it to show the draft.
2. The server makes a light copy: at most 1920 pixels, H.264, a keyframe every 30 frames.
3. The command has Rex open the page on the device (`client.url.open`). Rex forwards the port.
4. The page saves each note while it is typed. **Send** ends every command that waits for that draft.

It is one Rust binary with the page inside, and uses ffmpeg. The command and the server are the same program. Node is only for the browser tests.

## The right frame

- **The page asks the browser which frame it shows** (`requestVideoFrameCallback`). `currentTime` only says which one was asked for.
- **The copy must have the same frames at the same times** as the draft, within 2 ms, or the command stops with an error. So frame 9100 on the page is frame 9100 in the draft, also with uneven frame rates.
- **Stills come from the draft**, and ffmpeg's time for the frame is checked. MPEG-TS files can't be seeked exactly, so there it counts from the start.
- If the draft was overwritten during the review, stills come from the copy.

## Nothing is lost

Each change is kept in the browser until the server has written it to disk. The server outlives the agent's command, and has the same port and secret
each time. So the page can close, the connection drop, or the agent or the server die: what was typed is there when the page opens again.

Everything is in `~/Library/Application Support/rex-dailies`, or `$REX_DAILIES_HOME`. The copy to play goes when the review is done, or after a week. Notes and stills stay.
The server quits after 10 minutes in which nobody waited or looked.

## Steps

With `--steps`, the page and `src/steps.rs` both count a step from the frame that is on screen when it begins, so that a jump to a line and a note there agree.

The steps of two drafts are matched as a diff does it, by the longest run in the same order. So of a line that comes twice, each note finds its own. What moved
elsewhere is matched after that. Inside a line a note keeps its share of it, as a new take is longer or shorter, and after the line its distance.
Both ends of a stretch move by themselves.

Under the film, the list only gets the room that the film leaves, and three rows at least. While a line is recorded, it is away.

## Two drafts at once

A draft never opens over another one that is in use. That page links to it, and offers it at the end. It opens by itself a minute after the first was last touched.

## Security

As with rex-browser: the port is on loopback only, and every request needs the secret in the link and a `localhost` host name. It doesn't protect against a
program that runs as you on the Mac.

## Why not in a Rex pane

Tried on 2026-12-29 with Rex 1.0.1, in a separate server without a screen:

- Rex took 1280 × 720 frames through Kitty graphics (shared memory) at over 500 a second, and offers mouse positions in pixels (mode 1016). So a picture with a click would work.
- **A terminal has no sound**, and `rex speaker` isn't in the installed version. A draft can't be judged without its sound.
- Full frame rate is promised for macOS only, and each frame travels as a compressed picture, not as video, which is much more data.

So it is a page. It has been used on a real iPad and a MacBook since 2026-12-30.

## With rex-recorder and rex-browser

- **One queue.** Each tool keeps a small file for each of its requests in `~/Library/Application Support/rex-waiting` (`$REX_WAITING_HOME` in tests) and reads those of the others. A page opens by itself only when they have been busy nowhere for a minute, and the oldest request goes first. `src/queue.rs` has the rules.
- `rex-dailies show-waiting ID [--on DEVICE]` is for the other tools: it opens a draft that waits at once.
- **A line said again for a note** is recorded in the note itself. The server runs `rex-recorder ask --inside`, and the page shows the recorder's own page in a frame. Rex brings only one port to the device, so this server passes the frame's calls on, and only the ones in `is_open`. The two pages talk with `postMessage`, and check the origin and the window. Every take is kept: the request's name is saved, and after a restart the server goes on with `rex-recorder wait`. Send says so while a line isn't finished.
- **Heard in place.** `src/sound.rs` finds the old line: the part between pauses that is nearest to the take in length. The page mutes the draft there and plays the take over it with Web Audio, placed by the time at which a frame is shown and a sound is heard. It corrects itself when it is more than 25 ms off. `test/sync.mjs` records what the page plays and measures it. Any music under the line is muted too, as the draft has only one sound track.
- The agent gets the recorder's answer unchanged as `take`, and `replaces`: the seconds of the draft that it goes over.
- **The look** is rex-recorder's, with its values copied.
- **A tab in rex-browser's page.** Where a page is opened, the server first runs `rex-browser-do show-tab rex-dailies ID`. If that isn't there or fails, the draft gets a page of its own. With `?tab` the page leaves out what else waits, and tells the page around it `ready`, `recording` and `done`. rex-browser says `front` at every switch, and behind another tab nothing plays. rex-browser finds this server with `rex-dailies link`.
- **Room.** Under the picture, the notes get what they need up to a limit, and the picture the rest. Beside it, they only grow into what the picture can't use. The panel scrolls only when there is more than fits, as an iPad drags any scroller about. The recorder is told how tall its frame can be (`room`), and takes a smaller form for that.
- **The iPad's sound.** It refuses the microphone while a page asks for `playback`. So this page asks for that only when something starts to play, and never while the recorder starts or records. The recorder sets the type then, in both pages.
