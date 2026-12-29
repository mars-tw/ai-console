import { isPreview } from '@/lib/preview'
import { useEffect, useRef, useState } from 'react'
import { useLang } from '@/i18n'
import { connectionChecks, parseBridge, parseInventory, readNative, readSummary, searchDirectory } from '@/lib/connectivity'
import type { Destination, Snapshot } from '@/lib/connectivity'
import RemotePanel from './RemotePanel'
import StationIcon from './StationIcon'
import './connection-center.css'

interface Props { onOpen: (target: Exclude<Destination, 'remote'>) => void }

function StatusBoard({ onOpen }: { onOpen: (target: Destination) => void }) {
  const lang = useLang()
  const en = lang === 'en'
  const [data, setData] = useState<Snapshot>({ inventory: null, bridge: null })
  const [done, setDone] = useState({ inventory: false, bridge: false, native: false })
  const [time, setTime] = useState<Date | null>(null)
  const [expired, setExpired] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | ''>('')
  const busy = !done.inventory || !done.bridge || !done.native
  const desktop = typeof window !== 'undefined' && !!window.acOpenCode
  useEffect(() => {
    const controller = new AbortController()
    let live = true
    let expiry: number | undefined
    const timer = window.setTimeout(() => controller.abort(), 5000)
    async function read(source: 'inventory' | 'bridge') {
      const result = await readSummary(source, controller.signal).catch(() => null)
      if (!live) return
      const value = controller.signal.aborted ? null : result
      setData(old => source === 'inventory' ? { ...old, inventory: parseInventory(value) }
        : { ...old, bridge: parseBridge(value) })
      setDone(old => ({ ...old, [source]: true }))
    }
    const native = readNative(window.acOpenCode, controller.signal).then(value => {
      if (!live) return
      setData(old => ({ ...old, native: value }))
      setDone(old => ({ ...old, native: true }))
    })
    void Promise.all([read('inventory'), read('bridge'), native]).then(() => {
      clearTimeout(timer)
      if (live) {
        setTime(new Date())
        expiry = window.setTimeout(() => setExpired(true), 60000)
      }
    })
    return () => { live = false; clearTimeout(timer); clearTimeout(expiry); controller.abort() }
  }, [])
  const checks = connectionChecks(data, desktop, lang)
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ schema: 1, checkedAt: time?.toISOString(), expired, desktop, ...data }, null, 2))
      setCopied('yes')
    } catch { setCopied('no') }
  }
  return <div className="cc-board">
    <div className="cc-board-head">
      <h2>{en ? 'Connection status' : '連線狀態'}</h2>
      <span role="status">{busy ? (en ? 'Checking…' : '檢查中…') : time?.toLocaleTimeString(en ? 'en-GB' : 'zh-TW', { hour12: false })}</span>
    </div>
    {expired && <p role="status" className="px-5 pt-3 text-xs text-amber-700 dark:text-amber-300">
      {en ? 'Last snapshot is over one minute old. Check again for current status.' : '下列資料已超過一分鐘。按「重新檢查」更新連線狀態。'}
    </p>}
    <ul className="cc-checks">
      {checks.map(row => {
        const pending = !done[row.id === 'devspace' ? 'bridge' : 'inventory'] || (row.id === 'opencode' && !done.native)
        return <li key={row.id} data-tone={pending || expired ? 'neutral' : row.tone}>
          <span className="cc-dot" aria-hidden="true" />
          <div className="cc-line"><h3>{row.title}</h3><span>{pending ? (en ? 'Checking…' : '檢查中…') : row.status}</span></div>
          <p>{pending ? (en ? 'Reading local status…' : '正在讀取本機狀態…') : row.help}</p>
          <button type="button" className="cc-link" onClick={() => onOpen(row.target)}>{row.action}<span aria-hidden="true"> →</span></button>
        </li>
      })}
    </ul>
    <div className="cc-report">
      <button type="button" disabled={busy} onClick={() => void copy()} className="cc-link">{en ? 'Copy diagnostics' : '複製診斷摘要'}</button>
      <p role="status">{copied === 'yes' ? (en ? 'Copied to clipboard.' : '已複製到剪貼簿。')
        : copied === 'no' ? (en ? 'Clipboard unavailable.' : '無法使用剪貼簿。')
        : en ? 'Counts and status only. No paths, addresses or keys.' : '只含數量與狀態，不含路徑、網址或金鑰。'}</p>
    </div>
  </div>
}

export default function ConnectionCenter({ onOpen }: Props) {
  const en = useLang() === 'en'
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [pairing, setPairing] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const pairingRef = useRef<HTMLDialogElement>(null)
  const list = searchDirectory(query)
  const n = list.reduce((sum, group) => sum + group.items.length, 0)
  const ix = en ? 1 : 0
  const preview = isPreview()
  function open(target: Destination) {
    if (target === 'remote') {
      setPairing(true)
      pairingRef.current?.showModal()
    } else onOpen(target)
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (pairing || event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [pairing])
  return <section className="cc-root" aria-labelledby="connections-title">
    <div className="cc-inner">
      <header className="cc-header">
        <div>
          <h1 id="connections-title">
            <StationIcon name="office" size={44} />
            {en ? 'Connections & tools' : '連線與功能'}
          </h1>
          <p>{en ? 'Local checks only. Nothing is sent and no services are started.' : '開啟此頁只會讀取本機狀態。'}</p>
          <div className="cc-destinations">
            <button type="button" onClick={() => open('office')}>{en ? 'Visit the studio' : '進入辦公室'} ↗</button>
            <button type="button" onClick={() => open('rpg')}>{en ? 'Ember Trails' : '星火遠征'} ↗</button>
          </div>
        </div>
        <button type="button" className="cc-refresh" onClick={() => setRevision(v => v + 1)}>
          <StationIcon name="sync" size={18} />
          {en ? 'Check again' : '重新檢查'}
        </button>
      </header>
      {preview && <p className="cc-preview">{en ? '2.0.0 candidate · Chat and pairing settings are separate. Local models are off. Existing conversations, skills and jobs are read-only.' : '2.0.0 本機候選版　問答連線與手機配對獨立保存。本機模型已停用，既有對話、技能與工單僅供查看。'}</p>}
      <div className="cc-layout">
        <StatusBoard key={revision} onOpen={open} />
        <div className="cc-directory">
          <div className="cc-search">
            <StationIcon name="list" size={22} />
            <input type="search" id="feature-search" ref={search} autoComplete="off" aria-label={en ? 'Search tools' : '搜尋功能'}
              placeholder={en ? 'Find tools, MCP, API keys…' : '搜尋功能、MCP、金鑰…'} value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && n === 1) open(list[0].items[0].target)
              }} />
            {!query && <kbd>Ctrl K</kbd>}
          </div>
          <div className="cc-count" role="status">{query.trim() ? (en ? `${n} matches` : `找到 ${n} 項功能`) : (en ? `All tools · ${n}` : `全部功能 · ${n}`)}</div>
          {!list.length && <div className="cc-empty">
            <p>{en ? 'Try a different keyword or tool name.' : '試試其他關鍵字或工具名稱。'}</p>
            <button type="button" className="cc-link" onClick={() => { setQuery(''); search.current?.focus() }}>{en ? 'Clear search' : '清除搜尋'}</button>
          </div>}
          <div className="cc-groups">
            {list.map(group => <section key={group.title[1]}>
              <h2>{group.title[ix]}</h2>
              {group.items.map(item => <button type="button" key={item.target} className="cc-item" onClick={() => open(item.target)}>
                <StationIcon name={item.target} size={32} />
                <span><strong>{item.title[ix]}</strong><small>{preview && item.target === 'skills'
                  ? (en ? 'Preview skill content and check compatibility.' : '預覽技能內容，檢查匯入格式。')
                  : item.detail[ix]}</small></span><span aria-hidden="true">›</span>
              </button>)}
            </section>)}
          </div>
        </div>
      </div>
    </div>
    <dialog className="cc-dialog" ref={pairingRef} aria-labelledby="cc-pair" onClose={() => { setPairing(false); setRevision(v => v + 1) }}>
      <div className="cc-line"><h2 id="cc-pair">{en ? 'Phone pairing' : '手機配對'}</h2>
        <button type="button" className="cc-link" onClick={() => pairingRef.current?.close()}>{en ? 'Close' : '關閉'}</button></div>
      {pairing && <RemotePanel startOpen />}
    </dialog>
  </section>
}
