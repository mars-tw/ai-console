import { describe, expect, it } from 'vitest'
import type { ConversationSummary, DispatchRecord, HubProject, ToolStatus } from '@/types/data'
import { addOfficeNote, deskProjects, needsReview, projectConversations, readStars, teamAtDesks, toolId } from './officeStudio'

function record(tool: string, state: DispatchRecord['state'], started = '09:25'): DispatchRecord {
  return { id: tool + state, tool, task: '草稿資料', started, state, log: '', mode: 'headless' }
}
const status = (value: string): ToolStatus =>
  ({ label: '工作席', status: value, last_active: '', rate_limited: false, role: '' })
const project = (id: string, handoff = false, date = '2026-01-01'): HubProject => ({
  title: '入口 ' + id, status: 'active', updated_at: date, updated_by: 'Codex', project_id: id,
  next_step: '檢查圖檔 ' + id, needs_handoff: handoff,
})

describe('office workbench', () => {
  it('keeps seven distinct selectable desks and aliases multiple tool names to one desk', () => {
    const team = teamAtDesks({ AGY: status('idle') }, [record('Antigravity', 'running')], true)
    expect(new Set(team.map(m => m.seat)).size).toBe(7)
    expect(new Set(team.map(m => m.key)).size).toBe(7)
    expect(toolId(' AGY ')).toBe('gemini')
    expect(team.find(m => m.key === 'gemini')).toMatchObject({ state: 'running', detail: { status: 'idle' } })
    expect(team.filter(m => m.state === 'running')).toHaveLength(1)
  })

  it('never presents cached work as live when a snapshot expires', () => {
    const team = teamAtDesks({ codex: status('active') }, [record('codex', 'running')], false)
    expect(team.every(m => !m.detail && m.state === 'unknown' && m.tasks.length === 0)).toBe(true)
  })

  it('distinguishes a quota, waiting terminal, running job, and pending cancellation', () => {
    const cancelled = { ...record('qwen', 'running'), cancelOrderPending: true }
    const team = teamAtDesks({ claude: status('active'), codex: status('rate_limited'), cursor: status('idle') },
      [record('claude', 'waiting'), record('codex', 'running'), cancelled, record('kimi','running')], true)
    const state = (key: string) => team.find(member => member.key === key)?.state
    expect([state('codex'), state('claude'), state('kimi'), state('cursor'), state('qwen')])
      .toEqual(['limited','waiting','running','idle','unknown'])
    expect(needsReview(cancelled)).toBe(true)
    expect(needsReview(record('codex','failed'))).toBe(true)
    expect(needsReview(record('codex','cancelled'))).toBe(false)
  })

  it('prioritizes recent running jobs without mutating history', () => {
    const records = [record('kimi','waiting','12:30'),record('kimi','running','10:12'),record('kimi','running','11:01')]
    expect(teamAtDesks({},records,true)[0].tasks.map(r=>r.started)).toEqual(['11:01','10:12','12:30'])
    expect(records[0].state).toBe('waiting')
  })

  it('filters active projects by next step, owner, handoff and pin without sorting the input', () => {
    const projects = [project('A'),project('B',true),project('C',false,'2026-02-02'),
      project('D',true,'2026-02-01'),{ ...project('closed',true), status: 'done' }]
    const ids = (list: HubProject[]) => list.map(p=>p.project_id)
    expect(ids(deskProjects(projects,['A'],' coDeX ','all'))).toEqual(['A','D','B','C'])
    expect(ids(deskProjects(projects,['C'],'圖檔 b','handoff'))).toEqual(['B'])
    expect(ids(deskProjects(projects,['C','closed'],'','starred'))).toEqual(['C'])
    expect(ids(projects)).toEqual(['A','B','C','D','closed'])
  })

  it('only offers the latest resumable conversation for the right project', () => {
    const row = { id:'one', project:'x', resume:'yes', mtime:1 } as ConversationSummary
    const best = { ...row, id:'two', mtime:2 }
    const rows = [best, row, { ...row, project:'y' }, { ...row, resume:'', mtime:4 },
      ...['subagent','dup','trashed','metadataOnly','metadataConflict','archived','readOnly']
        .map(prop => ({ ...row, id:'hidden', mtime:5, [prop]: true }))]
    const latest = projectConversations(rows)
    expect(latest.get('x')?.id).toBe('two')
    expect(latest.get('y')?.id).toBe('one')
  })

  it('tolerates corrupted favorites and never stores task content in the list of pins', () => {
    for (const invalid of [null,'{}','oops','false']) expect(readStars(invalid)).toEqual([])
    expect(readStars('["A","A","",false,0,{"task":"草稿資料"},"B"]')).toEqual(['A','B'])
  })

  it('preserves a free-form draft and adds a multiline handoff only once', () => {
    const note = '設計 💡\n\n檢查新增的工作說明'
    const first = addOfficeNote('保留這份草稿',note)
    expect(first).toBe('保留這份草稿\n\n'+note)
    expect(addOfficeNote(first,note)).toBe(first)
    expect(addOfficeNote('不重複','重複')).toBe('不重複\n\n重複')
    expect(addOfficeNote(first,'   ')).toBe(first)
  })
})
