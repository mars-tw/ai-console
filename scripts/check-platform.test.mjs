import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPlatform } from './check-platform.mjs'

const facts = { resolve: command => ({ python: 'python', git: 'git', node: 'node', codex: 'codex' })[command],
  version: file => file === 'python' ? '3.12.10' : file === 'git' ? '2.53.0' : '24.15.0' }
test('platform support and observed desktop capabilities are independent', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const result = checkPlatform({ platform, ...facts })
    assert.equal(result.runtimeReady, true)
    assert.equal(result.cli.codex, true)
    assert.equal(result.cli.opencode, false)
    assert.equal(result.desktopIpc, null)
    assert.equal(result.folderPicker, null)
    assert.equal(result.desktopVerified, false)
    assert.equal(result.modelInference, false)
    if (platform !== process.platform) {
      const fixture = checkPlatform({ platform, desktop: true, ...facts, probe: () => { throw Error('No cross-host claims') } })
      assert.equal(fixture.native, false)
      assert.equal(fixture.desktopVerified, false)
    }
  }
})
test('invalid or partial observations do not enable unverified capabilities', () => {
  for (const value of [null, '3.9.9', '0.0.0']) {
    assert.equal(checkPlatform({ ...facts, version: () => value }).runtimeReady, false)
  }
  const partial = checkPlatform({ ...facts, desktop: true, probe: () => ({ desktopIpc: true, folderPicker: false }) })
  assert.equal(partial.desktopVerified, false)
  assert.equal(partial.folderPicker, false)
  assert.equal(partial.hiddenStartup, null)
  assert.equal(checkPlatform({ ...facts, platform: 'unknown' }).supportedFamily, false)
})
test('command probes only execute runtime version checks', () => {
  const invocations = []
  const report = checkPlatform({ resolve: name => name, version: (file, args) => {
    invocations.push({ file, args })
    return '1.0.0'
  } })
  assert.equal(invocations.length, 3)
  assert.deepEqual(invocations.map(f => f.file), ['python', 'git', process.execPath].map((v, i) => i === 0 && process.platform !== 'win32' ? 'python3' : v))
  assert.equal(JSON.stringify(report).includes(process.execPath), false)
})
