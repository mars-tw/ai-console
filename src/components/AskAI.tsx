/* eslint-disable react-refresh/only-export-components -- request shaping is a tested public contract */
import { isPreview } from '@/lib/preview'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t, useLang } from '@/i18n'
import type { Dispatch, SetStateAction } from 'react'
import { nextChatModel, pickChatAnswer, retryChatHistory } from '@/lib/chatResponse'
import type { AIConnection } from './AISetup'

import { askBlockMessage, askEndpoint, askMessages, askPreflight, localModels, pickSetupLocal,
  planAskSubmit, rollbackAskSession, selectableContext, switchAskConnection } from '@/lib/askSession'
import type { AskMessage, AskPreflightState, AskRollback, AskSession, ConsumedDraft, LocalSetupInfo } from '@/lib/askSession'
export * from '@/lib/askSession'

/** 進行中的那一次送出。rollback 是它自己的回滾動作，卸載時同步呼叫。 */
type ActiveAsk = { seq: number; controller: AbortController; rollback: () => void }

export default function AskAI({ session, onSessionChange, onSetup }: { session: AskSession; onSessionChange: Dispatch<SetStateAction<AskSession>>; onSetup?: () => void }) {
  const lang = useLang()
  const [local, setLocal] = useState<LocalSetupInfo | null>(null)
  const [localLoading, setLocalLoading] = useState(true)
  const [connections, setConnections] = useState<AIConnection[]>([])
  const [connectionsLoading, setConnectionsLoading] = useState(true)
  const [connectionsError, setConnectionsError] = useState('')
  const { model, connectionId, messages, input } = session
  const awaitingService = isPreview() && !connectionId
  const connection = connections.find(item => item.id === connectionId)
  const models = localModels(local)
  const shownModels = connectionId ? Array.from(new Set([...(connection?.models || session.connectionModels || []), connection?.model || '', model].filter(item => item && item !== 'auto'))) : models
  const setModel = (value: string) => onSessionChange(current => ({ ...current, model: value }))
  const setMessages = (value: AskMessage[]) => onSessionChange(current => ({ ...current, messages: value }))
  const setInput = (value: string) => onSessionChange(current => ({ ...current, input: value }))
  const [busy, setBusy] = useState(false)
  const [included, setIncluded] = useState<string[]>([])
  const availableContext = selectableContext(session.previous, connectionId).filter(entry =>
    !entry.source || connections.some(item => item.id === entry.source))
  const selectedContext = availableContext.filter(entry => included.includes(entry.key)).map(entry => entry.message)
  const outgoing = askMessages(messages, input.trim(), lang, selectedContext)
  const destination = connection ? connection.label + ' · ' + connection.baseUrl
    : connectionId || isPreview() ? '' : 'LM Studio'
  const [seconds, setSeconds] = useState(0)
  const [routeInfo, setRouteInfo] = useState('')
  const [error, setError] = useState('')
  /** 進行中的那一次送出；卸載或失敗要靠它把借走的草稿與提問交還回去。 */
  const activeRef = useRef<ActiveAsk | null>(null)
  /** 按下送出到 React 把 busy 畫出來之間還有幾毫秒。連按兩下不能送出兩次。 */
  const inFlightRef = useRef(false)
  /** 每次送出遞增；被取代或元件卸載後的舊回應不能再回頭改畫面。 */
  const requestSeqRef = useRef(0)
  const mountedRef = useRef(true)
  /**
   * 使用者「自己動過輸入框」的次數。
   * 失敗後把問題放回輸入框，只在這個數字沒變的時候做 —— 見 shouldRestoreDraft。
   */
  const editSeqRef = useRef(0)

  /**
   * 地端可用性只認 /api/setup 的 local。
   * /api/models 是庫存清單，「有這個檔案」不等於「現在載得動」——
   * 拿庫存當準備好，使用者按下送出才會撞上載入失敗。
   */
  const refreshSetup = useCallback(async (signal?: AbortSignal) => {
    setLocalLoading(true)
    try {
      const response = await fetch('/api/setup', { signal, cache: 'no-store' })
      const data = response.ok ? await response.json() : null
      if (!signal?.aborted) setLocal(pickSetupLocal(response.ok, data))
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'AbortError') return
      setLocal(null)   // 讀不到就是不知道能不能送，一律當成還沒準備好
    } finally {
      if (!signal?.aborted) setLocalLoading(false)
    }
  }, [])

  const refreshConnections = useCallback(async (signal?: AbortSignal) => {
    setConnectionsLoading(true)
    try {
      const response = await fetch('/api/ai-connections', { signal, cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result?.ok) throw new Error(result?.error || result?.loadError || `HTTP ${response.status}`)
      if (signal?.aborted) return
      setConnections(Array.isArray(result.connections) ? result.connections : [])
      setConnectionsError('')
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'AbortError') return
      setConnectionsError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (!signal?.aborted) setConnectionsLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refreshSetup(controller.signal)
    void refreshConnections(controller.signal)
    return () => controller.abort()
  }, [refreshSetup, refreshConnections])

  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [busy])

  /**
   * StrictMode 開發模式會 setup → cleanup → setup 演一次。掛載時一定要把 mounted
   * 設回 true，只在 cleanup 設 false 的話，第二次 setup 之後每個回應都會被當成
   * 「已卸載」丟掉 —— 畫面永遠停在正在回答。
   *
   * 真的卸載（回首頁、去設定）時，先同步把這次請求借走的狀態交還，再丟掉膠囊、
   * 讓還在飛的回應失效，最後才 abort：順序反過來就會來不及還，草稿跟著消失。
   */
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      const active = activeRef.current
      if (!active) return   // StrictMode 的空跑：沒有進行中的請求就什麼都不要動
      active.rollback()
      activeRef.current = null
      requestSeqRef.current += 1
      inFlightRef.current = false
      active.controller.abort()
    }
  }, [])

  // 「換個模型再問一次」要挑的模型：目前這個的下一個。
  // 只有一個可用模型時沒有「下一個」可換，回傳空字串讓按鈕不出現，
  // 別讓人按了重問卻跑同一個模型、得到同樣只有推理過程的結果。
  const nextModelAfter = (used: string) => nextChatModel(shownModels, used)

  const preflightState = (chosenModel: string): AskPreflightState => ({
    connectionId, model: chosenModel, local, localLoading, connections, connectionsLoading, connectionsError,
  })
  const preflight = askPreflight(preflightState(model))

  /** 三條送出路徑（滑鼠、Enter、換模型重問）都走這一個判斷。 */
  const planSubmit = (text: string, chosenModel: string) => planAskSubmit({
    text,
    busy: busy || inFlightRef.current,
    state: preflightState(chosenModel),
  })

  /** 卸載、取消、送失敗都走這一條回滾，內容一律交給 rollbackAskSession 判斷。 */
  const rollbackRequest = (capsule: AskRollback) => {
    onSessionChange(current => rollbackAskSession(current, capsule, editSeqRef.current))
  }

  const ask = async (rawText: string, chosenModel: string, history: AskMessage[], consumed?: ConsumedDraft) => {
    const plan = planSubmit(rawText, chosenModel)
    if (plan.action !== 'send') {
      if (plan.action === 'blocked') {
        setError(t(askBlockMessage(plan.reason)))
        rollbackRequest({ consumed, priorHistory: history })   // 還沒送出，沒有提問要收回
      }
      return
    }
    const text = plan.text
    const outbound = askMessages(history, text, lang, selectedContext)
    setIncluded([])
    // 同步佔住，不能等 React 把 busy 重繪出來 —— 連按兩下之間沒有那一幀。
    inFlightRef.current = true
    const seq = ++requestSeqRef.current
    const isCurrent = () => mountedRef.current && requestSeqRef.current === seq
    /** 狀態現在還歸這次請求管嗎：卸載或被下一次送出取代之後就不歸了。 */
    const owns = () => activeRef.current?.seq === seq
    setBusy(true)
    setSeconds(0)
    setError('')
    setRouteInfo('')
    const controller = new AbortController()
    const echoed = [...history, { role: 'user' as const, text }]
    const capsule: AskRollback = { consumed, priorHistory: history, echoed }
    activeRef.current = { seq, controller, rollback: () => rollbackRequest(capsule) }
    setMessages(echoed)
    try {
      let selected = chosenModel
      if (!connectionId && selected === 'auto') {
        const response = await fetch('/api/route?task=general', { signal: controller.signal })
        const data = await response.json()
        // 選模型也要等，這中間使用者可能已經離開或按了停止。
        controller.signal.throwIfAborted()
        if (!isCurrent() || !owns()) return
        if (!response.ok || !data?.ok || !data.model) throw new Error(data?.reason || t('自動選擇模型失敗'))
        selected = data.model
        setRouteInfo(t('自動選擇：{model} — {reason}', { model: data.model, reason: data.reason || '' }))
      }
      const response = await fetch(askEndpoint(connectionId), {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error', mode: 'same-origin',
        body: JSON.stringify({ ...(connectionId ? { id: connectionId } : {}), model: selected, messages: outbound }),
      })
      const data = await response.json()
      controller.signal.throwIfAborted()
      if (!isCurrent() || !owns()) return
      const noAnswer = ['reasoning_only', 'empty_reply'].includes(data?.status)
      if ((!response.ok || !data?.ok) && !noAnswer) throw new Error([data?.error || t('回答失敗'), data?.nextAction].filter(Boolean).join(' '))
      if (noAnswer) setError([data?.error, data?.nextAction].filter(Boolean).join(' '))
      const picked = pickChatAnswer(data.content, data.reasoning)
      const reply: AskMessage = picked.excludeFromContext
        ? { role: 'assistant', ...picked, retryText: text, retryModel: nextModelAfter(selected) }
        : { role: 'assistant', text: picked.text }
      setMessages([...echoed, reply])
    } catch (failure) {
      // 舊請求（已被取代或元件已卸載）不能回頭蓋掉使用者現在的輸入與聊天串。
      if (!isCurrent() || !owns()) return
      if (failure instanceof Error && failure.name === 'AbortError') {
        setError(t('已停止等待這次回答。'))
      } else {
        setError(failure instanceof Error ? failure.message : String(failure))
      }
      // 沒有拿到回答的那一則提問不留在紀錄裡：留著它，加上放回輸入框的原句，
      // 同一句會在畫面上出現兩次，再送一次還會被當成上下文送出去。
      rollbackRequest(capsule)
    } finally {
      if (owns()) activeRef.current = null
      if (requestSeqRef.current === seq) {
        inFlightRef.current = false
        setBusy(false)
      }
    }
  }

  const send = () => {
    const plan = planSubmit(input, model)
    if (plan.action !== 'send') {
      if (plan.action === 'blocked') setError(t(askBlockMessage(plan.reason)))
      return   // 送不出去就不能清掉輸入框：問題被吃掉是最傷人的那一種失敗
    }
    const consumed: ConsumedDraft = { draft: input, editSeq: editSeqRef.current }
    setInput('')
    void ask(plan.text, model, messages, consumed)
  }

  /**
   * 換個模型重問同一句。先把那次只有推理過程、沒給答案的回覆拿掉再重送：
   * 留著它，下一發會把「沒有給出答案」這句標記當成有效上下文送回給模型。
   */
  const retryWithModel = (failedIndex: number) => {
    const failed = messages[failedIndex]
    const text = failed?.retryText
    const chosenModel = failed?.retryModel
    if (!text || !chosenModel) return
    const base = retryChatHistory(messages, failedIndex)
    if (!base) return
    // 重問不碰輸入框：那裡可能已經是使用者剛打好、還沒送出的下一個問題。
    void ask(text, chosenModel, base)
  }

  return (
    <section className="h-full overflow-y-auto bg-app px-4 py-6 sm:px-8" aria-labelledby="ask-ai-title">
      <div className="mx-auto max-w-3xl">
        <p className="text-xs font-medium tracking-widest text-mute2">ASK AI</p>
        <h1 id="ask-ai-title" className="mt-1 text-2xl font-semibold text-ink">💬 {t('直接問 AI')}</h1>
        <p className="mt-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-300">
          {t('這裡只回答問題，不會改檔、不會執行工作，也不會派給其他 AI。')}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="text-sm text-ink2" htmlFor="ask-connection">{t('使用哪個 AI')}</label>
          <select id="ask-connection" disabled={busy || connectionsLoading} className="max-w-full rounded-md border border-line2 bg-panel px-2 py-1.5 text-sm disabled:opacity-40" value={connectionId || ''} onChange={event => { const next = connections.find(item => item.id === event.target.value); if (event.target.value && !next) return; setError(''); setRouteInfo(''); setIncluded([]); onSessionChange(current => switchAskConnection(current, { connectionId: next?.id, connectionModels: next?.models, model: next?.model || 'auto' })) }}>
            <option value="" disabled={isPreview()}>{isPreview() ? t('請選擇問答服務') : 'LM Studio'}</option>
            {connectionId && !connection && <option value={connectionId}>{t('連線尚未載入或已移除')}</option>}
            {connections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <label className="text-sm text-ink2" htmlFor="ask-model">{t('選擇模型')}</label>
          <select id="ask-model" disabled={busy || (!connectionId && (localLoading || !models.length))} className="max-w-full rounded-md border border-line2 bg-panel px-2 py-1.5 text-sm disabled:opacity-40" value={!connectionId && (localLoading || !models.length) ? '' : model} onChange={(event) => setModel(event.target.value)}>
            {!connectionId && (localLoading || !models.length) && <option value="" disabled>{awaitingService ? t('請先選擇服務') : localLoading ? t('正在檢查地端模型…') : t('尚未安裝地端模型')}</option>}
            {!connectionId && !localLoading && models.length > 0 && <option value="auto">{t('🤖 自動（建議）')}</option>}
            {shownModels.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          {onSetup && <button type="button" className="text-sm underline" onClick={onSetup}>{t('接入其他 AI')}</button>}
        </div>
        {connectionsError && <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t('無法讀取已加入的 AI：{err}', { err: connectionsError })}</p>}
        {connectionId && <p className="mt-2 text-xs leading-5 text-mute2">{t('每個服務分開保留對話。送出時只會帶入目前服務的聊天紀錄，雲端服務可能計費。')}</p>}

        {!preflight.ok && preflight.reason === 'loading' && (
          <p role="status" className="mt-2 text-xs text-mute2">
            {connectionId ? t('正在檢查這個 AI 的設定…') : t('正在檢查地端模型…')}
          </p>
        )}
        {!preflight.ok && preflight.reason !== 'loading' && (
          <div role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
            <p className="font-medium">{awaitingService ? t('請選擇已加入的問答服務，或按「設定 AI」新增連線。') : t(askBlockMessage(preflight.reason))}</p>
            {/* 先講「你的字還在」再講怎麼設定：擔心白打一場的人才有心情去設定。 */}
            <p className="mt-1 text-xs leading-5">{t('你打的問題會留著，設定好之後直接送出就好。')}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {onSetup && (
                <button
                  type="button"
                  className="rounded-md bg-ink px-3 py-1.5 text-xs font-medium text-invink hover:bg-ink2"
                  onClick={onSetup}
                >
                  {t('設定 AI')}
                </button>
              )}
              <button
                type="button"
                className="rounded-md border border-amber-400 px-3 py-1.5 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900"
                onClick={() => { void refreshSetup(); void refreshConnections() }}
              >
                {t('重新檢查')}
              </button>
            </div>
          </div>
        )}

        {routeInfo && <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-300">{routeInfo}</p>}
        {error && <p role="alert" className="mt-2 rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}

        <div className="mt-4 flex min-h-64 flex-col gap-3 rounded-xl border border-line bg-panel p-4" role="log" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 ? (
            <div className="m-auto text-center text-sm text-mute2">
              <p>{t('例如：這段文字是什麼意思？')}</p>
              <p className="mt-1">{t('例如：我下一步應該先做什麼？')}</p>
            </div>
          ) : messages.map((message, index) => (
            <div key={index} className={`max-w-[90%] rounded-lg px-4 py-3 text-sm leading-6 ${message.role === 'user' ? 'ml-auto bg-elev' : 'mr-auto border border-line'}`}>
              <div className="mb-1 text-xs text-mute3">{message.role === 'user' ? t('你') : t('AI 回答')}</div>
              <div className="whitespace-pre-wrap break-words">{message.text}</div>
              {message.reasoning && (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer select-none text-mute3">{t('看它的推理過程')}</summary>
                  <div className="mt-1 whitespace-pre-wrap break-words text-mute2">{message.reasoning}</div>
                </details>
              )}
              {message.retryModel && index === messages.length - 1 && (
                <button
                  type="button"
                  className="mt-2 rounded-md border border-line2 px-2.5 py-1 text-xs text-ink2 hover:bg-elev disabled:opacity-40"
                  disabled={busy}
                  onClick={() => retryWithModel(index)}
                >
                  {t('換個模型再問一次')} · {message.retryModel} · {askMessages(messages.slice(0, index - 1), message.retryText || '', lang, selectedContext).length} {lang === 'en' ? 'messages' : '則'}
                </button>
              )}
            </div>
          ))}
          {busy && <p role="status" className="text-xs text-mute2">{t('正在回答… {n} 秒', { n: seconds })}</p>}
        </div>

        {!busy && destination && <div className="mt-3 space-y-2 rounded-xl border border-line bg-panel p-4 text-sm">
          <p className="break-all font-medium">{lang === 'en' ? 'Send to' : '送往'} · {destination} · {model}</p>
          <p className="text-xs leading-5 text-mute2" aria-live="polite">{lang === 'en'
            ? `${outgoing.length} messages including system guidance, ${outgoing.length - selectedContext.length - 2} from this chat, ${selectedContext.length} selected quotes and your question.`
            : `共 ${outgoing.length} 則，含系統指示 1 則、本服務對話 ${outgoing.length - selectedContext.length - 2} 則、另選背景 ${selectedContext.length} 則和本次問題 1 則。`}</p>
          {availableContext.length > 0 && <details>
            <summary className="cursor-pointer text-sm font-medium">{lang === 'en' ? 'Choose quotes from other services' : '從其他服務另選引用背景'}</summary>
            <p className="mt-2 text-xs text-mute2">{lang === 'en' ? 'Only checked excerpts are sent, once. Up to six, 300 characters each.' : '只傳送這次勾選的片段，最多 6 則、每則 300 字。送出或切換服務後會清除勾選。'}</p>
            <div className="mt-2 max-h-48 space-y-2 overflow-y-auto">
              {availableContext.map(entry => <label key={entry.key} className="flex items-start gap-2 rounded-md bg-elev p-2 text-xs leading-5">
                <input type="checkbox" className="mt-1" checked={included.includes(entry.key)}
                  disabled={!included.includes(entry.key) && selectedContext.length >= 6}
                  onChange={event => { const add = event.target.checked
                    setIncluded(old => add ? [...old, entry.key].slice(0, 6) : old.filter(key => key !== entry.key)) }} />
                <span className="whitespace-pre-wrap break-all"><strong>{connections.find(item => item.id === entry.source)?.label || 'LM Studio'} · {entry.message.role}</strong><br />{entry.message.text}</span>
              </label>)}
            </div>
          </details>}
          <details>
            <summary className="cursor-pointer text-xs text-mute2">{lang === 'en' ? 'Preview messages' : '查看將送出的內容'}</summary>
            <ol className="mt-2 max-h-52 space-y-2 overflow-y-auto text-xs leading-5">
              {outgoing.map((message, i) => <li key={i} className="whitespace-pre-wrap break-all"><b>{message.role}</b> {message.content}</li>)}
            </ol>
          </details>
        </div>}
        <div className="mt-3 flex gap-2">
          <textarea
            className="min-h-20 flex-1 rounded-lg border border-line2 bg-panel px-3 py-2 text-sm outline-none focus:border-line3"
            placeholder={t('輸入想問的問題…')}
            value={input}
            onChange={(event) => { editSeqRef.current += 1; setInput(event.target.value) }}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }}
          />
          {busy ? (
            <button className="self-end rounded-lg border border-line2 px-4 py-2 text-sm hover:bg-elev" onClick={() => activeRef.current?.controller.abort()}>{t('停止等待')}</button>
          ) : (
            <button className="self-end rounded-lg bg-ink px-5 py-2 text-sm font-medium text-invink hover:bg-ink2 disabled:opacity-40" disabled={!input.trim() || !preflight.ok} onClick={() => void send()}>{t('送出問題')}</button>
          )}
        </div>
      </div>
    </section>
  )
}
