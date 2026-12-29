/* eslint-disable react-refresh/only-export-components -- 新手路由與搜尋規則需有聚焦單元測試 */
import { isPreview } from '@/lib/preview'
import type { OfficeList } from '@/lib/officeList'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ConversationDetail, ConversationSummary, IndexData } from '@/types/data'
import { SetupWelcome } from '@/components/SetupWelcome'
import ConnectionCenter from '@/components/ConnectionCenter'
import type { Destination } from '@/lib/connectivity'
import type { AIConnection, SetupPath } from '@/components/AISetup'
import type { AskPreflightState, AskSession, AskSubmitPlan, LocalSetupInfo } from '@/lib/askSession'
import { switchAskConnection, askBlockMessage, askPreflight, localModels, pickSetupLocal, planAskSubmit, shouldRestoreDraft } from '@/lib/askSession'
import { chatContext, nextChatModel, pickChatAnswer, retryChatHistory } from '@/lib/chatResponse'
import { canOpenContinueWork } from '@/lib/continuationHelp'
import { t, useLang } from '@/i18n'
import LangSwitch from '@/components/LangSwitch'
import StationIcon from '@/components/StationIcon'
import { createDevSpaceDraft, prepareDevSpaceConversationDraft } from '@/lib/devspace'
import type { DevSpaceConversationPreparation, DevSpaceDraft } from '@/lib/devspace'
import { initialWorkbenchView, isConversationWorkbench } from '@/lib/workbenchView'
import type { WorkbenchView } from '@/lib/workbenchView'

const AISetup = lazy(() => import('@/components/AISetup'))
const AskAI = lazy(() => import('@/components/AskAI'))
const Adventure = lazy(() => import('@/components/Adventure'))
const Console = lazy(() => import('@/components/Console'))
const DevSpaceConsole = lazy(() => import('@/components/DevSpaceConsole'))
const OpenCodePanel = lazy(() => import('@/components/OpenCodePanel'))
const ConversationSync = lazy(() => import('@/components/ConversationSync'))
const Office = lazy(() => import('@/components/Office'))
const WorkMindMapView = lazy(() => import('@/components/WorkMindMapView'))
const QuickDispatch = lazy(() => import('@/components/QuickDispatch'))
const ContinueWorkDialog = lazy(() => import('@/components/ContinueWorkDialog'))
const SkillCenter = lazy(() => import('@/components/SkillCenter'))

function PaneLoader() {
  return <p className="p-6 text-sm text-mute2" role="status">{t('正在載入功能…')}</p>
}

// Keep the game entry visible when opening a deep link in a narrow window.
function revealGameTab(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** python 存的是秒，JS 要毫秒。純函式，跟元件狀態無關，所以放在模組層級 */
const normalize = (d: IndexData): IndexData => {
  d.conversations.forEach((c) => { if (c.mtime < 1e12) c.mtime *= 1000 })
  return d
}

const STATUS_DOT: Record<string, string> = {
  active: 'bg-emerald-500',
  idle: 'bg-mute',
  rate_limited: 'bg-red-500',
  unknown: 'bg-elev2',
}
const STATUS_LABEL: Record<string, string> = { active: '活躍', idle: '閒置', rate_limited: '限流中', unknown: '未知' }
const PROJ_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: '進行中', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  blocked: { label: '阻塞', cls: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' },
  waiting: { label: '等待中', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  done: { label: '完成', cls: 'bg-elev text-mute2' },
}

const WEEK_MS = 7 * 86400 * 1000
const SOURCE_MANAGED_DELETE_TOOLS = new Set(['codex', 'qwen', 'kimi'])

export const BEGINNER_ACTIONS = [
  '找回舊對話',
  '直接問 AI',
  '交給 AI 執行',
  '管理 AI 技能',
] as const

export function originalAiActionLabel(): string {
  return '在 ChatGPT 對話續作'
}

interface ConversationFilters {
  showTrash: boolean
  showSubagent: boolean
  showDup: boolean
  showOld: boolean
  showDispatch: boolean
  onlyCJK: boolean
  cutoff: number
}

/** 搜尋結果也要說實話：這個函式是「目前過濾條件看不看得到」的單一準則。 */
export function conversationPassesFilters(
  conversation: ConversationSummary,
  filters: ConversationFilters,
  kept = false,
): boolean {
  const inTrash = Boolean(conversation.trashed) && !kept
  if (filters.showTrash !== inTrash) return false
  if (!filters.showSubagent && conversation.subagent) return false
  if (!filters.showDup && conversation.dup) return false
  if (!conversation.inApp && conversation.sourceKind !== 'discovered' && !filters.showOld && conversation.mtime < filters.cutoff) return false
  // 來源桌面側欄明確存在的對話比推測式 dispatch 分類更權威。
  if (!conversation.inApp && !filters.showDispatch && conversation.dispatch) return false
  if (filters.onlyCJK && !HAS_CJK.test(conversation.title)) return false
  return true
}

export function conversationMatchesSearch(conversation: ConversationSummary, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return conversation.title.toLowerCase().includes(q)
    || conversation.path.toLowerCase().includes(q)
    || conversation.projectDir.toLowerCase().includes(q)
}

/** 系統指令和 worker 封包不是新手想找的對話摘要，但原資料仍完整保留。 */
export function beginnerSearchSnippets<T extends { role: string; text: string }>(snippets: T[]): T[] {
  const technical = /^(?:<system|<environment_context|<developer|message type:|task_id:|#\s*agents\.md|you are an agent in a team)/i
  return snippets.filter((snippet) => (
    (snippet.role === 'user' || snippet.role === 'assistant') && !technical.test(snippet.text.trim())
  ))
}

export function shouldShowSearchNoResults(
  titleCount: number,
  contentCount: number,
  hiddenCount: number,
  busy: boolean,
  contentUnavailable = false,
): boolean {
  return !busy && !contentUnavailable
    && titleCount === 0 && contentCount === 0 && hiddenCount === 0
}

export const SELECTED_KEY = 'ac_selected'

/**
 * 選取哪一份對話，只由這一條寫進 localStorage。
 *
 * 原本是寫在「載入對話內容」的 effect 裡（有 selected 才寫），於是回到首頁時
 * 沒有人負責把它清掉 —— 重新整理又跳回剛剛那份對話，使用者按了「回首頁」
 * 卻回不了家，而且找不到原因。回首頁時即使目前已經是 null 也要清，
 * 因為上一次的值還躺在 storage 裡。
 * 無痕模式／配額滿會丟例外，那不該讓「切換對話」整個壞掉，所以只回報成功與否。
 */
export function persistSelectedConversation(
  id: string | null,
  store: Pick<Storage, 'setItem' | 'removeItem'> | null =
    typeof localStorage === 'undefined' ? null : localStorage,
): boolean {
  if (!store) return false
  try {
    if (id) store.setItem(SELECTED_KEY, id)
    else store.removeItem(SELECTED_KEY)
    return true
  } catch {
    return false
  }
}

function canDeleteFromConsole(c: ConversationSummary): boolean {
  return !isPreview() && !c.readOnly && !SOURCE_MANAGED_DELETE_TOOLS.has(c.tool)
}

const TAIL_ERROR_TEXT: Record<string, string> = {
  invalid_id: '索引裡找不到這個對話',
  not_found: '索引裡找不到這個對話',
  index_missing: '對話索引無法讀取，請重新掃描',
  index_too_large: '對話索引無法讀取，請重新掃描',
  index_invalid: '對話索引無法讀取，請重新掃描',
  source_missing: '對話來源無法安全讀取',
  unsafe_source: '對話來源無法安全讀取',
  source_read_failed: '對話來源無法安全讀取',
  unsupported_format: '這個工具的對話格式目前不支援',
  unparseable_format: '對話尾端沒有可解析的使用者或助理訊息',
  incomplete_tail: '對話尾端尚未寫完或超過安全上限',
}

function tailErrorText(code?: string): string {
  return t(TAIL_ERROR_TEXT[code || ''] || '無法讀取最新訊息')
}

function relTime(msOrIso: number | string): string {
  const ms = typeof msOrIso === 'number' ? msOrIso : new Date(msOrIso).getTime()
  if (!ms || Number.isNaN(ms)) return ''
  const s = Math.max(0, (Date.now() - ms) / 1000)
  if (s < 3600) return t('{n} 分鐘前', { n: Math.floor(s / 60) })
  if (s < 86400) return t('{n} 小時前', { n: Math.floor(s / 3600) })
  return t('{n} 天前', { n: Math.floor(s / 86400) })
}

function fmtSize(bytes: number): string {
  if (bytes > 1048576) return `${(bytes / 1048576).toFixed(1)}MB`
  if (bytes > 1024) return `${Math.round(bytes / 1024)}KB`
  return `${bytes}B`
}

function folderName(dir: string): string {
  if (!dir) return t('（無目錄）')
  const parts = dir.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || dir
}

/**
 * 地端續聊的一則訊息。
 *
 * who／ts 只有「從原對話帶入」的訊息會有：原始說話者（來源工具標籤）
 * 與原始時間戳。地端即時產生的回覆沒有這兩個欄位，渲染時才標目前模型。
 * 舊版 localStorage 快取沒有這兩個欄位，讀回來就是 undefined，
 * 等同舊版行為 —— 不能因為升級就讓使用者的聊天紀錄壞掉。
 */
export interface ChatMsg {
  role: string
  text: string
  who?: string
  /** 與 detail 的 Message.ts 同格式（字串，來源決定）；刻意不轉格式，轉換只會多出 Invalid Date 的機會 */
  ts?: string
  reasoning?: string
  excludeFromContext?: boolean
  retryText?: string
  retryModel?: string
}

/** 讀某個對話的本機聊天暫存。壞掉就當成空的，不要讓整頁炸掉 */
function readChatCache(id?: string): ChatMsg[] {
  if (!id) return []
  try {
    const saved = localStorage.getItem('ac_chat_' + id)
    return saved ? JSON.parse(saved) : []
  } catch { return [] }
}

/**
 * Kimi CLI 這類工具會把 <system-reminder> 區塊注入對話紀錄：
 * 那是工具自己的狀態提示，不是對話內容。原文照顯示的話，
 * 整份對話看起來像「只有人在講話、AI 都沒回」，使用者分不清
 * 哪些是注入的系統文字。只在顯示層拿掉 —— 送給模型的與存檔的
 * 仍是原文，顯示層動手腳等於對資料說謊。
 */
const SYSTEM_REMINDER_BLOCK = /<system-reminder>[\s\S]*?<\/system-reminder>/g

/** 一則訊息要顯示的文字。拿掉注入區塊後整則變空的，由呼叫端收合成一行小字 */
function displayMessageText(text: string): string {
  return text.replace(SYSTEM_REMINDER_BLOCK, '').trim()
}

/** 只顯示有中文的對話：預設開著，只有明確存過 '0' 才關。 */
export function onlyChineseDefault(stored: string | null): boolean {
  return stored !== '0'
}

/** 續聊永遠打地端 /api/chat；旁邊就算有雲端連線也絕不自動接手。 */
export function localChatEndpoint(): string {
  return '/api/chat'
}

/** 續聊的前置狀態一律走地端分支（沒有 connectionId），可用性只認 /api/setup 的 local。 */
export function localChatPreflightState(input: {
  local: LocalSetupInfo | null
  localLoading: boolean
  model: string
}): AskPreflightState {
  return {
    model: input.model,
    local: input.local,
    localLoading: input.localLoading,
    connections: [],
    connectionsLoading: false,
    connectionsError: '',
  }
}

/** 送出、Enter、重試共用同一個判斷：沒過就不准動歷史、輸入框或網路。 */
export function planLocalChatSend(input: {
  text: string
  busy: boolean
  local: LocalSetupInfo | null
  localLoading: boolean
  model: string
}): AskSubmitPlan {
  return planAskSubmit({ text: input.text, busy: input.busy, state: localChatPreflightState(input) })
}

export type ChatConsumed = { conversationId: string | null; draft: string; editSeq: number }

/** 這次回應還算不算數：換過對話或又送了一次，舊結果就不能再改畫面。 */
export function ownsChatResponse(input: {
  requestSeq: number
  requestId: number
  selectedId: string | null
  conversationId: string | null
}): boolean {
  return input.requestSeq === input.requestId && input.selectedId === input.conversationId
}

/** 失敗時把被吃掉的問題放回輸入框；使用者後來打的字（含打了又自己清掉）比舊句子重要。 */
export function restoreChatDraft(input: {
  consumed?: ChatConsumed
  owns: boolean
  currentInput: string
  editSeq: number
}): string | null {
  if (!input.owns || !input.consumed) return null
  return shouldRestoreDraft({
    draft: input.consumed.draft,
    currentInput: input.currentInput,
    editSeqAtSend: input.consumed.editSeq,
    editSeq: input.editSeq,
  }) ? input.consumed.draft : null
}

/** 只收回「畫面上仍是這次寫進去的那一份」提問，別份對話的內容一個字都不能動。 */
export function rollbackChatMessages(current: ChatMsg[], echoed: ChatMsg[] | null, prior: ChatMsg[]): ChatMsg[] {
  return echoed && current === echoed ? prior : current
}

/** 從「接入 AI」回來要去哪。兩條路都不把舊對話內容交給任何服務。 */
export function planSetupReturn(input: { origin: string | null; connectionId?: string }): {
  view: 'list' | 'ask'
  conversationId: string | null
  connectionId?: string
  carryHistory: false
} {
  if (!input.connectionId && input.origin) return { view: 'list', conversationId: input.origin, carryHistory: false }
  return { view: 'ask', conversationId: input.origin, connectionId: input.connectionId, carryHistory: false }
}

/**
 * 設定頁可以回報「使用者剛剛在地端選好的那個模型」。
 * 沒有回報（舊的呼叫端、雲端連線、或空字串）就維持原本的選擇 ——
 * 這個參數是選用的，不能因為沒帶就把使用者選過的模型洗掉。
 */
export function setupReturnModel(current: string, localModel?: unknown): string {
  return typeof localModel === 'string' && localModel.trim() ? localModel.trim() : current
}

/** 續聊紅字的來源：事前判斷擋下來的，還是真的送出後失敗的。 */
export type ChatErrorKind = 'preflight' | 'chat'
export type ChatErrorState = { kind: ChatErrorKind; text: string } | null

/**
 * 地端恢復可用之後，只清掉已經過期的事前提示。
 *
 * 實測：接入 AI 回到原對話後送出鈕已經可以按，畫面上那行紅色的
 * 「地端 AI 還沒準備好」卻留著 —— 使用者不知道該相信哪一個。
 * 但反過來也不能一律清掉：真的路由／傳輸／模型失敗的訊息若被一次
 * GET 狀態刷新抹掉，使用者會以為剛剛那次送出成功了。
 * 用旗標分辨來源，不去比對翻譯後的字串（換語言就會失效）。
 */
export function nextChatError(current: ChatErrorState, ready: boolean): ChatErrorState {
  if (!ready || !current) return current
  return current.kind === 'preflight' ? null : current
}

/** 側欄看不看得見。窄視窗的浮層只是暫時收起，桌面偏好一個字都不會被改寫。 */
export function sidebarVisible(input: {
  pref?: boolean
  fallback: boolean
  narrow: boolean
  dismissed: boolean
}): boolean {
  return (input.pref ?? input.fallback) && !(input.narrow && input.dismissed)
}

/** 標題裡有沒有中文 */
const HAS_CJK = /[\u4e00-\u9fff]/

/**
 * \u628a\u6458\u8981\u88e1\u547d\u4e2d\u7684\u90a3\u4e00\u6bb5\u6a19\u51fa\u4f86\u3002
 *
 * \u6458\u8981\u524d\u5f8c\u5404\u7559 60 \u5b57\u624d\u770b\u5f97\u51fa\u4e0a\u4e0b\u6587\uff0c\u4f46\u4e5f\u56e0\u6b64\u4e00\u773c\u6383\u4e0d\u5230\u95dc\u9375\u5b57\u5728\u54ea \u2014\u2014
 * \u6a19\u51fa\u4f86\u4e4b\u5f8c\u624d\u662f\u300c\u6383\u4e00\u773c\u5c31\u77e5\u9053\u662f\u4e0d\u662f\u9019\u4e00\u4efd\u300d\uff0c\u4e0d\u7136\u9084\u662f\u5f97\u9010\u5b57\u8b80\u3002
 *
 * \u7528\u9663\u5217\u62fc React \u7bc0\u9ede\u800c\u4e0d\u662f innerHTML\uff1a\u67e5\u8a62\u5b57\u4e32\u662f\u4f7f\u7528\u8005\u6253\u7684\uff0c
 * \u7d44 HTML \u5c31\u7b49\u65bc\u958b\u4e00\u500b\u6ce8\u5165\u7684\u53e3\u5b50\uff0c\u800c\u9019\u88e1\u5b8c\u5168\u4e0d\u9700\u8981\u90a3\u500b\u98a8\u96aa\u3002
 */
function markHits(text: string, q: string): ReactNode[] {
  const needle = q.trim()
  if (!needle) return [text]
  const lower = text.toLowerCase()
  const target = needle.toLowerCase()
  const out: ReactNode[] = []
  let i = 0
  let n = 0
  for (;;) {
    const at = lower.indexOf(target, i)
    // \u4e0a\u9650\u53ea\u662f\u9632\u5446\uff1a\u6458\u8981\u672c\u4f86\u5c31\u53ea\u6709\u4e00\u767e\u591a\u5b57\uff0c\u6a19\u8a18\u591a\u5230 20 \u500b\u4ee3\u8868\u51fa\u4e86\u602a\u4e8b
    if (at < 0 || n > 20) { out.push(text.slice(i)); break }
    if (at > i) out.push(text.slice(i, at))
    out.push(
      <mark key={n} className="rounded-sm bg-amber-300 px-0.5 font-medium text-ink dark:bg-amber-400/45">
        {text.slice(at, at + needle.length)}
      </mark>,
    )
    i = at + needle.length
    n += 1
  }
  return out
}

export default function Home({ onViewChange }: { onViewChange?: (view: WorkbenchView) => void }) {
  const lang = useLang()   // 語言一換就整頁重繪
  const [index, setIndex] = useState<IndexData | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [showSubagent, setShowSubagent] = useState(() => localStorage.getItem('ac_showSub') === '1')
  const [showDup, setShowDup] = useState(() => localStorage.getItem('ac_showDup') === '1')
  const [showOld, setShowOld] = useState(() => localStorage.getItem('ac_showOld') === '1')
  const [showDispatch, setShowDispatch] = useState(() => localStorage.getItem('ac_showDisp') === '1')
  /**
   * 只顯示標題有中文的對話。
   *
   * 剩下那批機器迴圈（Codex 的 agent loop）標題長得像
   * row_kind,id,post_type… 或 == tables ==，怎麼列規則都追不完，
   * 但它們有一個共同點：沒有中文。而使用者真正開的對話全部是中文的。
   * 做成開關而不是寫進索引器 —— 那是使用習慣不是資料性質，
   * 寫死的話哪天用英文開一個對話就會憑空消失而且找不到原因。
   */
  const [onlyCJK, setOnlyCJK] = useState(() => onlyChineseDefault(localStorage.getItem('ac_onlyCJK')))
  /** 打開垃圾桶：看被規則收起來的那些 */
  const [showTrash, setShowTrash] = useState(false)
  /**
   * 手動留回來的對話 id。
   * 垃圾桶是規則算出來的，不是逐筆存的狀態 —— 所以「還原」不能去改索引，
   * 只能在這裡記一個豁免名單。規則之後改了，這些照樣留著。
   */
  const [kept, setKept] = useState<Set<string>>(
    () => new Set(JSON.parse(localStorage.getItem('ac_kept') || '[]') as string[]),
  )
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  /**
   * 選取的對話只存 id，實體從索引推導。
   *
   * 原本存整個物件，於是「重新整理後還原上次選取」得靠一個 effect：
   * 等索引載進來 → 找出那一筆 → setState。那是典型的 derived state，
   * 多一次 render 不說，索引更新後手上那份還會是舊的副本。
   */
  /** 目前聊天串屬於哪一個對話。跟 selectedId 不同步時就重置 */
  const [chatFor, setChatFor] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(
    () => localStorage.getItem('ac_selected'),
  )
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTailState, setDetailTailState] = useState<'none' | 'latest' | 'fallback'>('none')
  const [detailTailError, setDetailTailError] = useState('')
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})
  const [copied, setCopied] = useState('')
  const [apiOk, setApiOk] = useState(false)
  const [liveTools, setLiveTools] = useState<IndexData['tools'] | null>(null)
  /**
   * 同一個 /api/status 回應裡的專案清單。沒有這一份時，心智圖吃的是磁碟索引那份舊的；
   * null 的意思只是「這次回應沒帶專案」，要退回 index.projects，不是「沒有專案」。
   * 不另外開新的請求或輪詢，新舊都以 project.updated_at 為準。
   */
  const [continueTarget, setContinueTarget] = useState<ConversationSummary | null>(null)
  const [toast, setToast] = useState('')
  /**
   * 地端能不能用，只認 /api/setup 的 local。
   * /api/models 是庫存清單：「有這個檔案」不等於「現在載得動」，
   * 拿庫存當準備好，使用者按下送出才會撞上載入失敗，而問題已經被吃掉了。
   */
  const [localSetup, setLocalSetup] = useState<LocalSetupInfo | null>(null)
  const [localSetupLoading, setLocalSetupLoading] = useState(true)
  const [chatModel, setChatModel] = useState('auto')
  const [routeInfo, setRouteInfo] = useState('')
  const [routedModel, setRoutedModel] = useState('')
  const [chatMsgs, setChatMsgs] = useState<ChatMsg[]>([])
  const [chatInput, setChatInput] = useState('')
  const [chatError, setChatErrorState] = useState<ChatErrorState>(null)
  /** 紅字一律標來源：事前提示（preflight）可以在恢復可用時清掉，真失敗不行。 */
  const setChatError = (text: string, kind: ChatErrorKind = 'chat') =>
    setChatErrorState(text ? { kind, text } : null)
  const chatDrafts = useRef<Record<string, string>>({})
  /** 輸入框現在真正的內容。非同步回來時閉包裡那份是送出前的舊值，不能拿來判斷。 */
  const chatInputRef = useRef(chatInput)
  chatInputRef.current = chatInput
  /** 使用者自己動過續聊輸入框的次數；失敗要不要把問題放回去看它。 */
  const chatEditSeq = useRef(0)
  /** 按下送出到 React 把 busy 畫出來之間還有幾毫秒，連按兩下不能送兩次。 */
  const chatInFlight = useRef(false)
  /** 進行中的那一次送出借走了什麼：屬於哪份對話、吃掉的草稿、寫進去的那個陣列。 */
  const chatActive = useRef<{ conversationId: string | null; consumed?: ChatConsumed } | null>(null)
  const [chatBusy, setChatBusy] = useState(false)
  /** 地端推論已經等了幾秒。沒有這個數字，畫面只有一行不會動的「思考中…」 */
  const [chatSecs, setChatSecs] = useState(0)
  /** 這一次請求的中止把手。放 ref 是因為送出與取消是兩次不同的 render */
  const chatAbort = useRef<AbortController | null>(null)
  /** 每次送出／換對話都遞增；舊回應即使晚到，也不能寫進新對話。 */
  const chatRequestSeq = useRef(0)
  const selectedIdRef = useRef<string | null>(selectedId)
  selectedIdRef.current = selectedId
  /** 訊息捲動容器，與「使用者是不是往上捲離開底部了」 */
  const msgBoxRef = useRef<HTMLDivElement>(null)
  const [awayFromEnd, setAwayFromEnd] = useState(false)
  /**
   * 對話內容的搜尋結果。
   *
   * 側欄原本的搜尋只比對標題、路徑與專案目錄 —— 但人真正記得的往往是
   * 「我那時候在哪一段對話裡討論過 CP950」，不是那段對話當初被工具
   * 自動命名成什麼。標題是工具取的，常常跟內容沒關係。
   *
   * 這是後端掃出來的（/api/search，實測 646 份 12 MB 掃一次 ~55 ms），
   * 跟標題比對分開顯示：標題找不到的時候，內容命中一定要看得見，
   * 否則使用者會直接下結論「沒有這段對話」然後放棄。
   */
  const [contentHits, setContentHits] = useState<{ id: string; snippets: { role: string; text: string }[] }[]>([])
  const [contentBusy, setContentBusy] = useState(false)
  const [contentTruncated, setContentTruncated] = useState(false)
  const [contentSearchUnavailable, setContentSearchUnavailable] = useState(false)
  const [contentSearchPartial, setContentSearchPartial] = useState(false)
  const [contentQuery, setContentQuery] = useState('')
  const [searchRevealAll, setSearchRevealAll] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  /** id → 對話。內容搜尋只回 id 與摘要，標題與工具名要從索引補回來 */
  const contentById = useMemo(
    () => new Map((index?.conversations ?? []).map((c) => [c.id, c])),
    [index],
  )
  const [viewMode, setViewMode] = useState(() => initialWorkbenchView(typeof window === 'undefined' ? '' : window.location.search))
  useEffect(() => { onViewChange?.(viewMode) }, [onViewChange, viewMode])
  const [askSession, setAskSession] = useState<AskSession>({ model: 'auto', messages: [], input: '' })
  /**
   * 快速派工的工作草稿，依對話 id 分開存。
   *
   * 只放在記憶體：去設定頁再回來、QuickDispatch 被卸載重掛，寫到一半的工單
   * 都還在；但不寫 localStorage —— 工單常含專案路徑與內部細節，不該留在磁碟上。
   */
  const [quickDrafts, setQuickDrafts] = useState<Record<string, string>>({})
  /**
   * 主控台輸入框的內容，跟 quickDrafts 同樣的理由：只放記憶體。
   *
   * 主控台在「還沒接入 AI」時會把人送去設定頁，而那是一次分頁切換 ——
   * Console 整個 unmount，打到一半的任務就沒了。接完回來看到空白輸入框，
   * 使用者只會覺得剛剛白打一場。這裡存著，兩個 Console 分支都吃同一份。
   * 一樣不寫 localStorage：任務常含專案路徑與內部細節。
   */
  const [consoleDraft, setConsoleDraft] = useState('')
  /**
   * DevSpace 的工作內容、專案與模型由 Home 持有，所以切到其他工作臺頁籤再回來不會消失。
   * 工作內容與專案只留在本次執行期間；模型沿用既有的偏好設定，不另存 prompt。
   */
  const [devSpaceDraft, setDevSpaceDraft] = useState<DevSpaceDraft>(() => createDevSpaceDraft())
  const [setupPath, setSetupPath] = useState<SetupPath | undefined>(undefined)
  const [officeBrief, setOfficeBrief] = useState('')
  const [officeHidden, setOfficeHidden] = useState(false)
  const [officeList, setOfficeList] = useState<OfficeList>()
  const [focusRecord, setFocusRecord] = useState<string | null>(null)
  const inspectRecord = (id: string) => {
    setFocusRecord(id)
    setViewMode('console')
    if (narrow) setOverlayDismissed(true)
  }
  const [syncOpen, setSyncOpen] = useState(false)
  /** 從哪一份對話按「去設定 AI」進來的。設定完要回得去，而且中途不清任何草稿。 */
  const [setupOrigin, setSetupOrigin] = useState<string | null>(null)
  /**
   * 側欄開合。
   *
   * 在「📋 對話」以外的分頁預設收起來 —— 那三個分頁跟對話清單沒有關係，
   * 但側欄照樣佔走 320px（1440 寬的視窗有 22%）。
   * 記在 localStorage：使用者在主控台把它拉回來過一次，
   * 下次就不該再幫他收起來，那會變成跟他作對。
   */
  const [sidebarPref, setSidebarPref] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('ac_sidebar') || '{}') } catch { return {} }
  })
  /**
   * 窄視窗的側欄是蓋住主區的浮層，寬視窗是常駐欄位 —— 兩者要分開處理。
   * 收浮層只改這個暫時的旗標，絕不把桌面的偏好寫成 false，
   * 不然手機收一次，回到桌面清單就整個消失了。
   */
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 639px)').matches,
  )
  const [overlayDismissed, setOverlayDismissed] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(max-width: 639px)')
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches)
    setNarrow(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  const sidebarOpen = sidebarVisible({
    pref: sidebarPref[viewMode],
    fallback: viewMode === 'list' && (typeof window === 'undefined' || window.innerWidth >= 640),
    narrow,
    dismissed: overlayDismissed,
  })
  const setSidebarOpen = (v: boolean) => {
    if (v) setOverlayDismissed(false)   // 手動拉回來永遠有效
    setSidebarPref((s) => {
      const next = { ...s, [viewMode]: v }
      try { localStorage.setItem('ac_sidebar', JSON.stringify(next)) } catch { /* 存不了不影響使用 */ }
      return next
    })
  }
  // 只顯示最近幾天有活動的資料夾。142 個資料夾裡今天只用過 25 個，
  // 全部列出來等於什麼都找不到。0 = 不限。
  const [activeDays, setActiveDays] = useState(() => Number(localStorage.getItem('ac_activeDays') ?? 7))
  const [deleted, setDeleted] = useState<Set<string>>(new Set())
  useEffect(() => { localStorage.setItem('ac_activeDays', String(activeDays)) }, [activeDays])

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(''), 4000) }

  /**
   * 所有會讀寫專案的入口都只準備同一份 DevSpace 草稿，再切到 ChatGPT 對話入口。
   * 這裡不 POST 舊派工 API、不恢復 CLI session，也不宣稱已送出或已執行。
   */
  const prepareChatGPTConversation = (request: DevSpaceConversationPreparation) => {
    setDevSpaceDraft(current => prepareDevSpaceConversationDraft(current, request))
    setContinueTarget(null)
    setViewMode('devspace')
    showToast(t('已準備 ChatGPT 對話草稿；請確認專案與內容後複製並開啟 ChatGPT。'))
  }

  /**
   * 離開一份對話之前先把它的草稿收好。
   * 使用者現在打的字優先；如果這一次送出已經把輸入框吃掉、而他沒有再打新的，
   * 那句被吃掉的問題就是這份對話的草稿 —— 不收好，換一下對話它就永遠不見了。
   */
  const stashChatDraft = (id: string | null) => {
    if (!id) return
    const active = chatActive.current
    const restored = restoreChatDraft({
      consumed: active && active.conversationId === id ? active.consumed : undefined,
      owns: true,
      currentInput: chatInputRef.current,
      editSeq: chatEditSeq.current,
    })
    chatDrafts.current[id] = restored ?? chatInputRef.current
  }

  /** 換對話要當下中止地端請求，並讓任何已經在回程上的舊結果失效。 */
  const selectConversation = (id: string | null) => {
    // 先同步落地。回首頁時 id 已經是 null 也要走這一步，否則下面就 return 了，
    // 舊的 ac_selected 會留著，重新整理直接把人彈回剛剛那份對話。
    persistSelectedConversation(id)
    if (id === selectedIdRef.current) return
    stashChatDraft(selectedIdRef.current)
    setChatInput(id ? chatDrafts.current[id] || '' : '')
    setChatError('')
    selectedIdRef.current = id
    chatRequestSeq.current += 1
    chatAbort.current?.abort()
    chatAbort.current = null
    chatActive.current = null
    chatInFlight.current = false
    setChatBusy(false)
    setChatSecs(0)
    setRouteInfo('')
    setSelectedId(id)
    setSyncOpen(false)
  }

  useEffect(() => { localStorage.setItem('ac_showSub', showSubagent ? '1' : '0') }, [showSubagent])
  useEffect(() => { localStorage.setItem('ac_showDup', showDup ? '1' : '0') }, [showDup])
  useEffect(() => { localStorage.setItem('ac_showOld', showOld ? '1' : '0') }, [showOld])
  useEffect(() => { localStorage.setItem('ac_showDisp', showDispatch ? '1' : '0') }, [showDispatch])
  useEffect(() => { localStorage.setItem('ac_kept', JSON.stringify([...kept])) }, [kept])
  useEffect(() => { localStorage.setItem('ac_onlyCJK', onlyCJK ? '1' : '0') }, [onlyCJK])

  /**
   * 控制 API 還活著嗎。
   *
   * 原本這件事只在掛載時做一次。後端之後掛掉（被關掉、當掉、或它本來就是
   * 另一個行程起的）畫面完全不知道 —— 「↻ 重新掃描」「▶ 派工」全部還亮著，
   * 按下去才一個一個失敗，而「控制 API 離線（檢視模式）」那行提示
   * 從來不會出現。提示的機制早就寫好了，只是永遠不會被觸發。
   *
   * 這是實際發生過的情境：桌面版的後端是它自己起的 python 子行程，
   * 那個行程一結束，畫面看起來還是好的。
   *
   * 20 秒一次。/api/health 只回一個時間戳，成本可以忽略；
   * 而按鈕亮著卻按不動的每一秒，都是在騙使用者。
   */
  const checkApi = useCallback((signal?: AbortSignal) => {
    fetch('/api/health', { signal }).then((r) => {
      if (signal?.aborted) return
      if (!r.ok) { setApiOk(false); return }
      setApiOk(true)
      fetch('/api/status', { signal }).then((r2) => r2.ok ? r2.json() : null)
        .then((d) => {
          if (signal?.aborted) return
          if (d?.tools) setLiveTools(d.tools)
        }).catch(() => {})
    }).catch(() => { if (!signal?.aborted) setApiOk(false) })
  }, [])

  useEffect(() => {
    if (viewMode === 'mindmap' || viewMode === 'connections') return
    const controller = new AbortController()
    checkApi(controller.signal)
    const timer = setInterval(() => checkApi(controller.signal), 20000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [checkApi, viewMode])

  /** 地端可用性。讀不到就是不知道能不能送，一律當成還沒準備好。 */
  const refreshLocalSetup = useCallback(async (signal?: AbortSignal) => {
    setLocalSetupLoading(true)
    try {
      const response = await fetch('/api/setup', { signal, cache: 'no-store' })
      const data = response.ok ? await response.json() : null
      if (!signal?.aborted) setLocalSetup(pickSetupLocal(response.ok, data))
    } catch (failure) {
      if ((failure as Error)?.name === 'AbortError') return
      setLocalSetup(null)
    } finally {
      if (!signal?.aborted) setLocalSetupLoading(false)
    }
  }, [])

  useEffect(() => {
    if (viewMode === 'mindmap' || viewMode === 'connections' || isPreview()) return
    const controller = new AbortController()
    void refreshLocalSetup(controller.signal)
    return () => controller.abort()
  }, [refreshLocalSetup, viewMode])

  /** 真正載得動的模型；庫存清單（/api/models）不算數。 */
  const readyModels = useMemo(() => localModels(localSetup), [localSetup])
  const chatPreflight = askPreflight(localChatPreflightState({
    local: localSetup, localLoading: localSetupLoading, model: chatModel,
  }))
  const chatBlocked = chatPreflight.ok ? null : chatPreflight.reason

  // 地端重新可用時，把過期的事前提示收掉；真正送出失敗的訊息留在畫面上。
  useEffect(() => {
    setChatErrorState((current) => nextChatError(current, !chatBlocked))
  }, [chatBlocked])

  /**
   * 設定完成之後要去哪。
   *
   * 地端裝好、而且是從某份對話按進來的：回那份對話繼續接續，重新確認可用性，
   * 不自動送出任何東西。選了雲端連線：另開一個新的問答，舊對話的內容與草稿
   * 留在原地，一個字都不會被帶去那個服務。
   */
  const startSetupChat = (connection?: AIConnection, localModel?: string) => {
    void refreshLocalSetup()
    const plan = planSetupReturn({ origin: setupOrigin, connectionId: connection?.id })
    if (plan.view === 'list' && plan.conversationId) {
      // 剛剛在設定頁選好的地端模型直接沿用，使用者不必回來再選一次；
      // 沒回報就維持原本的選擇，而且一樣不自動送出任何東西。
      setChatModel(current => setupReturnModel(current, localModel))
      setSetupOrigin(null)
      setSyncOpen(false)
      setViewMode('list')
      selectConversation(plan.conversationId)
      return
    }
    setAskSession(current => switchAskConnection(current, { connectionId: connection?.id, connectionModels: connection?.models, model: connection?.model || setupReturnModel('auto', localModel) }))
    setViewMode('ask')
  }

  /**
   * 全域快捷鍵。
   *
   * 這是一個會整天開著、裡面有上千份對話的工具，但真正做事的三個分頁
   * 一個快捷鍵都沒有（只有冒險分頁有）。每次要找東西都得先把手移到滑鼠、
   * 點到搜尋框 —— 一天幾十次。
   *
   * 刻意只做四件事，不做一整套組合鍵：記不住的快捷鍵等於不存在。
   *   /        跳到搜尋
   *   Esc      清掉搜尋（在搜尋框裡）
   *   Ctrl+1~6 切分頁
   *   Ctrl+B   收合／展開側欄
   *
   * 在輸入框裡時完全不攔截，除了 Ctrl 組合 —— 打字打到一半被搶走焦點
   * 是最讓人火大的一種「貼心」。
   */
  /**
   * 快捷鍵要動到的東西放 ref，每次 render 更新。
   *
   * 第一版把 sidebarOpen 放進相依、直接用閉包裡的值 —— 實測 Ctrl+B 在
   * 辦公室分頁沒作用：sidebarOpen 從 list 切到 console 時 true→false 觸發一次
   * 重掛，之後 console→office 兩邊都是 false，effect 不會再重掛，
   * 於是閉包裡的 viewMode 停在 'console'。在辦公室按 Ctrl+B，
   * 改到的是主控台的偏好，畫面上什麼都不會發生。
   *
   * 這是典型的「為了少掛一次監聽，換來一個只在特定切換順序下才出現的 bug」。
   * 監聽只掛一次，動作永遠讀最新的 —— 兩邊都要。
   */
  const keyActions = useRef({ sidebarOpen, setSidebarOpen, setViewMode })
  keyActions.current = { sidebarOpen, setSidebarOpen, setViewMode }

  useEffect(() => {
    if (!isPreview()) return
    const bridge = (window as Window & {
      acPreview?: { onSelectView: (open: (view: 'office'|'rpg') => void) => () => void }
    }).acPreview
    return bridge?.onSelectView(view => {
      setSyncOpen(false)
      setOverlayDismissed(true)
      setViewMode(view)
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = keyActions.current
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
        || el.tagName === 'SELECT' || el.isContentEditable)
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 'k') {
          e.preventDefault()
          a.setViewMode('connections')
          requestAnimationFrame(() => document.getElementById('feature-search')?.focus())
          return
        }
        if (e.key >= '1' && e.key <= '6') {
          e.preventDefault()
          a.setViewMode((['list', 'ask', 'console', 'office', 'rpg', 'skills'] as const)[Number(e.key) - 1])
          return
        }
        if (e.key.toLowerCase() === 'b') { e.preventDefault(); a.setSidebarOpen(!a.sidebarOpen) }
        return
      }
      if (typing) return
      if (e.key === '/') {
        e.preventDefault()
        const features = document.getElementById('feature-search')
        if (features) { features.focus(); return }
        // 已經在畫面上就直接聚焦，不要繞一圈
        if (searchRef.current) { searchRef.current.focus(); return }
        a.setSidebarOpen(true)
        // 側欄剛展開時輸入框還沒進 DOM，等下一輪事件迴圈。
        // 這裡刻意用 setTimeout 而不是 requestAnimationFrame ——
        // rAF 在分頁不可見時不會觸發，焦點會安靜地沒有移動過去，
        // 而「安靜地沒發生」是最難查的一種壞法。
        setTimeout(() => searchRef.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /**
   * 邊打邊搜對話內容。
   *
   * 250ms 的延遲不是為了省伺服器（一次只要 ~55 ms），是為了不要在使用者
   * 還在打字的時候一直換答案 —— 結果清單在眼前跳動比慢一點更難用。
   * 每次重打都中止上一次：不然打字快的時候，先發的請求可能後到，
   * 把舊查詢的結果蓋在新查詢上面。
   */
  useEffect(() => {
    if (viewMode === 'mindmap' || viewMode === 'connections') return
    const q = search.trim()
    setContentHits([])
    setContentTruncated(false)
    setContentSearchUnavailable(false)
    setContentSearchPartial(false)
    setContentQuery(q)
    if (q.length < 2) { setContentBusy(false); return }
    if (!apiOk) {
      setContentBusy(false)
      setContentSearchUnavailable(true)
      return
    }
    const ac = new AbortController()
    setContentBusy(true)
    const timer = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ac.signal })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          return r.json()
        })
        .then((d) => {
          if (!d?.ok) throw new Error(d?.error || 'content search unavailable')
          if (ac.signal.aborted) return
          setContentHits(d.hits || [])
          setContentTruncated(Boolean(d.truncated))
          setContentSearchPartial(Boolean(d.partial))
          setContentSearchUnavailable(false)
        })
        .catch(() => {
          if (!ac.signal.aborted) {
            setContentHits([])
            setContentTruncated(false)
            setContentSearchPartial(false)
            setContentSearchUnavailable(true)
          }
        })
        .finally(() => { if (!ac.signal.aborted) setContentBusy(false) })
    }, 250)
    return () => { clearTimeout(timer); ac.abort() }
  }, [search, apiOk, viewMode])

  // useCallback + 空相依：底下每 60 秒的輪詢把這個函式收進 setInterval 的閉包，
  // 每次 render 重新產生一份的話，計時器會一直握著第一次那份。
  // 它現在只用到 setIndex（本來就穩定）跟模組層級的 normalize，所以空相依是對的。
  const reloadIndex = useCallback((signal?: AbortSignal) => {
    fetch('/data/index.json', { cache: 'no-cache', signal })
      .then((r) => {
        if (r.status === 304) return null
        if (!r.ok) return null
        return r.json()
      })
      .then((d) => {
        if (d && !signal?.aborted) setIndex(normalize(d))
      })
      .catch(() => {})
  }, [])

  // 每 60 秒輪詢索引與即時狀態（自動化每 15 分鐘會刷新磁碟上的資料）
  useEffect(() => {
    if (viewMode === 'mindmap' || viewMode === 'connections') return
    const controller = new AbortController()
    const timer = setInterval(() => {
      reloadIndex(controller.signal)
      if (apiOk) {
        fetch('/api/status', { signal: controller.signal }).then((r) => r.ok ? r.json() : null)
          .then((d) => {
            if (controller.signal.aborted) return
            if (d?.tools) setLiveTools(d.tools)
          }).catch(() => {})
      }
    }, 60000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [apiOk, reloadIndex, viewMode])

  const selected = useMemo(
    () => (selectedId ? index?.conversations.find((c) => c.id === selectedId) ?? null : null),
    [index, selectedId],
  )

  /** 刪除一個對話：伺服器把來源檔搬到回收區，可以救回來 */
  const removeConv = async (c: ConversationSummary) => {
    // 這三家另有 DB/catalog/archive 作為權威側欄狀態；只搬本文會在重掃後
    // 復活。按鈕本身也會隱藏，這層是避免舊畫面或未來呼叫誤走確認流程。
    if (!canDeleteFromConsole(c)) {
      showToast(t('請在 {tool} 來源應用中刪除這個對話', { tool: c.toolLabel }))
      return
    }
    if (!confirm(t('把「{title}」移到回收區？檔案會搬到 ~/.ai-console/trash，可以救回來。',
      { title: c.title.slice(0, 40) }))) return
    try {
      const r = await fetch('/api/conv/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: c.id }),
      })
      const d = await r.json()
      if (d.ok) {
        setDeleted((s2) => new Set(s2).add(c.id))
        if (selected?.id === c.id) selectConversation(null)
        showToast(t('已移到回收區'))
      } else showToast(t('刪除失敗：{err}', { err: d.error || '' }))
    } catch { showToast(t('控制 API 無回應')) }
  }

  const openContinueWork = useCallback((c: ConversationSummary) => {
    setContinueTarget(c)
  }, [])

  const closeContinueWork = useCallback(() => setContinueTarget(null), [])

  /**
   * 換對話時重置聊天串，並還原本機暫存。
   *
   * 用 React 官方的「render 期間調整 state」寫法，不用 effect：
   * effect 版本要等畫面先用舊訊息渲染一次、再被覆蓋掉，中間那一幀
   * 會看到上一個對話的內容閃過去。訊息本身還是 state（使用者會繼續往下打），
   * 所以不能純推導。
   */
  if (chatFor !== (selected?.id ?? null)) {
    setChatFor(selected?.id ?? null)
    setChatMsgs(readChatCache(selected?.id))
    setDetail(null)          // 上一個對話的內容不要殘留到新的那一欄
    setDetailLoading(!!selected?.hasMessages)
    setDetailTailState('none')
    setDetailTailError('')
  }

  /**
   * 從原對話取最近 8 則作為續聊上下文。
   *
   * 帶入的舊訊息連同原始說話者（來源工具標籤）與時間戳一起帶入：
   * 不帶的話，續聊區會把整串舊訊息改標成「目前選擇的地端模型」、
   * 時間戳全部消失 —— 舊的雲端長文看起來像這顆地端模型說的，
   * 模型選「自動」時標籤還會隨路由結果換人。
   * 「載入近期訊息」按鈕與直接送出時的自動帶入共用這一條，
   * 兩條路帶入的格式必須一致，不然直接送出的舊訊息還是會丟說話者。
   */
  const recentContextMsgs = (): ChatMsg[] => {
    if (!detail?.messages?.length || !selected) return []
    return detail.messages.slice(-8).map((m): ChatMsg => {
      const msg: ChatMsg = {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        text: m.text.slice(0, 1200),
      }
      if (m.role === 'assistant') msg.who = selected.toolLabel
      if (m.ts) msg.ts = m.ts
      return msg
    })
  }

  const seedChat = () => {
    const seeded = recentContextMsgs()
    if (!seeded.length) return
    setChatMsgs(seeded)
    showToast(t('已載入近期 {n} 則訊息作為上下文', { n: seeded.length }))
  }

  const inferTask = (): string => {
    if (!selected) return 'general'
    if (selected.msgCount > 60) return 'long'
    const hay = `${selected.title} ${selected.projectDir}`
    return /code|程式|代码|python|api|bug|wp|wordpress|網站|函数|爬蟲|爬虫|deploy|腳本|脚本/i.test(hay) ? 'coding' : 'general'
  }

  /**
   * 打開一份對話就停在最新的一則。
   *
   * 打開對話最常見的目的是「看最近聊到哪」，但捲動容器一律從 scrollTop 0 開始，
   * 於是每次都要手動往下捲幾萬像素才看得到重點 —— 一份長對話捲到底要好幾秒。
   */
  const scrollMsgsToEnd = (behavior: ScrollBehavior = 'auto') => {
    const box = msgBoxRef.current
    if (!box) return
    box.scrollTo({ top: box.scrollHeight, behavior })
    setAwayFromEnd(false)
  }

  const onMsgScroll = () => {
    const box = msgBoxRef.current
    if (!box) return
    // 40px 的容差：捲到底時瀏覽器的小數誤差會讓等式差個零點幾，
    // 抓死等於的話按鈕會在底部一直閃。
    setAwayFromEnd(box.scrollHeight - box.scrollTop - box.clientHeight > 40)
  }

  // 訊息載入完成才捲得動 —— 內容還沒進 DOM 的時候 scrollHeight 是 0。
  useEffect(() => {
    if (!detail || detailLoading) return
    // 讓瀏覽器先把訊息排版完再捲，不然捲到的是排版前的舊高度
    const id = requestAnimationFrame(() => scrollMsgsToEnd())
    return () => cancelAnimationFrame(id)
  }, [detail, detailLoading])

  /**
   * 送一次地端續聊。
   *
   * 順序是重點：能不能送必須在碰畫面之前就算完（planLocalChatSend）——
   * 原本先把提問寫進歷史、清掉輸入框，才發現沒有模型或路由失敗然後直接 return，
   * 使用者打的那句話就這樣被吃掉了。路由與 /api/chat 的非 200／ok:false 一律丟出去，
   * 走同一條失敗善後：還草稿、收回沒被回答的提問。
   */
  const runChat = async (rawText: string, chosenModel: string, history: ChatMsg[], consumed?: ChatConsumed) => {
    const plan = planLocalChatSend({
      text: rawText,
      busy: chatBusy || chatInFlight.current,
      local: localSetup,
      localLoading: localSetupLoading,
      model: chosenModel,
    })
    if (plan.action !== 'send') {
      if (plan.action === 'blocked') setChatError(t(askBlockMessage(plan.reason)), 'preflight')
      return
    }
    const text = plan.text
    const conversationId = selected?.id ?? null
    const requestId = chatRequestSeq.current + 1
    chatRequestSeq.current = requestId
    chatInFlight.current = true
    const isCurrent = () => ownsChatResponse({
      requestSeq: chatRequestSeq.current,
      requestId,
      selectedId: selectedIdRef.current,
      conversationId,
    })
    const ac = new AbortController()
    chatAbort.current = ac
    const echoed: ChatMsg[] = [...history, { role: 'user', text }]
    chatActive.current = { conversationId, consumed }
    setChatError('')
    setChatMsgs(echoed)
    if (consumed) setChatInput('')   // 只有真的吃掉草稿的那條路才清輸入框；重試不動它
    setChatBusy(true)
    setChatSecs(0)
    try {
      // 自動路由也是這一次請求的一部分；換對話時要能一起中止。
      let useModel = chosenModel
      if (chosenModel === 'auto') {
        const rr = await fetch('/api/route?task=' + inferTask(), { signal: ac.signal })
        const rd = await rr.json().catch(() => null)
        if (!isCurrent()) return
        if (!rr.ok || !rd?.ok || !rd.model) throw new Error(rd?.reason || rd?.error || t('自動路由失敗'))
        useModel = rd.model
        setRoutedModel(rd.model)
        setRouteInfo(t('自動選擇：{model} — {reason}', { model: rd.model, reason: rd.reason }))
      }
      if (!isCurrent()) return

      const r = await fetch(localChatEndpoint(), {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: useModel,
          messages: [
            { role: 'system', content: t('你正在接續一段來自其他 AI 工具的對話。以下是對話的近期內容，請直接延續脈絡，用繁體中文回答。') },
            ...chatContext(echoed).map((m) => ({ role: m.role, content: m.text })),
          ],
        }),
      })
      const d = await r.json().catch(() => null)
      if (!isCurrent()) return
      if (!r.ok || !d?.ok) throw new Error(d?.error || `HTTP ${r.status}`)
      const reply: ChatMsg = { role: 'assistant', ...pickChatAnswer(d.content, d.reasoning), who: useModel }
      if (reply.excludeFromContext) {
        reply.retryText = text
        reply.retryModel = nextChatModel(readyModels, useModel)
      }
      const finalMsgs = [...echoed, reply]
      setChatMsgs(finalMsgs)
      if (conversationId) localStorage.setItem('ac_chat_' + conversationId, JSON.stringify(finalMsgs.slice(-30)))
    } catch (e) {
      // 換對話造成的 abort 屬於舊對話，不能把結果塞進新對話。
      if (!isCurrent()) return
      const aborted = (e as Error)?.name === 'AbortError'
      const why = aborted
        ? t('（已取消，沒有等這一次的回覆）')
        : `⚠️ ${(e as Error)?.message || t('控制 API 無回應')}`
      // 沒有再打新的字，就把問題原封不動放回輸入框，順手收回那則沒人回答的提問。
      const restored = restoreChatDraft({ consumed, owns: true, currentInput: chatInputRef.current, editSeq: chatEditSeq.current })
      if (restored !== null) {
        setChatInput(restored)
        setChatMsgs((current) => rollbackChatMessages(current, echoed, history))
        // 不能說「沒有送出」：POST 已經出去了，只是沒等到可信的回覆 ——
        // 後端可能已經受理。只講我們真的知道的事。
        setChatError(`${why} ${t('尚未確認回覆，問題已放回輸入框。')}`)
      } else {
        // 使用者已經在打下一句了：留著提問，改標成不進上下文，並附上重試。
        const failure: ChatMsg = { role: 'assistant', text: why, excludeFromContext: true }
        if (!aborted) {
          failure.retryText = text
          failure.retryModel = chosenModel === 'auto' ? 'auto' : nextChatModel(readyModels, chosenModel) || chosenModel
        }
        setChatMsgs((current) => (current === echoed ? [...echoed, failure] : current))
        setChatError(why)
      }
    } finally {
      // 同步鎖也要在同一個歸屬判斷裡放開。原本放在外面：舊請求（已被中止）的
      // finally 比較晚跑，就會把「新對話那一次送出」的鎖一起解掉，
      // 連按兩下等於送出兩次。換對話／清空仍由 selectConversation、clearChat
      // 明確重置，這裡不必替它們代勞。
      if (isCurrent()) {
        chatInFlight.current = false
        if (chatAbort.current === ac) chatAbort.current = null
        chatActive.current = null
        setChatBusy(false)
      }
    }
  }

  const sendChat = () => {
    const consumed: ChatConsumed = {
      conversationId: selected?.id ?? null,
      draft: chatInput,
      editSeq: chatEditSeq.current,
    }
    void runChat(chatInput, chatModel, chatMsgs.length ? chatMsgs : recentContextMsgs(), consumed)
  }

  /** 重試只重送那一句失敗的話，不吃現在輸入框裡的新草稿。 */
  const retryChat = (index: number) => {
    const failed = chatMsgs[index]
    const history = retryChatHistory(chatMsgs, index)
    if (!history || !failed.retryText || !failed.retryModel) return
    void runChat(failed.retryText, failed.retryModel, history)
  }

  const clearChat = () => {
    chatRequestSeq.current += 1
    chatAbort.current?.abort()
    chatAbort.current = null
    chatActive.current = null
    chatInFlight.current = false
    setChatError('')
    setChatBusy(false)
    setChatSecs(0)
    setRouteInfo('')
    setChatMsgs([])
    if (selected) localStorage.removeItem('ac_chat_' + selected.id)
  }

  /**
   * 地端推論的等待計時。
   *
   * 地端跑一次常常 20~60 秒，而畫面上只有一行不會動的「思考中…」。
   * 沒有秒數的話使用者會以為當機而重新整理 —— 那一次的推論就白跑了，
   * 而且它還會在背景把 GPU 佔著跑完。
   */
  useEffect(() => {
    if (!chatBusy) return
    const id = setInterval(() => setChatSecs((s) => s + 1), 1000)
    return () => clearInterval(id)
  }, [chatBusy])

  // 依賴 selectedId 的 cleanup 是最後一道保險：即使未來有別的入口直接改 id，
  // 舊請求仍會被中止並失效；元件卸載也走同一條路。
  useEffect(() => () => {
    chatRequestSeq.current += 1
    chatAbort.current?.abort()
    chatAbort.current = null
  }, [selectedId])


  useEffect(() => {
    if (viewMode === 'mindmap' || viewMode === 'connections') return
    const controller = new AbortController()
    fetch('/data/index.json', { cache: 'no-cache', signal: controller.signal })
      .then((r) => {
        if (r.status === 304) return null
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((d) => {
        if (d && !controller.signal.aborted) setIndex(normalize(d))
      })
      .catch((e) => { if (!controller.signal.aborted) setError(String(e)) })
    return () => controller.abort()
  }, [viewMode])

  /**
   * 相依只看 id 與「有沒有訊息」，不看整個 selected 物件。
   *
   * selected 是從 index 推導出來的（`.find()`），而索引每 60 秒重載一次。
   * 只要 setIndex 收到新物件，selected 就換一個身分 —— 即使那份對話
   * 一個字都沒變。原本相依整個物件，於是：
   *   每 60 秒把正在讀的那份對話（74 KB）加尾端（43 KB）重抓一次，
   *   setDetail 又觸發「自動捲到最新」——**捲上去讀舊訊息的人
   *   每 60 秒被拉回底部一次。**
   * 那個現象沒有任何錯誤訊息，只會讓人覺得「這程式怪怪的」。
   */
  const selectedHasMessages = selected?.hasMessages ?? false
  const detailKey = selected?.detailKey && /^d-[a-f0-9]{64}$/.test(selected.detailKey) ? selected.detailKey : selectedId
  useEffect(() => {
    if (viewMode !== 'list') return
    if (!selected) return
    // 這裡不再重寫 ac_selected：唯一的寫入點是 selectConversation。
    // 兩個地方都寫，回首頁清掉之後索引一重載又被這個 effect 寫回去。
    if (!selected.hasMessages) return
    const controller = new AbortController()
    setDetailLoading(true)

    const load = async () => {
      try {
        const response = await fetch(`/data/conv/${encodeURIComponent(detailKey || selected.id)}.json`, {
          signal: controller.signal,
          cache: 'no-cache',
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const exported = await response.json() as ConversationDetail
        if (exported.id !== selected.id) throw new Error('Conversation reference changed')
        if (!exported.truncated) {
          if (!controller.signal.aborted) setDetail(exported)
          return
        }

        // 索引匯出檔為了控制大小只留「前 120 則」。直接捲到底仍然不是最新，
        // 所以長對話改由本機 API 依 canonical index 即時讀來源尾端。
        try {
          const tailResponse = await fetch(
            `/api/conv/tail?id=${encodeURIComponent(selected.id)}`,
            { signal: controller.signal, cache: 'no-store' },
          )
          const latest = await tailResponse.json()
          if (!tailResponse.ok || !latest?.ok || !Array.isArray(latest.messages)) {
            throw Object.assign(new Error('tail read failed'), { code: String(latest?.code || '') })
          }
          if (!controller.signal.aborted) {
            setDetail({
              ...exported,
              messages: latest.messages,
              truncated: Boolean(latest.truncated),
            })
            setDetailTailState('latest')
            setDetailTailError('')
          }
        } catch (tailFailure) {
          if ((tailFailure as Error)?.name === 'AbortError' || controller.signal.aborted) return
          // 不認得的新工具格式不能讓整份對話消失；保留原匯出與原工具接續退路。
          setDetail(exported)
          setDetailTailState('fallback')
          const code = (tailFailure as Error & { code?: string })?.code
          setDetailTailError(code ? tailErrorText(code) : t('控制 API 無回應'))
        }
      } catch (loadFailure) {
        if ((loadFailure as Error)?.name !== 'AbortError' && !controller.signal.aborted) {
          setDetail(null)
        }
      } finally {
        if (!controller.signal.aborted) setDetailLoading(false)
      }
    }
    void load()
    return () => controller.abort()
    // selected 只在 id 或 hasMessages 變的時候才需要重載；見上面的說明。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selectedHasMessages, detailKey, viewMode])

  /**
   * 「一週未使用」的基準時刻。
   *
   * 用索引自己的產生時間，不用 Date.now()：render 期間呼叫不純函式會讓
   * 結果隨著任何一次重繪跳動（React 也會擋）。而且對齊索引的快照時刻本來就比較對 ——
   * 判斷冷熱的資料是那一刻掃出來的，不是使用者盯著畫面的當下。
   */
  const indexNow = index?.generated_at ? new Date(index.generated_at).getTime() : 0

  // 依「原始專案資料夾」分組（保留各工具原本的目錄結構）
  const groups = useMemo(() => {
    if (!index) return [] as { dir: string; line: string; convs: ConversationSummary[] }[]
    const q = search.trim().toLowerCase()
    const cutoff = indexNow - WEEK_MS
    const filters: ConversationFilters = {
      showTrash, showSubagent, showDup, showOld, showDispatch, onlyCJK, cutoff,
    }
    const filtered = index.conversations.filter((c) => {
      if (deleted.has(c.id)) return false
      // 搜尋不再暗中繞過過濾器。若命中被收起的對話，畫面會明說
      // 數量並給一鍵顯示；否則同時顯示「搜得到」和「找不到」會讓新手無所適從。
      if (!searchRevealAll && !conversationPassesFilters(c, filters, kept.has(c.id))) return false
      return conversationMatchesSearch(c, q)
    })
    const map = new Map<string, ConversationSummary[]>()
    for (const c of filtered) {
      const key = c.projectDir || t('（無目錄）')
      const arr = map.get(key) || []
      arr.push(c)
      map.set(key, arr)
    }
    // 資料夾層級的活躍度過濾：整個資料夾最近都沒動過就不列出來。
    // 搜尋時不套用 —— 你明確在找東西的時候不該被時間擋住。
    //
    // 基準時間用索引的產生時間而不是 Date.now()：一來 render 期間不該呼叫
    // 不純函式，二來資料本來就只新到上次掃描為止，用掃描時間才對得上。
    const scanned = new Date(index.generated_at).getTime() || 0
    const dirCutoff = activeDays > 0 && !q && scanned ? scanned - activeDays * 86400000 : 0
    return [...map.entries()]
      .filter(([, convs]) => !dirCutoff || convs.some((c) => c.inApp || c.sourceKind === 'discovered' || c.mtime >= dirCutoff))
      .map(([dir, convs]) => {
        // 該資料夾的主要工作線 = 成員中最常見的分類
        const counts = new Map<string, number>()
        convs.forEach((c) => counts.set(c.project, (counts.get(c.project) || 0) + 1))
        const line = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'other'
        return { dir, line, convs }
      })
      .sort((a, b) => (b.convs[0]?.mtime ?? 0) - (a.convs[0]?.mtime ?? 0))
  }, [index, indexNow, search, searchRevealAll, showSubagent, showDup, showOld, showDispatch,
      showTrash, onlyCJK, kept, activeDays, deleted])

  const searchFilters = useMemo<ConversationFilters>(() => ({
    showTrash,
    showSubagent,
    showDup,
    showOld,
    showDispatch,
    onlyCJK,
    cutoff: indexNow - WEEK_MS,
  }), [showTrash, showSubagent, showDup, showOld, showDispatch, onlyCJK, indexNow])

  /** 標題命中先列，而且完全相等／從標題開頭的結果排前面。 */
  const titleSearchResults = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return [] as ConversationSummary[]
    return groups.flatMap((group) => group.convs).sort((a, b) => {
      const titleA = a.title.toLowerCase()
      const titleB = b.title.toLowerCase()
      const score = (title: string) => title === q ? 0 : title.startsWith(q) ? 1 : title.includes(q) ? 2 : 3
      return score(titleA) - score(titleB) || b.mtime - a.mtime
    })
  }, [groups, search])

  const titleSearchIds = useMemo(() => new Set(titleSearchResults.map((c) => c.id)), [titleSearchResults])

  /** 內容命中只列現在看得到的對話，並去掉已在標題區出現的重複項。 */
  const currentContentHits = useMemo(
    () => contentQuery === search.trim() ? contentHits : [],
    [contentQuery, search, contentHits],
  )

  const visibleContentHits = useMemo(() => currentContentHits.flatMap((hit) => {
    const conversation = contentById.get(hit.id)
    if (!conversation || deleted.has(hit.id) || titleSearchIds.has(hit.id)) return []
    if (!searchRevealAll && !conversationPassesFilters(conversation, searchFilters, kept.has(hit.id))) return []
    const snippets = beginnerSearchSnippets(hit.snippets)
    return snippets.length ? [{ ...hit, snippets }] : []
  }), [currentContentHits, contentById, deleted, titleSearchIds, searchRevealAll, searchFilters, kept])

  /** 不說「找不到」：有命中只是被目前篩選收起時，告訴使用者真實數量。 */
  const hiddenSearchCount = useMemo(() => {
    if (!search.trim() || searchRevealAll || !index) return 0
    const matched = new Set<string>()
    for (const conversation of index.conversations) {
      if (!deleted.has(conversation.id) && conversationMatchesSearch(conversation, search)) matched.add(conversation.id)
    }
    for (const hit of currentContentHits) if (!deleted.has(hit.id)) matched.add(hit.id)
    let hidden = 0
    for (const id of matched) {
      const conversation = contentById.get(id)
      if (conversation && !conversationPassesFilters(conversation, searchFilters, kept.has(id))) hidden += 1
    }
    return hidden
  }, [search, searchRevealAll, index, deleted, currentContentHits, contentById, searchFilters, kept])

  const oldCount = useMemo(() => {
    if (!index) return 0
    const cutoff = indexNow - WEEK_MS
    return index.conversations.filter(
      (c) => !c.inApp && c.mtime < cutoff && !c.subagent && !c.dup,
    ).length
  }, [index, indexNow])

  const hubProjects = useMemo(() => {
    const m = new Map<string, { status: string; needs_handoff: boolean; next_step: string }>()
    index?.projects.forEach((p) => m.set(p.project_id, { status: p.status, needs_handoff: p.needs_handoff, next_step: p.next_step }))
    return m
  }, [index])

  const copy = (text: string, key: string) => {
    navigator.clipboard.writeText(text).catch(() => {})
    setCopied(key)
    setTimeout(() => setCopied(''), 1500)
  }

  /**
   * 這份對話有沒有能帶進續聊的內容。
   *
   * 大對話（hasMessages 為 false）控制台本來就沒有複製訊息；
   * 此時若輸入框還承諾「自動帶入近期訊息當上下文」，送出去的
   * history 其實是空的，地端模型什麼都沒拿到 —— 不說實話，
   * 使用者會把答非所問當成模型笨。
   * detailLoading 期間當作「可能有」：不然載入的瞬間會閃一下
   * 「沒有可帶入的內容」，訊息載進來又消失，白嚇一跳。
   */
  const noContextToImport = !!selected
    && (!selected.hasMessages || (!detailLoading && !detail?.messages?.length))

  /**
   * 分頁列。抽出來是因為「沒有索引」的畫面也要有它。
   *
   * 原本這裡是 `if (error) return <一行紅字>` 直接把整頁換掉，
   * 連導覽列一起擋死 —— 第一次打開（還沒跑過 indexer）的人只看到一行紅字，
   * 主控台、辦公室、冒險三個分頁全部進不去，看起來就是整個程式壞了。
   * 但那三個分頁根本不需要索引。
   */
  // overflow-x-auto 是保險：視窗再窄一點時分頁列會變成可橫捲，
  // 而不是把最後一個分頁擠到看不見的地方。
  // 子項全部 flex-none，不然它們會被壓扁成一團看不懂的字。
  /**
   * 回首頁。選一份對話之後，畫面上原本沒有任何一個「回去」的出口 ——
   * 實測第一次用的人點進一份對話就卡在那裡，只能重新整理（而且重新整理
   * 還會回到同一份對話）。所以：清掉選取、關掉同步視窗、回到「你現在想做什麼？」。
   * 只是換畫面，不刪任何對話，也不動「直接問 AI」那一串已經打好的字。
   */
  const goHome = () => {
    selectConversation(null)
    setSyncOpen(false)
    setSetupOrigin(null)
    setViewMode('list')
    // 390px 的手機上側欄是蓋住主區的浮層：不收起來，回到首頁也只看得到清單。
    // 只動這個暫時旗標，桌面那份「側欄要開著」的偏好不碰。
    if (narrow) setOverlayDismissed(true)
  }

  /** 從續聊區去設定 AI：記住是哪一份對話，選取、草稿與上下文全部留在原地。 */
  const openSetupFromChat = () => {
    if (selected) setSetupOrigin(selected.id)
    setViewMode('setup')
  }

  /** 設定途中隨時回得去原本那份對話，不必重找。 */
  const returnToSetupOrigin = () => {
    const id = setupOrigin
    if (!id) return
    setSetupOrigin(null)
    setSyncOpen(false)
    setViewMode('list')
    selectConversation(id)
    void refreshLocalSetup()
  }

  /**
   * 首頁鈕自己一列，放在分頁列外面。
   *
   * 分頁列是 overflow-x-auto：390px 的手機上最後幾個分頁本來就被捲到看不見，
   * 「回首頁」擠進去等於做了一個找不到的出口。它也放在側欄浮層外面 ——
   * 手機把對話清單拉開時，那層浮層蓋住主區的左邊 320px。
   */
  const openFeature = (target: Exclude<Destination, 'remote'>) => {
    setFocusRecord(null)
    setSyncOpen(target === 'sync')
    if (narrow) setOverlayDismissed(true)
    if (target === 'sync') { setViewMode('list'); return }
    if (target === 'list') { setViewMode('list'); if (index) setSidebarOpenForList(); else setSyncOpen(true); return }
    if (target === 'tools' || target === 'cloud') {
      setSetupOrigin(null)
      setSetupPath(target === 'tools' ? 'installed' : 'cloud')
      setViewMode('setup')
      return
    }
    setViewMode(target)
  }
  function setSidebarOpenForList() {
    setSidebarPref(previous => ({ ...previous, list: true }))
    setOverlayDismissed(false)
    requestAnimationFrame(() => searchRef.current?.focus())
  }
  const officeNavigation = {
    hidden: officeHidden, setHidden: setOfficeHidden, list: officeList, setList: setOfficeList,
    draft: officeBrief, setDraft: setOfficeBrief, existingBrief: !!devSpaceDraft.instructions.trim(),
    onOpen: openFeature, onInspect: inspectRecord,
  }
  const homeBar = (
    <div className="z-30 flex flex-none flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-1.5">
      <button
        type="button"
        className="flex-none rounded-md border border-line px-3 py-1 text-xs font-medium text-ink2 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={goHome}
        aria-label={t('回首頁／開始新任務')}
      >
        🏠 {t('回首頁／開始新任務')}
      </button>
      <button type="button" aria-pressed={viewMode === 'connections'} aria-keyshortcuts="Control+k Meta+k"
        className={`flex-none rounded-md border border-line px-3 py-1 text-xs font-medium ${viewMode === 'connections' ? 'bg-ink text-invink' : 'text-ink2 hover:bg-elev'}`}
        onClick={() => { setViewMode('connections'); if (narrow) setOverlayDismissed(true) }}>
        {t('連線與功能')} <span className="ml-1 hidden font-mono opacity-80 sm:inline">Ctrl K</span>
      </button>
      {setupOrigin && (
        <button
          type="button"
          className="flex-none rounded-md border border-line px-3 py-1 text-xs font-medium text-ink2 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={returnToSetupOrigin}
        >
          ↩ {t('返回原對話接續')}
        </button>
      )}
      <span className="min-w-0 flex-1 truncate text-xs text-mute3">{t('隨時可以回到這裡重新開始，已經打好的問題不會消失。')}</span>
    </div>
  )

  const tabs = (
    <div className="workbench-tabs flex flex-none items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-line px-3 py-1.5">
      {([
        ['setup', t('🔌 接入 AI')],
        ['list', t('📋 對話')], ['ask', t('💬 問 AI')],
        ['devspace', t('💬 ChatGPT 執行')],
        ['opencode', 'OpenCode'], ['skills', t('🧩 AI 技能')],
        ['mindmap', lang === 'en' ? '🧠 Work mind map' : '🧠 工作心智圖'],
        ['console', t('📚 舊派工紀錄')], ['office', t('🎮 辦公室')], ['rpg', t('⚔️ 冒險')],
      ] as const).map(([m, label]) => (
        <button
          key={m}
          data-app-view={m} aria-label={label}
          ref={(m === 'rpg' || m === 'office') && viewMode === m ? revealGameTab : undefined}
          aria-pressed={viewMode === m}
          className={`flex-none rounded-md px-2 py-1 text-xs ${viewMode === m ? 'bg-ink text-invink' : 'text-mute2 hover:bg-elev'}`}
          onClick={() => { setFocusRecord(null); setViewMode(m) }}
        >
          <StationIcon name={m} size={18} />
          {label.replace(/^[^A-Za-z\u3400-\u9FFF]+/u, '')}
        </button>
      ))}
      <LangSwitch />
    </div>
  )

  if (!index) return (
    <div className="flex h-screen flex-col bg-panel text-ink">
      {homeBar}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {tabs}
        <Suspense fallback={<PaneLoader />}>
        {viewMode === 'connections' ? (
          <ConnectionCenter onOpen={openFeature} />
        ) : viewMode === 'setup' ? (
          <AISetup onStartChat={startSetupChat} initialPath={setupPath} />
        ) : viewMode === 'ask' ? (
          <AskAI session={askSession} onSessionChange={setAskSession} onSetup={() => { setSetupPath(isPreview() ? 'cloud' : undefined); setViewMode('setup') }} />
        ) : viewMode === 'console' ? (
          <Console
            focusRecord={focusRecord} draft={consoleDraft}
            onDraftChange={setConsoleDraft}
            onPrepareConversation={prepareChatGPTConversation}
            onSetup={() => { setSetupPath(isPreview() ? 'cloud' : undefined); setViewMode('setup') }}
          />
        ) : viewMode === 'devspace' ? (
          <DevSpaceConsole draft={devSpaceDraft} onDraftChange={setDevSpaceDraft} />
        ) : viewMode === 'opencode' ? (
          <OpenCodePanel draftWorkspace={devSpaceDraft.workspace} onOffice={() => openFeature('office')} />
        ) : viewMode === 'mindmap' ? (
          <WorkMindMapView onInspect={inspectRecord} onOffice={() => openFeature('office')} />
        ) : viewMode === 'office' ? (
          <Office {...officeNavigation} tools={liveTools ?? {}} projects={[]} conversations={[]} onDispatch={openContinueWork} onPrepareConversation={prepareChatGPTConversation} busyId="" />
        ) : viewMode === 'rpg' ? (
          <Adventure tools={liveTools ?? {}} />
        ) : viewMode === 'skills' ? (
          <SkillCenter onOpenSetup={() => { setSetupOrigin(null); setViewMode('setup') }} />
        ) : (
          error ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6">
                <SetupWelcome onStart={() => setViewMode('setup')} />
                <p role="status" className="text-sm text-mute2">{t('還沒有對話清單，也能先接入 AI 或直接開始提問。')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {BEGINNER_ACTIONS.map((action, i) => <button key={action} type="button" className="rounded-xl border border-line p-4 text-left text-sm hover:bg-elev" onClick={() => { if (i === 0) setSyncOpen(true); else setViewMode(i === 1 ? 'ask' : i === 2 ? 'devspace' : 'skills') }}>{t(action)}</button>)}
                </div>
                <details className="text-xs text-mute2"><summary className="cursor-pointer">{t('對話清單狀態')}</summary><p className="mt-2 break-words">{t('對話清單尚未建立：{err}', { err: error })}</p></details>
              </div>
              {syncOpen && <ConversationSync
                index={null}
                apiOk={apiOk}
                onComplete={(next) => { setIndex(normalize(next)); setError('') }}
                onClose={() => setSyncOpen(false)}
              />}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8">
              <p role="status" aria-live="polite" className="text-sm text-mute2">{t('正在載入對話清單…')}</p>
            </div>
          )
        )}
        </Suspense>
      </main>
    </div>
  )

  return (
    <div className="flex h-screen flex-col bg-panel text-ink">
      {homeBar}
      <div className="relative flex min-h-0 flex-1">
        {/* ── 側欄 ───────────────────────────
            在「📋 對話」以外的分頁預設收起來。
            那三個分頁跟對話清單沒有關係，但側欄照樣佔走 320px ——
            1440 寬的視窗有 22% 給了一個當下用不到的清單，
            像素辦公室的畫布因此只有 1105 寬（收起來是 1425）。
            不是直接拿掉，是收起來：從主控台按「▶ 派工」接續某個資料夾
            仍然是真實用法，留一顆細長的把手可以隨時拉回來。

            寬度也跟著視窗走：固定 320px 在 700px 寬的視窗會吃掉 46%，
            主區只剩 380px —— 連四個分頁鈕都排不下（實測溢出 387>380）。 */}
        {sidebarOpen && (
        <aside className="absolute inset-y-0 left-0 z-20 flex w-[min(20rem,calc(100vw-2rem))] flex-none flex-col border-r border-line bg-panel shadow-xl sm:relative sm:z-auto sm:w-64 sm:shadow-none lg:w-80">
          <div className="border-b border-line p-3">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h1 className="text-lg font-medium">
                <button
                  type="button"
                  className="rounded text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                  onClick={goHome}
                  title={t('回首頁／開始新任務')}
                >
                  {t('AI 控制台')}
                </button>
              </h1>
              <span className="min-w-0 flex-1 truncate text-right text-xs text-mute3">
                {t('{time}更新', { time: relTime(index.generated_at) })}
              </span>
              <button
                className="flex-none rounded px-1.5 py-1 text-xs leading-none text-mute3 hover:bg-elev hover:text-ink3"
                style={{ minWidth: 24, minHeight: 24 }}
                onClick={() => setSidebarOpen(false)}
                title={t('收起對話清單')}
                aria-label={t('收起對話清單')}
              >
                ‹
              </button>
            </div>
            <div className="mb-2 flex items-center gap-2">
              <button
                className="rounded-md border border-line px-3 py-1 text-xs hover:bg-elev disabled:opacity-40"
                disabled={!apiOk}
                onClick={() => { setViewMode('list'); setSyncOpen(true) }}
                title={apiOk ? t('匯入或同步四個 AI 的對話') : t('控制 API 沒有回應。桌面版重開一次即可；開發模式請確認 npm run dev 還在跑')}
              >
                {t('↻ 匯入／同步對話')}
              </button>
              {!apiOk && <span role="status" className="text-xs text-amber-600">{t('控制 API 離線（檢視模式）')}</span>}
            </div>
            <input
              ref={searchRef}
              className="w-full rounded-md border border-line bg-transparent px-3 py-1.5 text-sm outline-none focus:border-line3"
              placeholder={t('搜尋標題與內容…（按 / 跳到這裡）')}
              aria-label={t('搜尋舊對話')}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setSearchRevealAll(false) }}
              onKeyDown={(e) => { if (e.key === 'Escape') { setSearch(''); setSearchRevealAll(false); e.currentTarget.blur() } }}
            />
            <details className="mt-2 rounded-md border border-line px-2 py-1.5">
              <summary className="cursor-pointer text-xs text-mute2">{t('進階篩選與整理')}</summary>
            {(index.stats.trashed ?? 0) > 0 && (
              <button
                className={`mt-2 flex w-full items-center gap-2 rounded-md px-2 py-1 text-xs ${
                  showTrash
                    ? 'bg-ink text-invink'
                    : 'text-mute2 hover:bg-elev'
                }`}
                onClick={() => setShowTrash((v) => !v)}
                title={t('這些對話只是收起來，檔案完全沒有動。點「留著」可以單筆放回主清單')}
              >
                🗑️ {showTrash ? t('回到主清單') : t('垃圾桶（{n} 份）', { n: index.stats.trashed ?? 0 })}
              </button>
            )}
            {showTrash && (
              <div className="mt-1 rounded bg-elev px-2 py-1 text-[10px] leading-relaxed text-mute2">
                {t('收起來的原因：不是目前在用的工具、太久沒動過，或在原本的工具裡已經封存。檔案都還在，沒有刪除。')}
              </div>
            )}
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-mute2">
              <input type="checkbox" checked={showSubagent} onChange={(e) => setShowSubagent(e.target.checked)} />
              {t('顯示子代理對話（{n} 份）', { n: index.stats.subagent })}
            </label>
            <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-mute2">
              <input type="checkbox" checked={showDup} onChange={(e) => setShowDup(e.target.checked)} />
              {t('顯示重複副本（{dup} 份，去重後 {uniq} 份正本）', { dup: index.stats.duplicates ?? 0, uniq: index.stats.unique ?? index.stats.total })}
            </label>
            <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-mute2">
              <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />
              {t('顯示一週未使用的舊對話（已收納 {n} 份）', { n: oldCount })}
            </label>
            <label
              className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-mute2"
              title={t('機器跑的 agent 迴圈標題都是英文的指令輸出，怎麼列規則都追不完；你自己開的對話都有中文')}
            >
              <input type="checkbox" checked={onlyCJK} onChange={(e) => setOnlyCJK(e.target.checked)} />
              {t('只顯示有中文的對話')}
            </label>
            <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-mute2">
              <input type="checkbox" checked={showDispatch} onChange={(e) => setShowDispatch(e.target.checked)} />
              {t('顯示 AI 派工對話（已隱藏 {n} 份 worker 紀錄）', { n: index.stats.dispatch ?? 0 })}
            </label>
            <label className="mt-1 flex items-center gap-1.5 text-xs text-mute2">
              {t('只看最近')}
              <select
                className="rounded border border-line2 bg-panel px-1 py-0.5 text-xs text-ink2 [&>option]:bg-panel [&>option]:text-ink2"
                value={activeDays}
                onChange={(e) => setActiveDays(Number(e.target.value))}
              >
                {[1, 3, 7, 30, 0].map((d) => (
                  <option key={d} value={d}>{d === 0 ? t('全部') : t('{n} 天', { n: d })}</option>
                ))}
              </select>
              {t('有動過的資料夾')}
            </label>
            </details>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {search.trim() && titleSearchResults.length > 0 && (
              <section aria-labelledby="title-search-heading" className="border-b border-line2">
                <h2 id="title-search-heading" className="px-3 py-1.5 text-[11px] font-medium text-ink3">
                  {t('對話清單找到 {n} 份（標題符合的排前面）', { n: titleSearchResults.length })}
                </h2>
                {titleSearchResults.map((conversation) => (
                  <button
                    key={conversation.id}
                    className={`flex w-full items-center gap-2 border-t border-line2 px-3 py-2 text-left text-xs hover:bg-elev ${selectedId === conversation.id ? 'bg-elev' : ''}`}
                    onClick={() => selectConversation(conversation.id)}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{markHits(conversation.title, search)}</span>
                    <span className="flex-none text-[10px] text-mute3">{conversation.toolLabel}</span>
                  </button>
                ))}
              </section>
            )}

            {search.trim().length >= 2 && (contentBusy || visibleContentHits.length > 0) && (
              <section aria-labelledby="content-search-heading" className="border-b border-line2 bg-elev/40">
                <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-mute2">
                  <h2 id="content-search-heading">🔎 {t('對話內容裡找到')}</h2>
                  <span className="font-medium text-ink3">
                    {contentBusy ? t('搜尋中…') : t('{n} 份', { n: visibleContentHits.length })}
                  </span>
                  {contentTruncated && !contentBusy && (
                    <span className="text-mute3">{t('（只列前 {n} 份）', { n: currentContentHits.length })}</span>
                  )}
                </div>
                {visibleContentHits.map((hit) => {
                  const conversation = contentById.get(hit.id)
                  return (
                    <button
                      key={hit.id}
                      className={`flex w-full flex-col gap-0.5 border-t border-line2 px-3 py-2 text-left hover:bg-elev ${selectedId === hit.id ? 'bg-elev' : ''}`}
                      onClick={() => selectConversation(hit.id)}
                    >
                      <span className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-medium">{conversation?.title || hit.id}</span>
                        {conversation && <span className="flex-none text-[10px] text-mute3">{conversation.toolLabel}</span>}
                      </span>
                      {hit.snippets.map((snippet, i) => (
                        <span key={i} className="line-clamp-2 text-[11px] leading-snug text-mute2">
                          <span className="text-mute3">{snippet.role === 'user' ? t('你：') : t('AI：')}</span>
                          {markHits(snippet.text, search)}
                        </span>
                      ))}
                    </button>
                  )
                })}
              </section>
            )}

            {search.trim().length >= 2 && contentSearchUnavailable && (
              <div role="status" aria-live="polite" className="border-b border-line2 bg-amber-50 px-3 py-3 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {t('對話內容搜尋暫時無法使用；目前只顯示標題找到的結果。')}
              </div>
            )}

            {search.trim().length >= 2 && contentSearchPartial && (
              <div role="status" aria-live="polite" className="border-b border-line2 bg-amber-50 px-3 py-3 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {t('部分對話內容無法搜尋；目前結果可能不完整。')}
              </div>
            )}

            {search.trim() && hiddenSearchCount > 0 && (
              <div role="status" aria-live="polite" className="border-b border-line2 bg-amber-50 px-3 py-3 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                <p>{t('另外找到 {n} 份，但被目前的進階篩選收起來。', { n: hiddenSearchCount })}</p>
                <button
                  className="mt-2 rounded-md border border-amber-400 px-2.5 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-900"
                  onClick={() => setSearchRevealAll(true)}
                >
                  {t('顯示這 {n} 份結果', { n: hiddenSearchCount })}
                </button>
              </div>
            )}

            {search.trim() && shouldShowSearchNoResults(
              titleSearchResults.length,
              visibleContentHits.length,
              hiddenSearchCount,
              contentBusy,
              contentSearchUnavailable || contentSearchPartial,
            ) && (
              <div role="status" aria-live="polite" className="px-3 py-6 text-center text-xs text-mute3">
                {search.trim().length >= 2
                  ? t('標題和對話內容都沒有找到「{query}」。', { query: search.trim() })
                  : t('標題沒有找到「{query}」；輸入至少 2 個字才會再搜對話內容。', { query: search.trim() })}
              </div>
            )}

            {!search.trim() && groups.length === 0 && (
              <div role="status" aria-live="polite" className="px-3 py-6 text-center text-xs text-mute3">
                <div>{t(index.conversations.length === 0 ? '尚未匯入對話，請按上方「匯入／同步對話」開始搜尋。' : '目前的進階篩選沒有符合的對話')}</div>
                {index.conversations.length > 0 && <button
                  className="mt-3 rounded border border-line2 px-3 py-1 hover:bg-elev"
                  onClick={() => {
                    setActiveDays(0); setShowOld(true); setShowSubagent(true)
                    setShowDup(true); setShowDispatch(true); setOnlyCJK(false); setShowTrash(false)
                  }}
                >
                  {t('重設所有進階篩選')}
                </button>}
              </div>
            )}
            {!search.trim() && groups.map(({ dir, line, convs }) => {
              const hub = hubProjects.get(line)
              // 專案分組預設收合：一台機器上動輒上百個專案，全展開要滾很久。
              // 但搜尋時要強制展開 —— 不然搜完只看到一列「▸ 📁 資料夾 (3)」，
              // 命中的對話全被關在收合的資料夾裡，看起來就是「搜尋壞了／找不到」。
              const open = search.trim() ? true : (openGroups[dir] ?? false)
              // 搜尋代表使用者已經明確縮小範圍，命中的項目全部自動顯示。
              // 40 筆上限只保留在一般瀏覽，避免「搜尋有 63 筆、畫面卻只列 40 筆」。
              const shown = search.trim() ? convs : (showAll[dir] ? convs : convs.slice(0, 40))
              const badge = hub ? PROJ_BADGE[hub.status] : null
              return (
                <div key={dir} className="border-b border-line">
                  {/* 外層是 div，不是 button。
                      原本折疊鈕是 <button>，裡面又塞一個 <span role="button">（▶ 派工）——
                      HTML 不准按鈕巢狀，而且那個 span 沒有 tabIndex 也沒有鍵盤處理，
                      用鍵盤操作的人永遠 Tab 不到「派工」。
                      改成兩顆並排的原生 <button>，Tab 與 Enter/Space 就自動正確。 */}
                  {/* 內距放在按鈕上，不是外層的 div。
                      放在 div 上的話那一列看起來有 36px 高，但真正可以按的區域
                      只有文字本身的 20px —— 上下各 8px 是死的。
                      WCAG 2.2 的目標尺寸下限是 24×24，用觸控板或手抖的人會一直按空。 */}
                  <div className="flex w-full items-center gap-2 px-3 hover:bg-elev">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden py-2 text-left"
                      onClick={() => setOpenGroups((s) => ({ ...s, [dir]: !open }))}
                      aria-expanded={open}
                      title={dir}
                    >
                      <span className="text-xs text-mute3">{open ? '▾' : '▸'}</span>
                      {/* 名稱要有下限，徽章要能縮。
                          原本名稱是這一列唯一會縮的元素、徽章全是 flex-none ——
                          於是「專案 + 狀態 + 待接力 + 數量」四個徽章一起出現時，
                          辨識這一列用的名稱反而最先消失。實測 1280×720、側欄 320px：
                          「📁 自動剪片」顯示寬度 0px，「📁 AI控制台」剩 34px，
                          畫面上就是一排「📁 …」。稽核者把它報成「很多對話標題長得一樣」。
                          優先順序應該反過來：徽章有 title 可以懸停看全文，名稱沒有替代品。 */}
                      <span className="min-w-24 flex-1 truncate text-sm font-medium" title={folderName(dir)}>📁 {folderName(dir)}</span>
                      {line !== 'other' && (
                        <span
                          className="min-w-0 max-w-24 shrink truncate rounded-full bg-elev px-2 py-0.5 text-xs text-mute2"
                          title={index.projectTitles[line] || line}
                        >
                          {index.projectTitles[line] || line}
                        </span>
                      )}
                      {badge && <span className={`min-w-0 shrink truncate rounded-full px-2 py-0.5 text-xs ${badge.cls}`} title={t(badge.label)}>{t(badge.label)}</span>}
                      {hub?.needs_handoff && <span className="min-w-0 shrink truncate rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300" title={t('待接力')}>{t('待接力')}</span>}
                      <span className="flex-none text-xs text-mute3">{convs.length}</span>
                    </button>
                    {apiOk && convs.some((c) => c.resume) && (
                      <button
                        className="flex-none rounded border border-line px-1.5 py-1 text-xs hover:bg-elev"
                        title={t('在 ChatGPT 對話接續此資料夾最新的對話')}
                        onClick={() => {
                          const target = convs.find((c) => c.resume)
                          if (target) openContinueWork(target)
                        }}
                      >
                        {t('▶ ChatGPT 對話續作')}
                      </button>
                    )}
                  </div>
                  {open && hub?.next_step && (
                    <div className="mx-3 mb-2 rounded-md bg-elev px-2 py-1.5 text-xs text-mute2">
                      {t('下一步：')}{hub.next_step}
                    </div>
                  )}
                  {open && shown.map((c) => (
                    // 外層用 div 不用 button：裡面還要放一個刪除按鈕，
                    // 按鈕不能巢狀在按鈕裡
                    <div
                      key={c.id}
                      className={`group flex w-full items-start gap-1 px-3 py-1.5 pl-7 hover:bg-elev ${selected?.id === c.id ? 'bg-elev' : ''}`}
                    >
                      <button
                        onClick={() => selectConversation(c.id)}
                        className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                      >
                        <span className="truncate text-sm">
                          {c.pinned && <span className="mr-1" title={t('來源應用已釘選')}>📌</span>}
                          {c.title}
                          {c.metadataConflict && (
                            <span
                              className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                              title={t('來源應用的多份 metadata 不一致，請回來源應用確認')}
                            >
                              {t('metadata 衝突')}
                            </span>
                          )}
                          {c.readOnly && <span className="ml-1 rounded bg-elev px-1 text-xs text-mute3">{t('唯讀匯入')}</span>}
                          {c.dup && <span className="ml-1 rounded bg-elev px-1 text-xs text-mute3">{t('副本')}→{c.dupOfTool}</span>}
                          {!!c.dupCount && <span className="ml-1 rounded bg-elev px-1 text-xs text-mute3">+{t('{n} 副本', { n: c.dupCount })}</span>}
                        </span>
                        <span className="flex items-center gap-2 text-xs text-mute3">
                          <span className={`inline-block h-1.5 w-1.5 rounded-full ${(liveTools ?? index.tools)[c.tool]?.rate_limited ? 'bg-red-500' : 'bg-emerald-500'}`} />
                          {c.toolLabel} · {relTime(c.mtime)} · {fmtSize(c.size)}
                          {c.msgCount > 0 && ` · ${t('{n} 則', { n: c.msgCount })}`}
                        </span>
                      </button>
                      {showTrash && (
                        <button
                          className="flex-none rounded px-1 text-[10px] text-emerald-600 hover:text-emerald-500"
                          title={t('放回主清單。規則之後改了也還是會留著')}
                          onClick={(e) => { e.stopPropagation(); setKept((k) => new Set(k).add(c.id)) }}
                        >
                          {t('留著')}
                        </button>
                      )}
                      {apiOk && canDeleteFromConsole(c) && (
                        <button
                          className="flex-none rounded px-1 text-xs text-mute3 opacity-0 hover:text-red-500 focus-visible:text-red-500 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
                          title={t('移到回收區')}
                          onClick={(e) => { e.stopPropagation(); void removeConv(c) }}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                  {open && !search.trim() && convs.length > 40 && !showAll[dir] && (
                    <button className="w-full px-3 py-1.5 text-left text-xs text-mute3 hover:text-ink3" onClick={() => setShowAll((s) => ({ ...s, [dir]: true }))}>
                      {t('顯示全部 {n} 筆…', { n: convs.length })}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </aside>
        )}

        {/* 收起來時留一條可以拉回去的把手。
            完全沒有把手的話，切到主控台再切回來會找不到清單去哪了。 */}
        {!sidebarOpen && (
          <button
            className="flex w-7 flex-none items-center justify-center border-r border-line text-mute3 hover:bg-elev hover:text-ink3"
            onClick={() => setSidebarOpen(true)}
            title={t('展開對話清單')}
            aria-label={t('展開對話清單')}
          >
            ›
          </button>
        )}

        {/* ── 主內容 ─────────────────────────── */}
        {/* relative 是給「⬇ 最新」浮動鈕定位用的。放在捲動容器裡面的話
            它會跟著內容一起捲走，等於沒有浮動。 */}
        <main className="relative flex min-w-0 flex-1 flex-col">
          {tabs}
          <Suspense fallback={<PaneLoader />}>
          {viewMode === 'connections' ? (
            <ConnectionCenter onOpen={openFeature} />
          ) : viewMode === 'setup' ? (
            <AISetup onStartChat={startSetupChat} initialPath={setupPath} />
          ) : viewMode === 'ask' ? (
            <AskAI session={askSession} onSessionChange={setAskSession} onSetup={() => { setSetupPath(isPreview() ? 'cloud' : undefined); setViewMode('setup') }} />
          ) : viewMode === 'console' ? (
            <Console
              focusRecord={focusRecord} draft={consoleDraft}
              onDraftChange={setConsoleDraft}
              onPrepareConversation={prepareChatGPTConversation}
              onSetup={() => { setSetupPath(isPreview() ? 'cloud' : undefined); setViewMode('setup') }}
            />
          ) : viewMode === 'devspace' ? (
            <DevSpaceConsole draft={devSpaceDraft} onDraftChange={setDevSpaceDraft} />
          ) : viewMode === 'opencode' ? (
            <OpenCodePanel draftWorkspace={devSpaceDraft.workspace} onOffice={() => openFeature('office')} />
          ) : viewMode === 'mindmap' ? (
            <WorkMindMapView onInspect={inspectRecord} onOffice={() => openFeature('office')} />
          ) : viewMode === 'office' ? (
            <Office {...officeNavigation}
              tools={liveTools ?? index.tools}
              projects={index.projects}
              conversations={index.conversations}
              onDispatch={openContinueWork}
              onPrepareConversation={prepareChatGPTConversation}
              busyId=""
            />
          ) : viewMode === 'rpg' ? (
            <Adventure tools={liveTools ?? index.tools} />
          ) : viewMode === 'skills' ? (
            <SkillCenter onOpenSetup={() => { setSetupOrigin(null); setViewMode('setup') }} />
          ) : syncOpen ? (
            <ConversationSync
              index={index}
              apiOk={apiOk}
              onComplete={(next) => { setIndex(normalize(next)); setError('') }}
              onClose={() => setSyncOpen(false)}
            />
          ) : !selected ? (
            <section aria-labelledby="beginner-home-title" className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-8">
              <div className="mx-auto max-w-3xl">
                <div className="mb-6"><SetupWelcome onStart={() => setViewMode('setup')} /></div>
                <p className="text-sm text-mute2">{t('AI 控制台')}</p>
                <h1 id="beginner-home-title" className="mt-1 text-2xl font-semibold text-ink">
                  {t('你現在想做什麼？')}
                </h1>
                <p className="mt-2 text-sm leading-6 text-mute2">
                  {t('不需要先懂模型、指令或資料夾，選一件事就能開始。')}
                </p>

                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <button
                    className="min-h-28 rounded-xl border border-line bg-panel p-4 text-left shadow-sm hover:border-line3 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => {
                      setSidebarOpen(true)
                      setSyncOpen(false)
                      setTimeout(() => searchRef.current?.focus(), 0)
                    }}
                  >
                    <span className="block text-lg font-medium text-ink">🔎 {t(BEGINNER_ACTIONS[0])}</span>
                    <span className="mt-2 block text-sm leading-5 text-mute2">{t('輸入記得的一句話；若還沒出現，再按左側「匯入／同步對話」。')}</span>
                  </button>
                  <button
                    className="min-h-28 rounded-xl border border-line bg-panel p-4 text-left shadow-sm hover:border-line3 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => setViewMode('ask')}
                  >
                    <span className="block text-lg font-medium text-ink">💬 {t(BEGINNER_ACTIONS[1])}</span>
                    <span className="mt-2 block text-sm leading-5 text-mute2">{t('直接問一個問題；AI 只會回答，不會執行工作。')}</span>
                  </button>
                  <button
                    className="min-h-28 rounded-xl border border-line bg-panel p-4 text-left shadow-sm hover:border-line3 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => setViewMode('devspace')}
                  >
                    <span className="block text-lg font-medium text-ink">💬 {t(BEGINNER_ACTIONS[2])}</span>
                    <span className="mt-2 block text-sm leading-5 text-mute2">{t('把結果與專案路徑寫清楚，再貼到 ChatGPT「對話」使用 DevSpace MCP 執行。')}</span>
                  </button>
                  <button
                    className="min-h-28 rounded-xl border border-line bg-panel p-4 text-left shadow-sm hover:border-line3 hover:bg-elev focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => setViewMode('skills')}
                  >
                    <span className="block text-lg font-medium text-ink">🧩 {t(BEGINNER_ACTIONS[3])}</span>
                    <span className="mt-2 block text-sm leading-5 text-mute2">{t('匯入、檢查並管理每個 AI 可用的技能。')}</span>
                  </button>
                </div>

                <details className="mt-6 rounded-lg border border-line px-4 py-3 text-sm text-mute2">
                  <summary className="cursor-pointer font-medium text-ink3">{t('進階資料與數量')}</summary>
                  <p className="mt-3">
                    {t('目前有 {n} 份正本對話、{tools} 個 AI 來源、{groups} 個專案資料夾。', {
                      n: index.stats.unique ?? index.stats.total,
                      tools: Object.keys(index.tools).length,
                      groups: groups.length,
                    })}
                  </p>
                  <p className="mt-1 text-xs text-mute3">{t('篩選、子代理與重複副本都放在左側的「進階篩選與整理」。')}</p>
                </details>
              </div>
            </section>
          ) : (
            <>
              <header className="flex-none border-b border-line px-5 py-3">
                <div className="mb-1 flex items-center gap-3">
                  <h2 className="min-w-0 flex-1 truncate text-base font-medium">{selected.title}</h2>
                  <span className="flex-none rounded-full bg-elev px-2 py-0.5 text-xs text-mute2">{selected.toolLabel}</span>
                  {selected.readOnly && <span className="text-xs text-mute2">{t('唯讀匯入')}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-mute3">
                  <span>{relTime(selected.mtime)}</span>
                  <button
                    className="rounded-md bg-ink px-3 py-1.5 text-sm font-medium text-invink hover:bg-ink2 disabled:opacity-40"
                    disabled={!canOpenContinueWork(selected)}
                    onClick={() => openContinueWork(selected)}
                  >
                    {t(originalAiActionLabel())}
                  </button>
                  {!apiOk && <span className="text-amber-600">{t('控制 API 離線時仍可先準備 ChatGPT 對話；近期背景可能無法載入。')}</span>}
                </div>
                <details className="mt-2 text-xs text-mute3">
                  <summary className="cursor-pointer hover:text-ink3">{t('進階資訊')}</summary>
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-elev p-2">
                    <span className="max-w-full break-all" title={selected.path}>{selected.path}</span>
                    {selected.resume && <span className="text-mute3">{t('舊版原工具 resume 指令僅供紀錄；控制台不再用它啟動或續作。')}</span>}
                    <button className="rounded border border-line px-2 py-1 hover:bg-panel" onClick={() => copy(selected.path, 'path')}>
                      {copied === 'path' ? t('已複製 ✓') : t('複製檔案路徑')}
                    </button>
                  </div>
                </details>
              </header>

              <div
                ref={msgBoxRef}
                className="relative min-h-0 flex-1 overflow-y-auto px-5 py-4"
                onScroll={onMsgScroll}
              >
                {!selected.hasMessages ? (
                  <section aria-labelledby="large-conversation-title" className="mx-auto max-w-xl rounded-xl border border-line bg-elev p-5">
                    <h3 id="large-conversation-title" className="font-medium text-ink">{t('這份大型對話仍可建立 ChatGPT 續作')}</h3>
                    <p className="mt-2 text-sm leading-6 text-mute2">
                      {t('對話檔較大（{size}），控制台沒有複製訊息內容。可按上方「在 ChatGPT 對話續作」準備專案與新工作，但不會自動帶入舊訊息。', { size: fmtSize(selected.size) })}
                    </p>
                  </section>
                ) : detailLoading ? (
                  <p role="status" aria-live="polite" className="text-mute3">{t('載入訊息中…')}</p>
                ) : detail ? (
                  <div className="mx-auto flex max-w-3xl flex-col gap-3">
                    {/* 顯示的是對話尾端時，往上捲到頂就是一面沉默的牆：
                        最上面那則不是真正的開頭，卻沒有任何說明，
                        使用者分不清「上面本來就沒有」還是「壞了沒載出來」。
                        把底部同一句說明（同一個 t() 字串）也放到頂端。
                        只在 'latest' 時放 —— 只有這時上面確實還有沒載入的舊訊息；
                        降級顯示索引前段（fallback）時，頂端就是真正的開頭，
                        這句「已顯示真正最新的…」反而是假的。
                        不加 role="status"：底部同一句已有，讀屏器不必播兩遍。 */}
                    {detailTailState === 'latest' && (
                      <p className="text-center text-xs text-mute3">
                        {t('已顯示真正最新的 {n} 則訊息；更早內容仍可回原工具查看。', { n: detail.messages.length })}
                      </p>
                    )}
                    {detail.messages.map((m, i) => {
                      const clean = displayMessageText(m.text)
                      // 整則都是注入區塊時收合成一行小字而不是消失：
                      // 訊息數對不上，使用者會以為自己漏看了內容。
                      if (!clean) {
                        return (
                          <div key={i} className="px-4 py-1 text-center text-xs text-mute3">
                            {t('（系統提示，已略過）')}
                          </div>
                        )
                      }
                      return (
                        <div key={i} className={`rounded-lg px-4 py-3 text-sm leading-6 ${m.role === 'user' ? 'ml-12 bg-elev' : 'mr-12 border border-line'}`}>
                          <div className="mb-1 text-xs text-mute3">{m.role === 'user' ? t('你') : selected.toolLabel}{m.ts ? ` · ${new Date(m.ts).toLocaleString('zh-TW')}` : ''}</div>
                          <div className="whitespace-pre-wrap break-words">{clean}</div>
                        </div>
                      )
                    })}
                    {detailTailState === 'latest' ? (
                      <p role="status" className="text-center text-xs text-mute3">
                        {t('已顯示真正最新的 {n} 則訊息；更早內容仍可回原工具查看。', { n: detail.messages.length })}
                      </p>
                    ) : detailTailState === 'fallback' ? (
                      <p role="alert" className="text-center text-xs text-amber-600 dark:text-amber-400">
                        {t('最新訊息載入失敗：{err}。目前顯示索引匯出的前段；仍可準備 ChatGPT 續作，但不會自動帶入真正尾端。', { err: detailTailError })}
                      </p>
                    ) : detail.truncated ? (
                      <p className="text-center text-xs text-mute3">
                        {t('（訊息過多，目前顯示索引匯出的前段）')}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-mute3">{t('找不到匯出的訊息檔。')}</p>
                )}

              </div>

              {/* 只在使用者往上捲離開底部時才出現。永遠掛著的話，
                  它會一直蓋住最後一則訊息的右下角。 */}
              {awayFromEnd && (
                <button
                  className="absolute bottom-24 right-6 z-10 rounded-full border border-line2 bg-white px-3 py-1.5 text-xs shadow-lg hover:bg-elev"
                  onClick={() => scrollMsgsToEnd('smooth')}
                >
                  {t('⬇ 最新')}
                </button>
              )}

              {/* 續聊區釘在捲動容器外面。放在裡面的話，對話一長就得
                  捲到最底才碰得到輸入框 —— 而「想接續聊」正是打開一份
                  對話最常見的目的，不該是最難到達的動作。 */}
              <div className="flex-none border-t border-line bg-app">
                {/* ── 地端續聊 ── */}
                {apiOk && (
                  <div className="mx-auto w-full max-w-3xl px-5 pb-4 pt-3">
                    {isPreview() ? (
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        <button type="button" className="rounded-md border border-line2 px-3 py-2 hover:bg-elev" onClick={() => setViewMode('ask')}>
                          {lang === 'en' ? 'Open Ask AI' : '前往問 AI'}
                        </button>
                        <p className="text-xs text-mute2">{lang === 'en' ? 'This conversation stays here. No messages will be copied.' : '這份對話留在原處，不會自動帶到問答服務。'}</p>
                      </div>
                    ) : <>
                    <div className="mb-2 flex items-center gap-2">
                      <span className="text-sm font-medium">{t('💬 用地端模型接續')}</span>
                      <select
                        className="rounded-md border border-line2 bg-panel px-2 py-1 text-xs text-ink2 [&>option]:bg-panel [&>option]:text-ink2"
                        disabled={localSetupLoading || !readyModels.length}
                        value={localSetupLoading || !readyModels.length ? '' : chatModel}
                        onChange={(e) => setChatModel(e.target.value)}
                      >
                        {localSetupLoading || !readyModels.length
                          ? <option value="" disabled>{localSetupLoading ? t('正在檢查地端模型…') : t('尚未安裝地端模型')}</option>
                          : <option value="auto">{t('🤖 自動（依狀態路由）')}</option>}
                        {readyModels.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                      {chatMsgs.length === 0 && detail?.messages?.length ? (
                        <button className="rounded-md border border-line px-2 py-1 text-xs hover:bg-elev" onClick={seedChat}>
                          {t('載入近期訊息當上下文')}
                        </button>
                      ) : chatMsgs.length > 0 && (
                        <span className="text-xs text-mute3">{t('上下文 {n} 則', { n: chatContext(chatMsgs).length })}</span>
                      )}
                      {chatMsgs.length > 0 && (
                        <button className="rounded px-2 py-1 text-xs text-mute3 hover:text-ink3" onClick={clearChat}>
                          {t('清空')}
                        </button>
                      )}
                    </div>
                    {/* 還沒準備好就把話講在前面：為什麼不能送、下一步去哪、以及
                        「你打的字會留著」—— 按下去才發現不能送、問題又不見了，
                        是原本最傷人的那個壞法。 */}
                    {chatBlocked && (
                      <div role="status" aria-live="polite" className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        <span>{t(askBlockMessage(chatBlocked))}</span>
                        <span>{t('你打的字會留著，設定好再送出就行。')}</span>
                        <button
                          type="button"
                          className="rounded border border-amber-400 px-2 py-0.5 hover:bg-amber-100 dark:hover:bg-amber-900"
                          onClick={openSetupFromChat}
                        >
                          {t('去設定地端 AI')}
                        </button>
                        <button
                          type="button"
                          className="rounded border border-line px-2 py-0.5 hover:bg-elev disabled:opacity-40"
                          disabled={localSetupLoading}
                          onClick={() => void refreshLocalSetup()}
                        >
                          {localSetupLoading ? t('檢查中…') : t('重新檢查')}
                        </button>
                      </div>
                    )}
                    {chatError && <div role="alert" className="mb-2 text-xs text-amber-600 dark:text-amber-400">{chatError.text}</div>}
                    {routeInfo && <div role="status" aria-live="polite" className="mb-2 text-xs text-amber-600 dark:text-amber-400">{routeInfo}</div>}
                    {chatMsgs.length > 0 && (
                      <div
                        role="log"
                        aria-live="polite"
                        aria-relevant="additions text"
                        aria-busy={chatBusy}
                        aria-label={t('地端續聊訊息')}
                        className="mb-2 flex max-h-64 flex-col gap-2 overflow-y-auto rounded-md bg-elev p-3"
                      >
                        {chatMsgs.map((m, i) => {
                          const clean = displayMessageText(m.text)
                          if (!clean) {
                            return (
                              <div key={i} className="px-3 py-1 text-center text-xs text-mute3">
                                {t('（系統提示，已略過）')}
                              </div>
                            )
                          }
                          return (
                            <div key={i} className={`rounded-lg px-3 py-2 text-sm ${m.role === 'user' ? 'ml-10 bg-white' : 'mr-10 border border-line bg-white'}`}>
                              {/* 帶入的舊訊息（有 who）顯示原來說話的工具與原時間戳；
                                  只有地端真的回覆的那幾則才標目前模型 ——
                                  全部標成目前模型，舊的雲端長文看起來就像地端模型說的 */}
                              <div className="mb-0.5 text-xs text-mute3">
                                {m.role === 'user' ? t('你') : (m.who || (chatModel === 'auto' ? (routedModel || t('自動')) : chatModel))}
                                {m.ts ? ` · ${new Date(m.ts).toLocaleString('zh-TW')}` : ''}
                              </div>
                              <div className="whitespace-pre-wrap break-words">{clean}</div>
                              {m.reasoning && (
                                <details className="mt-2 text-xs">
                                  <summary className="cursor-pointer text-mute3">{t('看它的推理過程')}</summary>
                                  <div className="mt-1 whitespace-pre-wrap break-words text-mute2">{m.reasoning}</div>
                                </details>
                              )}
                              {m.retryModel && i === chatMsgs.length - 1 && (
                                <button type="button" className="mt-2 rounded border border-line2 px-2.5 py-1 text-xs disabled:opacity-40" disabled={chatBusy || !!chatBlocked} onClick={() => retryChat(i)}>
                                  {t('換個模型再問一次')}
                                </button>
                              )}
                            </div>
                          )
                        })}
                        {chatBusy && (
                          <div className="flex items-center gap-2 text-xs text-mute3">
                            {/* role=log 會在這一列加入時宣告一次；每秒變動的視覺計時
                                對讀屏器隱藏，避免整段推論期間每秒重複播報。 */}
                            <span className="sr-only">{t('地端模型開始處理這次訊息')}</span>
                            <span aria-hidden="true">{t('地端模型思考中… {n} 秒', { n: chatSecs })}</span>
                            {/* 15 秒之前不出現：正常的短回覆本來就會在那之內回來，
                                太早給取消鈕反而像在暗示「它大概壞了」。 */}
                            {chatSecs >= 15 && (
                              <button
                                className="rounded border border-line2 px-1.5 py-0.5 hover:bg-elev"
                                onClick={() => chatAbort.current?.abort()}
                              >
                                {t('不等了')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {/* 沒有能帶入的內容時，在輸入框上方再講一次同一件事實：
                        只改 placeholder，使用者的眼睛不一定停在輸入框裡 */}
                    {noContextToImport && (
                      <p className="mb-2 text-xs text-mute3">
                        {t('這份對話沒有可帶入的內容，地端模型看不到它')}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <textarea
                        className="min-h-10 flex-1 rounded-md border border-line bg-transparent px-3 py-2 text-sm outline-none focus:border-line3"
                        placeholder={chatMsgs.length
                          ? t('繼續這段對話…')
                          : noContextToImport
                            ? t('這份對話沒有可帶入的內容，地端模型看不到它')
                            : t('直接輸入會自動帶入近期訊息當上下文')}
                        value={chatInput}
                        onChange={(e) => { chatEditSeq.current += 1; setChatInput(e.target.value) }}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat() } }}
                      />
                      <button
                        className="self-end rounded-md bg-ink px-4 py-2 text-sm text-invink hover:bg-ink2 disabled:opacity-40"
                        disabled={chatBusy || !!chatBlocked}
                        title={chatBlocked ? t(askBlockMessage(chatBlocked)) : undefined}
                        onClick={sendChat}
                      >
                        {chatBusy ? '…' : t('送出')}
                      </button>
                    </div>
                    </>}
                    {/* 問問題與交工作是兩個不同意圖。QuickDispatch 有自己的工作草稿，
                        不會把上面還沒送出的問題當成可執行工單。 */}
                    {!selected?.readOnly && <QuickDispatch
                      key={selected?.id ?? 'none'}
                      conv={selected ? { title: selected.title, projectDir: selected.projectDir } : null}
                      recent={(detail?.messages || []).slice(-6).map((m) => ({
                        role: m.role === 'assistant' ? 'assistant' : 'user',
                        text: m.text,
                      }))}
                      onToast={showToast}
                      onPrepareConversation={prepareChatGPTConversation}
                      draft={quickDrafts[selected?.id ?? ''] ?? ''}
                      onDraftChange={(v) => setQuickDrafts((m) => ({ ...m, [selected?.id ?? '']: v }))}
                    />}
                  </div>
                )}
              </div>
            </>
          )}
          </Suspense>
        </main>
      </div>

      {/* ── 底部額度狀態列 ─────────────────────── */}
      {toast && (
        <div role="status" aria-live="polite" aria-atomic="true" className="fixed bottom-10 left-1/2 z-10 -translate-x-1/2 rounded-lg bg-ink px-4 py-2 text-sm text-invink shadow-lg">
          {toast}
        </div>
      )}
      {continueTarget && viewMode !== 'connections' && !isConversationWorkbench(viewMode) && (
        <Suspense fallback={<PaneLoader />}><ContinueWorkDialog
          key={continueTarget.id}
          open
          conversation={continueTarget}
          onClose={closeContinueWork}
          onToast={showToast}
          onPrepareConversation={prepareChatGPTConversation}
          apiOk={apiOk}
          draft={quickDrafts[continueTarget.id] ?? ''}
          onDraftChange={(v) => setQuickDrafts((m) => ({ ...m, [continueTarget.id]: v }))}
          detailMessages={detail && selectedId === continueTarget.id ? detail.messages : null}
          detailLoading={detailLoading && selectedId === continueTarget.id}
          detailForId={selectedId}
          detailTailError={selectedId === continueTarget.id ? detailTailError : ''}
        /></Suspense>
      )}
      {viewMode !== 'mindmap' && viewMode !== 'connections' && <footer className="flex flex-none items-center gap-4 overflow-x-auto border-t border-line px-4 py-1.5 text-xs">
        {Object.entries(liveTools ?? index.tools).map(([key, tool]) => (
          <span key={key} className="flex flex-none items-center gap-1.5" title={tool.evidence || tool.role}>
            <span className={`inline-block h-2 w-2 rounded-full ${STATUS_DOT[tool.status] || STATUS_DOT.unknown}`} />
            <span className="text-ink3">{tool.label}</span>
            <span className="text-mute3">{t(STATUS_LABEL[tool.status] || tool.status)}</span>
          </span>
        ))}
        {/* 這行是純說明，窄視窗第一個該讓位的就是它。
            原本是 flex-none，900px 寬時右邊被切掉 88px，而父層是
            overflow-x-auto —— 要橫捲一條狀態列才看得到，等於看不到。
            改成可縮可截斷，並在真的太窄時整行藏起來。 */}
        <span className="ml-auto hidden min-w-0 truncate text-mute3 sm:inline"
              title={t('ai-hub 每 15 分鐘自動掃描')}>
          {liveTools ? t('即時狀態 · ') : ''}{t('ai-hub 每 15 分鐘自動掃描')}
        </span>
      </footer>}
    </div>
  )
}
