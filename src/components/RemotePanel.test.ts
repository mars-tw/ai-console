// 「📱 手機遙控」面板：token 不能在畫面上露出來、開關兩種狀態的按鈕要對。
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RemotePanel, { parseRemoteStatus, requestRemote, type RemoteStatus } from './RemotePanel'
import { maskUrl } from '@/lib/maskToken'

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'
const on: RemoteStatus = {
  ok: true, enabled: true, bind: '100.64.0.9', port: 5178,
  url: `http://100.64.0.9:5178/m/#t=${TOKEN}`, tokenTail: '2345', tailscale: true,
}
const off: RemoteStatus = { ok: true, enabled: false, bind: '', port: 5178, url: '', tokenTail: '', tailscale: false }

function render(status: RemoteStatus): string {
  return renderToStaticMarkup(createElement(RemotePanel, { initialStatus: status }))
}

describe('maskUrl', () => {
  it('只留 token 末四碼', () => {
    const m = maskUrl(on.url)
    expect(m).not.toContain(TOKEN)
    expect(m.endsWith('2345')).toBe(true)
    expect(m).toContain('http://100.64.0.9:5178/m/#t=')
  })
  it('沒有 token 的網址原樣回', () => {
    expect(maskUrl('http://x/m/')).toBe('http://x/m/')
  })
})

describe('RemotePanel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('開啟手機配對只顯示遮罩與重新檢查，沒有完整權杖', () => {
    const html = renderToStaticMarkup(createElement(RemotePanel, { initialStatus: on, startOpen: true }))
    expect(html).toContain('重新檢查')
    expect(html).toContain(maskUrl(on.url))
    expect(html).not.toContain(TOKEN)
  })

  it('拒絕不完整、配對位址不符、未遮罩及格式錯誤的回覆', () => {
    for (const value of [null, {}, { ...on, ok: false }, { ...off, enabled: 'false' },
      { ...on, port: 5188 }, { ...on, url: on.url.replace('#t=', '?t=') },
      { ...on, tokenTail: TOKEN }, { ...on, tailscale: false }, { ...on, enabled: false }]) {
      expect(parseRemoteStatus(value)).toBeNull()
    }
    expect(parseRemoteStatus({ ...on, error: TOKEN })).toEqual(on)
    expect(parseRemoteStatus(off)).toEqual(off)
    const html = renderToStaticMarkup(createElement(RemotePanel, { initialStatus: { ...on, ok: false }, startOpen: true }))
    expect(html).toContain('無法確認遙控狀態')
    expect(html).not.toContain('遙控關著')
    expect(html).not.toContain('複製完整網址')
    expect(html).not.toContain('開啟遙控')
    expect(html).not.toContain(TOKEN)
  })

  it('操作逾時只以 GET 重查一次，不重送換權杖請求', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(Response.json(off))
    vi.stubGlobal('fetch', fetch)
    expect(await requestRemote(new AbortController().signal, 'rotate')).toEqual({ status: off, uncertain: true })
    expect(fetch.mock.calls.map(([path, init]) => [path, init.method ?? 'GET'])).toEqual([
      ['/api/remote/rotate', 'POST'], ['/api/remote', 'GET'],
    ])
  })

  it('未確認關閉且重讀失敗時不沿用舊 QR 或顯示已關閉', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(on))
      .mockResolvedValueOnce(Response.json(off, { status: 403 }))
    vi.stubGlobal('fetch', fetch)
    expect(await requestRemote(new AbortController().signal, 'disable')).toEqual({ status: null, uncertain: true })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('面板離開後不另發重查請求', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockImplementation(async () => { controller.abort(); throw new Error('aborted') })
    vi.stubGlobal('fetch', fetch)
    await requestRemote(controller.signal, 'enable')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('收著的時候只顯示標題與狀態，不畫網址', () => {
    // localStorage 在 SSR 環境不存在 → 預設收著
    const html = render(on)
    expect(html).toContain('📱 手機遙控')
    expect(html).toContain('遙控開著')
    expect(html).not.toContain(TOKEN)
    expect(html).not.toContain('#t=')
  })

  it('完整 token 永遠不在畫面上', () => {
    // 展開的內容也走 maskUrl；這裡直接驗證遮罩函式與靜態輸出都不含 token
    expect(render(on)).not.toContain(TOKEN)
    expect(maskUrl(on.url)).not.toContain(TOKEN)
  })

  it('關著的狀態標示遙控關著', () => {
    const html = render(off)
    expect(html).toContain('遙控關著')
    expect(html).not.toContain('遙控開著')
  })
})
