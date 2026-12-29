'use strict'

const path = require('node:path')

// Ignore arbitrary arguments. Only these two fixed views can be opened.
const requestedView = (argv = []) => argv.includes('--office') ? 'office'
  : argv.includes('--adventure') ? 'rpg' : ''

/** The preview runs alongside the installed app. Never derive a port or a URL from user input. */
function desktopProfile(argv, env, releaseChannel = 'stable') {
  const preview = releaseChannel === 'candidate' || env.AI_CONSOLE_PREVIEW === '1' || argv.includes('--connectivity')
  const port = preview ? 5187 : 5177
  const appUrl = `http://127.0.0.1:${port}/`
  const view = preview ? requestedView(argv) || 'connections' : argv.includes('--devspace') ? 'devspace' : ''
  return { preview, port, appUrl, startUrl: view ? `${appUrl}?view=${view}` : appUrl }
}

function configurePreview(app, getWindow) {
  const base = app.commandLine?.hasSwitch('user-data-dir') ? app.getPath('userData') : app.getPath('appData')
  const profile = path.join(base, 'AIConsole-Connectivity-Preview')
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.disableHardwareAcceleration()
  if (!app.requestSingleInstanceLock()) return false
  app.on('second-instance', (_, argv) => {
    const win = getWindow()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    const view = requestedView(argv)
    if (view && win.webContents.getURL().startsWith('http://127.0.0.1:5187/')) {
      // Keep the current renderer and its drafts intact.
      win.webContents.send('preview:select-view', view)
    }
  })
  return true
}

/** A port match is never ownership. Only the child handle returned by our own spawn may be stopped. */
function previewBackend() {
  let child = null
  let closed = false
  return {
    launch(spawn, py, args, options, env) {
      if (closed || child) throw new Error('Preview backend not available for launch')
      const own = spawn(py, args, { ...options, env: { ...env, AI_CONSOLE_PREVIEW: '1' } })
      child = own
      own.once('exit', () => { if (child === own) child = null })
      return own
    },
    close() {
      closed = true
      const own = child
      child = null
      if (own && own.exitCode == null && own.signalCode == null && !own.killed && !own.startupSpawnFailed) {
        try { own.kill() } catch { /* The child may already have exited. */ }
      }
    },
  }
}

module.exports = { desktopProfile, configurePreview, previewBackend }
