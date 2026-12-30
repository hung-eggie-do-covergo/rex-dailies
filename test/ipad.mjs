// Drags a finger over the notes and the recorder on a simulated iPad, in WebKit, with a made-up microphone and no sound. Nothing may move when it fits.
// Run with: node test/ipad.mjs REX-BROWSER-FOLDER SIMULATOR-ID WORK-FOLDER   (the simulator is booted, and Drag is built there, as docs/testing.md says)
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { until } from './browser.mjs'
import { ask, opened, stop } from './together.mjs'

const [, , , simulator, work] = process.argv, app = join(work, 'Harness.app'), id = 'test.dailies.harness'
const watch = `const sleep = ms => new Promise(r => setTimeout(r, ms)), D = () => front.frame.contentDocument, R = () => D().querySelector('iframe').contentDocument, steps = []
  const until = async (what, f) => { steps.push(what); for (let i = 0; i < 300; i++) { try { const v = await f(); if (v) return v } catch {} await sleep(100) } throw new Error('no ' + what) }
  const tap = (doc, label) => until(label, () => { const b = [...doc().querySelectorAll('button')].find(b => b.checkVisibility() && (b.id === label || b.textContent.trim().startsWith(label))); b?.click(); return !!b })
  try {
    await until('the draft', () => front.app === 'rex-dailies' && D().querySelector('video').readyState >= 1); await until('landscape', () => innerWidth > innerHeight); await sleep(500)
    await tap(D, 'Note here'); const area = D().querySelector('textarea'); area.value = 'We spun up 3 servers in my garage, and then it broke.'; area.dispatchEvent(new Event('input')); area.blur()
    await tap(D, 'Record it'); await until('the recorder', () => R().body.innerText.includes('Not recorded yet')); await sleep(800)
    await tap(R, 'record'); await until('recording', () => front.recording); await sleep(2500); await tap(R, 'record'); await until('the take', () => !front.recording && D().getElementById('strip') && R().getElementById('send').checkVisibility())
    await sleep(1500); D().querySelector('video').pause(); await sleep(800)
    const all = () => [[document.documentElement, 'page'], ...[...D().querySelectorAll('#app, #side, .note, #strip, iframe, video, #controls')].map(e => [e, e.id || e.className || e.tagName]), ...[...R().querySelectorAll('button, #text, #words')].map(e => [e, 'recorder ' + (e.id || e.className)])]
    const place = ([e]) => { const r = (e.isConnected ? e : e.ownerDocument.getElementById(e.id) ?? e).getBoundingClientRect(); return [r.x, r.y] }, them = all(), was = them.map(place), moved = {}, view = visualViewport
    let touches = 0, last = Date.now(); for (const doc of [document, D(), R()]) doc.addEventListener('touchstart', () => { touches++; last = Date.now() }, { capture: true, passive: true })
    const began = Date.now(), side = D().getElementById('side'), inside = R().getElementById('send').getBoundingClientRect().bottom + D().querySelector('iframe').getBoundingClientRect().top - side.getBoundingClientRect().bottom
    while (Date.now() - began < 90000 && (Date.now() - last < 6000 || !touches)) { await new Promise(requestAnimationFrame); them.forEach((one, i) => { const [x, y] = place(one), off = Math.hypot(x - was[i][0], y - was[i][1]); if (off > (moved[one[1]] ?? .4)) moved[one[1]] = Math.round(off * 10) / 10 }); const v = Math.hypot(view.offsetLeft, view.offsetTop); if (v > (moved.view ?? .4)) moved.view = v }
    return JSON.stringify({ window: [innerWidth, innerHeight], touches, more: side.scrollHeight - side.clientHeight, sendBelowPanel: Math.round(inside), moved, selected: [document, D(), R()].map(doc => doc.getSelection()?.toString().trim()).filter(Boolean), line: D().getElementById('line').getAttribute('aria-valuenow') })
  } catch (error) { return JSON.stringify({ error: String(error), steps, text: document.body.innerText.slice(0, 200) }) }`
try {
  mkdirSync(app, { recursive: true })
  execFileSync('xcrun', ['-sdk', 'iphonesimulator', 'swiftc', '-target', 'arm64-apple-ios26.0-simulator', '-parse-as-library', new URL('webkit/Harness.swift', import.meta.url).pathname, '-o', join(app, 'Harness')])
  const keys = { CFBundleIdentifier: id, CFBundleExecutable: 'Harness', CFBundleName: 'Harness', CFBundleVersion: '1', CFBundleShortVersionString: '1', MinimumOSVersion: '26.0', NSMicrophoneUsageDescription: 'Test' }
  writeFileSync(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${Object.entries(keys).map(([key, value]) => `<key>${key}</key><string>${value}</string>`).join('')}<key>UIDeviceFamily</key><array><integer>2</integer></array><key>UILaunchScreen</key><dict/><key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict><key>UISupportedInterfaceOrientations</key><array>${['Portrait', 'PortraitUpsideDown', 'LandscapeLeft', 'LandscapeRight'].map(way => `<string>UIInterfaceOrientation${way}</string>`).join('')}</array><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>`)
  execFileSync('codesign', ['-s', '-', '-f', app], { stdio: 'ignore' }); execFileSync('xcrun', ['simctl', 'install', simulator, app])
  ask('draft.mp4', '30.mp4'); const link = /url=(\S+)/.exec(await until('a page to open', () => opened()[0], 30_000))[1]
  let said = ''
  const shown = spawn('xcrun', ['simctl', 'launch', '--console-pty', '--terminate-running-process', simulator, id], { env: { ...process.env, SIMCTL_CHILD_URL: link, SIMCTL_CHILD_JS: watch } }); shown.stdout.on('data', data => { said += data })
  const products = join(work, 'dd/Build/Products'), run = join(products, readdirSync(products).find(name => name.endsWith('.xctestrun')))
  const drags = spawn('xcodebuild', ['test-without-building', '-xctestrun', run, '-destination', `id=${simulator}`]); let log = ''; for (const out of [drags.stdout, drags.stderr]) out.on('data', data => { log += data })
  drags.on('close', code => { if (code) console.log('drags:', log.split('\n').filter(line => /error|failed/i.test(line)).slice(0, 4).join('\n').slice(0, 900)) })
  await until('what the page saw', () => /RESULT|FAIL/.test(said), 150_000)
  const saw = JSON.parse(/(\{.*\})/.exec(said)[1]), good = saw.touches > 20 && !Object.keys(saw.moved).length && !saw.selected.length && saw.more <= 0 && saw.sendBelowPanel <= 0
  if (process.env.PICTURE) execFileSync('xcrun', ['simctl', 'io', simulator, 'screenshot', process.env.PICTURE], { stdio: 'ignore' })
  console.log(good ? 'ok  ' : 'BAD ', JSON.stringify(saw)); process.exitCode = good ? 0 : 1; await new Promise(done => { drags.exitCode === null ? drags.on('close', done) : done(); setTimeout(done, 20_000).unref() }); shown.kill()
} catch (error) { console.log('BAD ', error.message); process.exitCode = 1 } finally { try { execFileSync('xcrun', ['simctl', 'terminate', simulator, id], { stdio: 'ignore' }) } catch { } await stop() }
