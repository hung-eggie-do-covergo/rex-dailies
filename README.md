![rex-dailies: point at the frame, your agent gets the note](docs/banner.png)

# rex-dailies

**Point at the frame. Your agent gets the note.** Local-first, open source, and in any Rex session.

Your coding agent has cut a video, and you want to say what is wrong with it. The draft opens on the device in front of you, through the
[Rex](https://www.superlogical.com/rex) app. You pause, tap the spot or draw around it, and type. Your agent gets your words with the exact
frame, the time, the place in the picture and a still, and makes the next draft.

<table>
<tr>
<th width="50%">You point, it gets the note</th>
<th width="50%">Say a line again, right in the draft</th>
</tr>
<tr>
<td><img src="docs/point.gif" alt="On an iPad, an agent in a Rex session says that the first cut is ready, and the film opens over the terminal. A person pauses where a coffee cup stands on a rock, taps the cup, types &quot;Who left a coffee cup in the Jurassic?&quot; and taps Send. Back in the terminal the agent has the words, the frame and the place, and says it takes the cup out."></td>
<td><img src="docs/say-again.gif" alt="A person writes the line &quot;Long before coffee was invented.&quot; in a note on the draft and taps Record it. The recorder opens in the note and says Speak. After Stop, the draft plays with the new line in place of the old one, and they tap Use this take."></td>
</tr>
<tr>
<td valign="top"><em>On a real iPad, with a made-up film. The taps and the agent's words are scripted, and the waiting is cut out.</em></td>
<td valign="top"><em>The real page with rex-recorder in it. The taps are scripted, and the voice is the Mac's.</em></td>
</tr>
</table>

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

Each of the three tools works alone. Together they take turns, so that no page opens over what you are doing.

**Present once, and keep the film.** You present a website while your agent drives it in rex-browser, and rex-recorder keeps your voice. Your agent
films it again to that voice, and the film opens here with everything it does and says beside it:

- **Tap a line** to go there, and write a note. Your agent is told which line it is about.
- **Record it** starts with that line, so you can say just that one again.
- **In the next film**, your notes go with their lines. If a line is gone, the note says so.

<img src="docs/lines.gif" width="720" alt="A film of a lamp shop's website in rex-dailies. Beside it is a list of what the film says and does. A person taps &quot;Clicking Approve&quot;, the film goes there, and they write &quot;Hold this a second longer&quot; under it and tap Send.">

<em>The real tools, sped up. The website is made up and the person is scripted.</em>

<table>
<tr>
<td width="50%"><a href="https://github.com/hung-eggie-do-covergo/rex-recorder"><img src="docs/better-with-rex-recorder.png" alt="Better with rex-recorder: a line was said again inside a note on the draft. It says Recorded, and the new line is chosen over the old one."></a></td>
<td width="50%"><a href="https://github.com/hung-eggie-do-covergo/rex-browser"><img src="docs/better-with-rex-browser.png" alt="Better with rex-browser: the draft of a film with a dinosaur is a tab in the browser's page, with a note about a coffee cup."></a></td>
</tr>
<tr>
<td valign="top"><a href="https://github.com/hung-eggie-do-covergo/rex-recorder">rex-recorder</a> gets your voice whenever an agent needs it.</td>
<td valign="top"><a href="https://github.com/hung-eggie-do-covergo/rex-browser">rex-browser</a> is a browser you and your agents share.</td>
</tr>
</table>

## License

[Apache-2.0](LICENSE). The download also has the licenses of the software inside it, in `LICENSE-crates`. Not affiliated with Superlogical or
Anthropic.
