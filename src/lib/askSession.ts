import type { Lang } from '@/i18n'
import type { AIConnection } from '@/components/AISetup'
import { chatContext } from './chatResponse'

export type AskMessage = {
  role: 'user' | 'assistant'
  text: string
  reasoning?: string      // 只回了推理過程時，收合起來的推理草稿
  retryText?: string      // 換模型重問時要重送的那句話
  retryModel?: string     // 重問改用哪個模型（auto 以外的下一個可用模型）
  excludeFromContext?: boolean
}

/**
 * content 為空時不要把 reasoning 當答案。推理草稿是模型的思考過程，
 * 不是給人看的回答——實測等兩分鐘出來一整段英文「Thinking Process」，
 * 第一次用的人會以為 AI 壞掉。這裡回一句明確說明，草稿另外收合放著，
 * 想看的人看得到，但它不能冒充答案。
 */
export type AskSession = { model: string; connectionId?: string; connectionModels?: string[]; messages: AskMessage[]; input: string; previous?: Map<string, AskMessage[]> }

/** Keep each provider's transcript separate in memory. The visible unsent draft stays editable. */
export function switchAskConnection(current: AskSession, next: Pick<AskSession, 'connectionId' | 'connectionModels' | 'model'>): AskSession {
  if (current.connectionId === next.connectionId) return { ...current, ...next }
  const previous = new Map(current.previous)
  const oldKey = current.connectionId ?? ''
  const newKey = next.connectionId ?? ''
  if (current.messages.length) previous.set(oldKey, current.messages)
  else previous.delete(oldKey)
  const messages = previous.get(newKey) ?? []
  previous.delete(newKey)
  return { ...current, ...next, connectionId: next.connectionId, connectionModels: next.connectionModels, messages, previous }
}

export function askEndpoint(connectionId?: string): string {
  return connectionId ? '/api/ai-connections/chat' : '/api/chat'
}

export function selectableContext(previous: AskSession['previous'], current: string | undefined) {
  const options: { key: string; source: string; message: AskMessage }[] = []
  for (const [source, messages] of previous ?? []) {
    if (source === (current ?? '')) continue
    chatContext(messages).slice(-12).forEach((message, index) => {
      if (message.text.trim()) options.push({ key: JSON.stringify([source, index]), source,
        message: { role: message.role, text: [...message.text.trim()].slice(0, 300).join('') } })
    })
  }
  return options
}

export function askMessages(history: AskMessage[], text: string, lang: Lang = 'zh-TW', selected: AskMessage[] = []) {
  return [
    {
      role: 'system',
      content: lang === 'en'
        ? 'Only answer the question. Do not run commands, call tools, or modify files. Reply in clear English.'
        : '你只負責回答問題。不要執行指令、不要呼叫工具、不要修改檔案。請用繁體中文、白話回答。',
    },
    ...chatContext(selected).slice(0, 6).map(message => ({
      role: 'user',
      content: (lang === 'en' ? 'Quoted context' : '引用背景') + ' (' + message.role + ')\n' + [...message.text].slice(0, 300).join(''),
    })),
    ...chatContext(history).slice(-12).map((message) => ({ role: message.role, content: message.text })),
    { role: 'user', content: text },
  ]
}

/**
 * GET /api/setup 回的 local 區塊。欄位一律當 unknown 檢查：
 * 後端少給、給錯型別，或回一個字串 'true'，都不能被當成「可以送出」。
 */
export type LocalSetupInfo = {
  models?: unknown
  ready?: unknown
  state?: unknown
  readiness?: unknown
  reason?: unknown
  model?: unknown
}

/**
 * 整份回應可信才採用 local。HTTP 200 但 ok:false 是後端在說「這份資料別信」，
 * 這時候的 local.ready 只是上一輪的殘值，拿去畫成「可以送出」就是騙人。
 */
export function pickSetupLocal(responseOk: boolean, data: unknown): LocalSetupInfo | null {
  if (!responseOk || !data || typeof data !== 'object') return null
  const payload = data as { ok?: unknown; local?: unknown }
  if (payload.ok !== true) return null
  const local = payload.local
  if (!local || typeof local !== 'object' || Array.isArray(local)) return null
  return local as LocalSetupInfo
}

/** 擋下來的原因。UI 文字與測試都從這一個碼推導，不各寫一套。 */
export type AskBlockReason =
  | 'loading'
  | 'local_unavailable'
  | 'local_not_ready'
  | 'local_no_models'
  | 'local_model_missing'
  | 'connection_error'
  | 'connection_missing'
  | 'connection_key'
  | 'connection_model'

export type AskConnectionInfo = Pick<AIConnection, 'id' | 'credentialStatus'>

export type AskPreflightState = {
  connectionId?: string
  model: string
  local: LocalSetupInfo | null
  localLoading: boolean
  connections: readonly AskConnectionInfo[]
  connectionsLoading: boolean
  connectionsError: string
}

export type AskPreflight = { ok: true } | { ok: false; reason: AskBlockReason }

/** local.models 只認真正的字串；後端給 null、數字或 undefined 都當成沒有模型。 */
export function localModels(local: LocalSetupInfo | null | undefined): string[] {
  const raw = local && typeof local === 'object' ? local.models : null
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : []
}

/** 後端 runtime_readiness 認得的可送狀態。needs_start 是「送出時才載入」，不是還沒好。 */
const LOCAL_READY_STATES = new Set(['ready', 'needs_start'])

/**
 * 送得出去嗎。
 *
 * 實測第一次用的人打完字按送出，輸入框先被清空，然後才發現根本沒有模型 ——
 * 問題不見了、畫面只剩一行紅字。所以「能不能送」必須是清空輸入框之前就算得出來的
 * 純函式，而且只認事實：
 *   - 地端要 /api/setup 的 local.ready === true（存在模型不等於可以載入），
 *     狀態還要是後端認得的 ready／needs_start，而且清單非空、選到的那個確實在清單裡；
 *     'auto' 只在有模型時才算數。
 *   - 已加入的 AI 要目錄讀完、沒有錯誤、那筆連線還在、選了具體模型，
 *     而且金鑰不是 missing。not_set 是「這個服務不需要金鑰」（地端／自架），
 *     跟 missing 是兩回事，混在一起會把能用的連線擋死。
 */
export function askPreflight(state: AskPreflightState): AskPreflight {
  const chosen = typeof state.model === 'string' ? state.model.trim() : ''
  if (state.connectionId) {
    if (state.connectionsLoading) return { ok: false, reason: 'loading' }
    if (state.connectionsError) return { ok: false, reason: 'connection_error' }
    const connection = state.connections.find(item => item?.id === state.connectionId)
    if (!connection) return { ok: false, reason: 'connection_missing' }
    if (connection.credentialStatus === 'missing') return { ok: false, reason: 'connection_key' }
    // 雲端服務可能計費，所以不替使用者猜模型：一定要他自己選過。
    if (!chosen || chosen === 'auto') return { ok: false, reason: 'connection_model' }
    return { ok: true }
  }
  if (state.localLoading) return { ok: false, reason: 'loading' }
  if (!state.local || typeof state.local !== 'object') return { ok: false, reason: 'local_unavailable' }
  // ready 和 state 要對得上。ready:true 卻沒給 state、或 state 是 unknown／busy，
  // 是自相矛盾的回報 —— 這種時候只能當成還沒好，不然使用者按下去才撞上載入失敗。
  const readyState = typeof state.local.state === 'string' ? state.local.state : ''
  if (state.local.ready !== true || !LOCAL_READY_STATES.has(readyState)) return { ok: false, reason: 'local_not_ready' }
  const available = localModels(state.local)
  if (!available.length) return { ok: false, reason: 'local_no_models' }
  if (!chosen) return { ok: false, reason: 'local_model_missing' }
  if (chosen !== 'auto' && !available.includes(chosen)) return { ok: false, reason: 'local_model_missing' }
  return { ok: true }
}

/** 擋下來要說人話，而且要說得出下一步。 */
export function askBlockMessage(reason: AskBlockReason): string {
  switch (reason) {
    case 'loading': return '正在檢查可用的 AI，請稍候再送出。'
    case 'connection_error': return '無法讀取已加入的 AI，請重新檢查後再送出。'
    case 'connection_missing': return '找不到這個已加入的 AI，請重新到「接入 AI」選一個。'
    case 'connection_key': return '這個 AI 少了金鑰，請先到「接入 AI」補上。'
    case 'connection_model': return '請先在「接入 AI」檢查此連線並選擇模型。'
    case 'local_no_models': return '這台電腦還沒有可用的地端模型，請先設定 AI。'
    case 'local_model_missing': return '選到的模型目前不可用，請重新選一個可用的模型。'
    default: return '地端 AI 還沒準備好，請先設定 AI 再送出。'
  }
}

export type AskSubmitPlan =
  | { action: 'ignore' }
  | { action: 'blocked'; reason: AskBlockReason }
  | { action: 'send'; text: string }

/**
 * 送出（滑鼠、Enter、換模型重問）共用的同一個判斷。
 * 三條路都得先過這裡，任何一條繞過去就會出現「問題被吃掉」的那個 bug。
 */
export function planAskSubmit(input: { text: string; busy: boolean; state: AskPreflightState }): AskSubmitPlan {
  const text = (input.text || '').trim()
  if (!text || input.busy) return { action: 'ignore' }
  const preflight = askPreflight(input.state)
  if (!preflight.ok) return { action: 'blocked', reason: preflight.reason }
  return { action: 'send', text }
}

/**
 * 送失敗的那句話可不可以放回輸入框。
 *
 * 只有「使用者送出後完全沒有再動過輸入框」而且「輸入框現在是空的」才放回去。
 * 打了新問題要保留新的；打了又自己清掉，是他決定不要 —— 舊句子不能自己長回來。
 */
export function shouldRestoreDraft(input: {
  draft: string
  currentInput: string
  editSeqAtSend: number
  editSeq: number
}): boolean {
  if (!input.draft.trim()) return false
  if (input.editSeq !== input.editSeqAtSend) return false
  return input.currentInput.trim() === ''
}

export type ConsumedDraft = { draft: string; editSeq: number }

/** 一次送出借走的東西：吃掉的草稿、送出前的紀錄，還有寫進去的那個訊息陣列本身。 */
export type AskRollback = {
  consumed?: ConsumedDraft
  priorHistory: AskMessage[]
  echoed?: AskMessage[]
}

/**
 * 把這次送出借走的狀態交還給使用者。卸載、取消、失敗都走這一條。
 *
 * 只還「這次請求現在還握著」的部分：訊息用同一個陣列參考認人，內容一樣但已經
 * 被換掉（切到別份對話、又送了新的一句）就不是我們的了，硬還回去會蓋掉新的畫面。
 * 輸入框同理 —— 使用者後來打的字（包含打了又自己清空）比舊句子重要。
 */
export function rollbackAskSession(session: AskSession, rollback: AskRollback, editSeq: number): AskSession {
  const consumed = rollback.consumed
  const draft = consumed && shouldRestoreDraft({
    draft: consumed.draft,
    currentInput: session.input,
    editSeqAtSend: consumed.editSeq,
    editSeq,
  }) ? consumed.draft : null
  const ownsMessages = !!rollback.echoed && session.messages === rollback.echoed
  if (rollback.echoed && !ownsMessages) return session
  if (draft === null && !ownsMessages) return session
  return {
    ...session,
    ...(draft === null ? {} : { input: draft }),
    ...(ownsMessages ? { messages: rollback.priorHistory } : {}),
  }
}
