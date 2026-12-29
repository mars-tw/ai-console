import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLang } from '@/i18n'
import { look, stateOf } from '@/lib/dispatchState'
import { activityByPriority, addOfficeNote, deskProjects, needsReview, projectConversations, readStars, teamAtDesks, type DeskProjectFilter, type Presence } from '@/lib/officeStudio'
import type { ConversationSummary, DispatchRecord, HubProject, ToolStatus } from '@/types/data'
import type { DevSpaceConversationPreparation } from '@/lib/devspace'
import type { Destination } from '@/lib/connectivity'
import PixelOffice from './PixelOffice'
import OfficePlanner from './OfficePlanner'
import { listChange, loadOfficeList, maxTitle, persistOfficeList, type OfficeList, type ListAction } from '@/lib/officeList'
import './office-studio.css'

type Pane = 'floor' | 'projects' | 'work' | 'pixel' | 'todos'
type Tool = ReturnType<typeof teamAtDesks>[number]
interface StudioProps {
  tools: Record<string, ToolStatus>
  records: DispatchRecord[]
  fresh: boolean
  checked?: string
  hasHistory: boolean
  hasProjects: boolean
  fromIndex: boolean
  projects: HubProject[]
  conversations: ConversationSummary[]
  refresh: () => void
  onChat?: (key: string) => void
  onOpen: (target: Exclude<Destination, 'remote'>) => void
  onInspect: (id: string) => void
  onDispatch: (item: ConversationSummary) => void
  onPrepare: (input: DevSpaceConversationPreparation) => void
  busyId: string
  draft: string
  setDraft: (s: string) => void
  list?: OfficeList
  setList: (list: OfficeList) => void
  hidden: boolean
  setHidden: (hidden: boolean) => void
  existingBrief: boolean
  children: ReactNode
}

const pinsKey = 'ac.office.favorites.v1'
const rank: Record<Presence, number> = { running: 4, waiting: 3, limited: 2, idle: 1, unknown: 0 }
const titles: Record<Presence, [string,string]> = {
  running: ['活動中','Active'], waiting: ['等待操作','Waiting'], limited: ['額度受限','Limited'],
  idle: ['閒置','Idle'], unknown: ['未確認','Unknown'],
}
function Portrait({ member }: { member: Tool }) {
  return <span className="studio-portrait" aria-hidden style={{
    backgroundPosition: ((member.seat % 4) * 100 / 3) + '% ' + (member.seat > 3 ? '100%' : '0%'),
  }} />
}

function readableTime(stamp: string | undefined, en: boolean) {
  if (!stamp || !Number.isFinite(Date.parse(stamp))) return '—'
  return new Date(stamp).toLocaleTimeString(en ? 'en-GB' : 'zh-TW', { hour12: false })
}

export default function OfficeStudio(p: StudioProps) {
  const en = useLang() === 'en'
  const tr = (zh: string, english: string) => en ? english : zh
  const [pane, setPane] = useState<Pane>('floor')
  const [selected, setSelected] = useState('')
  const [initialList] = useState(loadOfficeList)
  const list = p.list ?? initialList
  const remaining = list.items.filter(row=>!row.done).length
  const change = (action: ListAction) => {
    const next = listChange(list,action)
    if (next === list) return false
    p.setList(persistOfficeList(next))
    return true
  }
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<DeskProjectFilter>('all')
  const [workFilter, setWorkFilter] = useState<'live'|'review'|'all'>('all')
  const { hidden, setHidden } = p
  const [roomImage, setRoomImage] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [replacing, setReplacing] = useState(false)
  const [storageIssue, setStorageIssue] = useState(false)
  const [pins, setPins] = useState<string[]>(() => {
    try { return readStars(localStorage.getItem(pinsKey)) } catch { return [] }
  })
  const [savedNotice, setSavedNotice] = useState('')
  const [now, setNow] = useState(Date.now)
  const input = useRef<HTMLTextAreaElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const team = teamAtDesks(p.tools, p.records, p.fresh)
  const who = team.find(person => person.key === selected)
  const status = (person: Tool) => titles[person.state][en ? 1 : 0]
  const active = team.filter(person => person.state === 'running').length
  const openProjects = deskProjects(p.projects, pins, hidden ? '' : query, filter)
  const latest = useMemo(() => projectConversations(p.conversations), [p.conversations])
  const todo = p.projects.filter(row => row.status !== 'done' && row.needs_handoff).length
  const live = p.records.filter(row => stateOf(row) === 'running')
  const review = p.records.filter(needsReview).length
  const rows = p.records.filter(item => {
    if (workFilter === 'live' && stateOf(item) !== 'running') return false
    if (workFilter === 'review' && !needsReview(item)) return false
    return true
  }).sort(activityByPriority)
  const nav: [Pane,string][] = [
    ['floor', tr('辦公室', 'Office')], ['todos', tr('我的待辦','My tasks')], ['projects', tr('專案看板', 'Projects')], ['work', tr('工作紀錄', 'Activity')], ['pixel', tr('像素辦公室', 'Pixel office')],
  ]
  useEffect(() => {
    const clock = window.setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 30000)
    return () => window.clearInterval(clock)
  }, [])
  const go = (next: Pane) => {
    setPane(next)
    setSelected('')
    if (next === 'projects') { setFilter('all'); setQuery('') }
    if (next === 'work') setWorkFilter('all')
    board.current?.scrollTo({ top: 0 })
  }
  function pick(id: string) {
    setSelected(id)
    if ((root.current?.clientWidth ?? 0) < 895) requestAnimationFrame(() => side.current?.scrollIntoView({ block: 'nearest' }))
  }
  const pin = (id: string) => {
    const next = pins.includes(id) ? pins.filter(k => k !== id) : [...pins, id]
    setPins(next)
    try { localStorage.setItem(pinsKey, JSON.stringify(next)); setStorageIssue(false) }
    catch { setStorageIssue(true) }
  }
  const note = (value: string) => {
    const combined = addOfficeNote(p.draft, value)
    if (combined.length > 6000) {
      setSavedNotice(tr('草稿超過 6,000 字，請先縮短內容。','Shorten the brief to 6,000 characters.'))
    } else {
      p.setDraft(combined)
      setReplacing(false)
      setSavedNotice(combined === p.draft ? tr('草稿已有這段內容。','Already included in your brief.') : tr('已加入下方草稿。','Added to your brief.'))
    }
    requestAnimationFrame(() => { input.current?.focus(); input.current?.scrollIntoView({ block: 'nearest' }) })
  }
  const prepare = () => {
    if (!p.draft.trim() || hidden) return
    if (p.existingBrief && !replacing) { setReplacing(true); return }
    p.onPrepare({ source: 'office', title: tr('辦公室工作草稿', 'Office brief'), task: p.draft.trim() })
  }
  const queueButton = (value: string) => {
    const exists = list.items.some(item=>!item.done && item.text===value.trim())
    const blocked = !exists && (list.items.length>=200 || value.trim().length>maxTitle)
    return <button type="button" disabled={blocked || !value.trim()} onClick={()=>{
      if (!exists) change({kind:'add',text:value})
      go('todos')
    }}>{exists ? tr('查看待辦','View task') : blocked ? tr('請縮短內容或清理待辦','Shorten text or clear list') : tr('加入待辦','Add to tasks')}</button>
  }
  const recordRow = (item: DispatchRecord) => {
    const registry = item.origin === 'registry' || item.source === 'registry'
    return <div key={item.id} className="studio-record" data-state={stateOf(item)}>
      <div><b>{item.tool}</b><span>{look(stateOf(item)).label}</span></div>
      <small>{registry ? tr('派工紀錄','Dispatch') : tr('工作階段','Session')} · {readableTime(item.started, en)}</small>
      <p>{hidden ? tr('已隱藏工作內容','Content hidden') : item.task || tr('未提供工作內容','Task unavailable')}</p>
      {!hidden && <footer>
        {item.task && <button onClick={() => note(item.task)}>{tr('加入草稿','Add to brief')}</button>}
        {item.task && queueButton(item.task)}
        {registry && <button onClick={() => p.onInspect(item.id)}>{tr('查看原始紀錄','Open record')} ↗</button>}
      </footer>}
    </div>
  }
  return <div ref={root} className="studio" data-studio>
    <div className="studio-page">
      <header className="studio-header">
        <div className="studio-title">
          <h1>{tr('工作臺', 'Workspace')}</h1>
          <time>{new Date(now).toLocaleDateString(en ? 'en-US' : 'zh-TW', { month: 'short',day: 'numeric', weekday: 'short' })}</time>
        </div>
        <div className="studio-actions">
          <button onClick={() => { setHidden(!hidden); setReplacing(false) }} aria-pressed={hidden}>{hidden ? tr('顯示內容','Show details') : tr('隱藏內容','Hide details')}</button>
          <button onClick={() => p.onOpen('mindmap')}>{tr('工作心智圖','Mind map')} ↗</button>
          <button className="studio-primary" disabled={hidden} onClick={() => { input.current?.focus(); input.current?.scrollIntoView({ block: 'nearest' }) }}>
            ＋ {tr('寫工作草稿','New brief')}
          </button>
        </div>
      </header>
      <div className="studio-controls">
        <nav aria-label={tr('辦公室檢視','Office views')}>
          {nav.map(([key,label]) => <button key={key} data-pane={key} aria-pressed={pane===key} onClick={() => go(key)}>{label}
            {key === 'todos' && remaining > 0 && <small>{remaining}</small>}
            {key === 'projects' && todo > 0 && <small>{todo}</small>}{key === 'work' && live.length > 0 && <small>{live.length}</small>}
          </button>)}
        </nav>
        <button type="button" onClick={p.refresh} className="studio-sync" title={tr('重新讀取本機工作狀態','Refresh local status')}>
          <i data-presence={p.fresh ? 'running' : 'unknown'} />
          {p.fresh ? tr('更新於 ','Checked ') + readableTime(p.checked, en) : tr('狀態未確認','Unverified')} <span aria-hidden>↻</span>
        </button>
      </div>
      <div className="studio-grid">
        <div className="studio-main" ref={board}>
          {pane === 'floor' && <div className="studio-floor" data-room-image={roomImage}>
            {roomImage !== 'ready' && <span className="studio-loading" role="status">{roomImage === 'loading'
              ? tr('正在開啟辦公室…','Opening the office…')
              : tr('場景無法載入，請從團隊席位選取工具。','Room unavailable. Select a tool from Team desks.')}</span>}
            <img className="studio-interior" fetchPriority="high" src="/office/illustrated/studio.webp"
              onLoad={() => setRoomImage('ready')} onError={() => setRoomImage('unavailable')} alt={tr('窗邊四席、前排三席的工作室','Studio with four window desks and three front desks')} />
            {team.map(person => <button key={person.key} type="button" data-seat={person.key}
              style={{ left: person.x + '%', top: person.y + '%', width: person.seat < 4 ? '12.4%' : '14.9%' }}
              className="studio-person" data-presence={person.state} aria-pressed={selected===person.key}
              aria-label={person.name + ' · ' + status(person)}
              title={person.name + ' · ' + status(person)} onClick={() => pick(person.key)}>
              <span className="studio-body" style={{ backgroundPosition: ((person.seat % 4)*100/3) + '% ' + (person.seat > 3 ? '100%' : '0%') }} />
              <span className="studio-name"><i data-presence={person.state} />{person.name}</span>
            </button>)}
            <button className="studio-room-button room-wall" onClick={() => go('todos')}>{tr('待辦白板','My tasks')} ↗</button>
            <button className="studio-room-button room-board" onClick={() => go('projects')}>{tr('會議桌','Meeting')} ↗</button>
            <button className="studio-room-button room-rest" onClick={() => p.onOpen('rpg')}>{tr('休息區 · 冒險','Adventure')} ↗</button>
          </div>}
          {pane === 'todos' && <OfficePlanner list={list} change={change} hidden={hidden} onNote={note} />}
          {pane === 'pixel' && <PixelOffice key={String(hidden)} tools={p.tools} dispatches={hidden ? [] : p.records} onPick={pick} />}
          {pane === 'projects' && <section className="studio-board" data-office-projects>
            <div className="studio-board-head"><h2>{tr('專案看板','Project board')}</h2><span>{p.fromIndex ? tr('上次索引','Indexed') : tr('工作快照','Work snapshot')}</span></div>
            <div className="studio-filters">
              <input type="search" value={hidden ? '' : query} disabled={hidden} aria-label={tr('搜尋專案','Search projects')}
                placeholder={tr('搜尋專案或下一步…','Find a project or next step…')} onChange={e=>setQuery(e.target.value)} />
              {(['all','handoff','starred'] as const).map((key,i) => <button key={key} aria-pressed={filter===key} onClick={() => setFilter(key)}>
                {[tr('進行中','Open'),tr('待交接','Handoff'),tr('已釘選','Pinned')][i]}</button>)}
            </div>
            {storageIssue && <p role="status">{tr('釘選變更僅本次有效。','Pins will last only for this visit.')}</p>}
            <div className="studio-projects">
              {openProjects.map(project=>{
                const pinned = pins.includes(project.project_id)
                const conv = latest.get(project.project_id)
                return <article key={project.project_id}>
                  <header>
                    <strong>{hidden ? tr('專案名稱已隱藏','Name hidden') : project.title}</strong>
                    <button className="studio-pin" aria-pressed={pinned} aria-label={pinned ? tr('取消釘選','Unpin') : tr('釘選','Pin')} onClick={() => pin(project.project_id)}>{pinned ? '★' : '☆'}</button>
                  </header>
                  <small>{project.needs_handoff ? tr('待交接','Handoff needed') : tr('進行中','Open')} · {project.updated_at?.slice(0,10) || '—'}</small>
                  <p>{hidden ? tr('內容已隱藏','Content hidden') : project.next_step || tr('未填寫下一步','No next step recorded')}</p>
                  {!hidden && <footer>
                    <button onClick={() => note([project.title,project.next_step].filter(Boolean).join('\n'))}>{tr('加入草稿','Add to brief')}</button>
                    {queueButton([project.title,project.next_step].filter(Boolean).join('\n'))}
                    {conv && <button disabled={p.busyId === conv.id} onClick={() => p.onDispatch(conv)}>{tr('接續對話','Continue')} ↗</button>}
                  </footer>}
                </article>
              })}
            </div>
            {!openProjects.length && <div className="studio-empty">
              <h3>{query || filter!=='all' ? tr('目前沒有符合的專案','No matching projects') :
                p.hasProjects ? tr('目前沒有進行中的專案','No open projects') : tr('還沒取得專案清單','Projects unavailable')}</h3>
              <button onClick={() => { if (query || filter!=='all') {setFilter('all');setQuery('')} else p.onOpen('sync') }}>
                {query || filter!=='all' ? tr('清除篩選','Clear filters') : tr('同步與匯入','Sync and import')} ↗</button>
            </div>}
          </section>}
          {pane === 'work' && <section className="studio-board">
            <div className="studio-board-head"><h2>{tr('工作紀錄','Activity')}</h2><button onClick={()=>p.onOpen('console')}>{tr('開啟歷史紀錄','Open history')} ↗</button></div>
            <div className="studio-filters">
              {(['all','live','review'] as const).map((key,i) => <button key={key} aria-pressed={workFilter===key} onClick={()=>setWorkFilter(key)}>
                {[tr('全部','All'),tr('執行中','Running'),tr('需要查看','Needs review')][i]}</button>)}
            </div>
            {rows.length ? rows.map(recordRow) : <div className="studio-empty">
              <h3>{p.fresh && p.hasHistory ? tr('這個篩選條件下沒有工作','No matching activity') : tr('尚未確認工作紀錄','Activity unavailable')}</h3>
              <button onClick={p.refresh}>{tr('重新讀取','Refresh')}</button>
            </div>}
          </section>}
          {(pane==='floor'||pane==='pixel') && <footer className="studio-floor-foot">
            <div>{(['running','waiting','limited','idle','unknown'] as const).map(key=>
              <span key={key}><i data-presence={key} />{titles[key][en ? 1 : 0]}</span>)}</div>
            <div className="studio-shortcuts">
              {todo > 0 && <button onClick={()=>{go('projects'); setFilter('handoff')}}>{tr('待交接','Handoffs')} {todo} ↗</button>}
              {review > 0 && <button onClick={()=>{go('work'); setWorkFilter('review')}}>{tr('需要查看','Review')} {review} ↗</button>}
              {todo + review === 0 && <span>{tr('點選座位查看工作','Select a desk to inspect it')}</span>}
              <button className="studio-mobile-rest" onClick={()=>p.onOpen('rpg')}>{tr('休息區 · 冒險','Adventure')} ↗</button>
            </div>
          </footer>}
        </div>
        <aside className="studio-side" ref={side} aria-label={tr('工具與工作詳情','Tool and task details')}>
          {!who ? <>
            <div className="studio-side-title"><h2>{tr('團隊席位','Team desks')}</h2>
              <span>{p.fresh ? active + tr(' 席活動中',' active') : tr('待確認','Unverified')}</span>
            </div>
            <div className="studio-list">
              {[...team].sort((a,b) => rank[b.state]-rank[a.state] || a.seat-b.seat).map(member =>
                <button key={member.key} data-person={member.key} onClick={()=>pick(member.key)}>
                  <Portrait member={member} />
                  <b>{member.name}</b>
                  <small data-presence={member.state}><i data-presence={member.state} />{status(member)}</small>
                  <span aria-hidden>›</span>
                </button>)}
            </div>
            <div className="studio-side-end">{tr('席位代表工具，狀態依本機紀錄顯示。','Desks represent tools. Status comes from local activity.')}</div>
          </> : <>
            <button type="button" className="studio-back" onClick={()=>setSelected('')}>← {tr('全部席位','All desks')}</button>
            <div className="studio-bio">
              <Portrait member={who} />
              <div><h2>{who.name}</h2><span><i data-presence={who.state} />{status(who)}</span></div>
            </div>
            {who.key==='gemini' && <p className="studio-meta">Gemini / AGY</p>}
            {!hidden && !!who.detail?.role && <p>{who.detail.role}</p>}
            {who.state==='limited' && who.detail?.reset_at && <p>{tr('預計恢復 ','Resets ')}{who.detail.reset_at}</p>}
            <p className="studio-meta">{tr('最近活動','Last activity')} · {who.detail?.last_active || '—'}</p>
            <div className="studio-side-title"><h3>{tr('相關工作','Related activity')}</h3><span>{who.tasks.length || '—'}</span></div>
            <div className="studio-task-list">
              {who.tasks.length ? who.tasks.map(recordRow) : <p>{p.fresh && p.hasHistory ? tr('沒有可顯示的紀錄。','No records to show.') : tr('目前沒有可核對的工作資料。','No current activity data.')}</p>}
            </div>
            <div className="studio-links">
              {p.onChat && <button onClick={()=>p.onChat?.(who.key)}>{tr('角色對話','Character chat')}</button>}
              <button onClick={() => p.onOpen('ask')}>{tr('問 AI','Ask AI')} ↗</button>
              <button onClick={() => p.onOpen('skills')}>{tr('檢視技能','Skills')} ↗</button>
            </div>
          </>}
        </aside>
      </div>
      <section className="studio-write">
        <div>
          <label htmlFor="studio-draft">{tr('工作草稿','Work brief')}</label>
          <small>{tr('切到其他分頁仍會保留','Kept as you switch views')}</small>
        </div>
        <div className="studio-notepad">
          <textarea ref={input} id="studio-draft" rows={2} disabled={hidden}
            value={hidden ? '' : p.draft} placeholder={hidden ? tr('內容已隱藏','Details hidden') : tr('寫下要完成的事，或從專案看板帶入下一步。','Describe the goal or add a project’s next step.')}
            onKeyDown={e => {if (!e.nativeEvent.isComposing && (e.ctrlKey||e.metaKey) && e.key==='Enter') {e.preventDefault();prepare()}}}
            onChange={e => {p.setDraft(e.target.value); setSavedNotice('');setReplacing(false)}} maxLength={6000} />
          <div className="studio-write-foot">
            <span aria-live="polite" role="log">{savedNotice || tr('只會帶到 DevSpace，確認前不會送出。','Moves to DevSpace for review. Nothing is sent.')}</span>
            <small>{hidden ? '' : p.draft.length + ' / 6000'}</small>
          </div>
        </div>
        <div className="studio-submit">
          <button className="studio-primary" disabled={!p.draft.trim() || hidden} onClick={prepare}>
            {replacing ? tr('確認取代草稿','Replace existing brief') : tr('準備對話','Prepare chat')} →</button>
          {replacing && <button onClick={()=>setReplacing(false)}>{tr('保留原草稿','Keep existing')}</button>}
          {!replacing && <button onClick={()=>p.onOpen('devspace')}>{tr('開啟 DevSpace','Open DevSpace')} ↗</button>}
        </div>
        {replacing && <p role="alert">{tr('DevSpace 已有草稿，確認後會取代原內容。','This replaces your current DevSpace brief.')}</p>}
      </section>
      {!hidden && <section className="studio-extras">{p.children}</section>}
    </div>
  </div>
}
