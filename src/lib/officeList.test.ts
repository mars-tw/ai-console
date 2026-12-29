import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handoffText, listChange, listKey, loadOfficeList, maxTitle, persistOfficeList, sortedTodos } from './officeList'

describe('personal office checklist', () => {
  const kv = new Map<string,string>()
  beforeEach(() => {
    kv.clear()
    vi.stubGlobal('localStorage',{
      getItem: (key:string) => kv.get(key) ?? null,
      setItem: (key:string, value:string) => kv.set(key,value),
      removeItem: (key:string) => kv.delete(key),
    })
  })
  afterEach(()=>vi.unstubAllGlobals())

  it('stores only an explicit local copy and removes it on opt-out without losing session items', () => {
    const plan = persistOfficeList(listChange(loadOfficeList(),{kind:'add',text:'工作 A'}))
    expect(kv.size).toBe(0)
    const saved = persistOfficeList(listChange(plan,{kind:'remember',enabled:true}))
    expect(loadOfficeList()).toEqual(saved)
    expect(kv.size).toBe(1)
    const session = persistOfficeList(listChange(saved,{kind:'remember',enabled:false}))
    expect(session.items).toEqual(saved.items)
    expect(kv.size).toBe(0)
    expect(loadOfficeList().items).toHaveLength(0)
  })

  it('prioritizes one task, keeps completed items and does not change the original', () => {
    const one = listChange(loadOfficeList(),{kind:'add',text:'訪談'})
    const two = listChange(one,{kind:'add',text:'清點'})
    const three = listChange(two,{kind:'add',text:'補圖片'})
    const first = listChange(three,{kind:'first',id:1})
    const next = listChange(first,{kind:'first',id:3})
    expect(sortedTodos(next.items).map(row=>row.id)).toEqual([3,1,2])
    expect(next.items.filter(row=>row.first)).toHaveLength(1)
    const done = listChange(next,{kind:'done',id:1})
    expect(handoffText(done.items,false)).toBe('[優先] 補圖片\n[待辦] 清點\n[完成] 訪談')
    const undo = listChange(done,{kind:'done',id:1})
    expect(undo).toEqual(next)
    expect(one.items).toEqual([{id:1,done:false,first:false,text:'訪談'}])
  })

  it('prevents duplicate open items, empty notes and oversized handoffs', () => {
    const plan = listChange(loadOfficeList(),{kind:'add',text:'測試'})
    for (const text of [' ',' 測試 ','x'.repeat(maxTitle+1)]) {
      expect(listChange(plan,{kind:'add',text})).toBe(plan)
    }
    const edited = listChange(plan,{kind:'edit',id:1,text:'已修訂'})
    expect(handoffText(edited.items,true)).toBe('[Next] 已修訂')
    expect(listChange(edited,{kind:'remove',id:1}).items).toEqual([])
  })

  it('does not replace another window’s edits', () => {
    const plan = persistOfficeList(listChange(loadOfficeList(),{kind:'remember',enabled:true}))
    const other = persistOfficeList(listChange(plan,{kind:'add',text:'其他視窗'}))
    const stale = persistOfficeList(listChange(plan,{kind:'add',text:'現在這裡'}))
    expect(stale.issue).toBe('changed')
    expect(loadOfficeList().items).toEqual(other.items)
  })

  it('preserves damaged data and reports unavailable storage', () => {
    for (const broken of ['}','[null]','{}','[{"text":"task"}]']) {
      kv.set(listKey,broken)
      const list = loadOfficeList()
      expect(list.issue).toBe('invalid')
      persistOfficeList(listChange(list,{kind:'add',text:'task'}))
      expect(kv.get(listKey)).toBe(broken)
    }
    vi.stubGlobal('localStorage',undefined)
    const list = persistOfficeList(listChange(loadOfficeList(),{kind:'remember',enabled:true}))
    expect(list.issue).toBe('storage')
  })
})
