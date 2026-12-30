// A new user's way: the lines under Install in the README, in an empty home with a short PATH. Only GitHub's address is replaced, by a server here.
// Then an update with a draft open.
// Run with: ./package.sh && node test/package.mjs
import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chrome, until, wait } from './browser.mjs'
import { clip } from './clips.mjs'

const here = new URL('..', import.meta.url).pathname, HOME = mkdtempSync(join(tmpdir(), 'rex-dailies-home-')), name = 'rex-dailies-macos-arm64.tar.gz', latest = `/hung-eggie-do-covergo/rex-dailies/releases/latest/download/${name}`
// No rex and no other tool of the family can be found from here, so nothing opens on a real device.
const env = { HOME, PATH: `${HOME}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: tmpdir() }, sh = async (line, cwd = HOME) => (await promisify(execFile)('/bin/sh', ['-ec', line], { env, cwd, timeout: 20_000 })).stdout
// GitHub sends on to another address, so the line has to follow that.
const github = http.createServer(({ url }, answer) => url === latest ? answer.writeHead(302, { location: '/file' }).end() : url === '/file' ? answer.end(readFileSync(join(here, 'dist', name))) : answer.writeHead(404).end('Not Found'))
await new Promise(ready => github.listen(0, '127.0.0.1', ready))
const [unpack, links] = readFileSync(join(here, 'README.md'), 'utf8').split('## Install')[1].match(/```sh\n[^]*?```/g).map(block => block.slice(6, -3).replace('https://github.com', `http://127.0.0.1:${github.address().port}`)), home = join(HOME, 'rex-dailies'), again = unpack.match(/^curl.*$/m)[0]
const listening = () => spawnSync('lsof', ['-ti', `tcp:${JSON.parse(readFileSync(join(HOME, 'Library/Application Support/rex-dailies/server.json'), 'utf8')).port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim()
const ok = what => console.log('ok  ', what), browser = await chrome(); let agent
try {
  await sh(unpack + links)
  assert.deepEqual(readdirSync(home), ['LICENSE', 'LICENSE-crates', 'rex-dailies', 'skill'])
  assert.match(await sh('rex-dailies --version; rex-dailies --help; cat ~/.claude/skills/rex-dailies/SKILL.md'), /^rex-dailies \d+\.\d+\.\d+\nUsage: rex-dailies[^]*name: rex-dailies/)
  ok('the lines of the README install it, and it runs')

  const draft = clip(join(HOME, 'draft.mp4'), '30.mp4', 9), fails = (...command) => { const { status, stderr } = spawnSync(command[0], command.slice(1), { env, cwd: HOME, encoding: 'utf8', timeout: 30_000 }); assert.equal(status, 1); return stderr }
  assert.match(fails('/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local"))', join(home, 'rex-dailies'), draft, '--no-open'), /ffprobe is missing on this Mac.*brew install ffmpeg/)
  process.kill(Number(listening())); await wait(300)
  assert.match(fails('rex-dailies', draft), /rex command is missing on this Mac.*superlogical/)
  ok('it says plainly that ffmpeg or Rex is missing')

  agent = spawn(join(HOME, '.local/bin/rex-dailies'), [draft, '--no-open'], { env, cwd: HOME }); let out = '', log = '', code
  agent.stdout.on('data', data => { out += data }); agent.stderr.on('data', data => { log += data }); agent.on('close', ended => { code = ended })
  const page = await browser.open(await until('the link', () => /http:\S+/.exec(log)?.[0])); await until('the video', () => page.js('typeof info === "object" && video.readyState >= 3'))
  const saved = () => until('saving', () => page.js('Object.keys(outbox).length === 0 && !flushing'))
  await page.js('seekTo(40)'); await wait(300); await page.spot(.5, .5); await wait(200); await page.type('Before the update'); await saved(); assert.equal(await page.js('Object.values(notes)[0].text'), 'Before the update')
  const old = listening(), began = Date.now(); await sh(again, home)
  await until('the new server', () => { const now = listening(); return now && now !== old }, 20_000)
  ok(`an update changes over by itself, after ${Math.round((Date.now() - began) / 1000)} s`)
  await page.type(' and after'); await saved(); assert.equal(code, undefined)
  await page.on('#done'); await until('the notes', () => code !== undefined); assert.equal(code, 0); assert.equal(JSON.parse(out).notes[0].text, 'Before the update and after'); assert.deepEqual(page.errors, [])
  ok('the open page and the waiting agent go on, and no word is lost')
} catch (error) { console.log('BAD ', error); process.exitCode = 1 } finally {
  agent?.kill(); github.close(); await browser.quit(); try { process.kill(Number(listening())) } catch { }
  rmSync(HOME, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 })
}
