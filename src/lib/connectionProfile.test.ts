import { describe, expect, it, vi } from 'vitest'
import { exportProfile, MAX_PROFILE_BYTES, previewImport, profileUrl } from './connectionProfile'
import { connectionChecks, readNative } from './connectivity'

const item = { label: 'Service A', baseUrl: 'https://api.example.com/v1', model: 'model-1', type: 'openai-compatible' as const }
const base = { version: 1, language: 'en', connections: [item] }

describe('public connection profiles', () => {
  it('round trips only explicitly selected fields and no credential, path, id or verification', () => {
    const raw = { ...item, id: 'secret', hasKey: true, apiKey: 'secret', apiKeyEnv: 'OTHER_KEY',
      status: 'reply_verified', verifiedModel: 'model-1', path: 'private', history: ['private'] }
    const result = exportProfile([raw, { ...item, baseUrl: 'http://localhost/v1' }], 'en')
    expect(result).toEqual(base)
    expect(previewImport(JSON.stringify(result), [])).toEqual({ ok: true, profile: base, conflicts: [] })
    expect(previewImport({ ...base, connections: [raw] }, []).ok).toBe(false)
    expect(previewImport({ ...base, apiKey: 'x' }, []).ok).toBe(false)
    expect(exportProfile([{ ...raw, label: 'sk-abcdefghijklm' }], 'zh-TW').connections).toEqual([])
  })
  it('detects existing names, repeated names and normalized whitespace without overwriting', () => {
    const existing = [{ label: 'Ｓｅｒｖｉｃｅ  A' }]
    const result = previewImport({ ...base, connections: [item, { ...item, label: 'service a' }] }, existing)
    expect(result).toMatchObject({ ok: true, conflicts: [0, 1] })
    expect(previewImport({ ...base, connections: [{ ...item, label: 'Different' }] }, existing)).toMatchObject({ conflicts: [] })
    expect(existing).toEqual([{ label: 'Ｓｅｒｖｉｃｅ  A' }])
  })
  it.each(['http://api.example.com', 'https://api.example.com/?q=foo', 'https://api.example.com/#',
    'https://user:pass@example.org', 'https://a.local', 'https://a.internal', 'https://localhost',
    'https://127.0.0.1', 'https://[::1]', 'https://[fd00::1]', 'https://[::ffff:7f00:1]',
    'https://[fe80::1]', 'https://169.254.169.254', 'https://192.168.12.3', 'https://10.5.6.7',
    'https://172.31.9.1', 'https://127.1', 'https://0x7f000001', 'https://100.64.0.11', 'https://192.0.2.1',
    'https://a.example.org:1234', 'https://a.example.org/%2F', 'https://a.example.org/a/../b', 'https://host',
    'https://a.example.org/sk-abcdefghijklm', 'https://a.example.org//v1', 'https://example.org\\wrong',
  ])('rejects local or non-portable input %s', baseUrl => {
    expect(profileUrl(baseUrl)).toBeNull()
    expect(previewImport({ ...base, connections: [{ ...item, baseUrl }] }, []).ok).toBe(false)
  })
  it('keeps provider paths, limits size and counts before sending anything', () => {
    expect(profileUrl('https://api.example.com/paas/v4/')).toBe('https://api.example.com/paas/v4')
    expect(profileUrl('https://api.example.com/api')).toBe('https://api.example.com/api/v1')
    expect(previewImport('   '.repeat(MAX_PROFILE_BYTES), [])).toEqual({ ok: false, code: 'limit' })
    expect(previewImport(base, Array(50).fill(item)).ok).toBe(false)
    for (const malformed of [{}, 'invalid', { ...base, version: '1' }, { ...base, language: 'other' },
      { ...base, connections: [] }, { ...base, connections: [{ ...item, model: '' }] }]) {
      expect(previewImport(malformed, []).ok).toBe(false)
    }
  })
})

describe('passive native IPC', () => {
  it('reports installation and an actual heartbeat separately without leaking paths', async () => {
    const native = await readNative({ discover: async () => ({ installed: true, bridgeReady: true, privatePath: 'secret' }),
      heartbeat: async () => ({ mcp: 'connected' }) }, new AbortController().signal)
    expect(native).toEqual({ installation: { installed: true, bridgeReady: true }, mcp: 'connected' })
    const bridge = { installed: true, running: true, configured: true, roots: 1 }
    expect(connectionChecks({ inventory: null, bridge, native }, true, 'en')[2].tone).toBe('ok')
    expect(connectionChecks({ inventory: null, bridge, native: { ...native!, mcp: 'unconfirmed' } }, true, 'en')[2].tone).toBe('neutral')
  })
  it('partial IPC failure or cancellation never starts OpenCode', async () => {
    const open = vi.fn()
    const api = { discover: async () => ({ installed: false, bridgeReady: true }),
      heartbeat: async () => { throw new Error('private') }, open } as unknown as Window['acOpenCode']
    const ac = new AbortController()
    expect(await readNative(api, ac.signal)).toEqual({ installation: { installed: false, bridgeReady: true }, mcp: 'unconfirmed' })
    const pending = readNative({ ...api!, heartbeat: () => new Promise(() => {}) }, ac.signal)
    ac.abort()
    expect(await pending).toBeNull()
    expect(open).not.toHaveBeenCalled()
  })
})
