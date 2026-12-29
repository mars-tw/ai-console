import { describe, expect, it, vi } from 'vitest'
import { connectionChecks, directory, parseBridge, parseInventory, readSummary, searchDirectory } from './connectivity'
import { initialWorkbenchView } from './workbenchView'

const inventory = {
  ok: true, schema: 1, tools: [{ id: 'codex', label: 'private', installed: true }, { id: 'unknown', installed: false }],
  chat: { saved: 3, verified: 1, needsKey: 1, apiKey: 'private' },
  remote: { enabled: false, url: 'private' },
  runtime: { node: true, git: true, tailscale: false, opencode: true, dir: 'private' },
}
const bridge = { ok: true, installed: true, configured: true, roots: 2, running: true, path: 'private' }

describe('connection center', () => {
  it('keeps a single action per tool and filters by bilingual labels, aliases and multiple keywords', () => {
    const keys = directory.flatMap(g => g.items.map(i => i.target))
    expect(keys).toHaveLength(13)
    expect(new Set(keys).size).toBe(13)
    expect(searchDirectory('  ')).toEqual(directory)
    for (const [query, target] of [['金鑰', 'cloud'], ['ＭＣＰ doctor', 'devspace'], ['git diff', 'console'], ['TAILSCALE', 'remote'], ['sqlite', 'sync']]) {
      expect(searchDirectory(query).flatMap(group => group.items.map(it => it.target))).toEqual([target])
    }
    expect(searchDirectory('missingfeature')).toEqual([])
  })
  it('keeps old deep links and permits no action via unrecognized query strings', () => {
    expect(initialWorkbenchView('?view=connections')).toBe('connections')
    expect(initialWorkbenchView('?view=history')).toBe('console')
    expect(initialWorkbenchView('?view=console')).toBe('devspace')
    expect(initialWorkbenchView('?view=remote&enable=1')).toBe('list')
  })
  it('copies counts and flags only, including for future tools', () => {
    const projection = { inventory: parseInventory(inventory), bridge: parseBridge(bridge) }
    expect(projection.inventory?.tools).toEqual({ total: 2, installed: 1 })
    expect(JSON.stringify(projection)).not.toContain('private')
    expect(connectionChecks(projection, true, 'zh-TW')[0]).toMatchObject({ tone: 'attention', status: '1 / 3 已回覆' })
  })
  it('does not infer missing states, accept non-booleans, or count duplicate IDs', () => {
    for (const item of [null, 'offline', { ...inventory, schema: 2 }, { ...inventory, ok: 'true' }]) expect(parseInventory(item)).toBeNull()
    const result = parseInventory({ ...inventory, tools: [inventory.tools[0], inventory.tools[0]], remote: { enabled: 'true' } })
    expect(result?.tools).toBeNull()
    expect(result?.remote).toBeNull()
    expect(result?.chat?.saved).toBe(3)
    expect(parseBridge({ ...bridge, running: 1 })).toBeNull()
    expect(parseBridge({ ...bridge, roots: -1 })).toBeNull()
  })
  it('rejects impossible or unknown totals without hiding other rows', () => {
    for (const chat of [null, { saved: 1, verified: 1, needsKey: 1 }, { saved: -1, verified: 0, needsKey: 0 }, { saved: '1', verified: 0, needsKey: 0 }]) {
      const info = parseInventory({ ...inventory, chat })
      expect(info?.chat).toBeNull()
      expect(info?.runtime?.node).toBe(true)
    }
  })
  it('distinguishes local reachability from permissions, desktop support and replies', () => {
    const out = connectionChecks({ inventory: null, bridge: parseBridge(bridge) }, false, 'en')
    expect(out[0].tone).toBe('unknown')
    expect(out[1]).toMatchObject({ tone: 'ok', status: 'Reachable' })
    expect(out[1].help).toContain('Confirm access')
    expect(out[2].status).toBe('Desktop only')
    for (const patch of [{ installed: false }, { roots: 0 }, { configured: false }, { running: false }]) {
      expect(connectionChecks({ inventory: null, bridge: { ...bridge, ...patch } }, true, 'en')[1].tone).toBe('attention')
    }
  })
  it('performs only the two passive same-origin requests and refuses errors', async () => {
    const get = vi.fn().mockResolvedValueOnce({ ok: true, json: () => inventory }).mockResolvedValueOnce({ ok: false })
    vi.stubGlobal('fetch', get)
    try {
      const signal = new AbortController().signal
      expect(await readSummary('inventory', signal)).toBe(inventory)
      await expect(readSummary('bridge', signal)).rejects.toThrow()
      const options = { signal, cache: 'no-store', redirect: 'error', mode: 'same-origin' }
      expect(get.mock.calls).toEqual([['/api/connectivity', options], ['/api/devspace/summary', options]])
    } finally { vi.unstubAllGlobals() }
  })
})
