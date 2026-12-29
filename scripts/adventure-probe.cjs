'use strict'
// Run through verify-desktop.py. Never open a native file picker or use a real profile.
const { app, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const home = process.env.AI_CONSOLE_CHECK_HOME
if (!home || !path.isAbsolute(home) || !/^ai-console-check-[\w-]+$/.test(path.basename(home))
    || process.env.HOME !== home || !fs.existsSync(path.join(home, 'profile'))) {
  throw new Error('Missing disposable profile')
}
const manifest = require('../package.json')
const origin = 'http://127.0.0.1:' + (process.env.AI_CONSOLE_PREVIEW === '1' ? 5187 : 5177)
app.setPath('appData', home)
app.setPath('userData', path.join(home, 'profile'))
app.disableHardwareAcceleration()
app.once('browser-window-created', (_, win) => {
  win.hide()
  win.on('show', () => win.hide())
  win.webContents.setBackgroundThrottling(false)
  let pickerCount = 0
  const pickerAvailable = typeof dialog.showOpenDialog === 'function'
  dialog.showOpenDialog = async (parent, options) => {
    if (parent !== win || options.properties.join() !== 'openDirectory') throw new Error('Unexpected picker request')
    pickerCount++
    return pickerCount === 1 ? { canceled: false, filePaths: ['sample-folder'] } : { canceled: true, filePaths: [] }
  }
  const evaluate = fn => win.webContents.executeJavaScript('(' + fn.toString() + ')()')
  const ensureOrigin = () => {
    if (new URL(win.webContents.getURL()).origin !== origin) throw new Error('Unexpected origin')
  }
  win.webContents.once('did-finish-load', async () => {
    try {
      ensureOrigin()
      const ipc = await evaluate(async () => {
        const selected = await window.acSetup.chooseDirectory()
        const canceled = await window.acSetup.chooseDirectory()
        const notify = await window.acNotify.available()
        const health = await (await fetch('/api/health')).json()
        return { version: health.version, health: health.ok === true && health.service === 'ai-console',
          folderPicker: selected === 'sample-folder' && canceled === null,
          desktopIpc: typeof notify === 'boolean' && !window.require && !window.process }
      })
      let office = false
      if (manifest.releaseChannel === 'candidate') {
        const ready = await evaluate(async () => {
          for (let i = 0; i < 120; i++) {
            if (document.querySelector('.cc-item')) return true
            await new Promise(resolve => setTimeout(resolve, 100))
          }
          return false
        })
        if (!ready) throw new Error('Missing connection center')
        app.emit('second-instance', {}, ['sample','--office'])
        office = await evaluate(async () => {
          for (let i = 0; i < 120; i++) {
            if (document.querySelector('[data-room-image=ready]')) {
              const field = document.querySelector('#studio-draft')
              Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field,'draft fixture')
              field.dispatchEvent(new Event('input',{ bubbles: true }))
              return document.querySelectorAll('[data-seat]').length === 7
                && document.querySelector('.studio-interior').naturalWidth >= 1600
            }
            await new Promise(resolve => setTimeout(resolve, 100))
          }
          return false
        })
        app.emit('second-instance', {}, ['sample','--adventure'])
      } else {
        await win.loadURL(origin + '/?view=rpg')
      }
      ensureOrigin()
      const progress = await evaluate(async () => {
        async function wait(selector) {
          for (let i = 0; i < 120; i++) {
            const found = document.querySelector(selector)
            if (found) return found
            await new Promise(resolve => setTimeout(resolve, 125))
          }
          throw new Error('Missing game state')
        }
        await wait('[data-game="ember-trails"]')
        if (document.querySelectorAll('[data-zone]').length !== 8) throw new Error('Missing routes')
        document.querySelector('[data-tab=party]').click()
        const party = await wait('.ember-members button:enabled')
        party.click()
        await new Promise(resolve => setTimeout(resolve, 150))
        document.querySelector('[data-tab=trail]').click()
        const start = await wait('.ember-launch .ember-cta:enabled')
        start.click()
        await wait('.ember-camp')
        const encounter = JSON.parse(localStorage.getItem('ac_rpg_battle_v1'))
        return { adventure: encounter.allies.length === 1, camp: encounter.expedition.camp === true
          && encounter.expedition.stage === 1, turn: encounter.tick }
      })
      if (manifest.releaseChannel === 'candidate') {
        app.emit('second-instance', {}, ['sample','--office'])
        const retained = await evaluate(async () => {
          for (let i=0; i<120; i++) {
            const field = document.querySelector('#studio-draft')
            if (field) return field.value === 'draft fixture'
            await new Promise(resolve => setTimeout(resolve, 100))
          }
          return false
        })
        office = office && retained
      }
      await win.loadURL(origin + '/?view=rpg')
      ensureOrigin()
      const restoredTurn = await evaluate(async () => {
        for (let i = 0; i < 80; i++) {
          if (document.querySelector('.ember-camp [data-choice=spring]')) {
            return JSON.parse(localStorage.getItem('ac_rpg_battle_v1')).tick
          }
          await new Promise(resolve => setTimeout(resolve, 100))
        }
        return -1
      })
      const receipt = { ...ipc, ...progress, office, backendIdentity: ipc.health && ipc.version === manifest.version, electron: process.versions.electron,
        hiddenStartup: !win.isVisible(), saveReload: progress.turn > 0 && restoredTurn === progress.turn,
        folderPicker: ipc.folderPicker && pickerAvailable && pickerCount === 2 }
      fs.writeFileSync(path.join(home, 'proof.json'), JSON.stringify(receipt), { flag: 'wx' })
    } catch {
      process.exitCode = 1
    } finally { app.quit() }
  })
})
setTimeout(() => app.quit(), 56000).unref()
require('../electron/main.cjs')
