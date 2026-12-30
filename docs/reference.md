# rex-dailies reference

For agents, and for who wants to know exactly. [The guide](guide.md) is for the person who watches.

[The command](#the-command) · [For agents](#for-agents) · [The answer](#the-answer) · [Exit codes](#exit-codes) · [For other tools](#for-other-tools) ·
[Environment](#environment) · [Files](#files)

## The command

```sh
rex-dailies DRAFT [--after EARLIER] [--on DEVICE] [--no-open] [--again]
```

| Option | |
| --- | --- |
| `--after EARLIER` | Also show them their notes on this earlier draft. Not needed if DRAFT has the same path as before |
| `--on DEVICE` | Part of a name from `rex client ls`. Without it, the device that connected last |
| `--no-open` | Only print the link, for a person to open from a Rex terminal, or for a test on this Mac |
| `--again` | Ask again about a draft they already finished. Their notes are still there |

`rex-dailies --help` prints the options, and `rex-dailies --version` the version.

## For agents

1. **Run it in the background.** It ends when the person is done, which can take hours. Before it opens, it makes a copy to play: about 10 seconds
   for each minute of video. It says "Their page is open" on stderr once the page has really loaded on their device. With no device
   connected, it waits for one.
2. **Open the `still`** of a note with a spot or an area, or when the words aren't enough. "This" and "here" in a note mean what is ringed or drawn
   around, or without that the whole moment.
3. **Show the next draft with their earlier notes**, so that they can see what was dealt with. If you rendered over the same file, that
   happens by itself. If it has a new name, say which one came before:

   ```sh
   rex-dailies draft-17.mp4 --after draft-16.mp4
   ```

   Their old notes are shown at their old times. If your cut moved things, say so in your own chat with them: the page has no place for it.
4. **If it was cut off, run the same command again.** Their page keeps working meanwhile and no note is lost. If they were done in the
   meantime, the notes are printed at once.

## The answer

JSON on stdout, and everything else on stderr. It comes as a single line, as an agent pays for each character. Here it is broken up to be read:

```json
{"draft":"/videos/draft.mp4","size":[1920,1080],"stills":"/…/reviews/37d7bbe1cad0","notes":[
{"text":"Too long without anything moving","time":133.333,"frame":4000,"until":{"time":146.667,"frame":4400},"still":"n1.jpg"},
{"text":"Wrong logo","time":303.333,"frame":9100,"x":1343,"y":646,"still":"n2.jpg"}]}
```

| | |
| --- | --- |
| `size` | Width and height of the draft. `x`, `y` and `area` count in its pixels |
| `stills` | The folder that each `still` is in |
| `time` | Seconds from the start of the draft |
| `frame` | The first frame is 0, as in ffmpeg's `select=eq(n\,9100)` |
| `until` | Only when the note is about a stretch: the last frame they marked. They mark by hand, so your cut may be a little before or after |
| `x`, `y` | Only when they tapped a spot |
| `area` | Only when they drew around something: the box around it, as left, top, width, height |
| `still` | That frame, at most 1024 pixels wide or high, with the ring or their drawing on it. Missing if it couldn't be made |
| `take` | Only when they said a line again: what rex-recorder answered for it. `file` is the sound, and `speech` where its words are in the file |
| `replaces` | Only with a `take`: the seconds of the draft it goes over, as `from` and `to` |

An empty `notes` means they looked and it is good. Only notes on this draft are in it: what is still wrong from an earlier one, they write again.

## Exit codes

| | |
| --- | --- |
| 0 | They are done |
| 1 | It didn't work, and stderr says why |
| 2 | Wrong use |

## For other tools

| Command | |
| --- | --- |
| `rex-dailies link` | Prints the address of the server, which starts if it doesn't run. It has the secret in it |
| `rex-dailies show-waiting ID [--on DEVICE]` | Opens a draft that waits, at once |

[How it works](design.md#with-rex-recorder-and-rex-browser) says how the three tools use them.

## Environment

| | |
| --- | --- |
| `REX_DAILIES_HOME` | Another folder for everything it keeps |
| `REX_WAITING_HOME` | Another folder for the queue that the three tools share |

## Files

In `~/Library/Application Support/rex-dailies`:

| | |
| --- | --- |
| `server.json` | The port and the secret |
| `reviews/ID/review.json` | A draft's notes. A new render at the same path is another draft, with another ID |
| `reviews/ID/*.jpg` | The stills |
| `reviews/ID/light.mp4` | The copy to play, until the review is done |

The queue is in `~/Library/Application Support/rex-waiting`.
