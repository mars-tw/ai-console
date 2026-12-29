// 「📱 手機遙控」：開關遙控埠、把配對網址畫成 QR 給手機掃。
//
// 為什麼放在桌面主控台而不是設定頁：使用者要的是「人在外面也能看派工、停工」，
// 配對這件事本身就是派工流程的一部分。完整網址（含 token）只有這裡拿得到——
// 後端只回給同源的桌面頁面，token 藏在 # 後面，不會出現在任何伺服器日誌。
import { useEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { maskUrl } from '@/lib/maskToken'

export interface RemoteStatus {
  ok: boolean
  enabled: boolean
  bind: string
  port: number
  url: string
  tokenTail: string
  created?: string
  tailscale: boolean
  error?: string
}

const PANEL_KEY = 'ac_remote_panel'
type RemoteAction = 'enable' | 'disable' | 'rotate'

// Accept only a complete desktop response. Never display a raw server error or an
// unvalidated URL in the pairing panel, even after an unsuccessful change.
// eslint-disable-next-line react-refresh/only-export-components
export function parseRemoteStatus(value: unknown): RemoteStatus | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { ok, enabled, bind, port, url, tokenTail, tailscale } = value as Partial<RemoteStatus>
  if (ok !== true || typeof enabled !== 'boolean' || typeof tailscale !== 'boolean'
    || typeof bind !== 'string' || !/^[a-zA-Z0-9.-]*$/.test(bind)
    || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535
    || typeof url !== 'string' || typeof tokenTail !== 'string') return null
  if (enabled) {
    const prefix = `http://${bind}:${port}/m/#t=`
    const token = url.slice(prefix.length)
    if (!bind || !tailscale || !url.startsWith(prefix) || !/^[\w-]{8,}$/.test(token)
      || tokenTail !== token.slice(-4)) return null
  } else if (url) return null
  return { ok, enabled, bind, port, url, tokenTail: enabled ? tokenTail : '', tailscale }
}

// A timeout or broken acknowledgement never justifies repeating a mutation.
// A single GET can recover the current status without reusing the old QR.
// eslint-disable-next-line react-refresh/only-export-components
export async function requestRemote(signal: AbortSignal, action?: RemoteAction) {
  async function request(change?: RemoteAction) {
    try {
      const response = await fetch(change ? `/api/remote/${change}` : '/api/remote', {
        cache: 'no-store', mode: 'same-origin', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        ...(change ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
      })
      return response.ok ? parseRemoteStatus(await response.json()) : null
    } catch { return null }
  }
  const result = await request(action)
  if (action && !signal.aborted && (!result || result.enabled !== (action !== 'disable'))) {
    return { status: await request(), uncertain: true }
  }
  return { status: result, uncertain: false }
}

function readOpen(): boolean {
  try {
    return localStorage.getItem(PANEL_KEY) === 'open'
  } catch {
    return false
  }
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(PANEL_KEY, open ? 'open' : 'closed')
  } catch {
    // 無痕或受限環境：記不住就每次都收著，不影響功能
  }
}

interface Props {
  /** 測試用：直接給狀態，跳過第一次 fetch */
  initialStatus?: RemoteStatus
  startOpen?: boolean
}

export default function RemotePanel({ initialStatus, startOpen }: Props) {
  const [open, setOpen] = useState<boolean>(() => startOpen ?? readOpen())
  const [status, setStatus] = useState<RemoteStatus | null>(() => parseRemoteStatus(initialStatus))
  const [busy, setBusy] = useState(!initialStatus)
  const [note, setNote] = useState('')
  const pending = useRef<AbortController | null>(null)
  // QR 跟著網址走：存「哪個網址的 QR」，網址一換就自然失效，不用在 effect 裡同步清空
  const [qrFor, setQrFor] = useState<{ url: string; data: string }>({ url: '', data: '' })
  const qr = status?.enabled && qrFor.url === status.url ? qrFor.data : ''

  useEffect(() => {
    if (!initialStatus) {
      const controller = new AbortController()
      pending.current = controller
      void requestRemote(controller.signal).then(result => {
        if (controller.signal.aborted) return
        pending.current = null
        setStatus(result.status)
        setBusy(false)
      })
    }
    return () => { pending.current?.abort(); pending.current = null }
  }, [initialStatus])

  // 網址變了才重畫 QR。用 data URL 而不是 canvas ref：關掉再打開時不用管 ref 還在不在。
  useEffect(() => {
    const url = status?.enabled ? status.url : ''
    if (!url || !open) return
    let cancelled = false
    import('qrcode').then(({ default: qr }) => qr.toDataURL(url, { width: 208, margin: 1 }))
      .then((d) => { if (!cancelled) setQrFor({ url, data: d }) })
      .catch(() => { if (!cancelled) setQrFor({ url, data: '' }) })
    return () => { cancelled = true }
  }, [status?.enabled, status?.url, open])

  const act = async (path?: RemoteAction, confirmText?: string) => {
    if (busy || pending.current) return
    if (confirmText && !window.confirm(confirmText)) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setStatus(null)
    setQrFor({ url: '', data: '' })
    setNote('')
    const result = await requestRemote(controller.signal, path)
    if (controller.signal.aborted) return
    pending.current = null
    setStatus(result.status)
    if (result.uncertain) setNote(t('操作結果尚未確認，請查看最新狀態。'))
    setBusy(false)
  }

  const copy = async () => {
    if (!status?.url) return
    try {
      await navigator.clipboard.writeText(status.url)
      setNote(t('已複製完整網址（含 token），只貼給自己的手機'))
    } catch {
      setNote(t('剪貼簿不可用；直接掃 QR'))
    }
  }

  const toggle = () => {
    setOpen((p) => { writeOpen(!p); return !p })
  }

  const statusText = !status ? t(busy ? '讀取手機遙控狀態中' : '無法確認遙控狀態')
    : status.enabled ? t('遙控開著：{bind}:{port}', { bind: status.bind, port: status.port }) : t('遙控關著')
  return (
    <div className="rounded border border-line bg-panel p-3 text-xs">
      <button type="button" aria-expanded={open} onClick={toggle}
        className="flex w-full items-center gap-2 text-left font-medium tracking-widest text-mute hover:text-ink2">
        <span className="text-mute3" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span>{t('📱 手機遙控')}</span>
        <span className={`ml-2 inline-block h-2 w-2 rounded-full ${status?.enabled ? 'bg-emerald-500' : 'bg-mute3'}`}
          aria-hidden="true" />
        <span role="status" className="text-[11px] text-mute3">
          {statusText}
        </span>
      </button>

      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-[11px] text-mute2">
            {t('請使用同一個 Tailscale 網路配對。QR 碼包含手機權杖，請勿分享畫面。')}
          </p>
          <button type="button" disabled={busy} onClick={() => void act()}
            className="self-start rounded border border-line2 px-3 py-2 text-mute2 hover:text-ink2 disabled:opacity-50">
            {t('重新檢查')}
          </button>

          {status && (status.enabled ? (
            <div className="flex flex-wrap items-start gap-3">
              {qr ? (
                <img src={qr} alt={t('配對 QR')} width={208} height={208}
                  className="rounded border border-line bg-white p-1" />
              ) : (
                <div className="flex h-[208px] w-[208px] items-center justify-center rounded border border-line text-mute3">
                  {t(qrFor.url === status.url ? '無法產生 QR 碼，請複製配對網址。' : '產生 QR…')}
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="text-[10px] text-mute3">{t('配對網址（token 已遮）')}</div>
                <code className="break-all rounded bg-elev px-2 py-1 font-mono text-[11px] text-ink2">{maskUrl(status.url)}</code>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void copy()} disabled={busy}
                    className="rounded border border-line px-2 py-1 text-mute2 hover:text-ink2">
                    {t('複製完整網址')}
                  </button>
                  <button type="button" disabled={busy}
                    onClick={() => void act('rotate', t('換新 token 之後舊的手機連不上，要重新掃。確定？'))}
                    className="rounded border border-line px-2 py-1 text-mute2 hover:text-ink2">
                    {t('換一把 token')}
                  </button>
                  <button type="button" disabled={busy}
                    onClick={() => void act('disable', t('關掉之後手機那份 token 就作廢，要重新掃。確定？'))}
                    className="rounded border border-line px-2 py-1 text-mute2 hover:text-red-500">
                    {t('關閉並作廢 token')}
                  </button>
                </div>
                {status.tokenTail && (
                  <div className="text-[10px] text-mute3">{t('token 末四碼 {tail}', { tail: status.tokenTail })}</div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy || !status?.ok || !status.tailscale} onClick={() => void act('enable')}
                className="rounded bg-sky-600 px-3 py-1.5 text-white hover:bg-sky-500 disabled:opacity-50">
                {busy ? '…' : t('開啟遙控')}
              </button>
              {status && !status.tailscale && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  {t('先安裝並登入 Tailscale，再重新檢查。')}
                </span>
              )}
            </div>
          ))}

          {note && <div role="status" className="text-[11px] text-mute2">{note}</div>}
        </div>
      )}
    </div>
  )
}
