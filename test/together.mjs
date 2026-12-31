// The real rex-browser, rex-recorder and rex-dailies on throwaway data, with a pretend rex and a pretend microphone.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chrome, wait } from './browser.mjs'
import { clip } from './clips.mjs'

export const folder = mkdtempSync(join(tmpdir(), 'rex-dailies-tabs-')), bin = join(folder, 'bin'), log = join(folder, 'rex.txt'), code = join(folder, 'code'), queue = join(folder, 'waiting')
cpSync(resolve(process.argv[2] ?? '../rex-browser'), code, { recursive: true, filter: path => !/\/(\.git|dist)(\/|$)/.test(path) })
// Not the port of the one in use.
const web = join(code, 'lib/web.mjs'), text = readFileSync(web, 'utf8'); assert.ok(text.includes('listen(47392)')); writeFileSync(web, text.replace('listen(47392)', 'listen(0)'))
for (const path of [bin, queue]) mkdirSync(path)
writeFileSync(log, ''); writeFileSync(join(folder, 'devices.json'), JSON.stringify({ clients: [{ client_id: 'client:0', connection_state: 'connected', connected_at: '2026-01-01', info: { label: 'iPad' } }] }))
const script = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
script('rex', `echo "$@" >> '${log}'\ncase "$1" in client) cat '${folder}/devices.json';; forward) echo '{"forwards":[]}';; -C) exit 0;; *) exit 1;; esac`)
script('rex-browser-do', `exec '${code}/rex-browser-do' --profile '${folder}/profile' "$@"`)
const program = process.env.DAILIES ?? new URL('../target/release/rex-dailies', import.meta.url).pathname; symlinkSync(program, join(bin, 'rex-dailies'))
symlinkSync(process.env.PROGRAM ?? execFileSync('which', ['rex-recorder'], { encoding: 'utf8' }).trim(), join(bin, 'rex-recorder'))
const { REX_BLOCK, CLAUDE_JOB_DIR, CLAUDE_CODE_SESSION_ID, ...rest } = process.env, ports = String(30000 + process.pid % 9000)
export const env = { ...rest, PATH: `${bin}:${rest.PATH}`, REX_WAITING_HOME: queue, REX_DAILIES_HOME: join(folder, 'review'), REX_RECORDER_HOME: join(folder, 'recorder'), REX_RECORDER_PORT: ports }
export const agents = [], ask = (name, source, ...more) => {
  const child = spawn(program, [clip(join(folder, name), source, 9), ...more], { env, cwd: folder }), asked = { child, out: '', log: '' }
  child.stdout.on('data', data => { asked.out += data }); child.stderr.on('data', data => { asked.log += data })
  asked.ended = new Promise(done => child.on('close', done)); agents.push(child)
  return asked
}
export const waiting = queue
export const browser = await chrome('--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream')
export const opened = () => readFileSync(log, 'utf8').split('\n').filter(line => line.includes('url.open'))
export async function stop() {
  for (const agent of agents) agent.kill()
  spawnSync(join(bin, 'rex-browser-do'), ['quit'], { env, timeout: 10_000 }); await browser.quit()
  let mine; try { mine = JSON.parse(readFileSync(join(env.REX_DAILIES_HOME, 'server.json'), 'utf8')).port } catch { }
  // Twice, as a command that still waits for a line starts the recorder's server again.
  for (let turn = 0; turn < 2; turn++, await wait(800)) for (const port of [mine, ports]) for (const pid of port ? spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean) : []) process.kill(Number(pid))
  rmSync(folder, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 })
}
