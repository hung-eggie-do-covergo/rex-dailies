// A throwaway Chrome without sound or window, for the tests.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function until(what, check, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) { const value = await check(); if (value) return value }
  throw new Error(`Waited too long for ${what}`)
}

export async function chrome(...flags) {
  const profile = mkdtempSync(join(tmpdir(), 'rex-dailies-chrome-')), file = join(profile, 'DevToolsActivePort')
  const child = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', flags.includes('--disable-audio-output') ? '--hide-scrollbars' : '--mute-audio', '--no-first-run', '--use-mock-keychain', '--remote-debugging-port=0', ...flags, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  await until('Chrome', () => existsSync(file) && readFileSync(file, 'utf8').includes('\n'))
  const port = readFileSync(file, 'utf8').split('\n')[0]
  return {
    async open(url, { width = 1180, height = 820, dark = false, touch = false } = {}) {
      const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
      const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(), errors = []
      await new Promise(resolve => { socket.onopen = resolve })
      let last = 0
      socket.onmessage = ({ data }) => {
        const { id, result, error, method, params } = JSON.parse(data)
        if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
        waiting.get(id)?.(error ? { error } : result)
      }
      const send = (method, params = {}) => new Promise(resolve => { waiting.set(++last, resolve); socket.send(JSON.stringify({ id: last, method, params })) })
      const js = async code => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true })
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        return result.value
      }
      const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }) }
      const box = selector => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      const look = ({ width, height, dark }) => Promise.all([send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: touch }),
        send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })])
      await send('Runtime.enable'); await send('Page.enable'); await look({ width, height, dark })
      await send('Page.navigate', { url })
      return {
        send, js, click, look, errors,
        on: async selector => { const [x, y, w, h] = await box(selector); await click(x + w / 2, y + h / 2) },
        spot: async (x, y) => { const r = await box('#picture'); await click(r[0] + r[2] * x, r[1] + r[3] * y) },
        draw: async points => {
          const r = await box('#picture')
          for (const [i, [x, y]] of [...points, points.at(-1)].entries()) await send('Input.dispatchMouseEvent', { type: !i ? 'mousePressed' : i === points.length ? 'mouseReleased' : 'mouseMoved', x: r[0] + r[2] * x, y: r[1] + r[3] * y, button: 'left', buttons: 1, clickCount: 1 })
        },
        type: text => send('Input.insertText', { text }),
        shot: async file => writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
        close: () => fetch(`http://127.0.0.1:${port}/json/close/${target.id}`),
      }
    },
    async quit() { const gone = new Promise(resolve => child.on('exit', resolve)); child.kill(); await gone; rmSync(profile, { recursive: true, force: true, maxRetries: 5 }) },
  }
}
