// A draft as a tab in the real rex-browser's page, for the badge "Better with rex-browser". On throwaway data, as in test/with-browser.mjs.
//   node docs/banner/tab.mjs ../rex-browser FILM.mp4 OUT.png      FILM.mp4 is from: node docs/banner/clips.mjs film FILM.mp4
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { until, wait } from '../../test/browser.mjs'
import { agents, browser, env, folder, opened, stop } from '../../test/together.mjs'

const film = resolve(process.argv[3]), out = resolve(process.argv[4]), cwd = join(folder, 'jurassic')
try {
  mkdirSync(cwd); copyFileSync(film, join(cwd, 'first-cut.mp4'))
  spawn(join(folder, 'bin/rex-browser-do'), ['open', 'https://example.com'], { env, cwd })
  await wait(4000); agents.push(spawn(join(folder, 'bin/rex-dailies'), ['first-cut.mp4'], { env, cwd }))
  const page = await browser.open(/url=(\S+)/.exec(await until('a page to open', () => opened()[0], 30_000))[1], { width: 900, height: 620, dark: true })
  const D = 'front.frame.contentDocument', video = `${D}.querySelector('video')`
  await until('the draft', () => page.js(`front?.app === 'rex-dailies' && ${video}.readyState >= 3`).catch(() => false), 25_000)
  await page.js(`${video}.currentTime = 6.9`); await wait(700)
  await page.js(`(() => { const p = ${D}.getElementById('picture'), r = p.getBoundingClientRect(); p.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.x + r.width * .68, clientY: r.y + r.height * .735 })); ${D}.querySelector('textarea').focus() })()`)
  await page.type('Who left a coffee cup in the Jurassic?'); await wait(700)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 620, deviceScaleFactor: 1.6, mobile: false }); await wait(700)
  await page.shot(out)
} finally { await stop() }
