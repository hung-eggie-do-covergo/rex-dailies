![rex-dailies: point at the frame, your agent gets the note](docs/banner.png)

# <img src="docs/logo.svg" width="36" alt=""> rex-dailies

**Point at the frame. Your agent gets the note.** Local-first, on your iPad or laptop, and in any Rex session.

Your coding agent has cut a video, and you want to say what is wrong with it. The draft opens on the device in front of you, through the
[Rex](https://www.superlogical.com/rex) app. You pause, tap the spot or draw around it, and type. Your agent gets your words with the exact
frame, the time, the place in the picture and a still, and makes the next draft.

## Good to know

**It only works with Rex, and it only works because of Rex.** Rex opens the draft on your other devices and carries it there from your Mac.

It is a prototype: one person has used it, on one Mac, a MacBook and an iPad. It isn't made by the people behind Rex.

**Only this Mac can reach the page, and your devices through Rex.** The link holds a secret that stays the same, so don't share it. Drafts and
notes stay on your Mac.

## Install

You need a Mac with Apple silicon, [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg`), and Rex on the Mac and on the device you want to watch
on. It was tried on macOS 27.

With the package, `rex-dailies-macos-arm64.tar.gz`, in your Downloads:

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

`~/.local/bin` has to be in your `PATH`. An agent that is already running may need a new session to see the skill.

In Rex on the device, turn on **Remote Control** in the settings. That lets the Mac open a page there.

**If a browser downloaded the package**, macOS blocks the program until you allow it once. Do this before an agent uses it, as its command
would only hang:

1. Run `rex-dailies --help`. macOS says it can't check the file. Click **Done**.
2. Open **System Settings > Privacy & Security**, scroll down to the message about rex-dailies, and click **Open Anyway**.
3. Run `rex-dailies --help` again, and allow it if macOS asks once more.

**Update:** unpack the new package in the same folder, with the same `cd` and `tar`. What runs changes over by itself within 15 seconds, also with
a draft open.

**Uninstall:** `rm ~/.local/bin/rex-dailies ~/.claude/skills/rex-dailies`, then delete `~/.local/share/rex-dailies`. Your notes and stills are in
`~/Library/Application Support/rex-dailies`: delete that too if you don't want to keep them.

## Use

Ask your agent to show you the draft. It runs this, and waits:

```sh
rex-dailies draft.mp4
```

- **Tap the picture** to pause. Tap again to mark a spot, or draw around an area, and write.
- **Note here** is for the whole moment. If something lasts a while, press **Until…** in the note, and again where it ends.
- **Send** tells the agent that you are done. Without notes the button says **Looks good**.
- **Take your time.** Notes save while you type, so you can close the page and come back.
- **In the next draft** you see your notes on the last one, so you can check what was dealt with.
- **Say a line again**, with rex-recorder installed: press **Record it** in a note, and hear your new line in the draft at once. Any music under
  that line goes silent there, as a draft has only one sound track.

## More

- [The guide](docs/guide.md): everything on the page, saying a line again, what is kept, and what to do when something is wrong
- [The reference](docs/reference.md): for agents, with every option and what they get back
- [How it works](docs/design.md): the design, and how a note finds the right frame
- [Build and test it](docs/testing.md)

## Better together

Three tools for you and your agents, all through Rex. Each works alone. Together they take turns, so that no page opens over what you are doing.

- [rex-browser](https://github.com/hung-eggie-do-covergo/rex-browser) is a browser you and your agents share. With it, a draft is a tab beside
  everything else.
- **rex-recorder** gets your voice whenever an agent needs it. With it, you say a line again right in the draft.
- **rex-dailies** shows you a draft video and brings back your notes.
