// How the picture and the notes share the window, at the sizes of an iPad, its Split View, a phone and laptops. In a tab of the real rex-browser.
// Run with: [SHOTS=FOLDER] [DAILIES=PROGRAM] node test/sizes.mjs [the folder of rex-browser's code]
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { until, wait } from './browser.mjs'
import { ask, browser, opened, stop } from './together.mjs'

const sizes = [[1366, 1024], [1210, 834], [1180, 820], [1133, 744], [1024, 768], [1024, 1366], [820, 1180], [768, 1024], [694, 820], [590, 820], [507, 1024], [375, 820], [1470, 830], [1920, 1000], [2560, 1300], [950, 600], [820, 560]]
const D = 'front.frame.contentDocument', R = `${D}.querySelector('iframe').contentDocument`, rows = [], wrong = []
try {
  ask('draft.mp4', '30.mp4')
  const page = await browser.open(/url=(\S+)/.exec(await until('a page to open', () => opened()[0], 30_000))[1], { touch: true })
  await until('the draft', () => page.js(`front?.app === 'rex-dailies' && ${D}.querySelector('video').readyState >= 3`).catch(() => false), 25_000)
  const tap = (doc, label) => until(`the button ${label}`, () => page.js(`(() => { const found = [...${doc}.querySelectorAll('button')].find(one => one.checkVisibility() && (one.id === '${label}' || one.textContent.trim().startsWith('${label}'))); found?.click(); return !!found })()`).catch(() => false))
  const go = async time => { await page.js(`${D}.querySelector('video').currentTime = ${time}`); await wait(250) }
  const look = async state => { for (const [width, height] of sizes) {
    await page.look({ width, height }); await wait(260)
    const at = await page.js(`(() => { const doc = ${D}, box = (element, x = 0, y = 0) => { if (!element?.checkVisibility()) return; const r = element.getBoundingClientRect(); return { x: r.x + x, y: r.y + y, right: r.right + x, bottom: r.bottom + y, width: r.width, height: r.height } }
      const side = doc.getElementById('side'), frame = doc.querySelector('iframe'), inside = frame?.contentDocument, f = frame && box(frame)
      return { video: box(doc.querySelector('video')), side: box(side), first: side.scrollTop ? undefined : box(doc.querySelector('.note')), controls: box(doc.getElementById('controls')), last: Math.max(...[...side.querySelectorAll('.note, #empty')].filter(one => one.checkVisibility()).map(one => one.getBoundingClientRect().bottom)),
        record: f && box(inside.getElementById('record'), f.x, f.y), label: f && box(inside.getElementById('under'), f.x, f.y), send: f && box(inside.getElementById('send'), f.x, f.y), close: f && box(inside.getElementById('close'), f.x, f.y), over: [side.scrollWidth - side.clientWidth, side.scrollHeight - side.clientHeight, doc.defaultView.getComputedStyle(side).overflowY], low: inside?.body.classList.contains('low'), words: f && box(inside.getElementById('text'), f.x, f.y), window: [doc.documentElement.clientWidth, doc.documentElement.clientHeight] } })()`)
    const { over: [across, down, scrolls], send, close, low } = at, { video, side, first, record, label, words, last } = at, stacked = side.y > video.bottom, bad = what => wrong.push(`${state} ${width}x${height}: ${what}`), full = at.window[0] - 28
    rows.push([state, `${width}x${height}`, stacked ? 'under' : 'beside', `video ${Math.round(video.width)}x${Math.round(video.height)}`, `side ${Math.round(side.width)}x${Math.round(side.height)}`, record ? `button to ${Math.round(label.bottom)} of ${Math.round(side.bottom)}${low ? ', low' : ''}` : '', down > 0 ? `${down} px more` : ''].join('  '))
    if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, `${state}-${width}x${height}.png`))
    if (stacked && video.width < full - 4 && side.bottom - last > 80) bad(`${Math.round(side.bottom - last)} px of nothing under the notes, and the picture is only ${Math.round(video.width)} of ${full} wide`)
    if (stacked && !record && video.height < Math.min(full * 9 / 16, 200) - 2) bad(`the picture is only ${Math.round(video.height)} tall`)
    if (!stacked && Math.abs(video.y - (first ?? side).y) > 7) bad(`the picture starts ${Math.round(video.y - (first ?? side).y)} px from the notes' top`)
    if (side.width > 461 && !stacked) bad(`the notes are ${side.width} wide`)
    if (video.right > at.window[0] || side.right > at.window[0] + 1) bad('wider than the window')
    if (record && (record.y < side.y || label.bottom > side.bottom + 1 || label.bottom > at.window[1])) bad(`the red button or its label is cut off, ${Math.round(label.bottom - side.bottom)} px`)
    if (across > 0) bad(`${across} px to the side`)
    if ((scrolls === 'auto') !== down > 0) bad(`${scrolls}, with ${down} px more`)
    // In a very low window one scrolls to these, but never to the red button.
    if (record && height > 560) for (const [name, button] of Object.entries({ 'Use this take': send, Close: close })) if (button && button.bottom > side.bottom + 1) bad(`${name} is cut off, ${Math.round(button.bottom - side.bottom)} px`)
    if (record && down > 0 && width >= 1024) bad(`${down} px too tall for an iPad on its side`)
    // A finger that drags where everything fits moves nothing.
    if (down <= 0 && width >= 1024 && width <= 1210 && height < 900) {
      const where = `JSON.stringify([...${D}.querySelectorAll('#side, .note, iframe, video, #controls')${record ? `, ...${R}.querySelectorAll('button, #text')` : ''}].map(one => { const r = one.getBoundingClientRect(); return [r.x, r.y] }).concat([[scrollX, scrollY]]))`, was = await page.js(where)
      for (const [x, y] of [[side.x + 60, side.y + 12], ...record ? [[words.x + words.width / 2, words.y + 20]] : []]) for (const [xDistance, yDistance] of [[0, -160], [0, 160], [-120, 0], [120, 0], [-100, -100]]) {
        await page.send('Input.synthesizeScrollGesture', { x, y: y + 47, xDistance, yDistance, gestureSourceType: 'touch', speed: 3000, preventFling: true })
        const now = await page.js(where); if (now !== was) { bad(`a drag of ${xDistance},${yDistance} on the ${y === side.y + 12 ? 'panel' : 'recorder'} moves something`); break }
      }
    }
    if (record && words.bottom < side.y + 20) bad('the line to say is out of sight')
  } await page.look({ width: 1180, height: 820 }); await wait(250) }
  await look('none')
  await go(2); await tap(D, 'Note here'); await page.js(`${D}.querySelector('textarea').focus()`); await page.type('We spun up 3 servers in my garage, and then it broke.'); await look('one')
  // The picture stays while he types a line more, at a size where they share the room.
  await page.look({ width: 694, height: 820 }); await wait(300)
  const tall = () => page.js(`Math.round(${D}.querySelector('video').getBoundingClientRect().height)`), heights = [await tall()]
  for (let i = 0; i < 8; i++) { await page.type(' and then it was slow, so I looked at what it did, and it was the disk again'); await wait(120); heights.push(await tall()) }
  rows.push(`typing 8 lines: ${heights.join(' ')}`); if (new Set(heights).size > 5) wrong.push(`the picture moves at nearly every line: ${heights}`)
  await page.js(`(() => { const area = ${D}.querySelector('textarea'); area.value = 'We spun up 3 servers in my garage, and then it broke.'; area.dispatchEvent(new (${D}.defaultView.Event)('input')) })()`)
  await page.look({ width: 1180, height: 820 }); await tap(D, 'Record it'); await until('the recorder', () => page.js(`${R}.body.innerText.includes('Not recorded yet')`).catch(() => false)); await wait(600); await look('rec')
  await tap(R, 'record'); await until('it to record', () => page.js('front.recording === true')); await wait(1800); await look('speak'); await tap(R, 'record'); await until('it to be over', () => page.js('front.recording === false'))
  await until('the take to play', () => page.js(`!!${D}.getElementById('strip') && !${D}.querySelector('video').paused`)); await page.js(`${D}.querySelector('video').pause()`); await wait(400); await look('took')
  await tap(R, 'Use this take'); await until('the take', () => page.js(`!${D}.querySelector('iframe')`)); await look('used')
  for (let i = 0; i < 9; i++) { await go(3 + i * .5); await tap(D, 'Note here'); await page.js(`${D}.querySelector('textarea').focus()`); await page.type(`Note ${i + 2}: this part is too slow`) }
  await look('ten')
  await page.look({ width: 950, height: 600 }); await page.js(`${D}.activeElement.blur()`); await wait(400)
  const scrolled = () => page.js(`${D}.getElementById('side').scrollTop`); await page.js(`${D}.getElementById('side').scrollTop = 0`)
  await page.send('Input.synthesizeScrollGesture', { x: 760, y: 450, xDistance: 0, yDistance: -200, gestureSourceType: 'touch', speed: 1500 }); if (await scrolled() < 60) wrong.push(`ten notes don't scroll under a finger: ${await scrolled()}`)
  assert.deepEqual(page.errors, [])
} catch (error) { wrong.push(error.stack.slice(0, 600)) } finally { await stop() }
console.log(rows.join('\n')); console.log(wrong.length ? `\nBAD\n${wrong.join('\n')}` : '\nok   all sizes'); process.exitCode = wrong.length ? 1 : 0
