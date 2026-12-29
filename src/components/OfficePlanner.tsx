import { useRef, useState } from 'react'
import { useLang } from '@/i18n'
import { handoffText, maxTitle, sortedTodos, type ListAction, type OfficeList, type Todo } from '@/lib/officeList'

export default function OfficePlanner({ list, change, onNote, hidden }: {
  list: OfficeList
  change: (action: ListAction) => boolean
  onNote: (text: string) => void
  hidden: boolean
}) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const [editing,setEditing] = useState<number>()
  const [removing,setRemoving] = useState<number>()
  const [text,setText] = useState('')
  const [duplicate,setDuplicate] = useState(false)
  const [filter,setFilter] = useState<'all'|'todo'|'done'>('all')
  const field = useRef<HTMLTextAreaElement>(null)
  const rows = sortedTodos(list.items)
  const complete = rows.filter(item=>item.done).length
  const full = list.items.length >= 200 && !editing
  const start = (row?: Todo) => {
    setEditing(row?.id)
    setRemoving(undefined)
    setText(row?.text ?? '')
    setDuplicate(false)
    if (row) requestAnimationFrame(()=>field.current?.focus())
  }
  const submit = () => {
    if (!text.trim() || full || hidden) return
    if (change(editing ? {kind:'edit',id:editing,text} : {kind:'add',text})) {
      if (!editing && filter === 'done') setFilter('all')
      start()
      field.current?.focus()
    } else setDuplicate(true)
  }
  return <section className="studio-board studio-planner" data-checklist>
    <header>
      <h2>{txt('我的待辦','My checklist')}</h2>
      <p>{txt('完成','Done')} {complete} / {rows.length}</p>
      <progress max={Math.max(rows.length,1)} value={complete} aria-label={txt('清單完成進度','Checklist progress')} />
    </header>
    {hidden ? <p className="studio-private">{txt('清單內容已隱藏','Checklist hidden')}</p> : <>
      <div className="planner-input">
        <textarea aria-label={txt('待辦內容','Task')} ref={field} value={text} rows={2} maxLength={maxTitle}
          placeholder={txt('新增一件待辦。按 Enter 儲存，Shift + Enter 換行。','Add a task. Enter saves, Shift + Enter starts a new line.')}
          onChange={e=>{setText(e.target.value);setDuplicate(false)}}
          onKeyDown={e=>{
            if (e.nativeEvent.isComposing) return
            if (e.key==='Enter'&&!e.shiftKey) {e.preventDefault();submit()}
            if (e.key==='Escape' && editing) start()
          }} />
        <button className="studio-primary" disabled={!text.trim() || full} onClick={submit}>
          {editing ? txt('儲存修改','Save') : txt('新增','Add')}
        </button>
        {editing && <button onClick={()=>start()}>{txt('取消','Cancel')}</button>}
      </div>
      {full && <p role="status">{txt('最多保留 200 件，移除舊項目後可繼續新增。','Limit reached. Remove an older item to add another.')}</p>}
      {duplicate && <p role="status">{txt('這件事已經在待辦清單裡。','This task is already on your list.')}</p>}
      <div className="planner-storage">
        <label><input type="checkbox" checked={list.remember} disabled={list.issue==='invalid' || list.issue==='changed'}
          onChange={e=>change({kind:'remember',enabled:e.target.checked})} />
          {txt('儲存在這台電腦','Remember on this device')}</label>
        <span>{list.remember
          ? txt('取消勾選會移除本機副本，畫面上的清單會保留到關閉。','Uncheck to remove the saved copy and keep this session only.')
          : txt('只保留到關閉或重新整理。','Kept until you close or refresh this window.')}</span>
      </div>
      {list.issue && <p role="alert">{list.issue==='changed'
        ? txt('其他視窗已更新清單，本次變更未寫入。請先保留內容，再重新整理。','Another window changed this list. Copy your changes before reloading.')
        : txt('無法儲存，目前變更只留在這個視窗。','Storage unavailable. Changes only last in this window.')}</p>}
      <div className="studio-filters">
        {(['all','todo','done'] as const).map((id,i)=><button key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>
          {[txt('全部','All'),txt('未完成','Open'),txt('已完成','Done')][i]}</button>)}
        <button className="planner-summary" disabled={!rows.length} onClick={()=>onNote(handoffText(rows,en))}>
          {txt('交接摘要加入草稿','Add summary to brief')} ↘
        </button>
      </div>
      <ol>
        {rows.filter(row=>filter==='all'||row.done===(filter==='done')).map(row=>
          <li key={row.id} data-first={row.first} data-todo={row.id} data-done={row.done}>
            <label><input type="checkbox" checked={row.done} onChange={()=>change({kind:'done',id:row.id})} />
              <span>{row.text}</span></label>
            <div>
              {removing===row.id ? <>
                <button onClick={()=>{change({kind:'remove',id:row.id}); if (editing===row.id) start();setRemoving(undefined)}}>
                  {txt('確認移除','Confirm removal')}</button>
                <button onClick={()=>setRemoving(undefined)}>{txt('取消','Cancel')}</button>
              </> : <>
                {!row.done && <button aria-pressed={row.first} onClick={()=>change({kind:'first',id:row.id})}>
                  {row.first ? txt('★ 優先','★ First') : txt('排優先','Prioritize')}</button>}
                <button onClick={()=>onNote(row.text)}>{txt('加入草稿','Add to brief')}</button>
                <button onClick={()=>start(row)}>{txt('編輯','Edit')}</button>
                <button onClick={()=>setRemoving(row.id)}>{txt('移除','Remove')}</button>
              </>}
            </div>
          </li>)}
      </ol>
      <p className="planner-tip">{rows.length ? txt('勾選只會更新個人清單，工具執行狀態請看工作紀錄。','Checks update your list only. See Activity for tool status.')
        : txt('從專案看板或工作紀錄點「加入待辦」，也能在這裡自己寫。','Add tasks here or bring them in from Projects or Activity.')}</p>
    </>}
  </section>
}
