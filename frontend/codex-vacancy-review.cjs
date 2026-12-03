const fs = require('fs')
const path = require('path')
const net = require('net')
const { spawn } = require('child_process')
const out = path.resolve('..', 'docs', 'vacancy-explorer-review')
fs.mkdirSync(out, { recursive: true })
const profile = fs.mkdtempSync(path.join(out, 'browser-profile-'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function freePort() { return new Promise((resolve, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)) }) }) }
async function connect(url) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let id = 0
  const pending = new Map()
  socket.onmessage = (event) => { const m = JSON.parse(event.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result) } }
  return { send(method, params = {}) { return new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })) }) }, close() { socket.close() } }
}
async function run() {
  const port = await freePort()
  const browser = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  let cdp
  try {
    let tabs
    for (let i = 0; i < 50; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (tabs.length) break } catch {} await sleep(200) }
    if (!tabs?.length) throw new Error('Chrome no pudo iniciar')
    cdp = await connect(tabs[0].webSocketDebuggerUrl)
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
    const entries = []
    const evaluate = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value
    const screenshot = async (name) => { const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(shot.data, 'base64')) }
    for (const mode of ['one', 'multi', 'empty']) {
      for (const width of [1440, 1024, 768, 390, 320]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 950, deviceScaleFactor: 1, mobile: false })
        await cdp.send('Page.navigate', { url: `http://localhost:5173/codex-vacancy-review.html?mode=${mode}` })
        await sleep(1000)
        const item = await evaluate(`({ title:document.title, viewport:innerWidth, scrollWidth:document.documentElement.scrollWidth,
          rows:document.querySelectorAll('ul[aria-label="Vacantes abiertas"] li').length,
          selected:!!document.querySelector('ul[aria-label="Vacantes abiertas"] [aria-current]'),
          panel:!!document.querySelector('article[aria-label^="Detalle de"]'),
          error:!!document.querySelector('[role="alert"]') })`)
        entries.push({ mode, width, ...item })
        await screenshot(`${mode}-${width}`)
        if (mode === 'one' && width === 320) {
          await evaluate(`document.querySelector('summary')?.click()`); await sleep(100); await screenshot('filters-320')
          await evaluate(`document.querySelector('summary')?.click(); document.querySelector('ul[aria-label="Vacantes abiertas"] a')?.click()`); await sleep(500)
          entries.push({ mode: 'detail', width, ...(await evaluate(`({path:location.pathname, scrollWidth:document.documentElement.scrollWidth, viewport:innerWidth, back:!![...document.querySelectorAll('a')].find(a=>a.textContent.includes('Volver a vacantes'))})`)) })
          await screenshot('detail-320')
          await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Postularme')?.click()`); await sleep(100)
          await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Revisar postulación')?.click()`); await sleep(100)
          await evaluate(`document.querySelector('[aria-label="Confirmar postulación"]')?.scrollIntoView({block:'center'})`); await sleep(100)
          await screenshot('confirm-320')
          await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Confirmar postulación')?.click()`); await sleep(300)
          entries.push({ mode:'applied', width, ...(await evaluate(`({success:!![...document.querySelectorAll('a')].find(a=>a.textContent.includes('Ver mi postulación')), scrollWidth:document.documentElement.scrollWidth, viewport:innerWidth})`)) })
        }
      }
    }
    fs.writeFileSync(path.join(out, 'audit.json'), JSON.stringify(entries, null, 2))
    console.log(JSON.stringify(entries))
  } finally {
    if (cdp) cdp.close()
    browser.kill(); await sleep(500)
    if (path.resolve(profile).startsWith(path.resolve(out) + path.sep)) { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }) } catch {} }
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
