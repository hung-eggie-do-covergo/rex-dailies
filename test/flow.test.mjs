// The whole way: the agent's command, the page in a real Chrome, and back.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, test } from 'node:test'
import { chrome, until, wait } from './browser.mjs'
import { clip, numberIn } from './clips.mjs'

const { REX_BLOCK, ...env } = process.env

/** A test with a folder, a server and agents of its own, so that they can run side by side. */
const alone = (name, run) => test(name, { timeout: 60_000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'rex-dailies-flow-')), home = join(folder, 'home'), children = []
  const address = () => JSON.parse(readFileSync(join(home, 'server.json'), 'utf8'))
  const stopServer = () => {
    const found = spawnSync('lsof', ['-ti', `tcp:${address().port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim()
    if (found) process.kill(Number(found))
  }
  // A Chrome each: only the tab in front plays.
  const browser = await chrome()
  t.after(async () => { await browser.quit(); for (const child of children) child.kill('SIGKILL'); stopServer(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }) })
  const start = (more, args) => {
    const child = spawn(more.PROGRAM ?? new URL('../target/release/rex-dailies', import.meta.url).pathname, args, { env: { ...env, ...more, REX_DAILIES_HOME: home, REX_WAITING_HOME: join(folder, 'waiting') }, cwd: folder })
    children.push(child)
    const asked = { child, out: '', log: '' }
    child.stdout.on('data', data => { asked.out += data })
    child.stderr.on('data', data => { asked.log += data })
    asked.ended = new Promise(resolve => child.on('close', code => resolve(code)))
    asked.link = () => until('the link', () => /http:\S+/.exec(asked.log)?.[0], 25_000)
    return asked
  }
  const ask = Object.assign((...args) => start({}, args), { with: (more, ...args) => start(more, args) })
  const open = async link => {
    const page = await browser.open(link)
    await until('the video', () => page.js('typeof info === "object" && video.readyState >= 3'))
    return page
  }
  await run({ folder, address, stopServer, ask, open, browser })
})
/** A pretend rex with these devices, and what it was asked. It can't open anything on `broken`. */
function pretend(folder, broken = 'none', tabs = false) {
  const said = join(folder, 'said.txt'), client = (label, id, at, connection_state = 'connected') => ({ client_id: `client:${id}`, info: { label }, connected_at: at, connection_state })
  const clients = [client('iPad', 'aaa', '2026-01-02'), client('Sam’s MacBook Air', 'bbb', '2026-01-01'), client('Old iPad', 'ddd', '2026-01-01'), client('Gone', 'ccc', '2026-01-03', 'lost')]
  mkdirSync(join(folder, 'bin'), { recursive: true })
  const devices = join(folder, 'devices.json'), connect = clients => writeFileSync(devices, JSON.stringify({ clients }))
  writeFileSync(said, ''); connect(clients)
  writeFileSync(join(folder, 'bin/rex'), `#!/bin/sh\necho "$@" >> '${said}'\n[ "$1" = client ] && cat '${devices}'\n[ "$2" != client:${broken} ]\n`, { mode: 0o755 })
  writeFileSync(join(folder, 'bin/rex-browser-do'), `#!/bin/sh\necho "tab $@" >> '${said}'\necho 'Opened on iPad'\nexit ${tabs ? 0 : 1}\n`, { mode: 0o755 })
  return { env: { PATH: `${join(folder, 'bin')}:${process.env.PATH}` }, said: () => readFileSync(said, 'utf8'), clients, connect }
}
const saved = page => until('saving', () => page.js('Object.keys(outbox).length === 0 && !flushing'))
/** The number of the frame that is really on the screen, read from a screenshot. */
async function onScreen(page, folder) {
  const file = join(folder, 'screen.png'), [x, y, w, h] = await page.js('(() => { const r = video.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => v * 2) })()')
  await page.shot(file)
  return numberIn(file, `${Math.round(w)}:${Math.round(h / 16)}:${Math.round(x)}:${Math.round(y + h / 40)}`)
}
async function note(page, x, y, text) { await page.spot(x, y); await page.type(text); await saved(page) }

describe('the whole way', { concurrency: 6 }, () => {
// The longest one first, as it waits for a warning that comes after 30 s.
alone('it waits for a device, and says that the page is open only once it is', async ({ folder, ask, open }) => {
  const rex = pretend(folder); rex.connect([])
  const asked = ask.with(rex.env, clip(join(folder, 'night.mp4'), '30.mp4'))
  await until('a word about it', () => asked.log.includes('No device is connected'))
  await wait(5500)
  assert.equal(asked.log.split('No device').length, 2, 'said once')
  const [file] = readdirSync(join(folder, 'waiting')), mine = JSON.parse(readFileSync(join(folder, 'waiting', file), 'utf8'))
  assert.deepEqual([mine.opened, mine.active], [false, 0], 'it keeps its place')
  rex.connect(rex.clients)
  await until('the device', () => asked.log.includes('Sent to iPad'))
  assert.ok(!asked.log.includes('page is open'))
  await until('a warning', () => asked.log.includes('No page has loaded'), 40_000)
  const page = await open(rex.said().match(/http:\S+/)[0])
  await page.on('#done')
  assert.equal(await asked.ended, 0)
  const quick = ask.with(rex.env, clip(join(folder, 'day.mp4'), '30.mp4')); await until('it', () => quick.log.includes('Sent to iPad'))
  const second = await open(rex.said().match(/http:\S+/g).at(-1))
  await until('that it arrived', () => quick.log.includes('Their page is open.'))
  await page.close(); await second.close()
})

for (const kind of ['30.mp4', 'ntsc.mp4', '60.mp4', 'uneven.mp4', 'wobbly.mp4', 'film.mkv', 'late.ts']) alone(`${kind}: the still is the frame that was on the page`, async ({ folder, stopServer, ask, open }) => {
  const draft = clip(join(folder, kind), kind, 6), asked = ask(draft, '--no-open'), page = await open(await asked.link()), seen = []
  for (const [i, ms] of [700, 430, 910].entries()) {
    const before = await page.js('shown')
    await page.on('#play')
    await until('the video to play', () => page.js(`shown > ${before}`))
    await wait(ms)
    await page.spot(.5, .6) // the first tap on a playing video only pauses it
    await until('the pause', () => page.js('video.paused && !video.seeking && wanted === undefined'))
    await wait(120)
    seen.push(await onScreen(page, folder))
    await note(page, .25 + i * .2, .6, `note ${i}`)
  }
  // Frame by frame, and dragging.
  for (const [i, act] of [() => page.on('#forward'), () => page.on('#back'), async () => { const [x, y, w] = await page.js('(() => { const r = line.getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width] })()'); await page.click(x + w * .97, y) }].entries()) {
    await act(); if (i === 1) await act()
    await until('the frame', () => page.js('!video.seeking && wanted === undefined'))
    await wait(120)
    seen.push(await onScreen(page, folder))
    await note(page, .5, .8, `step ${i}`)
  }
  assert.equal(seen[4], seen[3] - 2)
  await page.on('#done')
  assert.equal(await asked.ended, 0)
  await until('the end', () => page.js(`!$('end').hidden`))
  assert.deepEqual(await page.js(`(() => { const r = video.getBoundingClientRect(), at = (x, y) => $('end').contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)); return [r.width > 99, at(.5, .5), at(.02, .02), at(.98, .98)] })()`), [true, true, true, true], 'the end lies over the video, which stays')
  assert.equal(await page.js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })), video.paused`), true, 'no key plays it under there')
  const { notes, stills } = JSON.parse(asked.out)
  assert.deepEqual(notes.map(({ frame }) => frame), [...seen].sort((a, b) => a - b))
  assert.ok(new Set(seen).size === 6 && seen[0] > 0, String(seen))
  for (const { still, frame } of notes) assert.equal(numberIn(join(stills, still)), frame)
  assert.deepEqual(page.errors, [])
  await page.close()
})

alone('the end of a stretch: always there, shown, changed and taken away', async ({ folder, ask, open }) => {
  const asked = ask(clip(join(folder, 'end.mp4'), '30.mp4', 9), '--no-open'), page = await open(await asked.link())
  assert.match(await page.js('fetch(document.querySelector("link[rel=icon]").href).then(answer => answer.headers.get("content-type"))'), /image\/svg/)
  const label = () => page.js(`$('until').checkVisibility() && $('until').textContent`), at = () => page.js('shown'), go = async frame => { await page.js(`seekTo(${frame})`); await until('the frame', async () => await at() === frame) }
  const picture = async name => { if (process.env.SHOTS) { await wait(250); await page.shot(join(process.env.SHOTS, `u-${name}.png`)) } }
  await go(30); await page.on('#add'); assert.equal(await label(), 'Until…'); assert.equal(await page.js(`$('endless').hidden`), true); await picture('1-start')
  // Without words yet: playing on doesn't drop it.
  await page.on('#until'); await until('it to play on', async () => await at() > 45); assert.equal(await label(), 'Until here'); await picture('2-plays')
  await page.on('#until'); await until('it to stop', () => page.js('video.paused && wanted === undefined')); await wait(150)
  const end = await at(); assert.deepEqual(await page.js('[Object.keys(notes).length, notes[active].from, notes[active].to]'), [1, 30, end]); assert.ok(end > 45)
  assert.match(await label(), /^Until 0:0\d\.\d\d$/); await picture('3-set')
  await page.on('textarea'); await page.type('too slow'); await saved(page); assert.match(await label(), /^Until 0:/)
  // To change it, from the note's start: it goes to the end, and keeps that until there is another.
  await page.on('.note .when'); await until('the start', async () => await at() === 30); assert.match(await label(), /^Until 0:/, 'also at the start')
  await page.on('#until'); await until('the end', async () => await at() === end); assert.equal(await label(), 'Until here'); assert.equal(await page.js('notes[active].to'), end); await picture('4-change')
  await go(20); assert.equal(await label(), 'Until…', 'before the start there is no end'); await go(120); assert.equal(await label(), 'Until here')
  await page.on('#until'); await saved(page); assert.equal(await page.js('notes[active].to'), 120)
  // From another place nothing jumps, and the first press loses nothing.
  await go(150); await page.on('#until'); assert.deepEqual([await at(), await page.js('notes[active].to')], [150, 120])
  await page.on('#endless'); await saved(page); assert.deepEqual([await page.js('notes[active].to === undefined'), await label(), await page.js(`$('endless').hidden`)], [true, 'Until here', true])
  // With the keyboard: play on and stop, without looking for the button again.
  await page.on('.note .when'); await until('the start', async () => await at() === 30); await page.js(`$('until').focus()`)
  const enter = async () => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 }) }
  await enter(); await until('it to play on', async () => await at() > 40); await enter(); await until('an end', () => page.js('notes[active].to > 40')); await saved(page)
  // A frame that still arrives after the press doesn't move the picture away from the note's start or end.
  await go(30)
  for (const [press, which] of [['add', 'from'], ['until', 'to']]) {
    await page.js(`video.play()`); const was = await at(); await until('it to play', async () => await at() > was + 10)
    const marked = await page.js(`(() => { $('${press}').click(); const marked = notes[active].${which}; shown = marked + 1; return marked })()`)
    await until('it to stop', () => page.js('video.paused && !video.seeking && wanted === undefined')); await wait(200)
    assert.equal(await at(), marked, `the picture is at the note's ${which}`)
    if (press === 'add') await page.type('soon')
  }
  await page.on('.note.active .row > button:last-child')
  // On the last frame it does something too.
  await go(await page.js('times.length - 1')); await page.on('#add'); assert.equal(await label(), 'Until here'); await page.on('#until'); assert.match(await label(), /^Until 0:/)
  for (const [name, width, height, dark] of [['phone', 390, 760], ['ipad-upright', 820, 1180], ['ipad-dark', 1180, 820, true]]) {
    await page.look({ width, height, dark }); await page.js(`choose(Object.keys(notes)[0])`); await wait(300); await page.js(`$('until').scrollIntoView({ block: 'nearest' })`)
    assert.ok(await page.js(`(() => { const r = $('endless').getBoundingClientRect(), n = $('until').closest('.note').getBoundingClientRect(); return r.width > 0 && r.right <= n.right && r.right <= innerWidth && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === $('endless') })()`), name)
    await picture(name)
  }
  await page.on('#done'); await asked.ended; const [sent] = JSON.parse(asked.out).notes; assert.ok(sent.frame === 30 && sent.until.frame > 40, asked.out)
  assert.deepEqual(page.errors, [])
})

alone('the volume: set, kept for the next time, and no key gets lost in it', async ({ folder, ask, open }) => {
  const asked = ask(clip(join(folder, 'loud.mp4'), '30.mp4'), '--no-open'), page = await open(await asked.link())
  await until('the slider', () => page.js(`$('volume').checkVisibility()`)); assert.equal(await page.js('video.volume'), 1)
  const [x, y, w, h] = await page.js(`(() => { const r = $('volume').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
  await page.click(x + w * .3, y + h / 2)
  const volume = await page.js('video.volume'); assert.ok(volume > .1 && volume < .5, String(volume))
  const before = await page.js('shown')
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
  await until('the next frame', () => page.js(`shown === ${before + 1}`)); assert.equal(await page.js('video.volume'), volume)
  const again = await open(await asked.link())
  await until('the same volume', () => again.js(`video.volume === ${volume} && +$('volume').value === ${volume}`))
  assert.deepEqual([...page.errors, ...again.errors], [])
})

alone('a stretch, a changed note, a removed one, and the next draft shows them', async ({ folder, stopServer, ask, open }) => {
  const draft = clip(join(folder, 'v1.mp4'), '30.mp4'), asked = ask(draft, '--no-open'), page = await open(await asked.link())
  await page.js('seekTo(30)'); await wait(200)
  await note(page, .5, .5, 'too fast')
  await page.js('seekTo(75)'); await wait(200)
  await page.on('#until')
  await page.js('choose()')
  await page.js('seekTo(90)'); await wait(200)
  await page.on('#add'); await page.type('remove me'); await saved(page)
  await page.on('.note.active .row > button:last-child')
  await page.on('#add') // an empty note is only a tap
  await page.on('.note .when'); await page.on('textarea'); await page.type(' <b>here</b>'); await saved(page)
  await page.on('#done')
  await asked.ended
  const { notes } = JSON.parse(asked.out)
  assert.equal(notes.length, 1)
  assert.match(notes[0].text, /<b>here<\/b>/)
  assert.deepEqual([notes[0].frame, notes[0].until.frame, notes[0].x, notes[0].y], [30, 75, 160, 90])
  await until('the end', () => page.js('!document.querySelector("#end").hidden'))

  const same = ask(draft)
  assert.equal(await same.ended, 0, 'asking again gives the same notes at once')
  assert.equal(same.out, asked.out)

  const again = ask(draft, '--again', '--no-open')
  await until('the page to come back', () => page.js('typeof info === "object" && !info.done && Object.keys(notes).length === 1').catch(() => false))
  await page.on('#done')
  await again.ended
  assert.equal(again.out, asked.out)
  await page.close()

  const next = ask(clip(join(folder, 'v2.mp4'), '30.mp4'), '--after', draft, '--no-open'), second = await open(await next.link())
  assert.match(await second.js('document.querySelector(".note.earlier").innerText'), /0:01.00 to 0:02.50[^]*too fast/)
  await until('the old still', () => second.js('document.querySelector(".note.earlier img").naturalWidth === 320'))
  await second.on('.note.earlier'); await wait(200)
  assert.equal(await second.js('shown'), 30)
  await second.on('#done')
  await next.ended
  assert.deepEqual(JSON.parse(next.out).notes, [])
  await second.close()
})

alone('the page is closed midway, the agent is killed, the server is killed: no note is lost', async ({ folder, stopServer, ask, open }) => {
  const draft = clip(join(folder, 'fail.mp4'), '30.mp4'), first = ask(draft, '--no-open'), link = await first.link()
  let page = await open(link)
  await note(page, .3, .3, 'one')
  await page.type(' and more') // closed before it was sent
  await page.close()
  first.child.kill('SIGKILL')
  await first.ended

  page = await open(link)
  await until('a word that the agent is gone', () => page.js('document.querySelector("#status").textContent.includes("Not waiting")'))
  assert.equal(await page.js('document.querySelector(".note p").textContent'), 'one and more')
  const second = ask(draft, '--no-open')
  await until('the agent', () => page.js('document.querySelector("#status").textContent === ""'))

  stopServer()
  second.child.kill('SIGSTOP') // so that it doesn't start the server again yet
  await page.js('seekTo(60)'); await wait(100)
  await page.on('#add'); await page.type('two, offline')
  await until('a warning', () => page.js('document.querySelector("#lost").textContent.includes("stay on this device")'))
  await page.close()
  second.child.kill('SIGCONT')
  await until('the server', async () => { try { return (await fetch(link)).ok } catch { } })
  page = await open(link)
  await saved(page)
  await page.on('#done')
  assert.equal(await second.ended, 0)
  assert.deepEqual(JSON.parse(second.out).notes.map(({ text }) => text), ['one and more', 'two, offline'])
  await page.close()
})

alone('a page that stays open goes on after the connection was gone', async ({ folder, stopServer, ask, open }) => {
  const draft = clip(join(folder, 'gone.mp4'), '30.mp4', 60), asked = ask(draft, '--no-open'), page = await open(await asked.link())
  asked.child.kill('SIGSTOP')
  stopServer()
  await until('the warning', () => page.js('!document.querySelector("#lost").hidden'))
  asked.child.kill('SIGCONT')
  await until('the connection', () => page.js('online'))
  await page.js('seekTo(1500)')
  await until('the picture', () => page.js('!video.error && !video.seeking && shown === 1500'), 25_000)
  await note(page, .5, .5, 'still here')
  await page.on('#done')
  await asked.ended
  assert.equal(JSON.parse(asked.out).notes[0].frame, 1500)
  await page.close()
})

alone('two drafts at once: the second waits, and the first page leads to it', async ({ folder, ask, open }) => {
  const a = ask(clip(join(folder, 'a.mp4'), '30.mp4'), '--no-open'), page = await open(await a.link())
  const rex = pretend(folder), b = ask.with(rex.env, clip(join(folder, 'b.mp4'), 'ntsc.mp4')), again = ask.with(rex.env, join(folder, 'b.mp4'))
  await until('its turn', () => b.log.includes('opens after it'))
  assert.ok(!rex.said().includes('url.open'))
  await until('the link to it', () => page.js('document.querySelector("#other").textContent === "Also waiting: Watch b.mp4"'))
  await note(page, .3, .3, 'for a')
  await page.on('#done')
  await a.ended
  await until('the way on', () => page.js('document.querySelector("#next button")?.textContent === "Next: Watch b.mp4"'))
  await page.on('#next button')
  await until('b', () => page.js('typeof info === "object" && info?.name === "b.mp4" && video.readyState >= 3').catch(() => false))
  await note(page, .3, .3, 'for b')
  await page.on('#done')
  assert.deepEqual([await b.ended, await again.ended], [0, 0])
  assert.equal(b.out, again.out)
  assert.equal(basename(JSON.parse(b.out).draft), 'b.mp4')
  assert.equal(JSON.parse(a.out).notes[0].text, 'for a')
  await page.close()
})

alone('it opens on the device that connected last, or the one that is named, and says so when it can\'t', async ({ folder, ask }) => {
  const rex = pretend(folder, 'bbb'), draft = clip(join(folder, 'open.mp4'), '30.mp4')
  const first = ask.with(rex.env, draft)
  await until('the iPad', () => first.log.includes('Sent to iPad'))
  assert.match(rex.said(), /-C client:aaa do client\.url\.open url=http:\/\/localhost:\d+\/[\w-]+\/r\/[0-9a-f]{12}\/#on=iPad\n/)
  first.child.kill()
  const refused = ask.with(rex.env, draft, '--on', "sam's macbook")
  assert.equal(await refused.ended, 1)
  assert.match(refused.log, /couldn't open it on Sam’s MacBook Air[^]*http:[^]*--no-open/)
  const nobody = ask.with(rex.env, draft, '--on', 'phone')
  assert.equal(await nobody.ended, 1)
  assert.match(nobody.log, /phone is not connected/)
})

alone('a pretend rex in PATH wins over the real one beside the program', async ({ folder, ask }) => {
  const rex = pretend(folder), own = join(folder, 'own'); mkdirSync(own)
  copyFileSync(new URL('../target/release/rex-dailies', import.meta.url), join(own, 'rex-dailies'))
  writeFileSync(join(own, 'rex'), `#!/bin/sh\ntouch '${join(folder, 'wrong')}'\n`, { mode: 0o755 })
  const asked = ask.with({ ...rex.env, PROGRAM: join(own, 'rex-dailies') }, clip(join(folder, 'own.mp4'), '30.mp4'))
  await until('it to open', () => asked.log.includes('Sent to iPad'))
  assert.ok(!existsSync(join(folder, 'wrong')))
})

alone('it takes turns with the other tools, and they can open it', async ({ folder, stopServer, ask, open }) => {
  const rex = pretend(folder), queue = join(folder, 'waiting'), opened = () => rex.said().split('url.open').length - 1
  const other = (active, opened) => writeFileSync(join(queue, 'rex-recorder-02f5.json'), JSON.stringify({ app: 'rex-recorder', id: '02f5', title: 'Record <b>a line</b>', from: 'video', since: 1000, active, opened }))
  const mine = () => readdirSync(queue).filter(name => name.startsWith('rex-dailies-')).map(name => JSON.parse(readFileSync(join(queue, name), 'utf8')))
  mkdirSync(queue, { mode: 0o700 }); other(0, false)
  const draft = clip(join(folder, 'turn.mp4'), '30.mp4'), asked = ask.with(rex.env, draft)
  await until('its turn', () => asked.log.includes('opens after it'))
  const [{ id, since, ...file }] = mine()
  assert.deepEqual(file, { app: 'rex-dailies', title: 'Watch turn.mp4', from: basename(folder), active: 0, opened: false })
  assert.ok(since > 1.7e12)
  assert.equal(statSync(join(queue, `rex-dailies-${id}.json`)).mode & 0o777, 0o600)
  other(Date.now(), true); await wait(5500)
  assert.equal(opened(), 0, 'not while they are busy in another tool')

  const shown = ask.with(rex.env, 'show-waiting', id, '--on', 'macbook')
  assert.equal(await shown.ended, 0, shown.log)
  assert.match(rex.said(), /client:bbb do client\.url\.open url=\S+#on=Sam%E2%80%99s%20MacBook%20Air\n/)
  assert.ok(mine()[0].opened && mine()[0].active > Date.now() - 10_000)
  other(0, true)
  stopServer(); await wait(1000)
  const link = rex.said().match(/http:\S+/)[0]
  await until('the server', async () => { try { return (await fetch(link)).ok } catch { } })
  await until('its file', () => mine()[0]?.opened); await wait(5500)
  assert.equal(opened(), 1, 'a restart opens nothing again')

  const page = await open(link)
  await page.on('#done'); await asked.ended
  assert.deepEqual(mine().map(({ id, title }) => [id, title]), [['in-use', '']], 'a minute to choose what is next')
  assert.equal(await ask.with(rex.env, 'show-waiting', id).ended, 1)
  writeFileSync(join(folder, 'bin/rex-recorder'), `#!/bin/sh\necho "recorder $@" >> '${join(folder, 'said.txt')}'\n`, { mode: 0o755 })
  const next = body => page.js(`fetch('next', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(({ status }) => status)`)
  assert.equal(await next({ app: 'rex-recorder', id: '02f5', on: 'Sam’s MacBook Air' }), 200)
  assert.match(rex.said(), /recorder show-waiting 02f5 --on Sam’s MacBook Air\n/)
  const main = `document.querySelector('#next button')`
  await until('it on the page', () => page.js(`${main}?.textContent === 'Next: Record <b>a line</b>'`))
  await page.on('#next button'); await until('it to open', () => page.js(`${main}.textContent === 'Opened'`))
  assert.equal(rex.said().split('recorder show-waiting 02f5 --on Sam’s MacBook Air').length, 3, 'on the device in the link')
  if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, 'q-end.png'))
  assert.deepEqual([await next({ app: 'sh', id: 'a' }), await next({ app: 'rex-recorder', id: '--help' })], [404, 404])
  other(0, true)
  assert.deepEqual(await page.js(`fetch('state').then(response => response.json()).then(({ elsewhere }) => elsewhere)`), [{ app: 'rex-recorder', id: '02f5', title: 'Record <b>a line</b>' }])
  await page.close()
})

alone('a line said again for a note comes with it, also after a restart, and holds Send back until then', async ({ folder, stopServer, ask, open }) => {
  const rex = pretend(folder), line = { name: '01', line: 'Say "it"', as_written: true, file: '/x/01.wav', seconds: 2 }, go = name => join(folder, `go-${name}`)
  // Asked for "no" they decline, for "bad" it breaks, and else it waits until the test lets it go.
  writeFileSync(join(folder, 'bin/rex-recorder'), `#!/bin/sh
echo "recorder $*" >> '${join(folder, 'said.txt')}'
echo "Request r1. If this is cut off: rex-recorder wait r1" >&2
case "$*" in *no) exit 3;; *bad) echo "No microphone" >&2; exit 1;; esac
until [ -e '${go('take')}' ]; do sleep .1; done
printf '{"status":"done",\n"lines":[\n%s\n]}\n' '${JSON.stringify(line)}'
`, { mode: 0o755 })
  const asked = ask.with(rex.env, clip(join(folder, 'say.mp4'), '30.mp4'), '--no-open'), page = await open(await asked.link())
  const post = (path, body) => page.js(`fetch(${JSON.stringify(path)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body ?? null))} }).then(({ status }) => status)`)
  const takes = () => page.js(`fetch('state').then(response => response.json()).then(({ takes }) => takes)`)
  assert.equal(await page.js('info.recorder'), true)
  await note(page, .3, .3, 'say this bad')
  const key = await page.js('active'), say = text => post(`notes/${key}/take`, { text })
  assert.equal(await post('notes/n0/take', { text: 'no such note' }), 404)
  const text = selector => page.js(`document.querySelector('${selector}')?.textContent ?? ''`)
  await page.on('#record')
  await until('the reason on the page', async () => (await text('.take')).startsWith('No microphone. '))
  await page.js(`(() => { const t = document.querySelector('textarea'); t.value = 'say this better'; t.dispatchEvent(new Event('input')) })()`); await saved(page)
  await page.on('.take button')
  await until('the recorder in the note', () => page.js(`recorder?.isConnected && recorder.getAttribute('src') === 'recorder/?r=r1&inside'`))
  assert.equal(await text('#done'), 'Send 1 note without the recording')
  writeFileSync(go('take'), '')
  await until('the take on the page', async () => (await text('.take')).startsWith('Recorded: “Say "it"”'))
  assert.equal(await text('#done'), 'Send 1 note')
  // Once more, but they don't want to: then they keep the one they had.
  rmSync(go('take')); assert.deepEqual(page.errors, [])
  assert.equal(await say(' '), 400)
  for (const line of ['no', 'bad']) { assert.equal(await say(line), 200); await until('the take from before', async () => (await takes())[key]?.sent) }
  assert.equal(await say('-- Say "it"'), 200)
  assert.equal(await say('twice'), 409)
  await until('its name', async () => (await takes())[key]?.open === 'r1')
  assert.match(rex.said(), /recorder ask --inside -- -- Say "it"\n/)
  assert.equal(await post('done'), 409, 'not while the line is being said')
  stopServer()
  await until('the server to ask again', () => rex.said().includes('recorder wait r1'), 25_000)
  writeFileSync(go('take'), '')
  await until('the line', async () => { try { return (await takes())[key].sent } catch { } })
  assert.equal(await post('done'), 200)
  assert.equal(await asked.ended, 0)
  assert.deepEqual(JSON.parse(asked.out).notes.map(({ text, take }) => [text, take]), [['say this better', line]])
  await page.close()
})

alone('with rex-browser, a draft is a tab there and no page of its own', async ({ folder, ask }) => {
  const rex = pretend(folder, 'none', true), asked = ask.with(rex.env, clip(join(folder, 'tab.mp4'), '30.mp4'))
  await until('it to be sent', () => asked.log.includes('Sent to iPad'))
  const [, id] = rex.said().match(/^tab show-tab rex-dailies ([0-9a-f]{12})$/m)
  assert.ok(!rex.said().includes('url.open'))
  assert.ok(existsSync(join(folder, 'waiting', `rex-dailies-${id}.json`)), 'its file is there, as rex-browser reads it')
})

alone('it works in a frame of another page, under another path, and loses nothing when that page goes', async ({ folder, ask, open, browser }) => {
  const asked = ask(clip(join(folder, 'framed.mp4'), '30.mp4'), '--no-open'), id = new URL(await asked.link()).pathname.split('/').at(-2)
  const other = ask(clip(join(folder, 'other.mp4'), 'ntsc.mp4'), '--no-open'); await other.link()
  const linked = ask('link'); await linked.ended
  // Stands in for rex-browser: a page with a frame, and a path that is passed on.
  const host = http.createServer((near, answer) => {
    if (near.url === '/tabs') return answer.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><iframe style="border:0;width:1100px;height:760px" allow="microphone; autoplay; fullscreen" src="tool/r/${id}/?tab#on=iPad"></iframe><script>
      said = []; frame = document.querySelector('iframe'); addEventListener('message', ({ data, source, origin }) => { if (origin === location.origin && source === frame.contentWindow) said.push(data) })</script>`)
    const far = http.request(linked.out.trim() + near.url.slice('/tool/'.length), { method: near.method, headers: near.headers }, got => { answer.writeHead(got.statusCode, got.headers); got.pipe(answer) })
    far.on('error', () => answer.destroy()); near.pipe(far)
  })
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve))
  try {
    const link = `http://localhost:${host.address().port}/tabs`, inner = (page, code) => page.js(`frame.contentWindow.eval(${JSON.stringify(code)})`)
    let page = await browser.open(link)
    await until('it to be ready', () => page.js(`said.some(({ app, request, type }) => app === 'rex-dailies' && request === '${id}' && type === 'ready')`))
    await until('the video', () => inner(page, 'video.readyState >= 3'))
    assert.deepEqual(await inner(page, `[info.others.length, $('other').hidden]`), [1, true], 'what else waits is for the outer page')
    await inner(page, `toggle()`); await until('it to play', () => inner(page, 'shown > 5'))
    const front = on => page.js(`frame.style.visibility = '${on ? '' : 'hidden'}'; frame.contentWindow.postMessage({ app: 'rex-browser', type: 'front', on: ${on} }, location.origin)`)
    await front(false); await until('it to stop behind another tab', () => inner(page, 'video.paused'))
    const at = await inner(page, 'shown'); await inner(page, 'video.play().catch(() => {})'); await wait(300); assert.equal(await inner(page, 'video.paused'), true, 'nothing starts behind'); await front(true); await until('it to be in front', () => inner(page, 'front')); assert.equal(await inner(page, 'shown'), at, 'at the same moment')
    await inner(page, `begin(); document.activeElement.value = 'from a tab'; document.activeElement.dispatchEvent(new Event('input'))`)
    await page.close(); page = await browser.open(link)
    await until('the note to be there still', () => inner(page, `typeof info === 'object' && Object.values(notes)[0]?.text === 'from a tab'`))
    await inner(page, `$('done').click()`); await until('it to say so', () => page.js(`said.filter(({ type }) => type === 'done').length === 1`))
    assert.equal(await inner(page, `$('next').childElementCount`), 0)
    await asked.ended; assert.equal(JSON.parse(asked.out).notes[0].text, 'from a tab')
    await page.close()
  } finally { host.closeAllConnections(); host.close() }
})

alone('an agent that asks again just while the notes are sent gets them too', async ({ folder, ask, open }) => {
  const draft = clip(join(folder, 'race.mp4'), 'late.ts'), first = ask(draft, '--no-open'), page = await open(await first.link())
  for (let i = 1; i < 9; i++) { await page.js(`seekTo(${i * 10})`); await wait(120); await note(page, .3, .3, `n${i}`) }
  await page.on('#done')
  await wait(150)
  const late = ask(draft, '--no-open')
  await first.ended
  assert.equal(await late.ended, 0)
  assert.equal(late.out, first.out)
})

alone('a step right after a jump, before its frame is drawn, still counts', async ({ folder, ask, open }) => {
  const asked = ask(clip(join(folder, 'steps.mp4'), '30.mp4'), '--no-open'), page = await open(await asked.link())
  await page.js('seekTo(50)'); await wait(300)
  await page.js(`video.addEventListener('seeked', () => step(-1), { once: true }); step(-1)`)
  await wait(500)
  assert.equal(await page.js('shown'), 48)
  await page.on('#done'); await asked.ended
  await page.close()
})

alone('drawing around an area, also while it plays, and a tap that replaces it', async ({ folder, ask, open }) => {
  const asked = ask(clip(join(folder, 'area.mp4'), '30.mp4'), '--no-open'), page = await open(await asked.link())
  const loop = [[.6, .4], [.8, .45], [.8, .7], [.6, .75], [.58, .5], [.6, .4]]
  await page.js('seekTo(20)'); await wait(200)
  await page.draw(loop); await page.type('all of this'); await saved(page)
  await page.on('#play'); await wait(700)
  await page.draw(loop.map(([x, y]) => [x - .5, y]))
  assert.ok(await page.js('video.paused'), 'drawing pauses')
  await page.type('and this'); await saved(page)
  await page.js('choose(); seekTo(100)'); await wait(200)
  await page.draw(loop); await page.type('a spot after all'); await page.spot(.5, .5); await saved(page)
  await page.on('#done')
  await asked.ended
  const { notes, stills } = JSON.parse(asked.out), near = (area, wanted) => area.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) <= 2, `${area}`))
  assert.deepEqual(notes.map(({ text }) => text), ['all of this', 'and this', 'a spot after all'])
  near(notes[0].area, [186, 72, 70, 63])
  near(notes[1].area, [26, 72, 70, 63])
  assert.ok(notes[1].frame > 20 && notes[0].x === undefined)
  assert.deepEqual([notes[2].x, notes[2].y, notes[2].area], [160, 90, undefined])
  for (const { still, frame } of notes) assert.equal(numberIn(join(stills, still)), frame)
  assert.deepEqual(page.errors, [])
  await page.close()
})

alone('the steps of a film: jumped by, named in the notes, said again, and followed into the next draft', async ({ folder, ask, open }) => {
  const rex = pretend(folder), took = { name: '01', line: 'It is wrong. Better.', file: '/x/01.wav', speech: { from: 0, to: 2 } }
  writeFileSync(join(folder, 'bin/rex-recorder'), `#!/bin/sh\necho "recorder $*" >> '${join(folder, 'said.txt')}'\necho '${JSON.stringify({ lines: [took] })}'\n`, { mode: 0o755 })
  const say = (at, end, line) => ({ at, end, text: `“${line}”`, line }), film = (name, steps) => { writeFileSync(join(folder, `${name}.json`), JSON.stringify(steps)); return [clip(join(folder, `${name}.mp4`), '30.mp4', 9), '--steps', `${name}.json`, '--no-open'] }
  const first = film('v1', [say(.5, 1.5, 'Next.'), say(2.01, 3, 'It is wrong.'), say(3, 4, 'Better.'), { at: 5, end: 5, text: 'Press Save' }, say(6, 7, 'Next.')])
  const asked = ask.with(rex.env, ...first), page = await open(await asked.link())
  const row = i => page.js(`rows[${i}].click()`), at = frame => until(`frame ${frame}`, () => page.js(`shown === ${frame} && !video.seeking`)), lit = () => page.js(`document.querySelector('.step[aria-current]')?.innerText ?? ''`)
  assert.deepEqual(await page.js(`[rows.length, ticks.length, $('empty').hidden]`), [5, 5, false], 'and the hint stays until there is a note')
  await row(1); await at(60); assert.match(await lit(), /It is wrong/, 'the frame that is on screen when it begins')
  // Said again from an empty note.
  await page.on('#add'); assert.equal(await page.js(`$('record').disabled`), false); await page.on('#record')
  await until('the take', () => page.js('!!info.takes[active]?.sent')); await saved(page)
  assert.deepEqual(await page.js('[notes[active].text, notes[active].replaces]'), ['It is wrong.', { from: 2.01, to: 3 }])
  // Over two lines and a bit of the next step, with words of their own.
  await page.js(`seekTo(63)`); await at(63); await page.on('#add'); await page.type('as one'); await page.js('seekTo(155)'); await at(155); await page.on('#until'); await page.on('#record')
  await until('the other take', () => page.js('!!info.takes[active]?.sent')); await saved(page)
  await row(3); await at(150); await page.on('#add'); assert.equal(await page.js(`$('record').disabled`), true, 'no line there'); await page.type('too late'); await saved(page)
  await row(4); await at(180); await page.on('#add'); await page.type('the last one'); await saved(page)
  // While it plays, a tap on a row plays on from there.
  await page.js('choose()'); await page.on('#play'); await until('it to play', () => page.js('!video.paused')); await row(0); await until('it to go on', () => page.js('!video.paused && shown > 18 && shown < 60')); assert.match(await lit(), /Next/)
  assert.deepEqual(rex.said().match(/recorder ask.*/g), ['recorder ask --inside -- It is wrong.', 'recorder ask --inside -- It is wrong. Better.'])
  await page.on('#done'); assert.equal(await asked.ended, 0, asked.log)
  const { notes } = JSON.parse(asked.out)
  assert.deepEqual(notes.map(({ text, step, until, replaces, take }) => [text, step, until?.step, replaces, take?.lines]), [
    ['It is wrong.', '“It is wrong.”', undefined, { from: 2.01, to: 3 }, undefined], ['as one', '“It is wrong.”', 'Press Save', { from: 2.01, to: 4 }, ['It is wrong.', 'Better.']],
    ['too late', 'Press Save', undefined, undefined, undefined], ['the last one', '“Next.”', undefined, undefined, undefined]])

  const next = ask(...film('v2', [say(1, 2, 'New.'), say(2, 3, 'Next.'), say(4, 6, 'It is wrong.'), say(6.5, 7, 'Better.'), say(8, 8.5, 'Next.')]), '--after', 'v1.mp4'), second = await open(await next.link())
  assert.deepEqual(await second.js(`info.before.notes.map(({ text, time, until, gone }) => [text, Math.round(time * 100) / 100, until && Math.round(until * 100) / 100, gone])`),
    [['It is wrong.', 4, null, null], ['as one', 4.18, 7, null], ['too late', 7, null, 'Press Save'], ['the last one', 8, null, null]])
  assert.match(await second.js(`$('notes').innerText`), /Next\.[^]*It is wrong\.[^]*too late\s+No longer in this draft: Press Save[^]*Next\.[^]*the last one/)
  await second.on('#done'); await next.ended
  assert.deepEqual([...page.errors, ...second.errors], [])
})

alone('mistakes are said plainly', async ({ folder, ask, address }) => {
  clip(join(folder, 'v1.mp4'), '30.mp4')
  writeFileSync(join(folder, 'steps.json'), '[{"at":3,"end":2,"text":"x"}]')
  appendFileSync(join(folder, 'words.txt'), 'not a video')
  for (const [args, message] of [[['no.mp4'], /no file/], [[join(folder, 'words.txt')], /ffprobe/], [[join(folder, 'v1.mp4'), '--steps', 'steps.json'], /the one at 3 needs/], [[join(folder, 'v1.mp4'), '--steps', 'words.txt'], /words.txt can't be used as steps/], [[join(folder, 'v1.mp4'), '--after', '/x.mp4', '--again'], /not shown here/]]) {
    const asked = ask(...args)
    assert.equal(await asked.ended, 1)
    assert.match(asked.log, message)
  }
  const { port } = address()
  assert.equal((await fetch(`http://localhost:${port}/wrong/ping`)).status, 404)
})

alone('a draft that is overwritten during the review: the stills are from what was shown', async ({ folder, stopServer, ask, open }) => {
  const draft = clip(join(folder, 'same.mp4'), '30.mp4'), asked = ask(draft, '--no-open'), page = await open(await asked.link())
  await page.js('seekTo(40)'); await wait(200)
  await note(page, .5, .5, 'x')
  appendFileSync(draft, 'broken')
  await page.on('#done')
  await asked.ended
  const { notes, stills } = JSON.parse(asked.out)
  assert.equal(numberIn(join(stills, notes[0].still)), 40)
  await page.close()
})
})
