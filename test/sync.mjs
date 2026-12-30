// Records what a page really plays, and measures how far a take is from where it belongs. The draft is a low tone, the take a high one.
// Run with: node test/sync.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chrome, until, wait } from './browser.mjs'

const folder = mkdtempSync(join(tmpdir(), 'rex-dailies-sync-')), home = join(folder, 'home'), bin = join(folder, 'bin'), draft = join(folder, 'draft.mp4'), take = join(folder, 'take.wav')
// Lines at 1 to 3, 4 to 6 and 7.5 to 9.5 seconds. The take says the second one, from 1 to 3.6 seconds in its file.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=11', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,3)+between(t,4,6)+between(t,7.5,9.5),0.3*sin(2*PI*1000*t),0)':s=48000:d=11", '-c:a', 'aac', draft])
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,3.6),0.3*sin(2*PI*3000*t),0)':s=48000:d=5", '-c:a', 'pcm_s24le', take])
mkdirSync(bin)
writeFileSync(join(bin, 'rex-recorder'), `#!/bin/sh\necho '${JSON.stringify({ status: 'done', lines: [{ name: '01', line: 'two', file: take, speech: { from: 1, to: 3.6 } }] })}'\n`, { mode: 0o755 })
const { REX_BLOCK, ...env } = process.env
const asked = spawn(new URL('../target/release/rex-dailies', import.meta.url).pathname, [draft, '--no-open'], { cwd: folder, env: { ...env, PATH: `${bin}:${env.PATH}`, REX_DAILIES_HOME: home, REX_WAITING_HOME: join(folder, 'waiting') } })
let log = '', out = ''
asked.stderr.on('data', data => { log += data }); asked.stdout.on('data', data => { out += data })
const ended = new Promise(done => asked.on('close', done)), browser = await chrome('--disable-audio-output', '--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required')
try {
  const page = await browser.open(await until('the link', () => /http:\S+/.exec(log)?.[0], 25_000))
  await until('the video', () => page.js('typeof info === "object" && video.readyState >= 3'))
  await page.js(`(async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: true })
    const context = window.recording = new AudioContext({ sampleRate: 48000 }), node = context.createScriptProcessor(4096, 1, 1)
    window.heard = []; node.onaudioprocess = ({ inputBuffer }) => { heard.push(inputBuffer.getChannelData(0).slice()) }
    context.createMediaStreamSource(stream).connect(node).connect(context.destination)
  })()`)
  // Every start of the take, with how far off the one before was.
  await page.js(`window.starts = []; { const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (when, ...rest) { starts.push([+when.toFixed(3), +this.context.currentTime.toFixed(3), +(window.lastOff ?? 0).toFixed(4)]); start.call(this, when, ...rest) } }
    { const plain = hush; hush = () => { window.lastOff = playing?.off; plain() } }`)
  /** When each tone starts and ends in what was heard while \`run\` ran, in seconds. */
  const listen = async run => {
    await page.js('heard.length = 0'); await run()
    const data = Buffer.from(await page.js(`(() => { const all = new Int16Array(heard.length * 4096); heard.forEach((part, i) => part.forEach((value, j) => { all[i * 4096 + j] = value * 32767 })); let text = ''; new Uint8Array(all.buffer).forEach(byte => { text += String.fromCharCode(byte) }); return btoa(text) })()`), 'base64')
    const samples = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)), size = 240, edges = { 1000: [], 3000: [] }
    for (const hz of [1000, 3000]) {
      let on = false
      for (let at = 0; at + size < samples.length; at += 48) {
        let re = 0, im = 0
        for (let i = 0; i < size; i++) { const angle = 2 * Math.PI * hz * i / 48000; re += samples[at + i] * Math.cos(angle); im += samples[at + i] * Math.sin(angle) }
        const loud = Math.hypot(re, im) / size > 1500, time = Math.round((at + size / 2) / 48) / 1000
        if (loud === on) continue
        on = loud
        // A recording made on a busy Mac has small holes of its own, also in the draft's tone.
        if (loud && time - edges[hz].at(-1) < .03) edges[hz].pop(); else edges[hz].push(time)
      }
    }
    return edges
  }
  const played = to => until('the video to get there', () => page.js(`shown >= ${to * 30} || video.ended`), 20_000)
  /** From the start of the line, once it is really there. */
  const again = async () => { await page.js('hear(active)'); await until('the start', () => page.js('!video.paused && shown < 100')) }
  const near = (value, wanted, what) => { console.log(`${Math.abs(value - wanted) <= .05 ? 'ok  ' : 'BAD '} ${what}: ${Math.round((value - wanted) * 1000)} ms off`); if (Math.abs(value - wanted) > .05) process.exitCode = 1 }

  await page.js('seekTo(150)'); await until('the frame', () => page.js('shown === 150'))
  await page.on('#add'); await page.type('two'); await page.on('#record')

  const first = await listen(async () => { await until('the take', () => page.js('!!placed(active)')); await page.on('#hear'); await until('it to play', () => page.js('!video.paused')); await until('it to stop by itself', () => page.js('video.paused')); await wait(400) })
  console.log(JSON.stringify(await page.js('starts')))
  console.log(JSON.stringify(first), JSON.stringify(await page.js('info.places')))
  const [, end, next] = first[1000], [start, stop] = first[3000]
  assert.equal(first[1000].length, 4, 'the old line is not heard'); assert.ok(first[1000][3] - first[3000][1] < 2.4, 'it stops two seconds after the line'); assert.equal(first[3000].length, 2, 'the take is heard in one piece')
  near(start - end, 1, 'its start'); near(next - stop, .9, 'its end')

  // Silent means the take too, which doesn't play through the video.
  await page.js(`$('volume').value = 0; $('volume').oninput({ target: $('volume') })`)
  assert.deepEqual(await listen(async () => { await page.on('#hear'); await until('it to play', () => page.js('!!playing')); await until('it to stop by itself', () => page.js('video.paused')); await wait(400) }), { 1000: [], 3000: [] }, 'volume 0 is silent')
  await page.js(`$('volume').value = 1; $('volume').oninput({ target: $('volume') })`)

  await page.js('video.pause()'); await wait(300)
  if (process.env.SHOTS) for (const [name, look] of Object.entries({ light: {}, dark: { dark: true }, phone: { width: 390, height: 844 } })) { await page.look({ width: 1180, height: 820, ...look }); await wait(400); await page.shot(join(process.env.SHOTS, `t-${name}.png`)) }
  await page.look({ width: 1180, height: 820 })
  await wait(400)
  // The end of the old line, dragged half a second to the right, and back with a key.
  const [x, y, width, height] = await page.js(`(() => { const r = $('strip').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`), at = time => x + (time - 1.9) / 6.2 * width, mouse = (type, x) => page.send('Input.dispatchMouseEvent', { type, x, y: y + height / 2, button: 'left', clickCount: 1 })
  await mouse('mousePressed', at(6.1)); await mouse('mouseMoved', at(6.3)); await mouse('mouseMoved', at(6.6)); await mouse('mouseReleased', at(6.6))
  const moved = await page.js('notes[active].replaces'); assert.equal(moved.from, 3.9); assert.ok(Math.abs(moved.to - 6.6) < .06, JSON.stringify(moved))
  await page.js(`$('strip').querySelectorAll('button')[1].focus()`)
  for (let i = 0; i < 10; i++) await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft' })
  console.log('ok   its ends can be moved'); assert.ok(Math.abs(await page.js('notes[active].replaces.to') - 6.1) < .06)
  const cut = await listen(async () => { await again(); await played(4.8); await page.js('video.pause()'); await wait(600); await page.js('seekTo(156)'); await wait(300); await page.js('step(1)'); await wait(300); await page.js('toggle()'); await played(8) })
  console.log(JSON.stringify(cut), JSON.stringify(await page.js('starts')))
  assert.equal(cut[1000].length, 3, 'nothing of the old line, not even at the start'); near(cut[1000].at(-1) - cut[3000].at(-1), .9, 'its end after a pause, a jump and a step')

  const load = await listen(async () => { await again(); await page.js(`window.busy = setInterval(() => { const end = performance.now() + 120; while (performance.now() < end); }, 400)`); await played(8); await page.js('clearInterval(busy)') })
  console.log(JSON.stringify(load), JSON.stringify(await page.js('starts')))
  assert.equal(load[3000].length, 2, 'in one piece'); near(load[1000].at(-1) - load[3000].at(-1), .9, 'its end on a busy device')

  // The speaker rests while a line is recorded, and its clock with it. Then it starts in the middle of the line.
  await page.js('video.pause(); speaker.suspend()'); await wait(3000)
  const slept = await listen(async () => { await page.js('seekTo(150)'); await wait(300); await page.js('toggle()'); await played(8) })
  console.log(JSON.stringify(slept))
  assert.deepEqual([slept[1000].length, slept[3000].length], [1, 2], 'nothing of the old line while it wakes up, and the take in one piece'); near(slept[1000][0] - slept[3000][1], .9, 'its end after a rest')

  // Flipped to the old line in the middle, back to the new one, and at last to the old one while it is paused.
  const flips = await listen(async () => { await again(); await played(4.6); await page.on('#flip'); await played(5.2); await page.js('document.activeElement.blur()'); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'o' }); await played(8) })
  console.log(JSON.stringify(flips))
  const [low, high] = [flips[1000], flips[3000]]
  assert.deepEqual([low.length, high.length], [5, 4], 'new, old, new'); const holes = [low[2] - high[1], high[2] - low[3]].map(hole => Math.round(hole * 1000)); assert.ok(holes.every(hole => Math.abs(hole) < 100), `a flip leaves a hole (or overlap, below 0) of ${holes} ms`); console.log(`ok   a flip leaves a hole (or overlap, below 0) of ${holes} ms`)
  near(low[4] - high[3], .9, 'its end after two flips'); near(high[3] - high[0], 2.6, 'and the video went on')
  await page.js('video.pause()'); await wait(200); await page.on('#flip')
  assert.deepEqual(await page.js(`[video.paused, $('flip').ariaChecked]`), [true, 'false'])
  const before = await listen(async () => { await again(); await played(8) })
  assert.equal(before[3000].length, 0); console.log('ok   the old line on request')
  assert.deepEqual(page.errors, [])
  await page.js('video.pause()'); await page.on('#done'); await ended
  const [{ replaces, take: line }] = JSON.parse(out).notes; assert.ok(line.file === take && replaces.from === 3.9 && Math.abs(replaces.to - 6.1) < .06, out); console.log('ok   the agent gets the place', JSON.stringify(replaces))
} finally {
  await browser.quit(); asked.kill('SIGKILL')
  try { process.kill(Number(execFileSync('lsof', ['-ti', `tcp:${JSON.parse(readFileSync(join(home, 'server.json'), 'utf8')).port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }))) } catch { }
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
}
