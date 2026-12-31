---
name: rex-dailies
description: Show a draft video to the user on their iPad or laptop and get notes with exact frame and spot. Use when a video, cut or render is ready to look at, or for "show me the draft" or "let me see it". Only for videos: not for code, a diff or a pull request, and not for images or text.
---

Run in the background; it ends when they press Send, maybe hours later:

    rex-dailies draft.mp4 [--after previous.mp4] [--steps steps.json] [--on iPad]

`--after` shows their notes on the previous draft beside it; not needed for the same path.
`--steps` is for a film of a demo: `[{"at":2.9,"end":5.1,"text":"“It is wrong.”","line":"It is wrong."}]`, in seconds, `line` only for spoken words. The user jumps by them, and each note has the `step` it is about.

It prints JSON. Each note has `text`, `time` (seconds), `frame` (from 0), and maybe `until` (end of a stretch), `x`, `y` (a spot) or `area` (left, top, width, height), in pixels of the draft (`size`). No notes: it is good.

- `still` is a small picture in the folder `stills`, with their mark drawn on it. Open it if there is a mark, or the words aren't enough.
- Need detail? `ffmpeg -i draft.mp4 -vf "select=eq(n\,FRAME)" -frames:v 1 full.png`
- Cut off? Run the same command again; no note is lost.
- Old notes follow their line if both drafts have `--steps`. Else they keep their old times: if your cut moved things, tell the user in chat.
- stderr says "Their page is open" once it has loaded on their device. Don't tell the user it is open before that.
- Can't open? Give the user the link from stderr and run it again with `--no-open`.
- A note can have a `take`: the user said that line again for you. `file` is the sound, `speech` where its words are in the file, and `replaces` the seconds of the draft it goes over. With `lines`, it goes over all of those.
