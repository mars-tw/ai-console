'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const { desktopProfile, configurePreview, previewBackend } = require('../electron/preview.cjs')
const { ensureBackend } = require('../electron/startup.cjs')

test('the double-click launcher and both desktop launch modes agree on isolation', () => {
  const cmd = fs.readFileSync(path.join(__dirname, '..', '啟動連線中心預覽.cmd'), 'utf8')
  assert.match(cmd, /AI_CONSOLE_PREVIEW=1/)
  assert.match(cmd, /electron\.exe" \. --connectivity/)
  assert.doesNotMatch(cmd, /quick-install|quick-launch|current\.json|taskkill/i)
  assert.equal(desktopProfile([], {}, 'candidate').startUrl, 'http://127.0.0.1:5187/?view=connections')
  assert.equal(desktopProfile(['--devspace'], {}, 'candidate').port, 5187)
  assert.equal(desktopProfile([], {}).startUrl, 'http://127.0.0.1:5177/')
  assert.equal(desktopProfile(['--devspace'], {}).startUrl, 'http://127.0.0.1:5177/?view=devspace')
  assert.equal(desktopProfile(['--connectivity'], {}).startUrl, 'http://127.0.0.1:5187/?view=connections')
  assert.equal(desktopProfile([], { AI_CONSOLE_PREVIEW: '1' }).port, 5187)
  assert.equal(desktopProfile([], { AI_CONSOLE_PREVIEW: '0' }).port, 5177)
})

test('office and adventure shortcuts select only fixed preview routes', () => {
  for (const [file, flag, view] of [
    ['開啟辦公室工作臺.cmd', '--office', 'office'],
    ['開啟星火遠征.cmd', '--adventure', 'rpg'],
  ]) {
    const source = fs.readFileSync(path.join(__dirname,'..',file),'utf8')
    assert.equal(desktopProfile([flag],{},'candidate').startUrl, 'http://127.0.0.1:5187/?view=' + view)
    assert.equal(desktopProfile(['--connectivity',flag],{}).startUrl, 'http://127.0.0.1:5187/?view=' + view)
    assert.equal(desktopProfile([flag],{}).startUrl, 'http://127.0.0.1:5177/')
    assert.equal(source.split(flag).length,3)
    assert.ok(source.includes('AI_CONSOLE_PREVIEW=1'))
    assert.doesNotMatch(source, /%\*|quick-install|quick-launch|current\.json|taskkill/i)
  }
  assert.equal(desktopProfile(['--office=other','https://example.invalid'],{},'candidate').startUrl,
    'http://127.0.0.1:5187/?view=connections')
})

test('second launch sends a fixed view to the preview only, without a reload', () => {
  const app = Object.assign(new EventEmitter(), {
    getPath: () => 'sample', setPath() {}, disableHardwareAcceleration() {}, requestSingleInstanceLock: () => true,
  })
  const messages = []
  let url = 'http://127.0.0.1:5187/?view=connections'
  const win = { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {},
    webContents: { getURL: () => url, send: (...args) => messages.push(args) } }
  configurePreview(app, () => win)
  for (const arg of ['--adventure', '--office', '--other', '--office=wrong']) {
    app.emit('second-instance', null, ['sample',arg])
  }
  url = 'http://127.0.0.1:5177/'
  app.emit('second-instance', null, ['sample','--office'])
  assert.deepEqual(messages, [['preview:select-view','rpg'],['preview:select-view','office']])
})

test('uses a separate preview subdirectory even with an explicit temporary profile', () => {
  const paths = {}
  const app = Object.assign(new EventEmitter(), {
    commandLine: { hasSwitch: key => key === 'user-data-dir' },
    getPath: key => key === 'userData' ? 'temporary' : 'real-profile', setPath: (key, value) => { paths[key] = value },
    disableHardwareAcceleration() {}, requestSingleInstanceLock: () => true,
  })
  assert.equal(configurePreview(app, () => null), true)
  assert.equal(paths.userData, path.join('temporary', 'AIConsole-Connectivity-Preview'))
})

test('preview isolates its profile, avoids hardware acceleration and focuses the first window', () => {
  const paths = {}
  const events = []
  const app = Object.assign(new EventEmitter(), {
    getPath: key => { assert.equal(key, 'appData'); return 'fixture' },
    setPath: (key, location) => { paths[key] = location },
    disableHardwareAcceleration: () => events.push('cpu'),
    requestSingleInstanceLock: () => true,
  })
  const win = {
    isDestroyed: () => false, isMinimized: () => true,
    restore: () => events.push('restored'), show: () => events.push('shown'), focus: () => events.push('focused'),
  }
  assert.equal(configurePreview(app, () => win), true)
  assert.equal(paths.userData, path.join('fixture', 'AIConsole-Connectivity-Preview'))
  assert.equal(paths.sessionData, paths.userData)
  app.emit('second-instance')
  assert.deepEqual(events, ['cpu', 'restored', 'shown', 'focused'])
  app.requestSingleInstanceLock = () => false
  assert.equal(configurePreview(app, () => null), false)
})

test('only a live child owned by this preview can be stopped, once', () => {
  for (const state of ['live', 'exit', 'signal', 'killed', 'failed']) {
    const owner = previewBackend()
    const original = { PATH: 'fixture' }
    let killed = 0
    const child = Object.assign(new EventEmitter(), { kill: () => { killed++ } })
    owner.launch((file, args, options) => {
      assert.equal(file, 'python')
      assert.deepEqual(args, ['api.py'])
      assert.equal(options.windowsHide, true)
      assert.deepEqual(options.env, { PATH: 'fixture', AI_CONSOLE_PREVIEW: '1' })
      return child
    }, 'python', ['api.py'], { windowsHide: true }, original)
    assert.deepEqual(original, { PATH: 'fixture' })
    if (state === 'exit') child.emit('exit', 0)
    if (state === 'signal') child.signalCode = 'SIGTERM'
    if (state === 'killed') child.killed = true
    if (state === 'failed') child.startupSpawnFailed = true
    owner.close()
    owner.close()
    assert.equal(killed, state === 'live' ? 1 : 0)
    assert.throws(() => owner.launch(() => child), /not available/)
  }
})

test('a matching or unrecognized pre-existing peer is never owned', async () => {
  for (const answer of ['match', 'conflict']) {
    const owner = previewBackend()
    let invoked = false
    const result = await ensureBackend({
      probe: async () => answer, sleep: async () => {},
      launch: () => { invoked = true; return owner.launch(() => new EventEmitter()) },
    })
    owner.close()
    assert.equal(invoked, false)
    assert.equal(result.ok, answer === 'match')
  }
})

test('production main wires preview health, Python, navigation and final shutdown together', async () => {
  const directory = path.join(__dirname, '..', 'electron')
  const source = fs.readFileSync(path.join(directory, 'main.cjs'), 'utf8')
  const app = Object.assign(new EventEmitter(), {
    getPath: () => 'fixture', setPath() {}, disableHardwareAcceleration() {},
    requestSingleInstanceLock: () => true, setAppUserModelId() {}, whenReady: () => Promise.resolve(),
  })
  let loaded = ''
  let health = ''
  let killed = 0
  const appWindow = class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} })
    async loadURL(url) { loaded = url }
  }
  const modules = {
    electron: { app, BrowserWindow: appWindow, ipcMain: { handle() {} }, Menu: { setApplicationMenu() {}, buildFromTemplate() {} } },
    './preview.cjs': require('../electron/preview.cjs'),
    './startup.cjs': {
      ...require('../electron/startup.cjs'),
      probeHealth: async (_, url) => { health = url; return 'absent' },
      ensureBackend: async ({ probe, launch }) => { await probe(); launch(); return { ok: true } },
    },
    './pty.cjs': { available: () => true },
    './opencode.cjs': { wireOpenCode: () => ({}) },
    '../scripts/find-python.cjs': { findPython: () => 'python' },
    fs: { appendFileSync() {} },
    child_process: { spawn: (bin, args, options) => {
      assert.equal(bin, 'python')
      assert.equal(args.at(-1), path.resolve(directory, '../server/api.py'))
      assert.equal(options.env.AI_CONSOLE_PREVIEW, '1')
      return Object.assign(new EventEmitter(), { unref() {}, kill: () => { killed++ } })
    } },
  }
  vm.runInNewContext(source, {
    __dirname: directory, require: id => modules[id] || require(id), URL,
    process: { env: {}, platform: 'win32', argv: ['electron', '.', '--connectivity'] },
    setInterval: () => ({ unref() {} }),
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(health, 'http://127.0.0.1:5187/api/health')
  assert.equal(loaded, 'http://127.0.0.1:5187/?view=connections')
  assert.equal(killed, 0)
  app.emit('will-quit')
  assert.equal(killed, 1)
})
