// A draft as a tab in the page of the real rex-browser, with the real rex-recorder in a note, a pretend rex and a pretend microphone.
// Run with: node test/with-browser.mjs [the folder of rex-browser's code]
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { until, wait } from './browser.mjs'
import { agents, ask, browser, opened, stop, waiting as queue } from './together.mjs'

const step = what => console.log('ok  ', what)
let page
try {
  const first = ask('first.mp4', '30.mp4')
  const link = /url=(\S+)/.exec(await until('a page to open', () => opened()[0], 30_000))[1]
  page = await browser.open(link)
  // Only what is on the page, as their rules for scripts forbid eval in the frames.
  const D = 'front.frame.contentDocument', R = `${D}.querySelector('iframe').contentDocument`
  const press = (doc, label) => page.js(`(() => { const found = [...${doc}.querySelectorAll('button')].find(one => one.checkVisibility() && (one.id === ${JSON.stringify(label)} || one.textContent.trim().startsWith(${JSON.stringify(label)}))); found?.click(); return !!found })()`)
  const tap = (doc, label) => until(`the button ${label}`, () => press(doc, label).catch(() => false))
  const shot = async name => { if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, `b-${name}.png`)) }
  const video = `${D}.querySelector('video')`, bring = name => page.js(`bring([...tools.values()].find(({ title, name }) => JSON.stringify([title, name]).includes('${name}')))`)
  await until('the draft', () => page.js(`front?.app === 'rex-dailies' && ${video}.readyState >= 3`).catch(() => false), 25_000)
  assert.ok(first.log.includes('Sent to iPad') || await until('it to say so', () => /Sent to|Their page is open/.test(first.log))); step('the draft is a tab')

  await page.js(`${video}.currentTime = 3`); await until('the frame', () => page.js(`!${video}.seeking`)); await wait(300)
  await tap(D, 'Note here'); await page.js(`${D}.querySelector('textarea').focus()`); await page.type('We spun up 3 servers.')
  const second = ask('second.mp4', 'ntsc.mp4'); await until('two tabs', () => page.js('tools.size === 2'))
  assert.equal(await page.js(`front.id === [...tools.values()][0].id`), true, 'a second draft takes nothing from the front')
  await page.js(`${video}.play()`); await wait(600); const old = await page.js(`(window.was = ${video}, was.currentTime)`)
  await bring('second'); await until('it to pause behind', () => page.js('was.paused')); assert.equal(await page.js('was.ended'), false, 'it played on to its end behind the other tab'); await until('the second draft', () => page.js(`${video} !== was && ${video}.readyState >= 3`).catch(() => false))
  const stopped = await page.js('was.currentTime'); await wait(500); await bring('first')
  assert.deepEqual(await page.js(`[${video} === was, was.currentTime === ${stopped}, ${D}.querySelector('textarea').value]`), [true, true, 'We spun up 3 servers.']); // A pause goes to the frame that is on the screen, so it may be up to a frame back.
  assert.ok(stopped > old - 2 / 30, `${old} to ${stopped}`)
  step('it pauses behind another tab, and comes back at the same moment with the note')

  await tap(D, 'Record it'); await until('the recorder in the note', () => page.js(`${R}.body.innerText.includes('We spun up 3 servers.')`).catch(() => false)); await wait(800)
  await tap(R, 'record'); await until('the tab to know that it records', () => page.js('front.recording === true')); await wait(3000); await shot('records')
  await tap(R, 'record'); await until('it to be over', () => page.js('front.recording === false')); await tap(R, 'Use this take')
  await until('the take', () => page.js(`!${D}.querySelector('iframe') && !!${D}.getElementById('flip')`)); await shot('taken'); step('a line is recorded two frames deep, and the tab knows it')

  await until('Send', () => page.js(`!${D}.getElementById('done').disabled`)); await tap(D, 'done')
  assert.equal(await first.ended, 0); const { notes: [note] } = JSON.parse(first.out)
  assert.ok(note.text === 'We spun up 3 servers.' && existsSync(note.take.file), first.out)
  await until('the next draft to come forward', () => page.js(`tools.size === 1 && front?.app === 'rex-dailies' && front.title.includes('second.mp4') && ${video}.readyState >= 3`).catch(() => false)); await shot('next')
  step('Send gives the agent the note and the take, closes the tab, and brings the next draft')
  await tap(D, 'done'); assert.equal(await second.ended, 0); await until('no tab', () => page.js(`tabs().length === 0 && !front && !document.querySelector('iframe')`))
  await until('an empty queue', () => !readdirSync(queue).some(name => /^rex-dailies-[0-9a-f]{12}\.json$/.test(name)))
  assert.equal(opened().length, 1); const theirs = page.errors.filter(error => error.includes('/recorder/')); if (theirs.length) console.log("note rex-recorder's page had an error:", theirs[0].split('\n')[0])
  assert.deepEqual(page.errors.filter(error => !theirs.includes(error)), []); step('all of it on one page')
} catch (error) {
  console.log('BAD ', error.message, agents.length, await page?.js(`JSON.stringify([...tools.values()].map(({ frame, ...tool }) => tool)) + document.body.innerText.slice(0, 300) + front?.frame.contentDocument.body.innerText.slice(0, 500)`).catch(String), page?.errors)
  if (process.env.SHOTS) await page?.shot(join(process.env.SHOTS, 'b-bad.png')); process.exitCode = 1
} finally {
  await stop()
}
