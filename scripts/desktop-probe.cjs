'use strict'
// Run only through check-platform.mjs. Never invoke a real folder picker.
const { app, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const home = process.env.AI_CONSOLE_CHECK_HOME
if (!home || !path.isAbsolute(home) || !/^ai-console-platform-[\w-]+$/.test(path.basename(home))
    || process.env.AI_CONSOLE_PREVIEW !== '1' || home !== process.env.HOME
    || home !== process.env.USERPROFILE || !fs.existsSync(path.join(home, 'profile'))
    || fs.existsSync(path.join(home,'proof.json'))) {
  throw new Error('An isolated test home is required')
}
const phase = name => fs.writeFileSync(path.join(home,'phase.txt'), name)
phase('profile')
app.setPath('appData', home)
app.setPath('userData', path.join(home,'profile'))
app.disableHardwareAcceleration()
app.on('browser-window-created', (_, win) => {
  phase('window')
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.on('show', () => win.hide())
  let pickerCalls = 0
  const available = typeof dialog.showOpenDialog === 'function'
  dialog.showOpenDialog = async (parent, options) => {
    if (parent !== win || options.properties.join() !== 'openDirectory') throw new Error('Unexpected picker request')
    pickerCalls++
    return { canceled: false, filePaths: ['fixture-selection'] }
  }
  win.webContents.once('did-finish-load', async () => {
    try {
      phase('preview-url')
      if (win.webContents.getURL() !== 'http://127.0.0.1:5187/?view=connections') {
        const log = path.join(home, 'ai-console-preview.log')
        const info = fs.existsSync(log) ? fs.readFileSync(log,'utf8') : ''
        if (info.includes('PORT_BIND_FAILED')) phase('backend-bind')
        else if (info.includes('HEALTH_UNVERIFIED')) phase('backend-health')
        else if (win.webContents.getURL().startsWith('data:')) phase('backend-error-page')
        throw new Error('Unexpected preview URL')
      }
      phase('renderer-check')
      const result = await win.webContents.executeJavaScript('(' + (async function () {
        for (let attempt = 0; attempt < 100 && !document.querySelector('.cc-board-head span')?.textContent.includes(':'); attempt++) {
          await new Promise(resolve => setTimeout(resolve, 100))
        }
        const boot = performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname).filter(p => p.startsWith('/api/')).sort()
        const status = await window.acOpenCode.discover()
        const folder = await window.acSetup.chooseDirectory()
        const setup = await (await fetch('/api/setup')).json()
        return {
          inventory: boot.join() === '/api/connectivity,/api/devspace/summary',
          initialPage: document.querySelectorAll('.cc-item').length === 13,
          desktopIpc: typeof status.installed === 'boolean' && typeof status.bridgeReady === 'boolean'
            && Object.keys(status).length === 2 && !window.require,
          folderPicker: folder === 'fixture-selection', disabledLocal: setup.local.ready === false,
        }
      }).toString() + ')()')
      result.folderPicker = result.folderPicker && available && pickerCalls === 1
      result.initialPage = result.initialPage && !win.isVisible()
      phase('report')
      fs.writeFileSync(path.join(home, 'proof.json'), JSON.stringify(result), { flag: 'wx' })
    } catch { process.exitCode = 1 }
    finally { app.quit() }
  })
})
phase('startup')
setTimeout(() => app.quit(), 56000).unref()
require('../electron/main.cjs')
