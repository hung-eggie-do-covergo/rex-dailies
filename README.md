![rex-dailies: point at the frame, your agent gets the note](docs/banner.png)

# <img src="docs/logo.svg" width="36" alt=""> rex-dailies

**Point at the frame. Your agent gets the note.** Local-first, open source, and in any Rex session.

Your coding agent has cut a video, and you want to say what is wrong with it. The draft opens on the device in front of you, through the
[Rex](https://www.superlogical.com/rex) app. You pause, tap the spot or draw around it, and type. Your agent gets your words with the exact
frame, the time, the place in the picture and a still, and makes the next draft.

## Good to know

**It only works with Rex, and it only works because of Rex.** Rex opens the draft on your other devices and carries it there from your Mac.

It isn't made by the people behind Rex, and the dinosaur in the logo is based on theirs.

**Only this Mac can reach the page, and your devices through Rex.** The link holds a secret that stays the same, so don't share it. Drafts and
notes stay on your Mac.

## Install

You need a Mac with Apple silicon, [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg`), and Rex on the Mac and on the device you want to watch
on. Only macOS 27 has been tried.

```sh
mkdir rex-dailies && cd rex-dailies
curl -L https://github.com/hung-eggie-do-covergo/rex-dailies/releases/latest/download/rex-dailies-macos-arm64.tar.gz | tar xz
```

Then let your agent use it, here Claude Code:

```sh
mkdir -p ~/.local/bin ~/.claude/skills
ln -s "$PWD/rex-dailies" ~/.local/bin/
ln -s "$PWD/skill/rex-dailies" ~/.claude/skills/
```

In Rex on the device, turn on **Remote Control** in the settings. That lets the Mac open a page there.

[More on installing](docs/install.md): downloading it by hand, building it, updating and uninstalling.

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
- [rex-recorder](https://github.com/hung-eggie-do-covergo/rex-recorder) gets your voice whenever an agent needs it. With it, you say a line again right in the draft.
- **rex-dailies** shows you a draft video and brings back your notes.

## License

[Apache-2.0](LICENSE). The download also has the licenses of the software inside it, in `LICENSE-crates`. Not affiliated with Superlogical or
Anthropic.
