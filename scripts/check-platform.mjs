// Passive by default. The optional --desktop mode launches only this checkout's
// built UI with an isolated profile and a synthetic folder-picker response.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const systems = new Set(['win32', 'darwin', 'linux'])
const tools = ['codex', 'claude', 'kimi', 'qwen', 'cursor', 'grok', 'agy', 'devspace', 'opencode', 'tailscale']

function resolveCommand(name, platform, env) {
  const windows = platform === 'win32'
  for (const folder of (env.PATH || env.Path || '').split(windows ? ';' : ':')) {
    const base = folder.replace(/^"|"$/g, '')
    if (!base || !path.isAbsolute(base)) continue
    for (const ext of (windows ? ['.exe', '.cmd', '.bat'] : [''])) {
      const file = path.join(base, name + ext)
      try {
        fs.accessSync(file, windows ? fs.constants.F_OK : fs.constants.X_OK)
        if (fs.statSync(file).isFile()) return file
      } catch { /* not present */ }
    }
  }
  return null
}

function runVersion(executable, args) {
  if (!executable || /\.(cmd|bat)$/i.test(executable)) return null
  const proc = spawnSync(executable, args, { shell: false, windowsHide: true, encoding: 'utf8',
    timeout: 6000, maxBuffer: 16384, stdio: ['ignore', 'pipe', 'pipe'] })
  if (proc.error || proc.status !== 0) return null
  return String(proc.stdout).replace(/^v(?=\d)/, '').match(/\b\d+\.\d+(?:\.\d+)?(?:\.windows\.\d+)?\b/)?.[0] ?? null
}

export function isolatedDesktopEnv(temp, python, parent = process.env) {
  // Match the independent cold-start check. Do not forward developer settings,
  // runner credentials, inherited app configuration or Electron overrides.
  const allowed = new Set(['SYSTEMROOT','WINDIR','PATH','COMSPEC','PATHEXT','LANG','LC_ALL',
    'DISPLAY','XAUTHORITY','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','SYSTEMDRIVE','USER','LOGNAME','HOMEDRIVE'])
  const clean = Object.fromEntries(Object.entries(parent).filter(([key]) => allowed.has(key.toUpperCase())))
  return { ...clean, AI_CONSOLE_PREVIEW: '1', AI_CONSOLE_PYTHON: python,
    AI_CONSOLE_CHECK_HOME: temp, HOME: temp, USERPROFILE: temp, TMP: temp, TEMP: temp, TMPDIR: temp,
    XDG_CONFIG_HOME: path.join(temp,'local'), XDG_CACHE_HOME: path.join(temp,'cache'),
    APPDATA: path.join(temp,'roaming'), LOCALAPPDATA: path.join(temp,'local'),
    PYTHONDONTWRITEBYTECODE:'1', DEVSPACE_CONFIG_DIR: path.join(temp,'devspace') }
}

function desktopCheck(platform, python) {
  const app = platform === 'win32' ? 'electron.exe'
    : platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'
  const executable = path.join(root, 'node_modules/electron/dist', app)
  if (!fs.existsSync(executable) || !fs.existsSync(path.join(root, 'dist/index.html')) || !python) {
    return { failure: 'missing-runtime-or-build' }
  }
  const portProbe = spawnSync(process.execPath, ['-e',
    "const srv=require('node:net').createServer(); srv.on('error',()=>process.exit(1)); srv.listen(5187,'127.0.0.1',()=>srv.close())"],
    { shell: false, windowsHide: true, timeout: 5000, stdio: 'ignore' })
  if (portProbe.status !== 0) return { failure: 'port-unavailable' }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-console-platform-'))
  try {
    const env = isolatedDesktopEnv(temp, python)
    for (const name of ['roaming','local','cache','devspace','profile']) fs.mkdirSync(path.join(temp,name))
    const runner = spawnSync(executable, [path.join(root, 'scripts/desktop-probe.cjs'),
      '--disable-background-networking','--disable-gpu','--no-first-run','--connectivity'],
      { cwd: root, env, shell: false, timeout: 65000, windowsHide: true, stdio: 'ignore' })
    if (runner.status !== 0 || !fs.existsSync(path.join(temp, 'proof.json'))) {
      const phase = path.join(temp,'phase.txt')
      const last = fs.existsSync(phase) ? fs.readFileSync(phase,'utf8') : 'electron'
      const failure = /^[a-z-]{1,32}$/.test(last) ? last : 'unknown'
      return { failure, exitCode: runner.status }
    }
    const report = JSON.parse(fs.readFileSync(path.join(temp, 'proof.json'), 'utf8'))
    return { desktopIpc: report.desktopIpc === true, folderPicker: report.folderPicker === true,
      hiddenStartup: report.initialPage === true && report.inventory === true && report.disabledLocal === true }
  } finally {
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('ai-console-platform-')
        && !fs.lstatSync(temp).isSymbolicLink()) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
  }
}

export function checkPlatform({ platform = process.platform, arch = process.arch, env = process.env,
  resolve = resolveCommand, version = runVersion, desktop = false, probe = desktopCheck } = {}) {
  const native = platform === process.platform && arch === process.arch
  const python = resolve('python3', platform, env) || resolve('python', platform, env)
  // Windows Store aliases may exist even when python3 is not installed.
  const alt = resolve('python', platform, env)
  const pythonBin = platform === 'win32' && alt && !/WindowsApps/i.test(alt) ? alt : python
  const pythonVersion = version(pythonBin, ['-B', '-I', '-c', 'import sys,sqlite3,ssl;print(sys.version.split()[0])'])
  const gitVersion = version(resolve('git', platform, env), ['--version'])
  const nodeVersion = version(native ? process.execPath : resolve('node', platform, env), ['--version'])
  const cli = Object.fromEntries(tools.map(name => [name, Boolean(resolve(name, platform, env))]))
  const desktopReport = desktop && native ? probe(platform, pythonBin) : null
  const runtimeReady = Boolean(pythonVersion && Number(pythonVersion.split('.')[0]) === 3
    && Number(pythonVersion.split('.')[1]) >= 10 && gitVersion && nodeVersion && Number(nodeVersion.split('.')[0]) >= 20)
  return { schema: 1, platform, arch, native, supportedFamily: systems.has(platform), runtimeReady,
    python: pythonVersion, node: nodeVersion, git: gitVersion, cli,
    ...(desktopReport?.failure ? { failure: desktopReport.failure, exitCode: desktopReport.exitCode } : {}),
    folderPicker: desktopReport?.folderPicker ?? null, desktopIpc: desktopReport?.desktopIpc ?? null,
    hiddenStartup: desktopReport?.hiddenStartup ?? null, pickerMode: desktopReport?.folderPicker === true ? 'simulated-dialog-real-ipc' : 'unverified',
    desktopVerified: native && !!desktopReport?.folderPicker && !!desktopReport?.desktopIpc && !!desktopReport?.hiddenStartup,
    modelInference: false }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flags = process.argv.slice(2)
  if (flags.some(option => option !== '--desktop')) throw new Error('Usage: node scripts/check-platform.mjs [--desktop]')
  const result = checkPlatform({ desktop: flags.includes('--desktop') })
  console.log(JSON.stringify(result))
  if (!result.runtimeReady || !result.supportedFamily || (flags.includes('--desktop') && !result.desktopVerified)) process.exitCode = 1
}
