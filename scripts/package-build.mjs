// Fail-closed frontend build helpers for packaging.
import { createHash } from 'node:crypto'
import { initSync, parse } from 'es-module-lexer'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

export const FRESH_MARKERS = ['chatgpt-conversation-devspace-v1', 'copy-before-open']
export const STALE_ASSET_HINTS = ['index-DrDEtqsP.js', 'index-CzY6O1JB.css']

const ASSET = /^assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?|png|jpe?g|webp|gif|svg|ico|avif)$/
const MOBILE_MODULES = new Set(['index', 'MobileApp', 'controlReceipt', 'devspace', 'dispatchState', 'remoteApi', 'dispatchSnapshot'])

export function verifyDistFreshness(distDir) {
  const assets = path.join(distDir, 'assets')
  if (!existsSync(assets) || lstatSync(assets).isSymbolicLink()) throw new Error('Missing dist assets or linked directory')
  const files = readdirSync(assets)
  const entry = ext => {
    const names = files.filter(name => name.startsWith('index-') && name.endsWith('.' + ext))
    if (names.length !== 1) throw new Error('Expected exactly one index-*.' + ext + ', found: ' + names.length)
    return names[0]
  }
  const js = entry('js'), css = entry('css')
  const jsPath = path.join(assets, js), cssPath = path.join(assets, css)
  const read = name => {
    const target = path.join(distDir, name)
    if (!existsSync(target) || !lstatSync(target).isFile() || realpathSync(target) !== path.join(realpathSync(distDir), name)) {
      throw new Error('Missing or linked asset: ' + name)
    }
    return readFileSync(target)
  }
  const html = read('index.html').toString('utf8')
  if (!html.includes('./assets/' + js) || !html.includes('./assets/' + css)) {
    throw new Error('dist/index.html does not reference current assets')
  }
  const hasManifest = existsSync(path.join(distDir, 'asset-manifest.json'))
  if (!hasManifest && files.length !== 2) throw new Error('Split build requires its dependency manifest')
  // Retain single-file verification for pre-v2 fixtures. All split releases require both inventories.
  const manifest = hasManifest ? JSON.parse(read('asset-manifest.json')) : {
    'index.html': { file: 'assets/' + js, name: 'index', isEntry: true, css: ['assets/' + css] },
  }
  const root = manifest['index.html']
  if (!root?.isEntry || root.file !== 'assets/' + js || !root.css?.includes('assets/' + css)) throw new Error('Invalid entry manifest')
  const seen = new Set(), sources = new Map()
  function checkFile(name) {
    if (typeof name !== 'string' || !ASSET.test(name)) throw new Error('Invalid asset name: ' + name)
    if (seen.has(name)) return
    const bytes = read(name)
    if (!bytes.length) throw new Error('Empty asset: ' + name)
    seen.add(name)
    if (/\.(?:js|css)$/.test(name)) {
      const source = bytes.toString('utf8')
      for (const stale of STALE_ASSET_HINTS) if (source.includes(stale)) throw new Error('Stale asset reference detected: ' + stale)
      sources.set(name, source)
    }
  }
  function closure(keys, all) {
    const pending = [...keys], visited = new Set(), result = new Set()
    while (pending.length) {
      const key = pending.pop()
      if (visited.has(key)) continue
      visited.add(key)
      if (!Object.hasOwn(manifest, key)) throw new Error('Missing chunk dependency: ' + key)
      const row = manifest[key]
      for (const field of ['imports', 'dynamicImports', 'css', 'assets']) {
        if (row[field] !== undefined && (!Array.isArray(row[field]) || row[field].some(v => typeof v !== 'string'))) throw new Error('Malformed manifest entry')
      }
      for (const name of [row.file, ...(row.css || []), ...(row.assets || [])]) { checkFile(name); result.add(name) }
      pending.push(...(row.imports || []))
      if (all) pending.push(...(row.dynamicImports || []))
    }
    return result
  }
  const reachable = closure(['index.html'], true)
  for (const name of files) if (!reachable.has('assets/' + name)) throw new Error('Unreferenced asset: ' + name)
  const workflow = hasManifest ? manifest['src/components/DevSpaceConsole.tsx']?.file : root.file
  for (const marker of FRESH_MARKERS) {
    if (!sources.get(workflow)?.includes(marker)) throw new Error('Fresh build marker missing: ' + marker)
  }
  initSync()
  const byFile = new Map(Object.values(manifest).map(row => [row.file, row]))
  for (const [file, source] of sources) {
    if (file.endsWith('.js')) {
      const row = byFile.get(file)
      if (!row) throw new Error('Untracked JavaScript module')
      const [imports] = parse(source)
      for (const [field, dynamic] of [['imports', false], ['dynamicImports', true]]) {
        const declared = new Set((row[field] || []).map(key => './' + path.posix.basename(manifest[key].file)))
        const actual = new Set(imports.filter(i => i.d !== -2 && (i.d >= 0) === dynamic).map(i => i.n))
        if (actual.size !== declared.size || [...actual].some(n => !declared.has(n))) throw new Error('Import graph mismatch: ' + file)
      }
    }
    for (const match of source.matchAll(/(?:["'(])(?:\.\/|\/)?(assets\/[\w.-]+\.(?:js|css|png|woff2?|svg))["')]/g)) {
      if (!reachable.has(match[1])) throw new Error('Bad bundled dependency: ' + match[1])
    }
  }
  let initial = new Set(['assets/' + js]), mobile = new Set()
  if (hasManifest) {
    const apps = root.dynamicImports.filter(key => manifest[key].name === 'App')
    const phone = 'src/mobile/MobileApp.tsx'
    if (apps.length !== 1 || !root.dynamicImports.includes(phone)) throw new Error('Missing app entry')
    initial = closure(['index.html', apps[0]], false)
    mobile = closure(['index.html', phone], false)
    for (const file of mobile) {
      if (file.endsWith('.js') && !MOBILE_MODULES.has(byFile.get(file)?.name)) throw new Error('Desktop code in mobile scope')
    }
    for (const name of ['Office', 'Adventure', 'WorkMindMapView', 'browser']) {
      if (![...byFile].some(([file, row]) => row.name === name && reachable.has(file) && !initial.has(file))) throw new Error('Expected lazy module: ' + name)
    }
    const inventory = JSON.parse(read('static-files.json'))
    if (inventory.version !== 1 || !inventory.files || !inventory.files['m/icon.svg']) throw new Error('Missing static inventory')
    for (const [name, expected] of Object.entries(inventory.files)) {
      if (!/^(?:office\/[\w/-]+(?:\.png|\/manifest\.json)|office\/illustrated\/[a-z0-9-]+\.webp|m\/(?:icon\.svg|manifest\.webmanifest|sw\.js)|(?:logo|favicon)\.png)$/.test(name)
        || createHash('sha256').update(read(name)).digest('hex') !== expected) throw new Error('Invalid static file: ' + name)
    }
    for (const ref of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
      const key = ref[1].slice(2)
      if (!ref[1].startsWith('./') || (!reachable.has(key) && !Object.hasOwn(inventory.files, key))) throw new Error('Invalid HTML asset')
    }
  }
  const initialJsBytes = [...initial].filter(name => name.endsWith('.js')).reduce((n, file) => n + Buffer.byteLength(sources.get(file)), 0)
  if (initialJsBytes >= 500000) throw new Error('First desktop view exceeds 500 kB')
  return { js, css, jsPath, cssPath, initialJsBytes, mobile: [...mobile].sort(), reachable: [...reachable].sort() }
}

export function assertPackagingMayProceed(buildExitCode, distDir) {
  if (buildExitCode !== 0) {
    throw new Error(`Build failed with exit ${buildExitCode}; packaging refused`)
  }
  return verifyDistFreshness(distDir)
}

export function runNodeCli(nodePath, args, options) {
  execFileSync(nodePath, args, { stdio: 'inherit', windowsHide: true, ...options })
}

/** Refuse to silently package only part of a dirty or untracked working tree. */
export function cleanCommit(root, run = execFileSync) {
  const status = run('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: root, encoding: 'utf8' })
  if (status.trim()) throw new Error('Packaging requires a clean checkout; commit or explicitly isolate changes first')
  const commit = run('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  if (!/^[a-f0-9]{40,64}$/i.test(commit)) throw new Error('Cannot identify the source commit')
  return commit
}

export function assertIsolatedBuildRoot(checkout, snapshot) {
  const source = realpathSync(checkout)
  const target = realpathSync(snapshot)
  const rel = path.relative(source, target)
  if (!rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))) {
    throw new Error('Build snapshot must be outside the live checkout')
  }
}

/** Candidate roots must stay beneath release and never overlap the installed clean tree. */
export function assertCandidateOutput(root, output, exists = existsSync, stat = lstatSync) {
  const release = path.join(root, 'release').toLowerCase()
  const target = path.resolve(output).toLowerCase()
  if (!target.startsWith(release + path.sep)) throw new Error('Package output must be a child directory of release/')
  const installed = path.join(release, 'clean')
  if (target === installed || target.startsWith(installed + path.sep)) {
    throw new Error('Package output cannot replace the installed release/clean directory')
  }
  for (let cursor = path.resolve(output); cursor.toLowerCase() !== path.resolve(root).toLowerCase(); cursor = path.dirname(cursor)) {
    if (exists(cursor) && stat(cursor).isSymbolicLink()) throw new Error('Linked package output refused')
    if (path.dirname(cursor) === cursor) throw new Error('Package output ancestry is invalid')
  }
}

/** Keep packaging policy explicit and injectable for tests; never overwrite an installation. */
export async function packageCandidate(packager, { stage, output, electronVersion, icon, electronZipDir }, exists = existsSync) {
  const target = path.resolve(output, 'AI控制台-win32-x64')
  if (exists(target)) throw new Error('Candidate already exists; refusing to overwrite or reuse it')
  const result = await packager({
    dir: stage, name: 'AI控制台', platform: 'win32', arch: 'x64',
    electronVersion, out: output, overwrite: false, prune: false, icon,
    tmpdir: path.dirname(stage), ...(electronZipDir ? { electronZipDir } : {}),
  })
  if (!Array.isArray(result) || result.length !== 1 || typeof result[0] !== 'string' || path.resolve(result[0]) !== target) {
    throw new Error('Packager did not create the expected candidate')
  }
  return result
}

export function runFreshBuild({ root, checkout, nodePath = process.execPath, run = runNodeCli, exists = existsSync, verify = verifyDistFreshness }) {
  assertIsolatedBuildRoot(checkout, root)
  const dist = path.join(root, 'dist')
  if (existsSync(dist) && lstatSync(dist).isSymbolicLink()) throw new Error('Linked build output refused')
  const tsc = path.join(root, 'node_modules/typescript/bin/tsc')
  const vite = path.join(root, 'node_modules/vite/bin/vite.js')
  if (!exists(tsc)) throw new Error(`Missing TypeScript CLI: ${tsc}`)
  if (!exists(vite)) throw new Error(`Missing Vite CLI: ${vite}`)
  run(nodePath, [tsc, '-p', 'tsconfig.app.json', '--incremental', '--tsBuildInfoFile', path.join(root, '.app.tsbuildinfo')], { cwd: root })
  run(nodePath, [tsc, '-p', 'tsconfig.node.json', '--incremental', '--tsBuildInfoFile', path.join(root, '.node.tsbuildinfo')], { cwd: root })
  run(nodePath, [vite, 'build', '--configLoader', 'runner'], { cwd: root })
  return verify(dist)
}
