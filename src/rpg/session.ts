// 掛機心跳：戰鬥在你切去別的分頁時繼續打
//
// 為什麼要有這個模組：
//   心跳原本是 Adventure 元件裡的一個 useEffect，清理函式是 clearTimeout。
//   而分頁是條件渲染（`viewMode === 'rpg' ? <Adventure/> : ...`），
//   切去派工或看對話就整個 unmount → 計時器被清掉 → 自動戰鬥停住。
//   但說明檔寫的是「你切去派工、看對話的時候它照打，切回來隨時接手」。
//
//   把心跳搬到模組層級就不會被 unmount 影響 —— 模組只載入一次，
//   它的計時器跟 React 的生命週期無關。
//
// 為什麼不是「把分頁改成 CSS 隱藏」：
//   那樣辦公室的 canvas 與像素引擎也得一直活著算圖，代價比這裡大得多，
//   而且關掉 app 一樣全丟。存檔 + 模組層心跳連重開都接得回來。
//
// 這個模組刻意不碰 React：它讀寫存檔、跑戰鬥邏輯、通知訂閱者。
// 畫面要不要在場，它不在乎。
import { collect, needsCollection, stepBattle, stepTurn } from './engine'
import type { Battle } from './engine'
import {
  loadArena, loadBattle, loadHero, loadRestartIntent,
  saveArena, saveBattle, saveTurn, saveStatus, saveRestartIntent,
} from './save'
import { t } from '@/i18n'
import { keepWhilePlaying } from './ownership'
import type { Hero } from './types'

/** 自動模式一拍推進一整個回合；手動模式的結算間隔在元件那側控制 */
export const TICK_MS = 1200

/** 畫面內外共用同一個 3 秒截止點；離場心跳依 TICK_MS 檢查。 */
const RESTART_DELAY_MS = 3_000
const RESTART_BEATS = Math.ceil(RESTART_DELAY_MS / TICK_MS)

type Listener = () => void

const listeners = new Set<Listener>()
let timer = 0
let running = false

/** 掛機開關。關掉時心跳照跳但不推進戰鬥 —— 元件在場時由它接手節奏 */
let autoOn = true
/** 元件在不在場。在場的話讓元件跑自己的節奏（手動下令要即時），這裡只負責離場後的推進 */
let mounted = false

/** 離場期間累積的事件，等畫面回來一次補報 */
const pending: string[] = []

/**
 * 「怎麼組下一場」由元件提供，因為它算得出這裡算不出的東西。
 *
 * 夥伴的戰力有一段加成來自本機 AI 工具的即時狀態（閒置 +15%、限流 -15%），
 * 那份狀態是 Adventure 的 props，只有元件拿得到。所以這裡不自己組隊，
 * 改成讓元件在掛上時登記一個「給我 Hero，還你一場新戰鬥」的函式。
 *
 * 存在模組層級是刻意的：元件 unmount 之後這個函式還在，
 * 掛機才接得下去 —— 那正是它唯一有用的時候。
 */
type Restart = (h: Hero) => Battle | null
let restartFn: Restart | null = null

/** 還要等幾拍才開下一場。0 = 沒有待開的場次 */
let waitBeats = 0

function notify() {
  for (const fn of listeners) fn()
}

function beatsUntil(dueAt: number): number {
  return Math.max(0, Math.ceil((dueAt - Date.now()) / TICK_MS))
}

/**
 * 這一場結束了：記下場地，持久化下一場的截止時間。
 *
 * 重複呼叫不會重數三秒。Adventure 與離場心跳可能在生命週期交界都看到
 * 同一個結算；沿用第一筆意圖才能避免切分頁把倒數延長，亦避免開兩場。
 */
export function armRestart(b: Battle): void {
  if (b.expedition) { cancelRestart(); return }
  saveArena({ kind: b.kind, placeId: b.placeId })
  if (!autoOn) return
  const existing = loadRestartIntent()
  if (existing) {
    if (waitBeats <= 0) waitBeats = beatsUntil(existing.dueAt)
    return
  }
  const intent = { dueAt: Date.now() + RESTART_DELAY_MS }
  saveRestartIntent(intent)
  waitBeats = RESTART_BEATS
}

/** 畫面上的倒數與重新載入都從同一筆持久化意圖取得剩餘秒數。 */
export function restartRemainingSeconds(): number | null {
  const intent = loadRestartIntent()
  return intent ? Math.max(0, Math.ceil((intent.dueAt - Date.now()) / 1_000)) : null
}

/**
 * 領取待開場次並建立戰鬥。先清意圖再發布戰鬥，讓畫面計時器與離場心跳
 * 即使同時抵達截止點，也只有第一個呼叫能成功。
 */
export function restartPending(): Battle | null {
  if (!autoOn || !loadRestartIntent() || loadBattle()) return null
  const a = loadArena()
  if (!a || !restartFn) return null
  const nb = restartFn(loadHero())
  if (!nb) return null
  saveRestartIntent(null)
  waitBeats = 0
  saveBattle(nb)
  if (!mounted) remember(t('⚔️ 自動開了下一場'))
  notify()
  return nb
}

/**
 * 倒數到了就開下一場。
 *
 * 為什麼這件事非得在這裡做不可：
 *   元件裡也有一份 3 秒倒數，但它是 useEffect + setInterval，
 *   切去別的分頁就整個被清掉 —— 而「切去別的分頁」正是掛機的定義。
 *   只做元件那份的話，人在畫面前才會自動續戰，離開就停在結算畫面，
 *   等於掛機功能只在你盯著它看的時候有效。
 */
function maybeRestart() {
  const intent = loadRestartIntent()
  if (!intent) { waitBeats = 0; return }
  if (Date.now() >= intent.dueAt) waitBeats = 0
  else if (waitBeats <= 0) waitBeats = beatsUntil(intent.dueAt)
  if (waitBeats > 0 && --waitBeats > 0) return
  restartPending()
}

/**
 * 一拍。只在「沒有畫面在場 + 自動模式 + 有仗在打」時推進。
 *
 * 元件在場時不推進的理由：Adventure 有自己的心跳處理手動下令與結算節奏，
 * 兩邊同時推同一場會出現一回合被跑兩次。離場才交給這裡。
 */
function remember(message: string) {
  pending.push(message)
  if (pending.length > 5) pending.shift()
}

function beat() {
  running = false
  try {
    advance()
  } finally {
    keepWhilePlaying(running)
  }
}

function advance() {
  if (mounted || !autoOn || saveStatus() !== 'ready') return

  const b = loadBattle()
  // 沒有仗在打 —— 可能是剛打完（saveBattle 在 over 時是刪檔），
  // 也可能本來就沒開。有排定的下一場就繼續倒數，沒有就真的閒著。
  if (!b) {
    maybeRestart()
    if (loadBattle() || loadRestartIntent()) startSession()
    return
  }
  if (b.over || b.expedition?.camp) return
  const h: Hero = loadHero()
  if (h.play?.paused || h.play?.auto === false || saveStatus() !== 'ready') return
  const hp = h.potions.hp, mp = h.potions.mp
  stepBattle(b, h)
  const payout = needsCollection(b)
  if (payout) {
    const gained = collect(h, b)
    // 順序＝優先級，理由同 Adventure.tsx：彩蛋一輩子一次，
    // 背包清理是不可逆的動作，升級則會一直發生。
    const names = (arr: string[]) => arr.map(name => t(name)).join(' · ')
    if (gained.secretAllies.length) remember(t('✦ 有人加入了：{name}', { name: names(gained.secretAllies) }))
    else if (gained.secrets.length) remember(t('🔮 解鎖隱藏技能：{name}', { name: names(gained.secrets) }))
    else if (gained.trimmed.count) remember(t('背包滿了，自動賣掉 {n} 件雜物換 {g} 金', { n: gained.trimmed.count, g: gained.trimmed.gold }))
    else if (gained.levels > 0) remember(t('升到 Lv.{lv}！獲得技能點與屬性點', { lv: h.level }))
    else if (gained.allyUps.length) remember(t('{who} 升級了', { who: names(gained.allyUps) }))
  }
  const wrote = payout || hp !== h.potions.hp || mp !== h.potions.mp ? saveTurn(h, b) : saveBattle(b)
  if (!wrote) return
  // 這一拍剛好把它打完了。armRestart 要在 saveBattle 之後 ——
  // saveBattle 會把結束的戰鬥從 localStorage 刪掉，
  // 所以場地要趁 b 還在手上的時候記起來，晚一拍就沒得問了。
  if (b.over) armRestart(b)
  if (!b.expedition?.camp && !(b.over && b.expedition)) startSession(h.play?.speed)
  notify()
}

/** 啟動心跳。重複呼叫是安全的（模組只該有一顆計時器） */
export function startSession(speed: 1 | 2 = 1): void {
  if (running || mounted || !autoOn) return
  running = true
  keepWhilePlaying(true)
  timer = window.setTimeout(beat, loadRestartIntent() ? TICK_MS : TICK_MS / speed)
}

export function stopSession(): void {
  running = false
  keepWhilePlaying(false)
  window.clearTimeout(timer)
}

/** 畫面掛上／卸下。卸下之後這裡才會接手推進 */
export function setMounted(v: boolean): void {
  mounted = v
  // 回來時不能清掉待開意圖：結束的戰鬥已從 saveBattle 刪除，清掉後畫面
  // 與心跳都沒有東西可接。畫面計時器會領取同一筆意圖，領取動作本身防重。
  if (waitBeats <= 0) {
    const intent = loadRestartIntent()
    if (intent) waitBeats = beatsUntil(intent.dueAt)
  }
  if (v || !autoOn || saveStatus() !== 'ready') return stopSession()
  const active = loadBattle()
  if (active && !active.expedition?.camp || !active && loadRestartIntent()) startSession()
  else stopSession()
}

export function setAuto(v: boolean): void {
  autoOn = v
  // 手動模式不應在重新載入後又被預設自動模式復活。待開意圖與它綁定的
  // 場地一起清掉；若玩家再切回自動，Adventure 會從仍在畫面上的結算戰鬥重排。
  if (!v) {
    stopSession()
    if (saveStatus() !== 'ready') return
    waitBeats = 0
    saveRestartIntent(null)
    saveArena(null)
  }
}

/**
 * 登記「怎麼組下一場」。元件掛著的每一次 render 都會重登記，
 * 這樣裡面抓到的工具狀態才是最新的；卸載後就停在最後一次的值。
 */
export function setRestart(fn: Restart | null): void {
  restartFn = fn
}

/** 玩家按了取消／返回：這一場就到此為止，不要再自動開下去 */
export function cancelRestart(): void {
  waitBeats = 0
  saveRestartIntent(null)
  saveArena(null)
}

/** 給測試用：現在還要等幾拍才開下一場 */
export function _waitBeats(): number {
  return waitBeats
}

/** 把離場期間累積的事件取走（取完就清，避免回來時洗版） */
export function drainPending(): string[] {
  if (!pending.length) return []
  const out = pending.slice(-5)     // 掛了一整晚也只報最近幾件
  pending.length = 0
  return out
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 給測試用：把模組狀態歸零 */
export function _reset(): void {
  stopSession()
  listeners.clear()
  pending.length = 0
  mounted = false
  autoOn = true
  restartFn = null
  waitBeats = 0
}

/** 給測試用：不靠計時器手動跑一拍 */
export function _beatOnce(): void {
  const wasRunning = running
  running = true
  const realTimeout = window.setTimeout
  // beat() 第一件事就是排下一拍，測試不需要那個
  ;(window as unknown as { setTimeout: typeof setTimeout }).setTimeout = (() => 0) as unknown as typeof setTimeout
  try { beat() } finally {
    ;(window as unknown as { setTimeout: typeof setTimeout }).setTimeout = realTimeout
    running = wasRunning
  }
}

export { stepTurn }
