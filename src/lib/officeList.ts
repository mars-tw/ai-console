export const listKey = 'ac.office.todos.v1'
export const maxTitle = 6000
export type Todo = { id: number; text: string; done: boolean; first: boolean }
export type OfficeList = {
  items: Todo[]
  remember: boolean
  lastSaved: string | null
  issue?: 'storage' | 'changed' | 'invalid'
}
export type ListAction =
  | { kind: 'add'; text: string }
  | { kind: 'edit'; id: number; text: string }
  | { kind: 'remove' | 'done' | 'first'; id: number }
  | { kind: 'remember'; enabled: boolean }

export function loadOfficeList(): OfficeList {
  const empty: OfficeList = {items: [], remember: false, lastSaved: null}
  let raw
  try { raw = localStorage.getItem(listKey) } catch { return {...empty,issue:'storage'} }
  if (raw === null) return empty
  try {
    const items = JSON.parse(raw)
    const seen = new Set<number>()
    if (!Array.isArray(items) || items.length > 200 || !items.every(row=>{
      if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || row.id > 1000000000 || seen.has(row.id)
        || typeof row.text !== 'string' || !row.text.trim() || row.text.length > maxTitle
        || typeof row.done !== 'boolean' || typeof row.first !== 'boolean') return false
      seen.add(row.id)
      return true
    })) return {...empty,issue:'invalid'}
    return {items,remember:true,lastSaved:raw}
  } catch { return {...empty,issue:'invalid'} }
}

export function listChange(plan: OfficeList, action: ListAction): OfficeList {
  const { items } = plan
  if (action.kind === 'remember') return {...plan,remember:action.enabled}
  if (action.kind === 'remove') return {...plan,items:items.filter(row=>row.id !== action.id)}
  if (action.kind === 'first' || action.kind === 'done') {
    return {...plan,items:items.map(row=>{
      if (row.id !== action.id) return action.kind === 'first' ? {...row, first:false} : row
      return action.kind === 'done' ? {...row, done:!row.done, first:false} : {...row,first:!row.first&&!row.done}
    })}
  }
  if (!('text' in action)) return plan
  const text = action.text.trim()
  if (!text || text.length > maxTitle || items.some(row=>row.text===text && !row.done && (action.kind==='add' || row.id!==action.id))) return plan
  if (action.kind === 'edit') return {...plan,items:items.map(row=>row.id===action.id?{...row,text}:row)}
  if (items.length >= 200) return plan
  const id = 1 + Math.max(0,...items.map(row=>row.id))
  return {...plan,items:[...items,{id,text,done:false,first:false}]}
}

// Only the explicit "Remember" control enables disk writes. A different
// window's edits and a damaged previous copy must never be overwritten.
export function persistOfficeList(plan: OfficeList): OfficeList {
  if (plan.issue === 'invalid' || (!plan.remember && plan.lastSaved === null)) return plan
  try {
    if (localStorage.getItem(listKey) !== plan.lastSaved) return {...plan,issue:'changed'}
    const next = plan.remember ? JSON.stringify(plan.items) : null
    if (next === null) localStorage.removeItem(listKey)
    else localStorage.setItem(listKey,next)
    return {...plan,lastSaved:next,issue:undefined}
  } catch { return {...plan,issue:'storage'} }
}

export const sortedTodos = (items: Todo[]) => [...items].sort((a,b)=>
  Number(a.done)-Number(b.done) || Number(b.first)-Number(a.first) || a.id-b.id)

export function handoffText(items: Todo[], en: boolean) {
  return sortedTodos(items).map(row => {
    const mark = row.done ? (en?'Done':'完成') : row.first ? (en?'First':'優先') : (en?'Next':'待辦')
    return '[' + mark + '] ' + row.text
  }).join('\n')
}
