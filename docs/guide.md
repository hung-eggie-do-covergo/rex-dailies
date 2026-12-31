# rex-dailies guide

[The page](#the-page) · [Say a line again](#say-a-line-again) · [The next draft](#the-next-draft) · [When it opens](#when-it-opens) ·
[What is kept](#what-is-kept) · [Safety](#safety) · [What doesn't work](#what-doesnt-work) · [When something is wrong](#when-something-is-wrong)

[Install](install.md) comes first. [The reference](reference.md) has every option, and [how it works](design.md) explains the design.

## The page

- **Tap the picture** to pause it, and again to mark a spot. **Draw** around something to mark an area, also while it plays.
- **Note here** starts a note about the whole moment, without a mark.
- **The timeline** shows where your notes are. Drag along it to look for a moment. The two arrows beside Play go one frame.
- **The volume** is beside the time, and stays for the next draft. Where the browser doesn't let a page change it, there is no slider: use the device's own buttons.
- **For something that lasts a while**, start the note where it begins and press **Until…**: it plays on. Press **Until here** where it ends, or drag
  there first. The button then shows the end: press it to change that, or **×** to take it away.
- **Tap a note** to go to its frame and change it. **Remove** deletes it.
- **Send** tells the agent that you are done, and ends the review.

In a film of a demo you also see what it does and says, between your notes. Tap a line to go there. If the film plays, it plays on from there. The lines are
on the timeline too, as thin bars, and the one you are at is lit.

With a keyboard:

| Key | |
| --- | --- |
| Space | Plays and pauses |
| ← → | One frame. With Shift, one second |
| O | In a note with a new line: switches between the old and the new one |
| Esc | Closes the note |

## Say a line again

This needs rex-recorder on the Mac. Write in a note what you want to say, and press **Record it**. The recorder opens inside the note.

In a film of a demo the line is there already: press **Record it** in a new note, and say it. To say something else, change the words in the recorder. In a note
that lasts over several lines, you say them in one go.

- After each take the draft plays from two seconds before the line, with your new take in place of the old one.
- **Old** and **New** switch between the two while it plays. The agent gets the new one either way.
- **The strip** shows how loud the draft is around the line, and the part that your take goes over. Drag its ends if that is wrong.
- **Any music under the line goes silent too**, as a draft has only one sound track. That is only so in this preview: the draft itself isn't changed.
- If you press Send before you are done in the recorder, your note goes without the recording. The button says so.

## The next draft

Your notes on the last draft are shown in grey at their old times, with a small picture if there is one. If the new cut moved things, they are a little off. Only new
notes go to the agent, so write again what is still wrong.

In a film of a demo they aren't off: each note goes with its line. If that line is gone, the note says so.

## When it opens

- It opens on the device that connected to Rex last, unless the agent names one. If none is connected, it waits for one.
- It never opens over another draft you are busy with, or over the other tools. It opens after a minute in which you touched nothing, and
  meanwhile the page shows what else waits.
- If the agent runs in a Rex terminal, its tab there is marked as waiting for you.

## What is kept

Everything is in `~/Library/Application Support/rex-dailies` on the Mac. The copy you watch is deleted when you press Send, or after a week. Your
notes, the stills and what was found out about the draft stay until you delete them. The draft itself is never changed.

A change that the Mac doesn't have yet is kept on your device. If the connection drops, write on: it is sent once the Mac answers again.

## Safety

- **It listens on this Mac only.** Your device reaches it through Rex.
- **The link holds a secret**, which stays the same so that an open page survives a restart. Whoever has the link and can reach the port can see your drafts and
  write notes, so don't share it.
- **Nothing goes to a service.**

This guards against mistakes, not against a malicious program: anything running as you on the Mac can get around it.

## What doesn't work

- It is only for videos, not for pictures or sound alone.
- You watch a copy of at most 1920 pixels, so very fine detail of a 4K draft isn't there. The stills come from the draft itself.
- Making the copy takes about 10 seconds for each minute of video, before the page opens.

## When something is wrong

| It says | Try |
| --- | --- |
| `No device is connected to Rex` | Open Rex on the device. It then opens by itself. |
| `iPad is not connected to Rex` | `rex client ls` on the Mac shows the names of what is connected. |
| `Rex couldn't open it on iPad` | Turn on **Remote Control** in Rex on the device, and have Rex on screen. |
| `No page has loaded on their device yet` | Open the link it prints from a Rex terminal on the device. |
| `ffprobe is missing on this Mac` | `brew install ffmpeg` |
| `The Mac doesn't answer right now`, on the page | Go on: your notes are kept on the device. Check that the Mac is awake and Rex is connected. |
| `The copy to play doesn't match the draft` | Its frames would be counted wrong, so it isn't shown. Have the agent render it again. |
| Nothing at all, and the command hangs | macOS may be blocking it. See [By hand](install.md#by-hand). |
