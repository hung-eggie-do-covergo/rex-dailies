// Records a line inside a draft, with the real rex-recorder in the note, a pretend rex, and a WAV for a microphone.
// Run with: node test/with-recorder.mjs [the folder of rex-recorder's code]
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { clip } from './clips.mjs'

process.env.PROGRAM ??= execFileSync('which', ['rex-recorder'], { encoding: 'utf8' }).trim()
const { browser: start, env, folder, recorder: other, samples, serverPid, sleep, speech, until, work } =
  await import(pathToFileURL(resolve(process.argv[2] ?? '../rex-recorder', 'tests/browser/tools.mjs')))

const home = join(folder, 'review'), port = () => JSON.parse(readFileSync(join(home, 'server.json'), 'utf8')).port
const server = () => Number(execFileSync('lsof', ['-ti', `tcp:${port()}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim())
const asked = spawn(new URL('../target/release/rex-dailies', import.meta.url).pathname, [clip(join(work, 'draft.mp4'), '30.mp4', 9), '--no-open'], { cwd: work, env: { ...env, REX_DAILIES_HOME: home } })
let out = '', log = ''
asked.stdout.on('data', data => { out += data }); asked.stderr.on('data', data => { log += data })
const ended = new Promise(done => asked.on('close', done))
// Before the folder with its port is removed.
process.prependListener('exit', () => { asked.kill('SIGKILL'); try { process.kill(server()) } catch { } })
const step = what => console.log('ok  ', what)

const device = await start(speech('voice', 'We spun up three servers in my garage, and then it broke.', { lead: .3, tail: 9 }))
const page = await device.open(await until(() => /http:\S+/.exec(log)?.[0], 'the link', 25_000))
// The recorder is the page that `page` clicks in, once it is framed. `true` runs something in the draft.
const draft = code => page.js(code, true), shot = async name => { if (process.env.SHOTS) await page.shot(`r-${name}`) }
await until(() => draft('typeof info === "object" && video.readyState >= 3'), 'the video')
assert.equal((await fetch(`http://localhost:${port()}${new URL(await draft('location.href')).pathname}recorder/requests`)).status, 404)
step("the recorder's addresses for agents stay closed")

// An iPad's sound session: it refuses the microphone while a page asks for playback.
await draft(`{ let type = 'auto'; window.asked = []; Object.defineProperty(navigator, 'audioSession', { value: { get type() { return type }, set type(next) { asked.push([next, recording()]); type = next } } }) }`)
const text = 'We spun up 3 servers in my garage, and then it broke.'
await draft('seekTo(90)'); await until(() => draft('shown === 90'), 'the frame')
await draft('begin()'); await draft(`document.activeElement.value = ${JSON.stringify(text)}; document.activeElement.dispatchEvent(new Event('input'))`)
await page.click('Record it'); page.framed = true
await page.says(text)
// Until the recorder sets the type itself, this does it at the same moment.
await draft(`{ const devices = recorder.contentWindow.navigator.mediaDevices, get = devices.getUserMedia.bind(devices); window.itself = []
  devices.getUserMedia = async want => { itself.push(navigator.audioSession.type === 'play-and-record'); navigator.audioSession.type = 'play-and-record'
    // Whatever wants to play now comes before the recorder's message.
    ready(); ready(true); if (navigator.audioSession.type !== 'play-and-record') throw new DOMException('', 'InvalidStateError'); return get(want) } }`)
await until(() => draft('parseInt(recorder.style.height) > 200'), 'its height'); await sleep(300); await shot('open')
assert.deepEqual([await draft('shown'), await draft('document.activeElement === recorder')], [90, true]); step('it opens in the note, and the draft stays at its moment')
assert.ok(!existsSync(env.REX_WAITING_HOME) || readdirSync(env.REX_WAITING_HOME).every(name => name.startsWith('rex-dailies-'))); step('it is not in the queue')

await page.key(' '); await page.word('Speak'); assert.equal(await draft('video.paused && recorder.on'), true); await draft('ready()'); await until(() => draft(`speaker.state === 'suspended' && navigator.audioSession.type === 'play-and-record'`), 'the speaker to rest'); assert.ok(!(await draft('asked')).some(([type]) => type === 'playback'), 'opening the recorder asks for no playback'); await shot('speak'); await sleep(4000); await draft(`addEventListener('message', ({ data }) => { if (data.type === 'recording' && !data.on) navigator.audioSession.type = 'auto' })`); await page.key(' '); await page.word('Saved')
await until(() => draft('!video.paused && !!playing'), 'the take to play over the picture', 15_000); step('the take plays in the draft at once'); assert.deepEqual(await draft(`[speaker.state, navigator.audioSession.type]`), ['running', 'playback']); await shot('plays')
if (process.env.SHOTS) { await draft('video.pause()'); for (const [name, ...size] of [['dark', 1180, 820, true], ['tall', 820, 1180], ['phone', 390, 760]]) { await page.size(...size); await sleep(500); await shot(name) } await page.size(1180, 820) }
await draft('video.pause()'); const place = await draft('placed(active)'); assert.ok(place.end - place.from > 2, JSON.stringify(place))
const loads = await draft('performance.now() - recorder.contentWindow.performance.timeOrigin + performance.timeOrigin'); assert.ok(loads > 5000, 'the recorder was loaded only once')

// Another take while both servers stop: neither the note, the take nor the request is lost.
const took = await draft('tried[active].id'), count = async () => /Takes \((\d)\)/.exec(await page.text())?.[1]
await page.click(await page.js(`document.getElementById('record').getAttribute('aria-label')`)); await page.word('Speak'); await sleep(1500)
assert.deepEqual(await draft(`[speaker.state, navigator.audioSession.type, asked.some(([type, during]) => type === 'playback' && during)]`), ['suspended', 'play-and-record', false]); step(`it never asks for playback while a line is recorded, also after a take was heard${(await draft('itself')).every(Boolean) ? '' : ' (this recorder leaves the type to the test)'}`)
process.kill(server()); process.kill(serverPid(), 'SIGKILL'); await page.click('Stop and save'); await page.word('Saved')
await until(async () => await count() === '2' && await draft(`online && tried[active].id !== ${JSON.stringify(took)}`).catch(() => false), 'the second take to arrive', 25_000).catch(async error => { console.log(await page.text(), await draft('JSON.stringify([tried, info.takes, online])'), log); throw error }); step('both servers were stopped while recording, and no take is lost')
await sleep(800); await draft('video.pause()')

await page.click('Close'); await until(() => draft('!recorder.isConnected'), 'it to close'); page.framed = false
await page.says('without the recording'); await page.click('Open the recorder'); page.framed = true; await page.says('Use this take'); step('closed with a take, it opens again')
await page.click('Use this take'); page.framed = false
await page.says('Record again'); await shot('used'); assert.equal(await draft(`$('flip').ariaChecked`), 'true')
const first = await draft('info.takes[active].sent'); assert.ok(existsSync(first.file) && samples(first.file).data.length > 48_000)
step(`the note has it: ${JSON.stringify(first)}`)

await page.click('Record again'); page.framed = true; await page.says('Not recorded yet'); await page.click('Close'); page.framed = false
await until(() => draft('info.takes[active]?.sent?.file').then(file => file === first.file), 'the take from before', 10_000); step('closing it without a new take keeps the old one')

const mine = other('ask', 'For another agent.'); await until(() => /http:/.test(mine.err), 'another request'); mine.child.kill()
await page.click('Send 1 note'); assert.equal(await ended, 0, log)
const [note] = JSON.parse(out).notes
assert.deepEqual([note.take, note.frame, note.replaces], [first, 90, await draft('stretchOf(active ?? Object.keys(notes)[0])')]); step('the agent gets the take and its place')
console.log(JSON.stringify(note)); assert.deepEqual(page.errors, [])
process.exit(0)
