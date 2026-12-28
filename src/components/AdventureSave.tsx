import { useRef, useState } from 'react'
import { t, useLang } from '@/i18n'
import { exportBackup, FILE_LIMIT, previewBackup, type Backup } from '@/rpg/backup'
import { journalProgress } from '@/rpg/expedition'
import { recoveryExport, saveStatus } from '@/rpg/save'

function download(body: string, name: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export default function AdventureSave({ hero, battle, onRestore, status }: Backup & {
  onRestore: (snapshot: Backup) => boolean
  status: ReturnType<typeof saveStatus>
}) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const [preview, setPreview] = useState<Backup>()
  const [message, setMessage] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const fileId = useRef(0)
  const canTransfer = status === 'ready' || status === 'unavailable'
  const busy = status === 'ready' && battle && !battle.over && !battle.expedition?.camp && !hero.play?.paused

  async function read(file: File) {
    const id = ++fileId.current
    setPreview(undefined)
    setMessage('')
    try {
      if (file.size > FILE_LIMIT) throw new Error('File too large')
      const parsed = previewBackup(await file.text())
      if (id === fileId.current) setPreview(parsed)
    } catch {
      if (id === fileId.current) setMessage(txt('無法讀取這份備份。請選擇由遊戲匯出的 JSON 檔，原存檔仍保留。', 'Choose a valid game backup in JSON format. Your save is unchanged.'))
    }
  }

  function backup() {
    try {
      if (canTransfer) download(exportBackup(hero, battle), 'ember-trails-Lv' + hero.level + '.json')
      else download(recoveryExport(), 'ember-trails-recovery.json')
      setMessage('')
    } catch {
      setMessage(txt('匯出失敗。請確認儲存空間與下載權限。', 'Export failed. Check storage and download permissions.'))
    }
  }

  return <section className="ember-save">
    <h3>{txt('本機存檔', 'Local save')}</h3>
    <p>{canTransfer
      ? txt('備份包含角色、裝備、夥伴和進行中的戰鬥。檔案只會下載到這台裝置。', 'Download your hero, gear, party and current battle to this device.')
      : txt('可先下載原始資料供修復。要還原進度，請選擇先前正常匯出的遊戲備份。', 'Download the original data for recovery. To restore progress, select a previous game backup.')}</p>
    <div className="ember-save-actions">
      <button onClick={backup}>{canTransfer ? txt('匯出備份', 'Export save') : txt('保留原始資料', 'Download raw data')}</button>
      <input ref={picker} hidden type="file" accept="application/json,.json"
        aria-label={txt('選擇存檔', 'Select save')} onChange={e => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) void read(file)
        }} />
      <button disabled={!!busy} onClick={() => picker.current?.click()}>{txt('讀取備份', 'Open backup')}</button>
      {busy && <span>{txt('請先暫停戰鬥，再讀取備份。', 'Pause the battle before restoring a save.')}</span>}
    </div>
    {preview && !busy && <div className="ember-save-preview" role="group" aria-label={txt('確認還原', 'Confirm restore')}>
      <strong>{t(preview.hero.name)} · Lv.{preview.hero.level} · ★ {journalProgress(preview.hero).stars} · {preview.hero.gold} {txt('金幣', 'gold')}</strong>
      <p>{txt('還原會取代目前的進度，建議先匯出備份。戰鬥會從暫停狀態開始。', 'Restoring replaces current progress. Export a copy first. Active battles resume paused.')}</p>
      <div className="ember-save-actions">
        <button onClick={() => setPreview(undefined)}>{txt('取消', 'Cancel')}</button>
        <button onClick={() => {
          if (!onRestore(preview)) setMessage(txt('還原失敗，請檢查儲存空間後重試。', 'Could not restore. Check storage and retry.'))
        }}>{txt('確認還原', 'Restore save')}</button>
      </div>
    </div>}
    {message && <p role="alert">{message}</p>}
  </section>
}
