// The picture of the page in the banner: the real program with a made-up film. Then banner.mjs puts it in place.
//   node docs/banner/page.mjs FOLDER     makes FOLDER/page.png
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chrome, until, wait } from '../../test/browser.mjs'

const out = process.argv[2], work = mkdtempSync(join(tmpdir(), 'rex-dailies-banner-')), here = new URL('.', import.meta.url).pathname, folder = join(work, 'jurassic'), home = join(work, 'home')
mkdirSync(folder); mkdirSync(out, { recursive: true })
const browser = await chrome(), film = await browser.open(`file://${here}scene.svg`, { width: 720, height: 540 })
await wait(500); await film.shot(join(work, 'scene.png')); await film.close()
spawnSync('ffmpeg', ['-v', 'error', '-loop', '1', '-i', join(work, 'scene.png'), '-t', '24', '-r', '24', '-pix_fmt', 'yuv420p', '-crf', '12', join(folder, 'first-cut.mp4')], { stdio: 'inherit' })
const ask = spawn(new URL('../../target/release/rex-dailies', import.meta.url).pathname, ['first-cut.mp4', '--no-open'], { cwd: folder, env: { ...process.env, REX_DAILIES_HOME: home, REX_WAITING_HOME: join(work, 'waiting'), REX_BLOCK: '' } })
let said = ''; ask.stderr.on('data', data => { said += data })
try {
  const link = await until('the link', () => /http:\S+/.exec(said)?.[0]), page = await browser.open(link, { width: 912, height: 648, dark: true })
  await page.send('Emulation.setDeviceMetricsOverride', { width: 912, height: 648, deviceScaleFactor: 1520 / 912, mobile: false })
  await until('the video', () => page.js('video.readyState >= 3'))
  const note = async (at, text, spot) => {
    await page.js(`seekTo(${at})`); await wait(400); await (spot ? page.spot(...spot) : page.js(`[...document.querySelectorAll('button')].find(one => one.textContent.trim() === 'Note here').click()`))
    await wait(300); await page.type(text); await wait(500)
  }
  await note(96, 'Lovely light. Hold this a second longer.')
  await note(301, 'Who left a coffee cup in the Jurassic?', [.847, .73]); await wait(800)
  // The edge that rex-browser draws around a page, in the colours of the logo.
  await page.js(`document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;inset:0;z-index:99;pointer-events:none;border:3px solid transparent;border-radius:14px;background:linear-gradient(45deg,#5cc4ff,#aa8bff 25%,#ce6efd 45%,#f16596 63%,#ff7943 80%,#ffc300) border-box;mask:linear-gradient(#000 0 0) padding-box exclude,linear-gradient(#000 0 0) border-box"></div>')`)
  await page.shot(join(out, 'page.png'))
} finally {
  await browser.quit(); ask.kill()
  try { spawnSync('sh', ['-c', `kill $(lsof -ti tcp:${JSON.parse(readFileSync(join(home, 'server.json'))).port} -sTCP:LISTEN)`]) } catch { }
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
