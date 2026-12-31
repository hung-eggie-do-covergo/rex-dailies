// Says lines of a film again, in a tab of the real rex-browser with the real rex-recorder, a pretend rex and a pretend microphone.
// Run with: [SHOTS=FOLDER] node test/with-steps.mjs [the folder of rex-browser's code]
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { until, wait } from './browser.mjs'
import { ask, browser, folder, opened, stop } from './together.mjs'

const say = (at, end, line) => ({ at, end, text: `“${line}”`, line }), steps = join(folder, 'steps.json')
writeFileSync(steps, JSON.stringify([say(1, 2.5, 'The total is wrong.'), { at: 3, end: 3, text: 'Press Apply' }, say(4, 5, 'Now it is right.'), say(5.5, 7, 'And it is saved.')]))
const D = 'front.frame.contentDocument', R = `${D}.querySelector('iframe').contentDocument`, video = `${D}.querySelector('video')`
let page
try {
  const asked = ask('film.mp4', '30.mp4', '--steps', steps)
  page = await browser.open(/url=(\S+)/.exec(await until('a page to open', () => opened()[0], 30_000))[1], { width: 820, height: 1180, touch: true })
  await until('the film', () => page.js(`front?.app === 'rex-dailies' && ${video}.readyState >= 3`).catch(() => false), 25_000)
  const tap = (doc, label) => until(`the button ${label}`, () => page.js(`(() => { const found = [...${doc}.querySelectorAll('button')].find(one => one.checkVisibility() && !one.disabled && (one.id === '${label}' || one.textContent.includes('${label}'))); found?.click(); return !!found })()`).catch(() => false))
  const shot = async name => { if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, `s-${name}.png`)) }
  const still = async () => { await until('the frame', () => page.js(`!${video}.seeking`)); await wait(300) }
  const record = async (line, name) => {
    await tap(D, 'Record it'); await until(`the recorder with: ${line}`, () => page.js(`${R}.body.innerText.includes(${JSON.stringify(line)})`).catch(() => false)); await wait(600); await shot(`${name}-open`)
    await tap(R, 'record'); await until('it to record', () => page.js('front.recording === true')); await wait(2500)
    await tap(R, 'record'); await until('it to be over', () => page.js('front.recording === false'))
    await until('the take in the film', () => page.js(`!!${D}.getElementById('strip') && !${video}.paused`)); await page.js(`${video}.pause()`); await wait(300); await shot(`${name}-took`)
    await tap(R, 'Use this take'); await until('the take', () => page.js(`!${D}.querySelector('iframe') && !!${D}.getElementById('flip')`)); await shot(`${name}-used`)
  }
  await tap(D, 'The total is wrong.'); await still(); await tap(D, 'Note here'); await record('The total is wrong.', 'one')
  await tap(D, 'Now it is right.'); await still(); await tap(D, 'Note here'); await page.js(`${D}.querySelector('textarea').focus()`); await page.type('in one go')
  await page.js(`${video}.currentTime = 6.8`); await still(); await tap(D, 'until'); await record('Now it is right. And it is saved.', 'two')
  await until('Send', () => page.js(`!${D}.getElementById('done').disabled`)); await tap(D, 'done'); assert.equal(await asked.ended, 0, asked.log)
  const { notes } = JSON.parse(asked.out); console.log(JSON.stringify(notes, null, 1))
  assert.deepEqual(notes.map(({ text, step, replaces, take }) => [text, step, replaces, take.lines, take.asked ?? take.line]), [
    ['The total is wrong.', '“The total is wrong.”', { from: 1, to: 2.5 }, undefined, 'The total is wrong.'],
    ['in one go', '“Now it is right.”', { from: 4, to: 7 }, ['Now it is right.', 'And it is saved.'], 'Now it is right. And it is saved.']])
  assert.ok(notes.every(({ take }) => existsSync(take.file))); assert.deepEqual(page.errors, [])
  console.log('ok   a spoken line and two in one take, each where it belongs')
} catch (error) {
  console.log('BAD ', error.stack, await page?.js(`${D}.body.innerText.slice(0, 600) + (${D}.querySelector('iframe') ? ${R}.body.innerText.slice(0, 400) : '')`).catch(String), page?.errors); process.exitCode = 1
} finally { await stop() }
