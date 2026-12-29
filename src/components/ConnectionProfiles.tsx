import { useEffect, useRef, useState } from 'react'
import { setLang, useLang } from '@/i18n'
import { exportProfile, previewImport, MAX_PROFILE_BYTES, type ConnectionProfile } from '@/lib/connectionProfile'
import type { AIConnection } from './AISetup'

const button = 'rounded-md border border-line2 px-3 py-2 text-sm hover:bg-elev disabled:opacity-40'
interface Props {
  connections: AIConnection[]
  disabled: boolean
  onImport: (profile: ConnectionProfile, done: () => void) => void
}

export default function ConnectionProfiles({ connections, disabled, onImport }: Props) {
  const lang = useLang()
  const en = lang === 'en'
  const [draft, setDraft] = useState<ConnectionProfile | null>(null)
  const [changeLang, setChangeLang] = useState(false)
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')
  const generation = useRef(0)
  const output = exportProfile(connections, lang)
  const preview = draft ? previewImport(draft, connections) : null
  const busy = disabled || reading
  useEffect(() => () => { generation.current++ }, [])
  function clear() {
    generation.current++
    setDraft(null)
    setProblem('')
    setReading(false)
    setChangeLang(false)
  }
  async function read(file: File) {
    clear()
    const request = generation.current
    setReading(true)
    try {
      if (file.size > MAX_PROFILE_BYTES) throw new Error()
      const result = previewImport(await file.text(), connections)
      if (request !== generation.current) return
      if (result.ok) setDraft(result.profile)
      else if (result.code === 'limit') setProblem(en ? 'Choose a non-empty file. Up to 50 connections total.' : '請選擇有連線的檔案。匯入後合計最多 50 個連線。')
      else throw new Error()
    } catch {
      if (request === generation.current) setProblem(en
        ? 'Use a version 1 JSON profile up to 128 KB. Only public HTTPS URLs and non-secret fields are accepted.'
        : '請使用 128 KB 以內的第 1 版 JSON 設定檔。只接受公開 HTTPS 網址和非機密欄位。')
    } finally { if (request === generation.current) setReading(false) }
  }
  function download() {
    const blob = new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'ai-console-connections.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  return <details className="rounded-xl border border-line bg-panel p-4">
    <summary className="cursor-pointer text-sm font-semibold">{en ? 'Transfer connection settings' : '匯入與匯出連線設定'}</summary>
    <p className="mt-3 text-sm leading-6 text-mute2">{en
      ? 'Only service names, types, public HTTPS URLs, models and language are included. Keys, environment variables and history stay here. Check the destination before adding a key.'
      : '只攜帶服務名稱、類型、公開 HTTPS 網址、模型與語言。金鑰、環境變數和聊天內容都不會匯出。請先核對網址，再補上金鑰。'}</p>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button type="button" className={button} disabled={busy || !output.connections.length} onClick={download}>
        {en ? `Export ${output.connections.length} connections` : `匯出 ${output.connections.length} 個連線`}
      </button>
      <label className="text-sm">{en ? 'Preview JSON' : '選取 JSON 預覽'}
        <input type="file" accept=".json,application/json" className="mt-1 block max-w-full text-xs" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void read(file)
        }} />
      </label>
    </div>
    {connections.length > output.connections.length && <p className="mt-2 text-xs text-mute2">{en
      ? `${connections.length - output.connections.length} local or non-portable entries excluded.`
      : `已略過 ${connections.length - output.connections.length} 個本機或不適合移轉的設定。`}</p>}
    {problem && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{problem}</p>}
    {draft && <div className="mt-4 space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{en ? 'Review before importing' : '確認要新增的連線'}</h3>
      <p className="text-sm text-mute2">{en ? 'No requests are sent. Existing connections will not be replaced.' : '匯入時不會連到服務，也不會覆蓋既有連線。'}</p>
      {draft.connections.map((item, index) => {
        const conflict = preview?.ok && preview.conflicts.includes(index)
        return <div key={index} className="space-y-1">
          <label className="block text-sm">{en ? 'Save as' : '另存名稱'} {index + 1}
            <input value={item.label} maxLength={100} disabled={busy} aria-invalid={conflict || !item.label.trim()}
              className="mt-1 block w-full rounded border border-line2 bg-app px-3 py-2" onChange={event => {
                const label = event.target.value
                setDraft({ ...draft, connections: draft.connections.map((row, i) => i === index ? { ...row, label } : row) })
              }} />
          </label>
          <div className="break-all font-mono text-xs text-mute2">{item.baseUrl} · {item.model}</div>
          {conflict && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{en ? 'Name in use. Choose a different name.' : '已有相同名稱，請改名後另存。'}</p>}
        </div>
      })}
      {preview && !preview.ok && <p role="alert" className="text-sm">{en ? 'Check the names and number of connections.' : '請確認名稱與連線數量。'}</p>}
      {draft.language !== lang && <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={changeLang} onChange={event => setChangeLang(event.target.checked)} />
        {en ? 'Apply the saved language' : '套用檔案中的語言'} ({draft.language})</label>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !preview?.ok || !!preview.conflicts.length}
          className="rounded-md bg-ink px-4 py-2 text-sm text-invink disabled:opacity-40" onClick={() => {
            if (!preview?.ok || preview.conflicts.length || busy) return
            onImport(preview.profile, () => {
              if (changeLang) setLang(preview.profile.language)
              clear()
            })
          }}>{en ? 'Confirm import' : '確認匯入'}</button>
        <button type="button" className={button} disabled={busy} onClick={clear}>{en ? 'Cancel' : '取消'}</button>
      </div>
    </div>}
  </details>
}
