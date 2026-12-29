import type { ConversationSummary, DispatchRecord, HubProject, ToolStatus } from '@/types/data'
import { stateOf } from './dispatchState'

export const STAFF = [
  { key: 'kimi', name: 'Kimi', x: 30.3, y: 45.1, seat: 0 },
  { key: 'claude', name: 'Claude', x: 45.1, y: 45.1, seat: 1 },
  { key: 'codex', name: 'Codex', x: 59.3, y: 45.1, seat: 2 },
  { key: 'grok', name: 'Grok', x: 73.7, y: 45.1, seat: 3 },
  { key: 'qwen', name: 'Qwen', x: 29.3, y: 86.3, seat: 4 },
  { key: 'cursor', name: 'Cursor', x: 46.7, y: 86.3, seat: 5 },
  { key: 'gemini', name: 'Antigravity', x: 63.3, y: 86.3, seat: 6 },
] as const
export type Desk = typeof STAFF[number]
export type Presence = 'running' | 'waiting' | 'limited' | 'idle' | 'unknown'
export const toolId = (tool: string) => /^(agy|antigravity)$/i.test(tool.trim()) ? 'gemini' : tool.trim().toLowerCase()

export function activityByPriority(a: DispatchRecord, b: DispatchRecord) {
  return Number(stateOf(b) === 'running') - Number(stateOf(a) === 'running')
    || String(b.started || '').localeCompare(String(a.started || ''))
}

export const needsReview = (item: DispatchRecord) => ['waiting','failed','unknown'].includes(stateOf(item))
export function teamAtDesks(tools: Record<string, ToolStatus>, records: DispatchRecord[], fresh: boolean) {
  return STAFF.map(desk => {
    const detail = fresh ? tools[desk.key] ?? Object.entries(tools).find(([id]) => toolId(id) === desk.key)?.[1] : undefined
    const tasks = fresh ? records.filter(row => toolId(row.tool) === desk.key).sort(activityByPriority) : []
    const running = tasks.filter(row => stateOf(row) === 'running')
    const waiting = tasks.filter(row => stateOf(row) === 'waiting')
    let state: Presence = 'unknown'
    if (fresh) {
      if (detail?.rate_limited || detail?.status === 'rate_limited') state = 'limited'
      else if (running.length > 0) state = 'running'
      else if (waiting.length > 0) state = 'waiting'
      else if (detail?.status === 'active') state = 'running'
      else if (detail?.status === 'idle') state = 'idle'
    }
    return { ...desk, detail, state, tasks, running, waiting }
  })
}

export type DeskProjectFilter = 'all' | 'handoff' | 'starred'
export function deskProjects(projects: HubProject[], pinned: readonly string[], query: string, filter: DeskProjectFilter) {
  const term = query.trim().toLowerCase()
  const rank = (p: HubProject) => (pinned.includes(p.project_id) ? 2 : 0) + (p.needs_handoff ? 1 : 0)
  return projects.filter(p => p.status !== 'done' && (filter !== 'handoff' || p.needs_handoff)
    && (filter !== 'starred' || pinned.includes(p.project_id))
    && (!term || [p.title, p.project_id, p.next_step, p.updated_by].some(value => value?.toLowerCase().includes(term))))
    .sort((a,b) => rank(b) - rank(a) || b.updated_at.localeCompare(a.updated_at))
}

// Don't surface archived, ambiguous or unresumable discussions on the board.
export function projectConversations(conversations: ConversationSummary[]) {
  const latest = new Map<string, ConversationSummary>()
  for (const row of conversations) {
    if (!row.project || !row.resume || row.trashed || row.subagent || row.dup || row.archived ||
        row.metadataOnly || row.metadataConflict || row.readOnly) continue
    const prior = latest.get(row.project)
    if (!prior || prior.mtime < row.mtime) latest.set(row.project, row)
  }
  return latest
}

export function addOfficeNote(current: string, note: string) {
  const clean = note.trim()
  if (!clean || ('\n\n' + current.trim() + '\n\n').includes('\n\n' + clean + '\n\n')) return current
  return [current.trimEnd(), clean].filter(Boolean).join('\n\n')
}

export function readStars(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(value) ? [...new Set(value.filter((k): k is string => typeof k === 'string' && !!k))] : []
  } catch { return [] }
}
