# Install rex-dailies

You need a Mac with Apple silicon, [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg`), and [Rex](https://www.superlogical.com/rex) on that Mac
and on the device you want to watch on, such as an iPad. Only macOS 27 has been tried.

[From the terminal](#from-the-terminal) · [By hand](#by-hand) · [From the source](#from-the-source) · [Set up Rex](#set-up-rex) ·
[Set up your agent](#set-up-your-agent) · [Check that it works](#check-that-it-works) · [Update](#update) · [Uninstall](#uninstall)

## From the terminal

Go to the folder where you want to keep it, then:

```sh
mkdir rex-dailies && cd rex-dailies
curl -L https://github.com/hung-eggie-do-covergo/rex-dailies/releases/latest/download/rex-dailies-macos-arm64.tar.gz | tar xz
```

## By hand

macOS blocks a program that a browser downloaded until you allow it once. Do this before an agent uses it, as its command would only hang.

1. [Download rex-dailies](https://github.com/hung-eggie-do-covergo/rex-dailies/releases/latest/download/rex-dailies-macos-arm64.tar.gz)
   and double-click the file to unpack it.
2. In a terminal, go to the unpacked folder and run `./rex-dailies --help`. macOS says it can't check the file. Click **Done**.
3. Open **System Settings > Privacy & Security**, scroll down to the message about rex-dailies, and click **Open Anyway**.
4. Run `./rex-dailies --help` again, and allow it if macOS asks once more.

## From the source

This needs [Rust](https://rustup.rs). It puts the same package in `dist`, to unpack where you want to keep it:

```sh
git clone https://github.com/hung-eggie-do-covergo/rex-dailies
cd rex-dailies
./package.sh
```

## Set up Rex

On each device that should show drafts, turn on **Remote Control** in Rex's settings. That lets the Mac open a page there.
`rex client ls` on the Mac lists the devices that are connected.

## Set up your agent

In the folder with the program, put the command on your path and add the skill, here for Claude Code:

```sh
mkdir -p ~/.local/bin ~/.claude/skills
ln -s "$PWD/rex-dailies" ~/.local/bin/
ln -s "$PWD/skill/rex-dailies" ~/.claude/skills/
```

`~/.local/bin` has to be in your `PATH`. An agent that is already running may need a new session to see the skill. For another
agent, link the skill into the folder it reads skills from. Only Claude Code has been tried.

## Check that it works

With any video:

```sh
rex-dailies video.mp4     # opens it on your device, and ends when you press the button at the top
```

If it doesn't, see [When something is wrong](guide.md#when-something-is-wrong).

## Update

In the rex-dailies folder, run the `curl` line again. What runs changes over by itself within 15 seconds, also with a draft open. The links
keep working.

## Uninstall

```sh
rm ~/.local/bin/rex-dailies ~/.claude/skills/rex-dailies
```

Then delete the rex-dailies folder. Your notes and stills are in `~/Library/Application Support/rex-dailies`: delete that too if you don't want to
keep them.
