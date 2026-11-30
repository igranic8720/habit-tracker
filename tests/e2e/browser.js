// What the browser tests stand on: the real production server on a throwaway data folder, and a headless Chrome / Chromium driven
// over its DevTools protocol (Node's own WebSocket: no packages). Set CHROME_PATH if your browser isn't found.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dbFile, query } from '../helpers.js'

const ROOT = path.join(import.meta.dirname, '..', '..')
const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `habits-e2e-${name}-`))
export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// waits for fn() to return something truthy, and returns it
export async function until(fn, what, timeout = 10000) {
  const end = Date.now() + timeout
  for (;;) {
    let value
    try {
      value = await fn()
    } catch {
      value = false // (a file half way through being replaced, a page between loads)
    }
    if (value) return value
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await wait(100)
  }
}

// ends a child process and waits until it has gone (it may have already)
async function ended(child, kill) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const gone = new Promise((r) => child.once('exit', r))
  kill()
  await gone
}
// a temporary folder that can't be removed (the browser still writing to it) is the system's to clear: never worth failing over
function discard(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch {
    /* left in the temp folder */
  }
}

export async function startApp() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('no build: run `npm run test:e2e` (it builds first)')
  const data = temp('data')
  const env = { ...process.env, HOST: '127.0.0.1', HABIT_DATA_DIR: data, MS_CLIENT_ID: '' }
  let server
  const launch = async (port = '0') => {
    server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    server.stdout.on('data', (d) => (out += d))
    return until(() => out.match(/:(\d+) \(data/)?.[1], 'the server')
  }
  const port = await launch()
  const url = `http://127.0.0.1:${port}`
  const api = async (store, body) => {
    const current = await (await fetch(`${url}/api/${store}`)).json()
    if (body === undefined) return current
    const r = await fetch(`${url}/api/${store}`, { method: 'POST', body: JSON.stringify({ ...body, version: current.version }) })
    if (!r.ok) throw new Error(`seeding ${store}: ${r.status}`)
  }
  return {
    url,
    api,
    // what is in the database: every row a query finds, or just the first (undefined when none)
    rows: (sql, ...values) => query(dbFile(data), sql, ...values),
    row: (sql, ...values) => query(dbFile(data), sql, ...values)[0],
    // the server goes away, and comes back at the same address
    down: () => ended(server, () => server.kill()),
    up: () => launch(port),
    async stop() {
      await ended(server, () => server.kill('SIGKILL'))
      discard(data)
    },
  }
}

const findChrome = () =>
  [process.env.CHROME_PATH, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].find((c) => c && spawnSync(c, ['--version']).status === 0)

export async function startBrowser() {
  const bin = findChrome()
  if (!bin) throw new Error('no Chrome or Chromium found (set CHROME_PATH)')
  const profile = temp('chrome')
  // (the sandbox can't start on CI runners or as root; the only pages loaded are the app's own)
  const sandbox = process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : []
  // its own process group, so that its helper processes can be ended with it
  const chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', ...sandbox, 'about:blank'], { stdio: 'ignore', detached: true })
  const kill = () => {
    try {
      process.kill(-chrome.pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
  process.once('exit', kill)
  const stop = async () => {
    await ended(chrome, kill)
    kill() // (any helpers left behind)
    discard(profile)
  }
  const portFile = path.join(profile, 'DevToolsActivePort')
  let port
  try {
    port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0], 'the browser', 20000)
  } catch (e) {
    await stop()
    throw e
  }
  return {
    // setup: a script run in the page before its own
    newPage: async (size, setup) => openPage(await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(), port, size, setup),
    // forgets everything a site has kept in this browser (localStorage among it)
    async clearSite(origin) {
      const page = await openPage(await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(), port)
      await page.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
      await page.close()
    },
    stop,
  }
}

async function openPage(target, port, size = { width: 1440, height: 1000 }, setup) {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let id = 0
  const pending = new Map()
  const errors = []
  const requests = []
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '))
    if (d.method === 'Network.requestWillBeSent') requests.push(d.params.request.url)
    pending.get(d.id)?.(d)
    pending.delete(d.id)
  }
  // (a browser that never answers must fail the test, not stall it)
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the browser did not answer ${method}`)), 20000)
      pending.set(++id, (answer) => {
        clearTimeout(timer)
        resolve(answer)
      })
      ws.send(JSON.stringify({ id, method, params }))
    })
  await send('Runtime.enable')
  await send('Network.enable')
  if (setup) {
    await send('Page.enable')
    await send('Page.addScriptToEvaluateOnNewDocument', { source: setup })
  }
  await send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: size.width < 500 })

  // runs an expression in the page and returns its value
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (r.result?.exceptionDetails) throw new Error(`${expression.slice(0, 120)}\n${r.result.exceptionDetails.exception?.description}`)
    return r.result?.result?.value
  }
  const see = (expression, what = expression, timeout) => until(() => run(expression), what, timeout)
  return {
    send,
    errors,
    requests,
    run,
    see,
    // loads a page of the app and waits until it has drawn (tried again if the load itself failed, e.g. the machine's network changed)
    async open(url) {
      for (let attempt = 1; ; attempt++) {
        await send('Page.navigate', { url: 'about:blank' })
        await send('Page.navigate', { url })
        try {
          return await see(`location.href !== 'about:blank' && !!document.querySelector('main .workspace')`, `${url} to load`, 6000)
        } catch (e) {
          if (attempt === 3) throw e
        }
      }
    },
    // clicks the element an expression finds, once it is there and enabled
    click: (find) => see(`(() => { const el = ${find}; if (!el || el.disabled) return false; el.click(); return true })()`, `to click ${find}`),
    // types into an input / picks in a select the way React notices
    fill: (find, value) =>
      see(
        `(() => { const el = ${find}; if (!el) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`,
        `to fill ${find}`,
      ),
    // closes the tab and waits until it has really gone (until then it can still save, or try to)
    close: async () => {
      await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`)
      ws.close()
      await until(async () => !(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some((t) => t.id === target.id), 'the tab to close')
    },
  }
}
