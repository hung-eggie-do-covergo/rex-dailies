// The two clips in the README: the real page and the real programs, with a made-up film, made-up speech and scripted taps.
// Needs ../rex-recorder for its pretend microphone, and a rex-recorder in PATH.
//   node docs/banner/clips.mjs point|say OUT.gif      with say also OUT.speak.png and OUT.saved.png, for the badges
//   node docs/banner/clips.mjs film OUT.mp4           only the film
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chrome } from '../../test/browser.mjs'

const [which, out] = process.argv.slice(2), here = new URL('.', import.meta.url).pathname, line = 'Long before coffee was invented.'
process.env.WORK = 'jurassic'; process.env.PROGRAM ??= execFileSync('which', ['rex-recorder'], { encoding: 'utf8' }).trim()
const { browser: start, env, folder, sleep, speech, until, work } = await import(resolve(here, '../../../rex-recorder/tests/browser/tools.mjs'))
const shots = process.env.SHOTS = join(folder, 'shots'), frames = join(folder, 'film'), home = join(folder, 'dailies'), SIZE = [820, 565], RATE = 12.5
mkdirSync(shots); mkdirSync(frames)

// The film: a slow move to the right, until there is a cup in the Jurassic.
const FILM = 12, FPS = 24, studio = await chrome(), scene = await studio.open(`file://${here}scene.svg`, { width: 480, height: 360 })
await scene.js(`{ const svg = document.documentElement, all = [...svg.children], smoke = all.find(one => one.getAttribute('fill') === '#f3a9a0'), dino = all.find(one => one.getAttribute('transform') === 'translate(30 40)'), stars = all.find(one => one.getAttribute('fill') === '#fff')
  window.show = t => { const part = Math.min(1, t / 7), ease = part * part * (3 - 2 * part), wide = 1240 + 200 * ease, high = wide * .75
    svg.setAttribute('viewBox', [480 * ease, (1080 - high) * .8, wide, high].join(' '))
    dino.setAttribute('transform', 'translate(' + (30 - 5 * t) + ' ' + (40 + 5 * Math.sin(t * 2.4)) + ') rotate(' + Math.sin(t * 1.2) * .7 + ' 850 850)')
    smoke.setAttribute('transform', 'translate(' + 7 * t + ' ' + -5 * t + ')'); stars.setAttribute('opacity', .7 + .3 * Math.sin(t * 3)) } }`)
for (let i = 0; i < FILM * FPS; i++) { await scene.js(`show(${i / FPS})`); await scene.shot(join(frames, `${String(i).padStart(4, '0')}.png`)) }
await studio.quit()
const voice = speech('old', 'A very long time ago.', { lead: 5, tail: 6, hiss: .0002 })
execFileSync('ffmpeg', ['-v', 'error', '-framerate', FPS, '-i', join(frames, '%04d.png'), '-i', voice, '-t', FILM, '-pix_fmt', 'yuv420p', '-crf', 14, '-c:a', 'aac', join(work, 'first-cut.mp4')])
if (which === 'film') { copyFileSync(join(work, 'first-cut.mp4'), out); process.exit(0) }

const asked = spawn(resolve(here, '../../target/release/rex-dailies'), ['first-cut.mp4', '--no-open'], { cwd: work, env: { ...env, REX_DAILIES_HOME: home } })
let answer = '', log = ''; asked.stdout.on('data', data => { answer += data }); asked.stderr.on('data', data => { log += data })
const ended = new Promise(done => asked.on('close', done))
process.prependListener('exit', () => { asked.kill('SIGKILL'); try { execFileSync('sh', ['-c', `kill $(lsof -ti tcp:${JSON.parse(readFileSync(join(home, 'server.json'))).port} -sTCP:LISTEN)`]) } catch { } })
const device = await start(speech('new', line, { lead: .9, tail: 9 })), page = await device.open(await until(() => /http:\S+/.exec(log)?.[0], 'the link', 25_000), SIZE, true)
await page.size(...SIZE, true, 2)
const top = code => page.js(code, true)
await until(() => top('typeof info === "object" && video.readyState >= 3'), 'the video')

// The finger, and the agent's terminal over a corner of the page.
await top(`document.head.insertAdjacentHTML('beforeend', '<style>#finger{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px;border-radius:50%;background:#ffffff59;border:2.5px solid #fff;box-shadow:0 0 0 1.5px #0007,0 2px 8px #0008;z-index:99;pointer-events:none;opacity:0;transition:transform .55s cubic-bezier(.4,0,.2,1),opacity .2s,scale .12s} #finger.down{scale:.72;background:#ffffffb0} #agent{position:fixed;right:14px;bottom:14px;width:610px;z-index:98;pointer-events:none;border-radius:14px;padding:13px 18px 15px;background:#26262a;color:#e8e8ea;font:16px/1.5 ui-monospace,Menlo,monospace;box-shadow:0 0 0 1px #ffffff26,0 18px 50px #000c;transition:translate .45s cubic-bezier(.2,.8,.2,1),opacity .3s;white-space:pre-wrap} #agent.off{translate:0 40px;opacity:0} #agent small{display:block;font:13px system-ui;color:#9a9aa2;margin-bottom:5px} #agent i{font-style:normal;color:#ff9a62} #agent div{display:flex;gap:14px;align-items:center} #agent img{width:150px;height:112px;object-fit:cover;object-view-box:inset(42% 8% 4% 38%);border-radius:6px;flex:none}</style>'); document.body.insertAdjacentHTML('beforeend', '<div id=finger style="transform:translate(410px,300px)"></div><div id=agent class=off></div>')`)
const say = html => top(`$('agent').innerHTML = ${JSON.stringify(`<small>jurassic</small>${html}`)}; $('agent').className = ''`), hide = () => top(`$('agent').className = 'off'`)
// Pressed by script: while pictures are taken, a click by place can land beside its button.
const button = name => `[...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(name)} && !b.disabled && b.offsetParent)`
const spotOf = name => page.js(`(() => { const b = ${button(name)}; if (!b) return; const r = b.getBoundingClientRect(), f = frameElement?.getBoundingClientRect() ?? { x: 0, y: 0 }; return [f.x + r.x + r.width / 2, f.y + r.y + r.height / 2] })()`)
const finger = async ([x, y]) => { await top(`$('finger').style.opacity = 1; $('finger').style.transform = 'translate(${x}px,${y}px)'`); await sleep(650) }
const press = async act => { await top(`$('finger').className = 'down'`); await sleep(110); await act(); await sleep(90); await top(`$('finger').className = ''`) }
const tap = async name => { await finger(await until(() => spotOf(name), name)); await press(() => page.js(`${button(name)}.click()`)); await sleep(250) }
/** A place in the picture. */
const point = async (x, y) => { const at = await top(`(() => { const r = $('picture').getBoundingClientRect(); return [r.x + r.width * ${x}, r.y + r.height * ${y}] })()`); await finger(at); await press(() => top(`$('picture').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: ${at[0]}, clientY: ${at[1]} }))`)) }
const lift = () => top(`$('finger').style.opacity = 0`)
const type = async text => { for (const letter of text) { await top(`document.activeElement.dataset.key && document.execCommand('insertText', false, ${JSON.stringify(letter)})`); await sleep(45) } }

const taken = []; let on = true
const film = async () => { while (on) { const at = Date.now(), name = String(taken.length).padStart(5, '0'); await page.shot(name); taken.push([name, at]); await sleep(Math.max(0, 1000 / RATE - (Date.now() - at))) } }

if (which === 'point') {
  await say('<i>●</i> The first cut is ready. Have a look.'); await sleep(500)
  const filming = film()
  await sleep(1700); await hide(); await tap('Play'); await lift()
  await until(() => top('shown > 146'), 'the cup', 20_000)
  await point(.5, .5); await sleep(700)
  await point(.68, .735); await sleep(400); await lift()
  await type('Who left a coffee cup in the Jurassic?'); await sleep(900)
  await tap('Send 1 note'); await lift(); await ended
  const { notes: [note], stills } = JSON.parse(answer), still = readFileSync(join(stills, note.still)).toString('base64'); console.log(answer)
  await sleep(500)
  const got = `<div><img src="data:image/jpeg;base64,${still}"><span>“${note.text}”<br><i>frame ${note.frame}, x ${note.x}, y ${note.y}</i></span></div>`
  await say(got); await sleep(2300); await say(`${got}<i>●</i> Got it. Taking the cup out.`); await sleep(2600)
  on = false; await filming
} else {
  const still = async name => { await page.shot(name); execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(shots, `${name}.png`), '-vf', 'scale=1440:-1:flags=lanczos', '-update', 1, resolve(`${out}.${name}.png`)]) }
  await top('seekTo(125)'); await until(() => top('shown === 125'), 'the frame'); await sleep(400)
  const filming = film()
  await sleep(700); await tap('Note here'); await lift(); await type(line); await sleep(500)
  await tap('Record it'); page.framed = true; await until(() => top('parseInt(recorder?.style.height) > 100'), 'its height'); await sleep(900)
  const record = () => page.js(`document.getElementById('record').getAttribute('aria-label')`)
  await tap(await record()); await page.word('Speak'); await sleep(300); await lift(); await sleep(1900); await still('speak'); await sleep(500); await tap(await record()); await lift(); await page.word('Saved')
  await until(() => top('!video.paused && !!playing'), 'the take in the draft', 15_000); await until(() => top('video.paused'), 'its end', 15_000); await sleep(700); await still('saved')
  await tap('Use this take'); page.framed = false; await lift(); await page.says('Recorded, word for word.'); await sleep(2600)
  on = false; await filming
}
// The pictures came when they could. Each one stays until the next, at an even rate.
const list = taken.map(([name, at], i) => `file '${join(shots, name)}.png'\nduration ${((taken[i + 1]?.[1] ?? at + 80) - at) / 1000}`).join('\n')
writeFileSync(join(folder, 'list.txt'), list); console.log(`${taken.length} pictures in ${(taken.at(-1)[1] - taken[0][1]) / 1000} s`, page.errors)
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(folder, 'list.txt'), '-filter_complex', `fps=${RATE},scale=900:620:flags=lanczos,split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, resolve(out)])
process.exit(0)
