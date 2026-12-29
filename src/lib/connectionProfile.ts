import type { Lang } from '@/i18n'

export const MAX_PROFILE_BYTES = 128 * 1024
export const MAX_SERVICES = 50
export type PublicService = { type: 'openai-compatible'; label: string; model: string; baseUrl: string }
export type ConnectionProfile = { version: 1; language: Lang; connections: PublicService[] }
type Input = Pick<PublicService, 'label' | 'model' | 'baseUrl'> & { type?: string }
type Existing = Pick<Input, 'label'>
type ImportResult = { ok: true; profile: ConnectionProfile; conflicts: number[] }
  | { ok: false; code: 'format' | 'limit' | 'service' }

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function exact(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
const looksSecret = /(?:\b(?:sk|ghp|github_pat|xox[baprs]|AKIA)[_-][a-z0-9_-]{8,}|\bbearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY|(?:token|password|api[_-]?key)\s*[:=]|eyJ[\w-]+\.[\w-]+\.[\w-]+)/i
function field(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max && !!v.trim() && !looksSecret.test(v)
    && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(v)
}
function publicHost(host: string) {
  // Profiles are portable between networks. Reject local suffixes, alternate
  // address formats and literals outside global unicast. DNS is checked only
  // on an explicit probe, never while opening a file.
  if (host.startsWith('[')) {
    const s = host.slice(1, -1)
    return /^[23][0-9a-f]{3}:/.test(s) && !/^(?:2001:(?:db8|0|1|2|10|20):|2002:|3fff:)/.test(s)
  }
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const [a, b, c] = host.split('.').map(Number)
    return a > 0 && a < 224 && a !== 10 && a !== 127 && !(a === 100 && b >= 64 && b <= 127)
      && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31)
      && !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || b === 88 && c === 99))
      && !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) && !(a === 203 && b === 0 && c === 113)
  }
  return host.length <= 253 && host.includes('.') && !/(?:^|\.)(?:localhost|local|lan|internal|intranet|corp|home|home\.arpa|onion|localdomain|invalid)$/i.test(host)
    && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
}
export function profileUrl(value: unknown): string | null {
  if (!field(value, 2048) || !/^https:\/\/[\w.:[\]-]+(?:\/[a-zA-Z0-9._~/-]*)?$/i.test(value)
    || value.split('/').some(p => p === '.' || p === '..')) return null
  try {
    const url = new URL(value)
    if (!publicHost(url.hostname) || url.port === '0' || url.port === '1234' || url.pathname.includes('//')) return null
    const path = url.pathname.replace(/\/+$/, '')
    const normalized = url.origin + path + (/\/v\d+$/.test(path) ? '' : '/v1')
    return normalized.length <= 2048 ? normalized : null
  } catch { return null }
}
function project(row: unknown): PublicService | null {
  if (!record(row) || row.type !== 'openai-compatible' || !field(row.label, 100) || !field(row.model, 256)) return null
  const baseUrl = profileUrl(row.baseUrl)
  return baseUrl ? { type: 'openai-compatible', label: row.label.trim(), model: row.model.trim(), baseUrl } : null
}

export function exportProfile(rows: readonly Input[], language: Lang): ConnectionProfile {
  const connections = rows.flatMap(row => {
    const item = project({ type: row.type ?? 'openai-compatible', label: row.label, baseUrl: row.baseUrl, model: row.model })
    return item ? [item] : []
  })
  return { version: 1, language, connections }
}

function normalized(label: string) {
  return label.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}
export function previewImport(input: unknown, existing: readonly Existing[]): ImportResult {
  let value: unknown = input
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).byteLength > MAX_PROFILE_BYTES) return { ok: false, code: 'limit' }
    try { value = JSON.parse(input.replace(/^\uFEFF/, '')) } catch { return { ok: false, code: 'format' } }
  }
  if (!record(value) || !exact(value, ['version', 'language', 'connections']) || value.version !== 1
    || value.language !== 'zh-TW' && value.language !== 'en' || !Array.isArray(value.connections)) return { ok: false, code: 'format' }
  if (!value.connections.length || value.connections.length + existing.length > MAX_SERVICES) return { ok: false, code: 'limit' }
  const names = new Set(existing.map(row => normalized(row.label)))
  const conflicts: number[] = []
  const connections: PublicService[] = []
  for (const row of value.connections) {
    if (!record(row) || !exact(row, ['type', 'label', 'baseUrl', 'model'])) return { ok: false, code: 'service' }
    const item = project(row)
    if (!item) return { ok: false, code: 'service' }
    const key = normalized(item.label)
    if (names.has(key)) conflicts.push(connections.length)
    names.add(key)
    connections.push(item)
  }
  return { ok: true, profile: { version: 1, language: value.language, connections }, conflicts }
}
