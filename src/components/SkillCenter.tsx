/* eslint-disable react-refresh/only-export-components -- focused tests cover the import safety decisions */
import { isPreview } from '@/lib/preview'
import { useEffect, useMemo, useRef, useState } from 'react'
import { t, useLang } from '@/i18n'

type SourceKind = 'starter' | 'zip' | 'files' | 'installed' | 'url'
type WizardStep = 1 | 2 | 3
type TargetPreviewStatus = 'available' | 'installed' | 'conflict' | 'unavailable'

export interface SkillRecord {
  name: string
  description?: string
  source: string
  targets?: string[]
  installedTargets?: string[]
  conflicts?: { target: string; reason: string }[]
  validationStatus?: 'valid-format' | 'invalid' | 'unverified'
  validationByTarget?: Record<string, { status: 'valid-format' | 'invalid' | 'unverified'; reason?: string }>
}

export interface SkillTarget {
  toolInstalled?: boolean
  id: string
  label: string
  available?: boolean
  /** 舊版後端欄位；available 是對外契約，保留相容避免升級瞬間空白。 */
  ready?: boolean
  installedCount?: number
  /** 全域治理會套用所有 AI，只能作為複製來源，不開放新手精靈寫入。 */
  readOnly?: boolean
}

interface SkillLimits {
  maxFiles?: number
  maxArchiveBytes?: number
  maxTotalBytes?: number
  maxFileBytes?: number
  files?: number
  unpackedBytes?: number
  archiveBytes?: number
  fileBytes?: number
}

interface SkillsResponse {
  ok: boolean
  status?: string
  skills?: SkillRecord[]
  targets?: SkillTarget[]
  limits?: SkillLimits
  error?: string
}

export interface PreviewTarget {
  toolInstalled?: boolean
  id: string
  label: string
  status: TargetPreviewStatus
  location?: string
  reason?: string
}

interface PreviewSkill {
  name: string
  digest?: string
  description?: string
  folder?: string
  fileCount?: number
  totalBytes?: number
  files?: string[]
}

interface PreviewResponse {
  ok: boolean
  status: 'ready' | 'conflict'
  skill?: PreviewSkill
  targets?: PreviewTarget[]
  choices?: unknown[]
  code?: string
  error?: string
  help?: string
}

interface InstallResult {
  target: string
  label?: string
  status: 'installed' | 'failed' | 'conflict' | 'skipped' | string
  location?: string
  error?: string
  reason?: string
}

interface InstallResponse {
  ok: boolean
  status?: string
  results?: InstallResult[]
  code?: string
  error?: string
  help?: string
}

type PackagePayload =
  | { kind: 'zip'; data: string }
  | { kind: 'files'; files: { path: string; data: string }[] }
  | { kind: 'installed'; source: string; name: string }

export interface StarterSkill {
  id: string
  name: string
  title: string
  description: string
  testPrompt: string
  package: { kind: 'zip'; data: string }
}

export function parseStarterCatalog(value: unknown): StarterSkill[] {
  const data = value as { ok?: unknown; starters?: unknown } | null
  if (!data || data.ok !== true || !Array.isArray(data.starters) || data.starters.length !== 2) throw new Error('入門技能目前無法載入，可改用 ZIP 或技能資料夾。')
  const ids = new Set<string>()
  return data.starters.map((entry: unknown) => {
    const item = entry as StarterSkill | null
    if (!item || ['id', 'name', 'title', 'description', 'testPrompt'].some((key) => typeof item[key as keyof StarterSkill] !== 'string' || !(item[key as keyof StarterSkill] as string).trim())
      || !/^[a-z0-9-]{1,64}$/.test(item.name) || ids.has(item.id)
      || item.package?.kind !== 'zip' || typeof item.package.data !== 'string' || !item.package.data.length || item.package.data.length > 7_000_000
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.package.data)) throw new Error('入門技能目前無法載入，可改用 ZIP 或技能資料夾。')
    ids.add(item.id)
    return { id: item.id, name: item.name, title: item.title, description: item.description, testPrompt: item.testPrompt, package: { kind: 'zip', data: item.package.data } }
  })
}

export function toolEvidenceText(installed?: boolean): string {
  return installed === true ? '已找到 AI 工具，登入與實際執行仍待驗證' : 'AI 尚未安裝：可先存放技能，安裝並登入後才能測試'
}

export async function copySkillPrompt(prompt: string, write: (text: string) => Promise<void>): Promise<string> {
  try { await write(prompt); return '已複製測試提示詞；尚未執行 AI。' } catch { return '無法複製，請直接選取下方文字並手動複製。' }
}

export function SkillUseGuide({ prompt, onOpenSetup }: { prompt: string; onOpenSetup?: () => void }) {
  const [notice, setNotice] = useState('')
  return <section className="mt-4 rounded-lg border border-line p-4">
    <h3 className="font-semibold">{t('下一步：讓 AI 實際使用技能')}</h3>
    <ol className="my-3 list-decimal space-y-2 pl-5 text-sm">
      <li>{t('到「接入 AI」安裝或設定所選 AI，並完成登入。')}</li>
      <li>{t('開啟該 AI 的新對話；使用 CLI 時請重新啟動，讓它重新讀取技能。')}</li>
      <li>{t('貼上下方提示詞，確認 AI 已載入這個技能，並檢查它實際回答的內容。')}</li>
    </ol>
    {onOpenSetup && <button type="button" className="mb-3 rounded border border-line px-3 py-2 text-sm" onClick={onOpenSetup}>{t('接入 AI')}</button>}
    <textarea aria-label={t('技能測試提示詞')} readOnly value={prompt} rows={4} className="block w-full rounded border border-line bg-panel p-3 text-sm" />
    <button type="button" className="mt-2 rounded border border-line px-3 py-2 text-sm" onClick={() => { void copySkillPrompt(prompt, (text) => navigator.clipboard.writeText(text)).then(setNotice) }}>{t('複製測試提示詞')}</button>
    {notice && <p role="status" className="mt-2 text-xs">{t(notice)}</p>}
  </section>
}

const HARD_MAX_FILES = 100
const HARD_MAX_TOTAL_BYTES = 5 * 1024 * 1024
const HARD_MAX_FILE_BYTES = 2 * 1024 * 1024

export interface FileCandidate {
  path: string
  size: number
}

export function validateFileCandidates(
  files: FileCandidate[],
  limits: SkillLimits = {},
): string {
  const maxFiles = Math.min(limits.maxFiles ?? limits.files ?? HARD_MAX_FILES, HARD_MAX_FILES)
  const maxTotal = Math.min(limits.maxTotalBytes ?? limits.unpackedBytes ?? HARD_MAX_TOTAL_BYTES, HARD_MAX_TOTAL_BYTES)
  const maxFile = Math.min(limits.maxFileBytes ?? limits.fileBytes ?? HARD_MAX_FILE_BYTES, HARD_MAX_FILE_BYTES)
  if (!files.length) return '請先選擇檔案'
  if (files.length > maxFiles) return `檔案太多，最多 ${maxFiles} 個`
  const tooLarge = files.find((file) => file.size > maxFile)
  if (tooLarge) return `${tooLarge.path} 太大，單檔上限 ${formatBytes(maxFile)}`
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (total > maxTotal) return `檔案總量太大，上限 ${formatBytes(maxTotal)}`
  if (!files.some((file) => /(^|\/)SKILL\.md$/i.test(file.path.replace(/\\/g, '/')))) {
    return '找不到 SKILL.md；請選擇完整的技能資料夾或 ZIP'
  }
  return ''
}

export function installableTargetIds(targets: PreviewTarget[]): string[] {
  return targets.filter((target) => target.status === 'available').map((target) => target.id)
}

export function hasSkillConflict(targets: PreviewTarget[]): boolean {
  return targets.some((target) => target.status === 'conflict')
}

export function installStatusText(result: InstallResult): string {
  if (result.status === 'installed') return '已安裝，等待實際執行驗證'
  if (result.status === 'conflict') return result.reason || '同名內容不同，未安裝'
  if (result.status === 'skipped') return '未選擇，已略過'
  return result.reason || result.error || '安裝失敗'
}

export function classifyInstallResponse(data: InstallResponse): {
  success: InstallResponse | null
  failure: InstallResponse | null
} {
  return data.ok === true && Array.isArray(data.results) && data.results.length === 1 && data.results[0]?.status === 'installed'
    ? { success: data, failure: null }
    : { success: null, failure: data }
}

export function skillErrorText(message: string): string {
  let match = message.match(/^操作失敗（HTTP (\d+)）$/)
  if (match) return t('操作失敗（HTTP {code}）', { code: match[1] })
  match = message.match(/^檔案太多，最多 (\d+) 個$/)
  if (match) return t('檔案太多，最多 {n} 個', { n: match[1] })
  match = message.match(/^(.+) 太大，單檔上限 (.+)$/)
  if (match) return t('{path} 太大，單檔上限 {size}', { path: match[1], size: match[2] })
  match = message.match(/^檔案總量太大，上限 (.+)$/)
  if (match) return t('檔案總量太大，上限 {size}', { size: match[1] })
  if (message.includes('；')) return message.split('；').map(skillErrorText).join(t('；'))
  return t(message)
}

/** A source edit or cancellation invalidates both pending I/O and late completions. */
export function createPreviewSession() {
  let generation = 0
  let controller: AbortController | null = null
  const cancel = () => {
    generation += 1
    controller?.abort()
    controller = null
  }
  return {
    cancel,
    begin() {
      cancel()
      const current = generation
      const request = new AbortController()
      controller = request
      return {
        signal: request.signal,
        isCurrent: () => generation === current && !request.signal.aborted,
      }
    },
  }
}

export function canCopySkillSource(skill: SkillRecord, source: string): boolean {
  return skill.validationByTarget?.[source]?.status === 'valid-format'
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${bytes} B`
}

function targetAvailable(target: SkillTarget): boolean {
  return target.available ?? target.ready ?? false
}

const TARGET_LABELS: Record<string, string> = {
  governance: '全域治理（唯讀來源）',
  claude: 'Claude',
  codex: 'Codex',
  grok: 'Grok',
  qwen: 'Qwen',
  kimi: 'Kimi',
}

function targetLabel(id: string, fallback?: string): string {
  return t(TARGET_LABELS[id] || fallback || id)
}

function filePath(file: File): string {
  return file.webkitRelativePath || file.name
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const data = await response.json().catch(() => null) as (T & { ok?: boolean; error?: string; help?: string }) | null
  if (!data || (!response.ok && data.ok !== false)) {
    throw new Error(`操作失敗（HTTP ${response.status}）`)
  }
  return data
}

function StepBadge({ number, current, done, children }: {
  number: WizardStep
  current: WizardStep
  done: boolean
  children: string
}) {
  return (
    <div className={`flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 ${
      number === current ? 'border-line3 bg-panel text-ink' : 'border-line bg-elev/30 text-mute2'
    }`} aria-current={number === current ? 'step' : undefined}>
      <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-bold ${done ? 'bg-emerald-600 text-white' : 'bg-elev2 text-ink2'}`}>
        {done ? '✓' : number}
      </span>
      <span className="truncate text-xs font-medium">{children}</span>
    </div>
  )
}

export function SkillConfirmation({ source, digest, targets, selected }: {
  source: string; digest: string; targets: PreviewTarget[]; selected: string[]
}) {
  const en = useLang() === 'en'
  const chosen = targets.find(target => selected.includes(target.id))
  const conflicts = targets.filter(target => target.status === 'installed' || target.status === 'conflict')
  return <dl className="mt-4 grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
    <dt className="text-mute2">{en ? 'Source' : '來源'}</dt><dd className="break-all">{source}</dd>
    <dt className="text-mute2">{en ? 'Destination' : '安裝位置'}</dt><dd className="break-all font-mono">{chosen?.location || (en ? 'Not confirmed' : '尚未確認')}</dd>
    <dt className="text-mute2">SHA-256</dt><dd className="break-all font-mono text-xs leading-5">{digest}</dd>
    <dt className="text-mute2">{en ? 'Same-name skills' : '同名技能'}</dt>
    <dd>{conflicts.length ? conflicts.map(target => <div key={target.id}>{target.label} · {target.status === 'installed'
      ? (en ? 'Identical copy kept' : '相同版本，保留原檔')
      : (en ? 'Different content, excluded' : '內容不同，已排除')}</div>) : (en ? 'No matches found' : '未發現同名技能')}</dd>
  </dl>
}

export default function SkillCenter({ onOpenSetup }: { onOpenSetup?: () => void } = {}) {
  const en = useLang() === 'en'
  const [catalog, setCatalog] = useState<SkillsResponse | null>(null)
  const [catalogBusy, setCatalogBusy] = useState(true)
  const [catalogError, setCatalogError] = useState('')
  const [step, setStep] = useState<WizardStep>(1)
  const [sourceKind, setSourceKind] = useState<SourceKind>('starter')
  const [starters, setStarters] = useState<StarterSkill[]>([])
  const [starterError, setStarterError] = useState('')
  const [starterChoice, setStarterChoice] = useState('')
  const [testPrompt, setTestPrompt] = useState('')
  const operation = useRef<'preview' | 'install' | null>(null)
  const [pickedFiles, setPickedFiles] = useState<File[]>([])
  const [installedChoice, setInstalledChoice] = useState('')
  const [preview, setPreview] = useState<PreviewResponse | null>(null)
  const [packagePayload, setPackagePayload] = useState<PackagePayload | null>(null)
  const [selectedTargets, setSelectedTargets] = useState<string[]>([])
  const [conflictChoice, setConflictChoice] = useState<'cancel' | 'available' | ''>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [installResult, setInstallResult] = useState<InstallResponse | null>(null)
  const [installFailure, setInstallFailure] = useState<InstallResponse | null>(null)
  const firstError = useRef<HTMLDivElement>(null)
  const previewSession = useRef(createPreviewSession())

  const loadCatalog = async () => {
    setCatalogBusy(true)
    setCatalogError('')
    try {
      const data = await apiJson<SkillsResponse>('/api/skills')
      if (!data.ok) throw new Error(data.error || '目前無法讀取技能清單')
      setCatalog(data)
    } catch (loadError) {
      setCatalogError(loadError instanceof Error ? loadError.message : '目前無法讀取技能清單')
    } finally {
      setCatalogBusy(false)
    }
  }

  useEffect(() => { void loadCatalog() }, [])
  useEffect(() => {
    const controller = new AbortController()
    void apiJson<unknown>('/api/skills/starters', { signal: controller.signal })
      .then(parseStarterCatalog).then((items) => { if (!controller.signal.aborted) setStarters(items) })
      .catch(() => { if (!controller.signal.aborted) setStarterError('入門技能目前無法載入，可改用 ZIP 或技能資料夾。') })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    const session = previewSession.current
    return () => session.cancel()
  }, [])
  useEffect(() => { if (error) firstError.current?.focus() }, [error])

  const installedOptions = useMemo(() => {
    const rows = catalog?.skills || []
    return rows.flatMap((skill) => {
      const sources = skill.installedTargets?.length ? skill.installedTargets : [skill.source]
      return sources.filter(Boolean).map((source) => ({
        key: `${source}\u0000${skill.name}`,
        source,
        name: skill.name,
        description: skill.description || '',
        copyable: canCopySkillSource(skill, source),
        validation: skill.validationByTarget?.[source],
      }))
    })
  }, [catalog])

  const clearAfterSource = () => {
    if (operation.current === 'install') return
    operation.current = null
    previewSession.current.cancel()
    setBusy(false)
    setPreview(null)
    setPackagePayload(null)
    setTestPrompt('')
    setSelectedTargets([])
    setConflictChoice('')
    setInstallResult(null)
    setInstallFailure(null)
    setError('')
    setStep(1)
  }

  const chooseSource = (kind: SourceKind) => {
    if (operation.current === 'install') return
    setSourceKind(kind)
    setPickedFiles([])
    setInstalledChoice('')
    clearAfterSource()
  }

  const buildPackage = async (): Promise<PackagePayload> => {
    if (sourceKind === 'starter') {
      const chosen = starters.find((item) => item.id === starterChoice)
      if (!chosen) throw new Error('請先選擇一個入門技能')
      return chosen.package
    }
    if (sourceKind === 'installed') {
      const chosen = installedOptions.find((option) => option.key === installedChoice)
      if (!chosen?.copyable) throw new Error('請選擇已通過格式檢查的技能來源')
      return { kind: 'installed', source: chosen.source, name: chosen.name }
    }
    const candidates = pickedFiles.map((file) => ({ path: filePath(file), size: file.size }))
    // ZIP 裡的 SKILL.md 要由後端安全解開後確認；資料夾可以在傳送前先擋掉選錯層級。
    const validation = sourceKind === 'zip'
      ? validateFileCandidates(
        candidates.map((file) => ({ ...file, path: file.path.replace(/\.zip$/i, '/SKILL.md') })),
        {
          maxFiles: 1,
          maxFileBytes: catalog?.limits?.maxArchiveBytes ?? catalog?.limits?.archiveBytes,
          maxTotalBytes: catalog?.limits?.maxArchiveBytes ?? catalog?.limits?.archiveBytes,
        },
      )
      : validateFileCandidates(candidates, catalog?.limits)
    if (validation) throw new Error(validation)
    if (sourceKind === 'zip') {
      if (pickedFiles.length !== 1 || !/\.zip$/i.test(pickedFiles[0].name)) throw new Error('請選擇一個 ZIP 技能包')
      return { kind: 'zip', data: await fileToBase64(pickedFiles[0]) }
    }
    return {
      kind: 'files',
      files: await Promise.all(pickedFiles.map(async (file) => ({ path: filePath(file), data: await fileToBase64(file) }))),
    }
  }

  const runPreview = async () => {
    if (operation.current) return
    operation.current = 'preview'
    const request = previewSession.current.begin()
    setBusy(true)
    setError('')
    try {
      const payload = await buildPackage()
      if (!request.isCurrent()) return
      const data = await apiJson<PreviewResponse>('/api/skills/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: request.signal,
      })
      if (!request.isCurrent()) return
      if (!data.ok || !data.skill) throw new Error([data.error, data.help].filter(Boolean).join('；') || '無法預覽這個技能')
      if (typeof data.skill.name !== 'string' || !data.skill.name.trim() || !Array.isArray(data.targets)
        || data.targets.some((target) => !target || typeof target.id !== 'string' || typeof target.label !== 'string' || !['available', 'installed', 'conflict', 'unavailable'].includes(target.status))) throw new Error('無法預覽這個技能')
      if (!data.skill.digest || !/^[0-9a-f]{64}$/.test(data.skill.digest)) throw new Error('預覽缺少內容驗證資料，請重新整理後再試')
      setPackagePayload(payload)
      setPreview(data)
      setTestPrompt(sourceKind === 'starter' ? starters.find((item) => item.id === starterChoice)!.testPrompt : `請先確認是否已載入 ${data.skill.name} 技能，再使用這個技能處理我接下來提供的範例。`)
      // 安裝是外部寫入：不替使用者預選，更不一次灑到全部工具。
      setSelectedTargets([])
      setConflictChoice(hasSkillConflict(data.targets || []) ? '' : 'available')
      setStep(2)
    } catch (previewError) {
      if (request.isCurrent()) setError(previewError instanceof Error ? previewError.message : '無法預覽這個技能')
    } finally {
      if (request.isCurrent()) { operation.current = null; setBusy(false) }
    }
  }

  const goToConfirm = () => {
    if (!selectedTargets.length) {
      setError('至少選擇一個可安裝的 AI')
      return
    }
    if (hasSkillConflict(preview?.targets || []) && conflictChoice !== 'available') {
      setError('請先選擇如何處理同名衝突；系統不會自動覆寫')
      return
    }
    setError('')
    setStep(3)
  }

  const install = async () => {
    if (isPreview()) return
    if (!packagePayload || !preview?.skill?.digest || operation.current || installResult || selectedTargets.length !== 1) return
    const destination = preview.targets?.find(target => selectedTargets.includes(target.id))
    if (destination?.status !== 'available' || !destination.location) {
      setError(en ? 'Check the destination again.' : '請重新預覽並確認安裝位置。')
      return
    }
    operation.current = 'install'
    setBusy(true)
    setError('')
    setInstallResult(null)
    setInstallFailure(null)
    try {
      const data = await apiJson<InstallResponse>('/api/skills/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...packagePayload, targets: selectedTargets, previewDigest: preview.skill.digest,
          previewLocation: destination.location }),
      })
      if (!data.ok && (data.code === 'PREVIEW_STALE' || data.code === 'PREVIEW_REQUIRED')) {
        operation.current = null
        clearAfterSource()
        throw new Error([data.error, data.help].filter(Boolean).join('；') || '請重新預覽技能內容')
      }
      const outcome = classifyInstallResponse(data)
      setInstallResult(outcome.success)
      setInstallFailure(outcome.failure)
      if (!outcome.success) {
        throw new Error([data.error, data.help].filter(Boolean).join('；') || '技能未安裝')
      }
      await loadCatalog()
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : '技能未安裝')
    } finally {
      operation.current = null
      setBusy(false)
    }
  }

  const resetWizard = () => {
    setPickedFiles([])
    setInstalledChoice('')
    clearAfterSource()
  }

  return (
    <div className="h-full overflow-y-auto bg-app px-4 py-5 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-5">
          <p className="text-xs font-medium tracking-widest text-mute2">AI SKILL CENTER</p>
          <h1 className="mt-1 text-2xl font-bold">🧩 {t('AI 技能')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-mute2">
            {t('把一套工作方法交給 AI。這裡的「技能」是 AI 的操作說明，不是「冒險」頁裡的角色招式。')}
          </p>
        </header>

        <section className="mb-5" aria-labelledby="skill-overview-title">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 id="skill-overview-title" className="text-sm font-semibold">{t('各 AI 的技能狀態')}</h2>
            <button className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-elev disabled:opacity-40" disabled={catalogBusy} onClick={() => void loadCatalog()}>
              {catalogBusy ? t('讀取中…') : t('重新整理')}
            </button>
          </div>
          {catalogBusy && !catalog ? (
            <div role="status" aria-live="polite" className="rounded-lg border border-line bg-panel p-3 text-sm text-mute2">
              {t('正在讀取各 AI 的技能狀態…')}
            </div>
          ) : catalogError ? (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300">
              {skillErrorText(catalogError)}
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(catalog?.targets || []).map((target) => {
                const compatible = (catalog?.skills || []).filter((skill) => skill.targets?.includes(target.id)).length
                const installed = target.installedCount
                  ?? (catalog?.skills || []).filter((skill) => skill.installedTargets?.includes(target.id)).length
                return (
                  <article key={target.id} className="rounded-lg border border-line bg-panel p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-medium">{targetLabel(target.id, target.label)}</h3>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] ${target.readOnly ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : 'bg-elev text-mute2'}`}>
                        {target.readOnly ? t('唯讀來源') : targetAvailable(target) ? t('技能目錄可寫入') : t('技能目錄不可用')}
                      </span>
                    </div>
                    {!target.readOnly && <p className="mt-2 text-xs text-mute2">{t(toolEvidenceText(target.toolInstalled))}</p>}
                    <p className="mt-2 text-xs text-mute2">
                      <span className="font-semibold text-ink2">{installed}</span> {t('個已安裝')}
                      <span className="mx-2 text-line3">·</span>
                      <span className="font-semibold text-ink2">{compatible}</span> {t('個格式可匯入')}
                    </p>
                  </article>
                )
              })}
            </div>
          )}
          <p className="mt-2 text-xs text-mute2">{t('格式可匯入只代表檔案通過檢查，尚未驗證 AI 的實際相容性；已安裝數也包含待檢查或格式有誤的來源。')}</p>
        </section>

        <section className="rounded-xl border border-line2 bg-panel p-4 sm:p-5" aria-labelledby="import-title">
          <h2 id="import-title" className="text-lg font-semibold">{t('匯入 AI 技能')}</h2>
          {isPreview() && <p className="mt-2 text-sm text-mute2">{t('預覽版不安裝技能')}</p>}
          <p className="mt-1 text-xs text-mute2">{t('不需要輸入路徑或開啟終端機；依照三步驟確認後才會安裝。')}</p>
          <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
            {t('所有匯入包都視為不受信任文件：只檢查與複製檔案，不執行程式、不啟用 hook，也不會因資料夾存在就宣稱技能可用。')}
          </p>

          <nav className="my-4 grid gap-2 sm:grid-cols-3" aria-label={t('技能匯入步驟')}>
            <StepBadge number={1} current={step} done={step > 1}>{t('選擇來源')}</StepBadge>
            <StepBadge number={2} current={step} done={step > 2}>{t('預覽與處理衝突')}</StepBadge>
            <StepBadge number={3} current={step} done={!!installResult}>{t('選擇 AI 並安裝')}</StepBadge>
          </nav>

          {error && (
            <div ref={firstError} tabIndex={-1} role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700 outline-none dark:border-red-800 dark:bg-red-950/30 dark:text-red-300">
              {skillErrorText(error)}
            </div>
          )}

          {step === 1 && (
            <div>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t('技能放在哪裡？')}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([
                    ['starter', '入門技能', '不用下載，先試一個簡單技能'],
                    ['zip', 'ZIP 技能包', '選擇一個已下載的 .zip 檔'],
                    ['files', '技能資料夾', '直接選擇含 SKILL.md 的資料夾'],
                    ['installed', '從現有技能複製', '把通過格式檢查的技能複製到另一個 AI'],
                  ] as const).map(([kind, title, note]) => (
                    <label key={kind} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${sourceKind === kind ? 'border-line3 bg-elev' : 'border-line hover:bg-elev/40'}`}>
                      <input type="radio" name="skill-source" value={kind} checked={sourceKind === kind} onChange={() => chooseSource(kind)} />
                      <span><span className="block text-sm font-medium">{t(title)}</span><span className="mt-0.5 block text-xs text-mute2">{t(note)}</span></span>
                    </label>
                  ))}
                  <label className="flex cursor-not-allowed gap-3 rounded-lg border border-line bg-elev/20 p-3 opacity-60">
                    <input type="radio" name="skill-source" value="url" disabled />
                    <span><span className="block text-sm font-medium">{t('網址／GitHub')}</span><span className="mt-0.5 block text-xs text-mute2">{t('尚未提供安全下載驗證，暫時不能使用')}</span></span>
                  </label>
                </div>
              </fieldset>

              <div className="mt-4 rounded-lg border border-line bg-elev/30 p-4">
                {sourceKind === 'starter' && <div>
                  {starterError ? <p role="alert">{t(starterError)}</p> : !starters.length ? <p role="status">{t('正在載入入門技能…')}</p> : <div className="grid gap-3 sm:grid-cols-2">
                    {starters.map((item) => <label key={item.id} className="cursor-pointer rounded-lg border border-line bg-panel p-3">
                      <input type="radio" name="starter-skill" checked={starterChoice === item.id} onChange={() => { clearAfterSource(); setStarterChoice(item.id) }} />
                      <span className="ml-2 font-medium">{t(item.title)}</span>
                      <span className="mt-2 block text-sm">{t(item.description)}</span>
                      <span className="mt-2 block text-xs text-mute2">{t(item.testPrompt)}</span>
                    </label>)}
                  </div>}
                </div>}
                {sourceKind === 'zip' && (
                  <label className="block text-sm font-medium">
                    {t('選擇 ZIP')}
                    <input className="mt-2 block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-panel file:px-3 file:py-2 file:text-xs" type="file" accept=".zip,application/zip" onChange={(event) => { clearAfterSource(); setPickedFiles(Array.from(event.target.files || [])) }} />
                  </label>
                )}
                {sourceKind === 'files' && (
                  <label className="block text-sm font-medium">
                    {t('選擇技能資料夾')}
                    <input
                      className="mt-2 block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-panel file:px-3 file:py-2 file:text-xs"
                      type="file"
                      multiple
                      {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                      onChange={(event) => { clearAfterSource(); setPickedFiles(Array.from(event.target.files || [])) }}
                    />
                  </label>
                )}
                {sourceKind === 'installed' && (
                  <label className="block text-sm font-medium">
                    {t('選擇現有技能')}
                    <select className="mt-2 w-full rounded-md border border-line bg-panel px-3 py-2 text-sm" value={installedChoice} onChange={(event) => { clearAfterSource(); setInstalledChoice(event.target.value) }}>
                      <option value="">{t('請選擇…')}</option>
                      {installedOptions.map((option) => <option key={option.key} value={option.key} disabled={!option.copyable}>{option.name} — {targetLabel(option.source)}{!option.copyable ? ` (${t(option.validation?.status === 'invalid' ? '格式有誤，無法複製' : '尚未完成安全檢查')})` : ''}</option>)}
                    </select>
                    {installedOptions.some((option) => !option.copyable) && (
                      <p className="mt-2 text-xs font-normal text-mute2">{t('無法複製的來源請先修正原始 SKILL.md 或檔案問題，再按「重新整理」；也可改選 ZIP 或資料夾重新預覽。')}</p>
                    )}
                  </label>
                )}
                {pickedFiles.length > 0 && (
                  <p className="mt-2 text-xs text-mute2">{t('已選 {count} 個檔案，共 {size}', { count: pickedFiles.length, size: formatBytes(pickedFiles.reduce((sum, file) => sum + file.size, 0)) })}</p>
                )}
              </div>
              <div className="mt-4 flex justify-end gap-2">
                {busy && <button className="rounded-md border border-line px-3 py-2 text-sm hover:bg-elev" onClick={clearAfterSource}>{t('取消預覽')}</button>}
                <button className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-invink hover:bg-ink2 disabled:opacity-40" disabled={busy || catalogBusy} onClick={() => void runPreview()}>
                  {busy ? t('正在安全檢查…') : t('下一步：安全預覽')}
                </button>
              </div>
            </div>
          )}

          {step === 2 && preview?.skill && (
            <div>
              <div className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-lg border border-line bg-elev/30 p-4">
                  <h3 className="font-semibold">{preview.skill.name}</h3>
                  <p className="mt-1 text-sm text-mute2">{preview.skill.description || t('這個技能沒有提供說明')}</p>
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="text-mute2">{t('資料夾')}</dt><dd className="break-all">{preview.skill.folder || '—'}</dd>
                    <dt className="text-mute2">{t('檔案')}</dt><dd>{preview.skill.fileCount ?? preview.skill.files?.length ?? 0} {t('個')}</dd>
                    <dt className="text-mute2">{t('大小')}</dt><dd>{formatBytes(preview.skill.totalBytes || 0)}</dd>
                  </dl>
                  <div className="mt-3 rounded-md bg-emerald-50 p-2 text-xs text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
                    {t('已完成檔名安全性、路徑與大小檢查；預覽及安裝過程不會執行技能內的程式。')}
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-elev/30 p-4">
                  <h3 className="text-sm font-semibold">{t('這次要安裝到哪一個 AI？')}</h3>
                  <p className="mt-1 text-xs text-mute2">{t('一次只安裝一個，完成後可再為另一個 AI 重複匯入。')}</p>
                  <div className="mt-2 space-y-2">
                    {(preview.targets || []).map((target) => {
                      const available = target.status === 'available'
                      return (
                        <label key={target.id} className={`flex items-start gap-2 rounded-md border px-3 py-2 ${available ? 'cursor-pointer border-line bg-panel' : 'cursor-not-allowed border-line bg-elev/40 opacity-70'}`}>
                          <input
                            type="radio"
                            name="skill-install-target"
                            className="mt-0.5"
                            checked={selectedTargets.includes(target.id)}
                            disabled={!available}
                            onChange={() => setSelectedTargets([target.id])}
                          />
                          <span className="min-w-0"><span className="block text-sm font-medium">{targetLabel(target.id, target.label)}</span><span className={`block text-xs ${target.status === 'conflict' ? 'text-red-600 dark:text-red-400' : 'text-mute2'}`}>
                            {target.status === 'available' ? t('技能目錄可寫入') : target.status === 'installed' ? t('相同版本已安裝') : target.status === 'conflict' ? t('同名但內容不同，禁止覆寫') : t('技能目錄不可用')}
                            <span className="mt-1 block">{t(toolEvidenceText(target.toolInstalled))}</span>
                            {target.reason && <span className="mt-1 block">{skillErrorText(target.reason)}</span>}
                          </span></span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              </div>

              {hasSkillConflict(preview.targets || []) && (
                <fieldset className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-800 dark:bg-red-950/20">
                  <legend className="px-1 text-sm font-semibold text-red-700 dark:text-red-300">{t('發現同名衝突，請明確選擇')}</legend>
                  <p className="mb-2 text-xs text-red-700 dark:text-red-300">{t('系統不會覆寫現有技能。若要保留兩份，請先修改 SKILL.md 開頭的 name 欄位，再重新預覽；只改資料夾名稱不會生效。')}</p>
                  <label className="mr-4 inline-flex items-center gap-2 text-sm"><input type="radio" name="conflict-choice" checked={conflictChoice === 'cancel'} onChange={() => setConflictChoice('cancel')} />{t('取消這次匯入')}</label>
                  {installableTargetIds(preview.targets || []).length > 0 && (
                    <label className="inline-flex items-center gap-2 text-sm"><input type="radio" name="conflict-choice" checked={conflictChoice === 'available'} onChange={() => setConflictChoice('available')} />{t('只安裝到沒有衝突的 AI')}</label>
                  )}
                </fieldset>
              )}

              <div className="mt-4 flex flex-wrap justify-between gap-2">
                <button className="rounded-md border border-line px-3 py-2 text-sm hover:bg-elev" onClick={() => setStep(1)}>{t('← 返回選擇來源')}</button>
                {conflictChoice === 'cancel' ? (
                  <button className="rounded-md bg-ink px-4 py-2 text-sm text-invink hover:bg-ink2" onClick={resetWizard}>{t('取消並重新選擇')}</button>
                ) : (
                  <button className="rounded-md bg-ink px-4 py-2 text-sm text-invink hover:bg-ink2 disabled:opacity-40" disabled={!selectedTargets.length} onClick={goToConfirm}>{t('下一步：最後確認')}</button>
                )}
              </div>
            </div>
          )}

          {step === 3 && preview?.skill && (
            <div>
              <div className="rounded-lg border border-line2 bg-elev/30 p-4">
                <h3 className="text-base font-semibold">{t('確認安裝')}</h3>
                <p className="mt-1 text-sm">{t('技能：')}<strong>{preview.skill.name}</strong></p>
                <p className="mt-1 text-sm text-mute2">{t('目標 AI：{targets}', { targets: (preview.targets || []).filter((target) => selectedTargets.includes(target.id)).map((target) => targetLabel(target.id, target.label)).join('、') })}</p>
                <SkillConfirmation source={sourceKind === 'starter' ? (en ? 'Built-in · ' : '內建範例 · ') + preview.skill.name
                  : packagePayload?.kind === 'installed' ? packagePayload.source + ' / ' + packagePayload.name
                  : sourceKind === 'zip' ? pickedFiles[0]?.name || 'ZIP' : pickedFiles[0] ? filePath(pickedFiles[0]).split('/')[0] : '—'}
                  digest={preview.skill.digest || ''} targets={preview.targets ?? []} selected={selectedTargets} />
                <p className="mt-3 text-xs text-mute2">{t('按下後只會複製已預覽的檔案，不會覆寫同名技能，也不會執行技能內容。')}</p>
                {(preview.targets || []).some((target) => selectedTargets.includes(target.id) && target.toolInstalled !== true) && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{t('這次只準備技能檔案；AI 尚未安裝，安裝並登入後才能測試。')}</p>}
              </div>

              {installResult?.results && (
                <div className="mt-4" role="status" aria-live="polite">
                  <h3 className="mb-2 text-sm font-semibold">{t('各 AI 安裝結果')}</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {installResult.results.map((result) => (
                      <div key={result.target} className={`rounded-md border p-3 ${result.status === 'installed' ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/20' : 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/20'}`}>
                        <div className="text-sm font-medium">{targetLabel(result.target, result.label)}</div>
                        <div className="mt-0.5 text-xs">{t(installStatusText(result))}</div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
                    {t('技能檔案已安裝；這不代表 AI 已安裝、已登入或已成功執行。請依下方步驟實際測試。')}
                  </p>
                  <SkillUseGuide prompt={testPrompt} onOpenSetup={onOpenSetup} />
                </div>
              )}

              {installFailure?.results && installFailure.results.length > 0 && (
                <div className="mt-4" role="status" aria-live="polite">
                  <h3 className="mb-2 text-sm font-semibold">{t('各 AI 未安裝原因')}</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {installFailure.results.map((result) => (
                      <div key={result.target} className="rounded-md border border-red-300 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/20">
                        <div className="text-sm font-medium">{targetLabel(result.target, result.label)}</div>
                        <div className="mt-0.5 text-xs">{t(installStatusText(result))}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-4 flex flex-wrap justify-between gap-2">
                <button className="rounded-md border border-line px-3 py-2 text-sm hover:bg-elev disabled:opacity-40" disabled={busy || !!installResult} onClick={() => { setInstallFailure(null); setStep(2) }}>{t('← 返回修改')}</button>
                {installResult ? (
                  <button className="rounded-md bg-ink px-4 py-2 text-sm text-invink hover:bg-ink2" onClick={resetWizard}>{t('匯入另一個技能')}</button>
                ) : (
                  <button className="rounded-md bg-ink px-5 py-2 text-sm font-medium text-invink hover:bg-ink2 disabled:opacity-40" disabled={busy || isPreview()} onClick={() => void install()}>
                    {isPreview() ? t('預覽版不安裝技能') : busy ? t('正在安裝…') : t('確認並安裝到所選 AI')}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
