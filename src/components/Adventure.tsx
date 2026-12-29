// 星火遠征、野外掛機與副本共用角色、戰鬥引擎及存檔。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { MemberPortrait, TrailMap, type MapCursor } from './TrailMap'
import TrailBattle from './TrailBattle'
import AdventureSave from './AdventureSave'
import type { Backup } from '@/rpg/backup'
import { canExplore, type CampChoice, type TrailTier } from '@/rpg/expedition'
import { ownership, retryOwnership, subscribeOwner } from '@/rpg/ownership'
import { trainingPlan } from '@/rpg/training'
import { CALLINGS, claimQuest, guildOf, questState, type Tactic } from '@/rpg/guild'
import { TRAILS } from '@/rpg/expedition'
import { compareGear, forSlot } from '@/rpg/compareGear'
import { equipmentArt, playerArt, townArt, unitArt, type IconName } from '@/rpg/artwork'
import { Emblem, Illustration } from './Illustration'
import { Journal, Profession } from './Guild'
import SkillBook from './SkillBook'
import './adventure.css'
import './guild.css'
import { getLang, itemLabel, t, useLang } from '@/i18n'
import { useReadable } from '@/theme'
import { DUNGEONS, RARITY_ORDER, SKILL_BY_ID, ZONES } from '@/rpg/data'
import {
  activeLoadout, attrLeft, autoEquipBest, collect, computeStats, isUpgrade,
  itemById, itemScore, junkOf, leaveCamp, linePoints, needsCollection, skillLeft, startBattle, startExpedition, stepBattle,
  xpForLevel, type Battle,
} from '@/rpg/engine'
import { SHOP, type BuyResult, type ShopEntry } from '@/rpg/shop'
import {
  ALLY_BY_ID, SECRET_ALLIES, hasSecretAlly, recruitById, recruitCombatant, recruitXpForLevel,
} from '@/rpg/allies'
import { ALLY_PULL_GOLD, GEAR_PULL_GOLD, TEN, floorAt, pullAlly, pullGear, tenCost } from '@/rpg/gacha'
import { HITSTOP, shake } from '@/rpg/battleFx'
import {
  CANNOT_ENHANCE_MSG, ENHANCE_FX_MS, MAX_PLUS, canEnhance, effAtk, effDef,
  drawEnhAlarm, drawEnhPop, drawEnhShards, drawEnhSparks,
  enhance, enhanceCost, odds, type EnhanceOutcome,
} from '@/rpg/enhance'
import { SECRETS } from '@/rpg/secrets'
import { loadArena, loadBattle, loadHero, replaceSave, resetHero, saveArena, saveBattle, saveHero, saveTurn, saveStatus, subscribeSave } from '@/rpg/save'
import {
  armRestart, cancelRestart, drainPending, restartPending, restartRemainingSeconds,
  setAuto as setSessionAuto, setMounted, setRestart, TICK_MS,
} from '@/rpg/session'
import { commitOrder, commitSignature, mainLineOf, guard, setFocus, stepTurn, drinkPotion, petXpForLevel } from '@/rpg/engine'
import {
  AFFIX_NAME, AFFIX_PCT, ALLY_CAT_NAME, ALLY_ROLE_COLOR, ALLY_ROLE_NAME,
  ATTRS, ATTR_NAME, LINES, LINE_NAME, RARITY_COLOR,
  PARTY_CAP_MAX, PARTY_CAP_MIN,
  RARITY_NAME, SLOTS, SLOT_NAME, partyCapOf, type Combatant, type Hero, type Item,
  type Line, type Rarity, type Slot,
} from '@/rpg/types'
import type { ToolStatus } from '@/types/data'

const ACTION_MS = 360       // 回合制：每個人出手之間的間隔，留時間播動畫

const LINE_COLOR: Record<Line, string> = {
  melee: '#f87171', ranged: '#4ade80', magic: '#60a5fa', faith: '#fbbf24',
}
function Bar({ v, max, color, h = 6 }: { v: number; max: number; color: string; h?: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0
  return (
    <div className="w-full overflow-hidden rounded-sm bg-app" style={{ height: h }}>
      <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width .25s' }} />
    </div>
  )
}

/**
 * 依部位與技能線挑一張道具圖示。
 * 名稱是隨機組出來的（「秘銀長弓」），所以先看武器名詞，
 * 對不上就退回該部位的通用圖示。
 */
const NOUN_ICON: [string, string][] = [
  ['短劍', 'sword'], ['巨劍', 'sword'], ['闊斧', 'axe'], ['長槍', 'spear'], ['戰鎚', 'hammer'],
  ['短弓', 'bow'], ['長弓', 'bow'], ['十字弓', 'crossbow'], ['飛刀', 'dagger'], ['獵槍', 'crossbow'],
  ['木杖', 'staff'], ['法杖', 'staff'], ['權杖', 'staff'], ['魔導書', 'tome'], ['水晶球', 'orb'],
  ['聖徽', 'holy'], ['祈禱書', 'tome'], ['聖錘', 'hammer'], ['聖印', 'holy'], ['神諭杖', 'staff'],
  ['長袍', 'robe'], ['皮甲', 'armor'], ['鎖子甲', 'armor'], ['胸甲', 'armor'],
  ['皮帽', 'helm'], ['鐵盔', 'helm'], ['兜帽', 'helm'], ['冠冕', 'helm'],
  ['圓盾', 'shield'], ['塔盾', 'shield'], ['副刃', 'sword'], ['護符', 'ring'],
  ['皮靴', 'boots'], ['戰靴', 'boots'], ['軟鞋', 'boots'], ['脛甲', 'boots'],
  ['皮手套', 'gloves'], ['護腕', 'gloves'], ['指套', 'gloves'], ['重手甲', 'gloves'],
  ['素戒', 'ring'], ['寶石戒', 'ring'], ['徽章', 'ring'],
]
const SLOT_ICON: Record<Slot, string> = {
  main: 'sword', off: 'shield', head: 'helm', body: 'armor',
  hands: 'gloves', feet: 'boots', ring1: 'ring', ring2: 'ring',
}
function iconFor(it: Item): string {
  const hit = NOUN_ICON.find(([n]) => it.name.includes(n))
  return hit ? hit[1] : SLOT_ICON[it.slot]
}

function ItemIcon({ it, size = 38 }: { it: Item; size?: number }) {
  return <Illustration className="gear-icon" sprite={equipmentArt(iconFor(it))}
    style={{ width:size, height:size, borderColor: RARITY_COLOR[it.rarity] }} />
}

function ComparePanel({ hero, it }: { hero: Hero; it: Item }) {
  const en = useLang() === 'en'
  const { current, before, after, removing } = compareGear(hero, it)
  const fields = [
    ['atk', t('攻擊')], ['def', t('防禦')], ['hpMax', t('生命')], ['mpMax', t('魔力')],
    ['crit', t('暴擊')], ['haste', t('急速')], ['leech', en ? 'Life steal' : '吸血'],
  ] as const
  return <div className="gear-comparison">
    <span>{removing ? (en ? 'After removing' : '卸下後') : (en ? 'Replace' : '替換')} · {current ? itemLabel(current.name) : t('（空）')}</span>
    <div>{fields.map(([key,label])=>{
      const pct = key === 'crit' || key === 'haste' || key === 'leech'
      const change = after[key] - before[key]
      const display = (n: number) => pct ? (n*100).toFixed(1)+'%' : n.toString()
      return <div key={key} data-delta={change === 0 ? 'same' : change>0 ? 'up' : 'down'}>
        <small>{label}</small><b>{display(before[key])} → {display(after[key])}</b>
      </div>
    })}</div>
  </div>
}

function ItemLine({ it, dim }: { it: Item; dim?: boolean }) {
  const tone = useReadable()
  return (
    <div className={dim ? 'opacity-60' : ''}>
      <span style={{ color: tone(RARITY_COLOR[it.rarity]) }}>
        {it.unique && <span className="mr-0.5 text-amber-700 dark:text-amber-300">★</span>}
        {itemLabel(it.name)}
        {!!it.plus && <span className="ml-0.5 text-amber-700 dark:text-amber-300">+{it.plus}</span>}
      </span>
      <span className="ml-1 text-mute2">
        {/* 顯示**實際生效**的數值（已含強化）。
            寫 it.atk 的話，+10 的劍跟 +0 的看起來一模一樣 ——
            玩家強化完回來看，會以為強化沒有用。 */}
        ({t(RARITY_NAME[it.rarity])} · iLv{it.ilvl}
        {it.atk ? ` · ${t('攻')}${effAtk(it)}` : ''}{it.def ? ` · ${t('防')}${effDef(it)}` : ''})
      </span>
      {it.affixes.length > 0 && (
        <span className="ml-1 text-emerald-700 dark:text-emerald-400/80">
          {it.affixes.map((a) => `${t(AFFIX_NAME[a.key])}+${AFFIX_PCT.includes(a.key) ? `${(a.value * 100).toFixed(1)}%` : a.value}`).join(' ')}
        </span>
      )}
    </div>
  )
}

interface Props {
  tools: Record<string, ToolStatus>
}

function PetIcon({ art }: { art: string }) {
  return <Illustration sprite={unitArt(art)} className="h-10 w-10 flex-none" />
}

/**
 * 計算抽卡所需的券數與金幣。
 *
 * 為什麼要有混合折抵：
 *   原本判定是「券夠就全額用券，券不夠就全額扣金幣」，導致玩家持有 1~9 張券抽十連時，
 *   一張券都沒被折抵到、金幣全額被扣，給玩家被吞券或規則不合理的負面體驗。
 *   十連有買九送一優惠（tenCost = price * 9），折算每張券等值 tenCost(price) / 10 金。
 *   有幾張券就扣幾張，剩餘差額由金幣補齊。
 */
function pullCost(count: number, haveTickets: number, unitPrice: number): { tickets: number; gold: number } {
  const tickets = Math.min(haveTickets, count)
  const remaining = count - tickets
  if (remaining <= 0) return { tickets: count, gold: 0 }
  if (count === 1) return { tickets: 0, gold: unitPrice }
  const totalGold = tenCost(unitPrice)
  const gold = Math.round((totalGold * remaining) / count)
  return { tickets, gold }
}

/**
 * 抽卡按鈕文案：明確顯示實際扣除的券數與金幣。
 */
function pullButtonLabel(label: string, cost: { tickets: number; gold: number }): string {
  if (cost.tickets > 0 && cost.gold > 0) {
    return t('{label} 券×{t} + 🪙{g}', { label, t: cost.tickets, g: cost.gold })
  }
  if (cost.tickets > 0) {
    return t('{label} 券×{t}', { label, t: cost.tickets })
  }
  return t('{label} 🪙{g}', { label, g: cost.gold })
}

export default function Adventure(props: Props) {
  const state = useSyncExternalStore(subscribeOwner, ownership, ownership)
  const en = useLang() === 'en'
  if (state !== 'ready') return <div className="ember-game min-h-0 flex-1 overflow-y-auto">
    <div className="ember-frame">
      <section className="ember-save" role="status" data-ownership={state}>
        <h3>{en ? 'Ember Trails' : '星火遠征'}</h3>
        {state === 'waiting'
          ? <p>{en ? 'Waiting for the save. If another window is playing, pause and leave Adventure there. This window will take over automatically.'
            : '正在等候存檔。如果另一個視窗正在遊玩，請先在那裡暫停並切離冒險，這個視窗會自動接手。'}</p>
          : <><p>{en ? 'Cannot access the save in this window.' : '這個視窗目前無法使用存檔。'}</p>
            <div className="ember-save-actions"><button onClick={retryOwnership}>{en ? 'Retry' : '重試'}</button></div></>}
      </section>
    </div>
  </div>
  return <AdventureGame {...props} />
}

function cursorFor(battle: Battle | null): MapCursor | undefined {
  return battle ? {
    mode: battle.expedition ? 'trail' : battle.kind,
    region: battle.kind === 'field' ? battle.placeId : ZONES[0].id,
    dungeon: battle.kind === 'dungeon' ? battle.placeId : DUNGEONS[0].id,
    tier: battle.expedition?.tier ?? 'normal',
  } : undefined
}

function AdventureGame({ tools }: Props) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const persistence = useSyncExternalStore(subscribeSave, saveStatus, saveStatus)
  // 資料驅動的色票是照深底挑的，亮色主題下要壓暗才讀得清楚
  const tone = useReadable()
  const [hero, setHero] = useState<Hero>(() => loadHero())
  // 從存檔還原上一場。切分頁會讓這個元件 unmount，沒有這一步戰鬥就消失了；
  // 而離場期間 session 的心跳會繼續推進並寫回存檔，所以這裡讀到的
  // 已經是「你不在的時候打到哪」的最新進度。
  const [battle, setBattle] = useState<Battle | null>(() => loadBattle())
  const auto = hero.play?.auto ?? true
  const paused = hero.play?.paused === true
  const speed = hero.play?.speed ?? 1
  const camp = battle?.expedition?.camp === true
  const running = !!battle && !battle.over && !camp
  const [tab, setTab] = useState<'trail' | 'journal' | 'hero' | 'party' | 'skills' | 'gear' | 'bag' | 'shop' | 'gacha' | 'secret'>('trail')
  const [cursor, setCursor] = useState<MapCursor | undefined>(() => cursorFor(battle))
  const [study, setTrainingLine] = useState<Line>()
  const [questPage, setQuestPage] = useState<string>()
  const career = hero.guild?.path ?? mainLineOf(hero)
  const trainingLine = study ?? career
  const [pendingReset, setPendingReset] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  const noticeTimer = useRef(0)
  useEffect(() => { top.current?.scrollTo({ top: 0 }) }, [tab, camp, battle?.over])
  const [party, setPartyState] = useState<string[]>(() => hero.party ?? [])
  // 背包篩選
  const [fSlot, setFSlot] = useState<Slot | 'all'>('all')
  const [fRarity, setFRarity] = useState<Rarity | 'all'>('all')
  const [compareId, setCompareId] = useState('')
  const [fUpgrade, setFUpgrade] = useState(false)
  const [fSort, setFSort] = useState<'score' | 'ilvl' | 'rarity'>('score')
  const [notice, setNotice] = useState<{ message: string; en: boolean } | null>(null)
  /** 抽卡結果：最近一次的清單，抽完停在畫面上，不然十連刷過去什麼都看不到 */
  const [pulls, setPulls] = useState<{ label: string; color: string; note?: string }[]>([])
  const [autoRestartSeconds, setAutoRestartSeconds] = useState<number | null>(() => restartRemainingSeconds())
  const [autoRestartCancelled, setAutoRestartCancelled] = useState(false)
  const heroRef = useRef(hero)
  const battleRef = useRef(battle)
  const partyRef = useRef(party)
  useEffect(() => { partyRef.current = party }, [party])
  const flash = useCallback((message: string) => {
    clearTimeout(noticeTimer.current)
    setNotice({ message, en: getLang() === 'en' })
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3500)
  }, [])
  const autoRef = useRef(auto)
  useEffect(() => {
    autoRef.current = auto
    setSessionAuto(auto && !paused && persistence === 'ready')
  }, [auto, paused, persistence])
  /**
   * 跟模組心跳交接。
   *
   * 這個分頁是條件渲染，切走就 unmount。在場時由底下那顆 useEffect 心跳
   * 負責節奏（手動下令要即時反應）；離場後 setMounted(false) 讓
   * src/rpg/session.ts 的模組層心跳接手，戰鬥才會真的繼續打。
   * 回來時把離場期間的事件補報一次。
   */
  useEffect(() => {
    setMounted(true)
    const pending = window.setTimeout(() => {
      const missed = drainPending()
      if (missed.length) flash(missed.join(' · '))
    }, 0)
    return () => { clearTimeout(pending); clearTimeout(noticeTimer.current); setMounted(false) }
  }, [flash])
  useEffect(() => { heroRef.current = hero }, [hero])
  useEffect(() => { battleRef.current = battle }, [battle])

  const stats = useMemo(() => computeStats(hero), [hero])
  const lo = activeLoadout(hero)
  // 點數是「這一套」的，不是全域共用的池子 —— 三套各自配滿，隨時切
  const attrPts = attrLeft(hero)
  const skillPts = skillLeft(hero)

  // Roll and persist outside React's state updater. Strict Mode may replay an updater.
  const update = useCallback((fn: (h: Hero) => void) => {
    const next: Hero = structuredClone(heroRef.current)
    fn(next)
    heroRef.current = next
    setHero(next)
    saveHero(next)
  }, [])
  const settings = (patch: Partial<NonNullable<Hero['play']>>) => update(h => {
    h.play = { auto: true, speed: 1, autoGuard: false, ...h.play, ...patch }
  })
  const toggleAuto = () => settings({ auto: !auto })

  /**
   * 夥伴的風味狀態。單機模式下一律揪得到（ok 恆為 true），
   * 接得到本機工具狀態時只是換個說法，順便給精神飽滿的夥伴一點加成。
   */
  const allyState = (key: string) => {
    switch (tools[key]?.status) {
      case 'idle': return { why: t('精神飽滿'), bonus: 1.15 }
      case 'active': return { why: t('邊工作邊陪你'), bonus: 1 }
      case 'rate_limited': return { why: t('睡眼惺忪'), bonus: 0.85 }
      default: return { why: t('待命中'), bonus: 1 }
    }
  }

  // One cancellable timeout per action. A manual turn at rest, camp, pause and
  // the world map do not wake up to poll. Background play uses the same engine.
  const tick = battle?.tick
  const phase = battle?.phase
  const queueLength = battle?.queue.length
  const place = battle?.placeId
  useEffect(() => {
    if (!running || paused || persistence !== 'ready' || (!auto && phase !== 'resolve')) return
    const timer = window.setTimeout(() => {
      const b = battleRef.current
      const h = heroRef.current
      if (!b || b.over || b.expedition?.camp || h.play?.paused) return
      const hp = h.potions.hp, mp = h.potions.mp
      if (autoRef.current) stepBattle(b, h)
      else if (b.phase === 'resolve') stepTurn(b, h)
      else return
      const payout = needsCollection(b)
      if (payout) {
        const gained = collect(h, b)
        if (gained.secretAllies.length) flash(t('✦ 有人加入了：{name}', { name: gained.secretAllies.map(x => t(x)).join('、') }))
        else if (gained.secrets.length) flash(t('🔮 解鎖隱藏技能：{name}', { name: gained.secrets.map(x => t(x)).join('、') }))
        else if (gained.trimmed.count) flash(t('背包滿了，自動賣掉 {n} 件雜物換 {g} 金', { n: gained.trimmed.count, g: gained.trimmed.gold }))
        else if (gained.levels > 0) flash(t('升到 Lv.{lv}！獲得技能點與屬性點', { lv: h.level }))
        else if (gained.uniquesGrown.length) flash(t('✦ {name} 跟著你變強了', { name: gained.uniquesGrown.map(x => t(x)).join('、') }))
        else if (gained.allyUps.length) flash(t('{who} 升級了', { who: gained.allyUps.map(x => t(x)).join('、') }))
      }
      const changed = payout || hp !== h.potions.hp || mp !== h.potions.mp
      const next = { ...b }
      battleRef.current = next
      setBattle(next)
      if (changed) {
        saveTurn(h, next)
        const saved = { ...h }
        heroRef.current = saved
        setHero(saved)
      } else saveBattle(next)
      if (b.over && !b.expedition && autoRef.current && saveStatus() === 'ready') armRestart(b)
    }, (auto ? TICK_MS : ACTION_MS) / speed)
    return () => clearTimeout(timer)
  }, [running, auto, paused, speed, tick, phase, queueLength, place, persistence, flash])

  /**
   * 把隊伍名單變成戰鬥單位。
   *
   * 夥伴的數值來自各自的等級（存在 roster 裡，會成長），不再是每場
   * 照主角等級臨時捏一個 —— 那樣練誰都一樣，等於沒有養成。
   */
  const buildParty = (members: string[] = party, owner: Hero = heroRef.current): Combatant[] =>
    members.flatMap((id) => {
      const r = recruitById(owner, id)
      if (!r) return []
      const c = recruitCombatant(r)
      // AI 龍如果剛好接得到本機工具狀態，給一點風味加成；人形夥伴沒有這層
      if (ALLY_BY_ID[r.kind]?.cat === 'ai') {
        const bonus = allyState(r.kind).bonus
        c.atk = Math.round(c.atk * bonus)
        c.hpMax = Math.round(c.hpMax * bonus)
        c.hp = c.hpMax
      }
      return [c]
    })

  /** 玩家設定的隊伍人數上限（含主角）。3～5，預設 4 */
  const cap = partyCapOf(hero)
  /** 還能再帶幾個。主角本人佔一格 */
  const slotsLeft = Math.max(0, cap - 1 - party.length)

  /**
   * 自動組隊：把隊伍補到指定人數（含自己）。優先挑等級高的。
   *
   * `need` 一律先被玩家設定的上限夾住。地城的 partySize 是「建議人數」
   * 不是「必須人數」—— 玩家把上限調到 3 之後，還硬塞 4 個人進去
   * 等於那個設定是假的。人不夠就讓他自己承擔難度，那是他選的。
   */
  const autoParty = (need: number, owner: Hero = heroRef.current): string[] => {
    const want = Math.min(need, partyCapOf(owner))
    const picked = (owner.party ?? []).slice(0, Math.max(0, want - 1))
    const rest = (owner.roster ?? [])
      .filter((r) => !picked.includes(r.id))
      .sort((a, b) => b.level - a.level)
    for (const r of rest) {
      if (picked.length + 1 >= want) break
      picked.push(r.id)
    }
    return picked
  }

  /**
   * 隊伍變動 → 存檔 + 立刻反映到進行中的戰鬥。
   *
   * 原本 setParty 只是元件內的 state，兩個問題都很致命：
   *   1. 沒有存檔，重開就散隊，每次都要重揪
   *   2. 只影響「下一場」，打到一半按入隊只有按鈕變綠，戰場上根本沒那個人
   * 看起來就是組隊功能壞掉。這裡兩個一起修。
   */
  const setParty = (next: string[] | ((p: string[]) => string[])) => {
    const raw = typeof next === 'function' ? next(partyRef.current) : next
    // 上限在這裡守，不是只在按鈕上擋。
    // 介面會改、也會有別的路徑呼叫（自動組隊、地城補位），
    // 規則放在唯一的入口才不會有漏網的那一條。
    const members = raw.slice(0, Math.max(0, partyCapOf(heroRef.current) - 1))
    partyRef.current = members
    setPartyState(members)
    update((h) => { h.party = members })

    const b = battleRef.current
    if (!b || b.over || b.expedition) return
    // 比對要用同一種東西。members 存的是隊員 id（'knight'、'kimi'），
    // 而 a.art 是圖示名（人形是 'ally-knight'，AI 龍才剛好等於 id）——
    // 所以原本的 members.includes(a.art) 對人形夥伴永遠是 false：
    // 隊伍一動，場上的人形夥伴全部被銷毀重建，血量瞬間回滿、冷卻歸零。
    // 而 AI 龍剛好對得上，所以這個 bug 只有帶人形夥伴時才看得出來。
    const idOf = (a: Combatant) => a.uid.replace(/^ally-/, '')
    const keep = b.allies.filter((a) => members.includes(idOf(a)))
    const have = new Set(keep.map(idOf))
    b.allies = [...keep, ...buildParty(members.filter((k) => !have.has(k)))]
    const nb = { ...b }
    battleRef.current = nb      // 心跳讀的是 ref，只 setBattle 會被下一拍蓋掉
    setBattle(nb)
    saveTurn(heroRef.current, nb)
  }

  /**
   * 開一場新的。
   *
   * battleRef 一定要當場設好：心跳跑在 setTimeout 上、讀的是 battleRef.current，
   * 而 useEffect 同步 ref 要等這次 render 提交完。中間那段空窗如果剛好心跳到了，
   * 它會推進舊的那一場再 setBattle 蓋回去 —— 表現出來就是「按了新地圖沒有換」。
   */
  const launch = (b: Battle, zoneId: string) => {
    // 玩家選地圖與倒數自動開場都走這裡。先清掉上一筆待開意圖，否則舊倒數
    // 稍後到點會再蓋掉剛開始的戰鬥；接著立刻存回這一場的場地。
    cancelRestart()
    battleRef.current = b
    setBattle(b)
    setCursor(cursorFor(b))
    setAutoRestartCancelled(false)
    setAutoRestartSeconds(null)
    const current = heroRef.current
    const next = { ...current, zone: zoneId, play: { auto: true, speed: 1 as const, autoGuard: false, ...current.play, paused: false } }
    heroRef.current = next
    setHero(next)
    saveTurn(next, b)
    if (!b.expedition) saveArena({ kind: b.kind, placeId: b.placeId })
    setTab('trail')
  }

  /**
   * 用同一份規則組出「下一場」。
   *
   * 元件內的 3 秒倒數與模組心跳（session.ts）都走這裡。
   * 兩邊各寫一份的話遲早會分岔 —— 例如只有一邊會在人數不足時自動補人進地城，
   * 於是「盯著畫面看」和「切走掛機」打到的內容不一樣。
   */
  const nextBattle = (h: Hero, kind: 'field' | 'dungeon', placeId: string): Battle => {
    const dg = kind === 'dungeon' ? DUNGEONS.find((d) => d.id === placeId) : undefined
    const need = Math.min(dg?.partySize ?? 0, partyCapOf(h))
    const team = h.party ?? []
    const members = dg && team.length + 1 < need ? autoParty(need, h) : team
    return startBattle(h, kind, placeId, buildParty(members, h))
  }

  /**
   * 把「怎麼組下一場」登記給模組心跳。
   *
   * 為什麼刻意不寫 cleanup：
   *   這個函式唯一有用的時刻，就是元件**不在場**的時候（切去派工、看對話）。
   *   照慣例在 unmount 時清成 null，等於剛好在需要它的那一刻把它拆掉，
   *   掛機又會退回「打完一場就停在結算畫面」。
   *   沒有 dep array 是為了每次 render 重登記，裡面抓到的工具狀態才是新的。
   */
  useEffect(() => {
    setRestart((h) => {
      const a = loadArena()
      return a ? nextBattle(h, a.kind, a.placeId) : null
    })
  })

  /** 倒數到 0 要做的事放在 ref：不然它會把 buildParty／launch 拖進 dep，每次 render 重數一次 */
  const startNextRef = useRef<() => boolean>(() => false)
  useEffect(() => {
    startNextRef.current = () => {
      // restartPending 會先領走持久化意圖；畫面計時器與離場心跳即使同時
      // 到點，第二個呼叫也只會拿到 null，不會連開兩場。
      const next = restartPending()
      if (!next) return false
      launch(next, next.placeId)
      return true
    }
  })

  const battleOver = battle?.over ?? false

  // 新戰鬥開始（或還沒打完）就把倒數與取消標記歸零
  useEffect(() => {
    if (!battleOver) {
      setAutoRestartCancelled(false)
      setAutoRestartSeconds(null)
    }
  }, [battleOver])

  /**
   * 沉浸自動模式下，戰鬥結束 3 秒後自動開下一場。
   *
   * 為什麼要自動開下一場：
   *   沉浸自動的目的是放著讓它自動掛機練功。原本戰鬥結算後心跳停在 over 狀態，
   *   若畫面不自動開下一場，玩家放著幾小時回來發現只打了一場就停在結算畫面，等於掛機功能失效。
   *   提供 3 秒倒數讓玩家有時間看清結算結果（獲勝獎勵或陣亡訊息），並附帶「取消」按鈕供隨時打斷連續開戰。
   *   手動模式則維持現狀不自動開，避免玩家在尚未準備好或配置未調好的情況下被強制推進下一場。
   */
  useEffect(() => {
    if (battleRef.current?.expedition || paused || persistence !== 'ready') return
    if (!battleOver || !auto || autoRestartCancelled) {
      // 重新載入或從別的分頁回來時，結束的 Battle 已被 saveBattle 刪掉，
      // 但持久化的倒數仍要接著走，因此「沒有 battleOver」不能直接當作沒意圖。
      if (!auto || autoRestartCancelled || restartRemainingSeconds() === null) {
        setAutoRestartSeconds(null)
        return
      }
    }

    const completed = battleRef.current
    if (completed?.over) armRestart(completed)

    const tickRestart = (): boolean => {
      const remaining = restartRemainingSeconds()
      if (remaining === null) {
        setAutoRestartSeconds(null)
        return true
      }
      if (remaining > 0) {
        setAutoRestartSeconds(remaining)
        return false
      }
      if (!startNextRef.current()) {
        // 組隊函式尚未登記時保留 0 秒意圖，下一拍再試，不丟掉可恢復狀態。
        setAutoRestartSeconds(0)
        return false
      }
      setAutoRestartSeconds(null)
      return true
    }

    if (tickRestart()) return
    const timer = window.setInterval(() => {
      if (tickRestart()) {
        window.clearInterval(timer)
      }
    }, 1000)

    return () => window.clearInterval(timer)
  }, [battleOver, auto, autoRestartCancelled, paused, persistence])

  /** 打到一半換地方 = 這一場的進度全丟，先問過再說 */
  const confirmLeave = () => {
    const b = battleRef.current
    return !b || b.over || confirm(txt('撤退會結束這一場，已取得的戰利品會保留。確定撤退嗎？', 'Retreat from this fight? You keep loot already earned.'))
  }

  const enterZone = (id: string) => {
    if (!ZONES.some(z => z.id === id && hero.level >= z.minLevel) || !confirmLeave()) return
    launch(startBattle(hero, 'field', id, buildParty()), id)
  }

  const enterDungeon = (id: string) => {
    const dg = DUNGEONS.find((d) => d.id === id)!
    if (hero.level < dg.minLevel) return flash(t('等級不足，{name} 需要 Lv.{lv}', { name: t(dg.name), lv: dg.minLevel }))
    if (!confirmLeave()) return
    // 人不夠不擋你，直接叫 AI 夥伴補位
    // 建議人數與玩家上限取小的那個 —— 上限是玩家設的，它說了算
    const want = Math.min(dg.partySize, cap)
    const members = party.length + 1 < want ? autoParty(want) : party
    if (members.length !== party.length) {
      const added = members.filter((k) => !party.includes(k))
        .map((k) => t(ALLY_BY_ID[recruitById(hero, k)?.kind ?? '']?.name ?? k)).join('、')
      partyRef.current = members
      setPartyState(members)
      update((h) => { h.party = members })
      flash(t('人手不夠，{who} 自動加入隊伍', { who: added }))
    }
    launch(startBattle(hero, 'dungeon', id, buildParty(members)), id)
  }

  /**
   * 玩家的即時操作。全部走「立刻生效 + 立刻重繪」，
   * 排隊到下一回合的話按下去沒有回饋，會以為壞掉。
   */
  /**
   * 玩家操作一律作用在 battleRef.current 上，不是 state 裡的 battle。
   *
   * 心跳也是改 battleRef.current 再 setBattle({...}) 觸發重繪。兩邊如果
   * 各自拿自己那份複本去改，就會分岔 —— 實測踩過：玩家下令把階段設成
   * 「結算中」，心跳用舊複本蓋回去，戰鬥就永遠卡在結算中出不來。
   */
  const act = (fn: (b: Battle, h: Hero) => boolean | void) => {
    const b = battleRef.current
    const h = heroRef.current
    if (!b || b.over || h.play?.paused || saveStatus() !== 'ready') return
    if (fn(b, h) === false) return
    const next = { ...b }
    battleRef.current = next
    setBattle(next)
    saveTurn(h, next)
    setHero({ ...h })
  }
  /** 下令：手動模式按技能就等於「這回合我用這招」，按下去整個回合開始結算 */
  const castSkill = (id: string | null) => act((b) => commitOrder(b, id, b.focus, heroRef.current))
  const drink = (kind: 'hp' | 'mp') => act((b, h) => drinkPotion(b, h, kind))
  const castSignature = () => act(b => commitSignature(b))
  const doGuard = () => act((b) => guard(b))
  const focusOn = (uid: string) => act((b) => setFocus(b, uid))

  /**
   * 鍵盤操作。
   *
   * 回合制的節奏是「看一下場面 → 決定這回合做什麼」，一直把手移到滑鼠去點
   * 會把那個節奏切碎。數字鍵對應技能列的順序（跟畫面上由左到右一致），
   * 這樣不用記快捷鍵表，看畫面就知道按幾。
   *
   * 自動戰鬥也可以插入指令。輸入框有焦點時一律不攔。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tab !== 'trail' || e.repeat || e.isComposing || paused || camp || persistence !== 'ready') return
      const el = document.activeElement
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el instanceof HTMLElement && el.isContentEditable))) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const b = battleRef.current
      if (!b || b.over || b.phase !== 'input') return

      const k = e.key.toLowerCase()
      // 數字鍵：0 是普攻，1..9 依序對應技能列
      if (/^[0-9]$/.test(k)) {
        const idx = Number(k)
        if (idx === 0) { e.preventDefault(); castSkill(null); return }
        const id = b.hero.skills[idx - 1]
        if (id) { e.preventDefault(); castSkill(id) }
        return
      }
      if (k === ' ' && el?.tagName !== 'BUTTON') { e.preventDefault(); castSkill(null); return }
      if (k === 'r') { e.preventDefault(); castSignature(); return }
      if (k === 'g') { e.preventDefault(); doGuard(); return }
      if (k === 'h') { e.preventDefault(); drink('hp'); return }
      if (k === 'm') { e.preventDefault(); drink('mp'); return }
      // F 換集火目標，保留 Tab 的原生焦點移動。只在活著的敵人之間循環
      if (k === 'f') {
        const alive = b.foes.filter((f) => f.hp > 0)
        if (!alive.length) return
        e.preventDefault()
        const cur = alive.findIndex((f) => f.uid === b.focus)
        focusOn(alive[(cur + 1) % alive.length].uid)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // Commands read the latest battle from battleRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, paused, camp, persistence])

  // ── 配點 ──
  const addAttr = (a: typeof ATTRS[number]) => update((h) => {
    if (attrLeft(h) <= 0) return
    h.loadouts[h.active].attrs[a] = (h.loadouts[h.active].attrs[a] ?? 0) + 1
  })
  const addSkill = (id: string) => update((h) => {
    const l = h.loadouts[h.active]
    const sk = SKILL_BY_ID[id]
    if (skillLeft(h) <= 0 || !sk) return
    if ((l.skills[id] ?? 0) >= sk.maxLv) return
    if (linePoints(l, sk.line) < sk.req) return
    l.skills[id] = (l.skills[id] ?? 0) + 1
  })
  /**
   * 買東西。
   *
   * 金幣本來只進不出 —— 打贏拿到的數字沒有任何用處，藥水喝完也只能等掉落。
   * 有了出口，賣雜物、要不要現在換裝、留著洗點才變成決策。
   */
  const buy = (e: ShopEntry) => {
    const price = e.price(hero)
    if (hero.gold < price) return flash(t('金幣不夠，還差 {n}', { n: price - hero.gold }))
    const why = e.blocked?.(hero)
    if (why) return flash(t(why))
    let res: BuyResult | undefined
    update((h) => { h.gold -= price; res = e.buy(h) })
    setTimeout(() => { if (res) flash(t(res.msg, res.params)) }, 0)
  }

  // ── 抽卡 ──
  // 券與金幣混合折抵：有幾張扣幾張，差額用金幣補足。
  // 若不支援混合折抵，玩家持有 1~9 張券抽十連時會被全額扣金幣且一張券都不扣，
  // 造成券被閒置浪費以及玩家感受不佳。
  const rollAllies = (count: number) => {
    const have = hero.tickets?.ally ?? 0
    const cost = pullCost(count, have, ALLY_PULL_GOLD)
    if (hero.gold < cost.gold) return flash(t('金幣不夠，還差 {n}', { n: cost.gold - hero.gold }))
    const out: { label: string; color: string; note?: string }[] = []
    update((h) => {
      h.tickets ??= { ally: 0, gear: 0 }
      h.tickets.ally = Math.max(0, (h.tickets.ally ?? 0) - cost.tickets)
      h.gold -= cost.gold
      for (let i = 0; i < count; i++) {
        const r = pullAlly(h, floorAt(i, count))
        out.push({
          label: t(r.kind.name),
          color: RARITY_COLOR[r.kind.rarity],
          note: r.dupeXp ? t('重複 → 經驗 +{n}', { n: r.dupeXp }) : t('新夥伴！'),
        })
      }
    })
    setPulls(out)
  }

  const rollGear = (count: number) => {
    const have = hero.tickets?.gear ?? 0
    const cost = pullCost(count, have, GEAR_PULL_GOLD)
    if (hero.gold < cost.gold) return flash(t('金幣不夠，還差 {n}', { n: cost.gold - hero.gold }))
    const out: { label: string; color: string; note?: string }[] = []
    update((h) => {
      h.tickets ??= { ally: 0, gear: 0 }
      h.tickets.gear = Math.max(0, (h.tickets.gear ?? 0) - cost.tickets)
      h.gold -= cost.gold
      for (let i = 0; i < count; i++) {
        const r = pullGear(h, () => `gx${Date.now().toString(36)}${i}`, floorAt(i, count))
        h.bag.push(r.item)
        out.push({
          label: itemLabel(r.item.name),
          color: RARITY_COLOR[r.item.rarity],
          note: r.unique ? t('★ 彩蛋裝備') : t(RARITY_NAME[r.item.rarity]),
        })
      }
      autoEquipBest(h)
    })
    setPulls(out)
  }

  /**
   * 強化特效狀態。非 null＝有一個強化結果正在播放。
   *
   * 播放期間所有強化按鈕都鎖定：不鎖的話連點會讓特效疊在一起，
   * 而且玩家會在看不清上一把結果的情況下直接再賭一次。
   * rect 在點擊當下就鎖死 —— 碎裝的列會在結果出來的那次 render 就從
   * DOM 移除，事後才量位置就錨不到了。
   */
  const [enhFx, setEnhFx] = useState<{
    id: string
    outcome: EnhanceOutcome
    /** 成功後的新強化度，給 +N 跳字用 */
    plus: number
    rect: { x: number; y: number; w: number; h: number }
    reduced: boolean
  } | null>(null)
  const bagListRef = useRef<HTMLDivElement>(null)
  const enhFxCanvasRef = useRef<HTMLCanvasElement>(null)
  const enhancing = enhFx !== null
  /** 特效畫布範圍：以該列為中心外擴一圈，火花與碎片要有地方飛。
   * 用 useMemo 鎖住身份，否則播放期間任何重繪都會重啟整段動畫。 */
  const enhFxArea = useMemo(() => !enhFx ? null : {
    x: enhFx.rect.x - 56,
    y: enhFx.rect.y - 84,
    w: enhFx.rect.w + 112,
    h: enhFx.rect.h + 128,
  }, [enhFx])

  /**
   * 強化一件裝備。
   *
   * 會爆的段位一定先問過 —— 這是遊戲裡唯一會讓玩家永久失去東西的操作，
   * 手滑點掉一件 +9 主手的體驗，比任何數值調整都傷。
   */
  const doEnhance = (it: Item, protect: boolean, el?: HTMLElement) => {
    if (it.locked || enhancing) return
    const cost = enhanceCost(it)
    if ((it.plus ?? 0) >= MAX_PLUS) return flash(t('已經強化到頂了'))
    if (hero.gold < cost) return flash(t('金幣不夠，還差 {n}', { n: cost - hero.gold }))
    if (protect && !(hero.tickets?.protect ?? 0)) return flash(t('沒有保護符了'))
    const o = odds(it.plus ?? 0, hero)
    if (!protect && o.destroy > 0 && !confirm(t(
      '{name} 目前 +{p}。成功率 {s}%，失敗有 {d}% 會直接碎掉。要繼續嗎？',
      { name: itemLabel(it.name), p: it.plus ?? 0, s: Math.round(o.success * 100), d: Math.round(o.destroy * 100) },
    ))) return
    const rect = el?.closest('[data-enh-row]')?.getBoundingClientRect()
    let outcome: EnhanceOutcome = 'stay'
    let newPlus = it.plus ?? 0
    let msg = ''
    update((h) => {
      const target = h.bag.find((x) => x.id === it.id)
      if (!target) return
      h.gold -= cost
      const r = enhance(h, target, protect)
      if (r.usedProtect || (protect && r.outcome !== 'up')) {
        h.tickets ??= { ally: 0, gear: 0 }
        h.tickets.protect = Math.max(0, (h.tickets.protect ?? 0) - 1)
      }
      if (r.outcome === 'destroy') {
        h.bag = h.bag.filter((x) => x.id !== target.id)
        for (const l of h.loadouts) for (const sl of SLOTS) if (l.equipped[sl] === target.id) delete l.equipped[sl]
      }
      outcome = r.outcome
      newPlus = target.plus ?? 0
      msg = t(r.msg, r.params)
    })
    // update 的 fn 在 render 階段才執行，所以結果要等下一個宏任務才讀得到
    //（跟底下 flash 同一套既有寫法）
    setTimeout(() => {
      flash(msg)
      if (outcome !== 'stay' && rect) {
        setEnhFx({
          id: it.id,
          outcome,
          plus: newPlus,
          rect: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
          reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        })
      }
    }, 0)
  }

  /**
   * 播放強化特效：同一個 rAF 同時驅動畫布粒子與清單震動。
   *
   * setTimeout 是保險絲：分頁不可見時瀏覽器會暫停 rAF，
   * 只靠動畫迴圈收尾的話，按鈕會一直鎖到使用者回來才恢復。
   * 整個效果以 enhFx 的身份為鍵 —— 萬一播放中被新狀態取代，
   * cleanup 會先收掉舊的計時器與迴圈，動畫直接換場、不會疊加。
   */
  useEffect(() => {
    if (!enhFx || !enhFxArea) return
    const fx = enhFx
    const area = enhFxArea
    const dur = ENHANCE_FX_MS[fx.outcome]
    const timer = setTimeout(() => setEnhFx(null), dur)
    // 減少動態偏好：不震動、不粒子，只剩列的色調與提示文字
    if (fx.reduced) return () => clearTimeout(timer)

    const list = bagListRef.current
    const canvas = enhFxCanvasRef.current
    const ctx = canvas?.getContext('2d') ?? null
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas && ctx) {
      canvas.width = Math.round(area.w * dpr)
      canvas.height = Math.round(area.h * dpr)
    }
    const cx = fx.rect.x + fx.rect.w / 2 - area.x
    const cy = fx.rect.y + fx.rect.h / 2 - area.y
    // 碎裂先頓一拍再炸：命中頓幀是重量的來源（battleFx.HITSTOP 同一招）。
    // 退級不頓 —— 那是挫敗，不是重擊，頓了反而像卡住。
    // 震動時長拉長時要把時間軸縮放進 shake：它的衰減寫死 0.22 秒，
    // 不縮放的話碎裂的 0.6 秒震動只有前 0.22 秒在動。
    const shakeOpt = fx.outcome === 'destroy'
      ? { delay: HITSTOP, dur: 0.6, power: 9 }
      : fx.outcome === 'down'
        ? { delay: 0, dur: 0.26, power: 4.5 }
        : null

    const t0 = performance.now()
    let raf = 0
    const loop = () => {
      const age = (performance.now() - t0) / 1000
      if (list && shakeOpt) {
        const sa = age - shakeOpt.delay
        if (sa >= 0 && sa < shakeOpt.dur) {
          const [dx, dy] = shake(sa * (0.22 / shakeOpt.dur), shakeOpt.power)
          list.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
        } else {
          list.style.transform = ''
        }
      }
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, area.w, area.h)
        if (fx.outcome === 'up') {
          drawEnhSparks(ctx, cx, cy, age / 0.6)
          drawEnhPop(ctx, cx, cy - 8, age / 0.55, fx.plus)
        } else if (fx.outcome === 'destroy') {
          drawEnhAlarm(ctx, fx.rect.x - area.x, fx.rect.y - area.y, fx.rect.w, fx.rect.h, age / 0.55)
          drawEnhShards(ctx, cx, cy, (age - HITSTOP) / 0.8)
        }
      }
      if (age * 1000 < dur) raf = requestAnimationFrame(loop)
      else {
        if (list) list.style.transform = ''
        setEnhFx(null)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      if (list) list.style.transform = ''
    }
  }, [enhFx, enhFxArea])

  const equip = (it: Item) => update((h) => { h.loadouts[h.active].equipped[it.slot] = it.id })
  const unequip = (s: Slot) => update((h) => { delete h.loadouts[h.active].equipped[s] })
  const sell = (it: Item) => update((h) => {
    const item = itemById(h, it.id)
    if (!item || item.locked || item.unique || h.loadouts.some(l => Object.values(l.equipped).includes(it.id))) return
    h.bag = h.bag.filter(x => x.id !== item.id)
    h.gold += Math.max(1, Math.round(itemScore(item) / 4))
  })

  /** 一鍵擇優：每個部位換上分數最高的 */
  const equipBest = () => update((h) => {
    const changed = autoEquipBest(h)
    setTimeout(() => flash(changed.length
      ? t('已換上 {n} 件：{list}', {
        n: changed.length,
        list: changed.map((c) => `${t(SLOT_NAME[c.slot])}→${itemLabel(c.to)}`).join('、'),
      })
      : t('目前已經是最佳配置')), 0)
  })

  /**
   * 這次會被賣掉的東西（先算出來，才能在確認框裡講清楚）。
   *
   * 規則本體搬到 engine.junkOf() —— 背包滿了自動清理那一條路徑
   * 也要用同一份規則。兩邊各寫一份的話，遲早會出現
   * 「手動清雜物留著的東西，自動清理卻賣掉了」。
   */
  const junkPreview = junkOf

  /**
   * 清雜物。先確認再賣，理由有兩個：
   *   1. 遊戲裡沒有回收區，賣掉就真的沒了
   *   2. 它作用在**整個背包**，不是眼前篩選出來的那些 ——
   *      使用者在篩選視圖裡按下去，很容易以為只清掉看得到的東西
   */
  const sellJunk = () => {
    const { sold, gold } = junkPreview(hero)
    if (!sold.length) { flash(t('沒有可賣的雜物')); return }
    const sample = sold.slice(0, 3).map((i) => itemLabel(i.name)).join('、')
    if (!confirm(t('賣掉整個背包裡的 {n} 件雜物（例如 {sample}…），換 {gold} 金？賣掉就拿不回來了。',
      { n: sold.length, sample, gold }))) return
    update((h) => {
      const r = junkPreview(h)
      h.gold += r.gold
      h.bag = h.bag.filter((i) => r.keep.has(i.id))
      setTimeout(() => flash(t('賣掉 {n} 件雜物，得到 {gold} 金', { n: r.sold.length, gold: r.gold })), 0)
    })
  }

  /** 套用篩選與排序後的背包內容 */
  const bagView = useMemo(() => {
    return hero.bag
      .filter((it) => fSlot === 'all' || it.slot === fSlot)
      .filter((it) => fRarity === 'all' || it.rarity === fRarity)
      .filter((it) => !fUpgrade || isUpgrade(hero, it))
      .sort((a, b) => fSort === 'ilvl' ? b.ilvl - a.ilvl
        : fSort === 'rarity' ? RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity)
        : itemScore(b) - itemScore(a))
  }, [hero, fSlot, fRarity, fUpgrade, fSort])

  const xpNeed = xpForLevel(hero.level)
  const plan = useMemo(() => trainingPlan(hero, trainingLine), [hero, trainingLine])
  const train = () => {
    update(h => {
      const result = trainingPlan(h, trainingLine)
      const loadout = activeLoadout(h)
      loadout.attrs = result.attrs
      loadout.skills = result.skills
    })
    flash(txt('已分配點數，下場戰鬥生效。', 'Points assigned for the next battle.'))
  }
  const applySave = (fresh: Hero, resumed: Battle | null) => {
    cancelRestart()
    heroRef.current = fresh
    battleRef.current = resumed
    partyRef.current = fresh.party ?? []
    setHero(fresh)
    setBattle(resumed)
    setPartyState(fresh.party ?? [])
    setAutoRestartSeconds(null)
    setAutoRestartCancelled(false)
    setPulls([])
    setCursor(cursorFor(resumed))
    setTrainingLine(undefined)
    setQuestPage(undefined)
    setCompareId('')
    setPendingReset(false)
    setFSlot('all')
    setFRarity('all')
    setFUpgrade(false)
    setTab('trail')
  }
  const reset = () => {
    try {
      applySave(resetHero(), null)
    } catch {
      flash(txt('重置失敗，請檢查儲存空間。', 'Reset failed. Check storage.'))
    }
  }
  const restore = ({ hero: next, battle: resumed }: Backup) => {
    if (!replaceSave(next, resumed)) return false
    applySave(next, resumed)
    flash(txt('已還原存檔。', 'Save restored.'))
    return true
  }
  const reloadSave = () => {
    const current = loadHero()
    const resumed = loadBattle()
    if (saveStatus() === 'ready') applySave(current, resumed)
  }
  const go = (mode: 'trail' | 'field' | 'dungeon', id: string, tier: TrailTier) => {
    if (battleRef.current || saveStatus() !== 'ready') return
    if (mode === 'field') return enterZone(id)
    if (mode === 'dungeon') return enterDungeon(id)
    if (canExplore(hero, id, tier)) launch(startExpedition(hero, id, buildParty(), tier), id)
  }
  const stopRestart = () => {
    cancelRestart()
    setAutoRestartCancelled(true)
    setAutoRestartSeconds(null)
  }
  const quit = () => {
    if (!confirmLeave()) return
    stopRestart()
    battleRef.current = null
    setBattle(null)
    if (paused) settings({ paused: false })
    saveBattle(null)
  }
  const choose = (choice: CampChoice) => {
    setNotice(null)
    act(b => leaveCamp(b, choice))
  }
  const setTactic = (tactic: Tactic) => update(h => { guildOf(h).tactic = tactic })
  const chooseClass = (line: Line) => {
    setTrainingLine(line)
    update(h => { guildOf(h).path = line })
  }
  const openJournal = (region?: string) => { setQuestPage(region); setTab('journal') }
  const viewTrail = (id: string) => {
    if (battleRef.current && !battleRef.current.over) return
    if (battleRef.current?.over) quit()
    setCursor({ mode:'trail', region:id, tier:'normal', dungeon:cursor?.dungeon ?? DUNGEONS[0].id })
    setTab('trail')
  }
  const rewards = TRAILS.filter(z => questState(hero, z.id).ready).length
  const tabArt: Record<typeof tab, IconName> = {
    trail:'map', journal:'quest', hero:'helmet', party:'faith', skills:'book', gear:'melee',
    bag:'bag', shop:'gold', gacha:'chest', secret:'star',
  }
  const tabs = [
    ['trail', camp ? txt('營地', 'Camp') : battle ? txt('戰鬥', 'Battle') : txt('地圖', 'Map'), 0],
    ['journal', txt('遠征誌', 'Journal'), rewards],
    ['hero', txt('角色', 'Hero'), attrPts],
    ['party', txt('隊伍', 'Party'), 0],
    ['skills', txt('技能', 'Skills'), skillPts],
    ['gear', txt('裝備', 'Gear'), 0],
    ['bag', txt('背包', 'Bag'), hero.bag.length],
    ['shop', txt('商店', 'Shop'), 0],
    ['gacha', txt('招募', 'Draw'), 0],
    ['secret', txt('圖鑑', 'Codex'), 0],
  ] as const
  return (
    <div ref={top} className="ember-game min-h-0 flex-1 overflow-y-auto text-ink2" data-game="ember-trails">
      <div className="ember-frame">
        <header className="ember-hud">
          <div className="ember-brand">
            <Emblem name="crest" size={51} />
            <div><h1>{txt('星火遠征', 'Ember Trails')}</h1><small>{en ? 'ADVENTURE' : 'EMBER TRAILS'}</small></div>
          </div>
          <button className="ember-profile" onClick={() => setTab('hero')}>
            <Illustration sprite={playerArt(hero.look,career)} className="rpg-avatar-hud" />
            <div><b>{hero.name === '你' ? CALLINGS[career].name[en ? 1 : 0] : hero.name}</b> Lv.{hero.level}
              <Bar v={hero.xp} max={xpNeed} color="#89e5bc" h={4} />
              <small>{hero.xp} / {xpNeed} XP</small>
            </div>
          </button>
          <button className="ember-purse" onClick={() => setTab('shop')} aria-label={txt('商店，金幣 ', 'Shop, gold ') + hero.gold}>
            <Emblem name="gold" size={25} />{hero.gold.toLocaleString(en ? 'en-US' : 'zh-TW')}
          </button>
        </header>
        <nav className="ember-tabs" aria-label={txt('冒險選單', 'Adventure menu')}>
          {tabs.map(([key, label, count]) => <button key={key} aria-pressed={key === tab} data-tab={key}
            onClick={() => { setNotice(null); setPendingReset(false); if (key === 'journal') openJournal(); else setTab(key) }}>
            <Emblem name={tabArt[key]} size={20} />{label}{count > 0 && <small>{key === 'bag' ? '' : '+'}{count}</small>}
          </button>)}
        </nav>
        {notice?.en === en && <div role="status" className="ember-notice">{notice.message}</div>}
        {persistence !== 'ready' && <div className="ember-warning" role="alert">
          {persistence === 'corrupt'
            ? txt('存檔格式異常，已保留原檔並暫停遊戲。請先備份再復原。', 'Save unreadable. The original is preserved. Back up before restoring.')
            : persistence === 'blocked'
            ? txt('無法讀取本機存檔，遊戲已暫停。請先檢查儲存權限與可用空間。', 'Cannot read the save. Check storage permissions and free space.')
            : txt('無法寫入本機存檔，已暫停遊戲。請檢查可用空間。', 'Saving failed. Game paused. Check available storage.')}
          {persistence === 'unavailable'
            ? <button onClick={() => saveTurn(heroRef.current, battleRef.current)}>{txt('重試寫入', 'Retry saving')}</button>
            : <button onClick={reloadSave}>{txt('重新讀取', 'Retry loading')}</button>}
        </div>}
        {persistence !== 'ready' && <AdventureSave hero={hero} battle={battle} status={persistence} onRestore={restore} />}
        {persistence === 'corrupt' && <button className="ember-retreat mb-3" onClick={() => {
          if (confirm(txt('清除目前無法讀取的存檔並重新開始？請先保留原始資料。', 'Delete this unreadable save and start over? Download the original data first.'))) reset()
        }}>{txt('清除損壞的存檔並重新開始', 'Erase damaged save and restart')}</button>}
        {!battle && autoRestartSeconds !== null && <div className="ember-back">
          <span>{txt('即將自動再戰', 'Repeat battle in')} · {autoRestartSeconds} {txt('秒', 's')}</span>
          <button className="ember-party" onClick={stopRestart}>{txt('取消自動再戰', 'Cancel repeat')}</button>
        </div>}
        {tab !== 'trail' && battle && <button className="ember-back" onClick={() => setTab('trail')}>
          <span>← {camp ? txt('回到營地', 'Back to camp') : txt('回到戰鬥', 'Back to battle')}</span>
          <span>{battle.over ? txt('已結算', 'Finished') : paused ? txt('已暫停', 'Paused') : camp ? txt('選擇補給', 'Choose provisions') : auto ? txt('自動戰鬥中', 'Auto battle') : txt('等待指令', 'Awaiting orders')}</span>
        </button>}
        {tab === 'trail' && <fieldset disabled={persistence !== 'ready'}>
          {battle ? <TrailBattle hero={hero} battle={battle} speed={speed} auto={auto} paused={paused} restart={autoRestartSeconds}
            onAuto={toggleAuto} onPause={() => settings({ paused: !paused })} onSpeed={() => settings({ speed: speed === 1 ? 2 : 1 })}
            onPotion={() => update(h => { h.autoPotion = h.autoPotion === false })}
            onGuardMode={() => settings({ autoGuard: !hero.play?.autoGuard })}
            onQuit={quit} onCancel={stopRestart} onChoice={choose}
            onSignature={castSignature} onTactic={setTactic} onOrder={castSkill} onGuard={doGuard} onFocus={focusOn} onDrink={drink} />
            : <TrailMap hero={hero} onMap={openJournal} cursor={cursor} onSelect={setCursor} onPotion={() => update(h => { h.autoPotion = h.autoPotion === false })} onGo={go} onParty={() => setTab('party')} auto={auto} onAuto={toggleAuto} />}
        </fieldset>}
        {tab === 'journal' && <fieldset disabled={persistence !== 'ready'}>
          <Journal hero={hero} initial={questPage} occupied={!!battle && !battle.over} onTravel={viewTrail}
            onTrack={id => update(h => { const g = guildOf(h); g.tracked = g.tracked === id ? undefined : id })}
            onClaim={id => {
              const q = questState(heroRef.current, id)
              if (!q.ready) return
              update(h => { claimQuest(h, id) })
              flash(txt('章節獎勵已領取','Chapter reward claimed') + ' · ' + q.gold + txt(' 金幣、2 瓶生命藥水',' gold, 2 HP potions'))
            }} />
        </fieldset>}
        {tab !== 'trail' && tab !== 'journal' && <section className="ember-workspace bg-panel">
          {tab !== 'hero' && <div className="rpg-room-heading">
            <Illustration sprite={townArt(tab === 'gear' || tab === 'bag' ? 2 : tab === 'shop' || tab==='gacha' ? 3 : tab==='skills' ? 0 : 1)} />
            <h2><Emblem name={tabArt[tab]} size={33} /> {tabs.find(row => row[0] === tab)?.[1]}</h2>
          </div>}
          {!!battle && !battle.over && ['hero', 'party', 'skills', 'gear', 'bag'].includes(tab) && <p className="mb-3 text-xs text-mute">
            {battle.expedition
              ? txt('本次遠征會保留出發時的隊伍與配置。調整將在下次出發生效。', 'This expedition keeps its original party and build. Changes apply on your next departure.')
              : txt('隊員可以隨時替換。裝備、套裝、寵物和配點將在下次出發生效。', 'Switch party members anytime. Gear, sets, pets and training apply on your next departure.')}
          </p>}
          <fieldset disabled={persistence !== 'ready'}>
          {tab === 'hero' && <Profession hero={hero} line={career} onLine={chooseClass} onTactic={setTactic} />}
          {tab === 'hero' && <div className="ember-hero-grid">
        {/* ── 角色 ── */}
        <div className="min-w-0 flex-1 rounded border border-line bg-panel p-3">
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-sm font-bold">{t(hero.name)}</span>
            <span className="text-xs text-mute">Lv.{hero.level}</span>
            <span className="ml-auto text-xs text-amber-700 dark:text-amber-300">🪙 {hero.gold}</span>
          </div>
          {/* 外觀只影響用哪組圖，不動任何數值，所以隨時可以換 */}
          <div className="mb-2 flex items-center gap-1 text-[10px]">
            <span className="text-mute2">{t('外觀')}</span>
            {([['hero', t('男')], ['heroine', t('女')]] as const).map(([look, label]) => (
              <button
                key={look}
                className={`rounded px-2 py-1.5 ${hero.look === look
                  ? 'bg-ink text-invink' : 'border border-line2 text-mute hover:bg-elev'}`}
                onClick={() => update((h) => { h.look = look })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mb-1 text-[10px] text-mute2">{t('經驗')} {hero.xp} / {xpNeed}</div>
          <Bar v={hero.xp} max={xpNeed} color="#a78bfa" />
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-mute">
            <div>{t('生命')} <span className="text-ink2">{stats.hpMax}</span></div>
            <div>{t('魔力')} <span className="text-ink2">{stats.mpMax}</span></div>
            <div>{t('攻擊')} <span className="text-ink2">{stats.atk}</span></div>
            <div>{t('防禦')} <span className="text-ink2">{stats.def}</span></div>
            <div>{t('暴擊')} <span className="text-ink2">{(stats.crit * 100).toFixed(1)}%</span></div>
            <div>{t('急速')} <span className="text-ink2">{(stats.haste * 100).toFixed(1)}%</span></div>
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <div className="mb-1 text-[10px] text-mute2">{t('屬性點：{n}（這一套）', { n: attrPts })}</div>
            <div className="flex flex-wrap gap-1.5">
              {ATTRS.map((a) => (
                <button
                  key={a}
                  className="rounded border border-line2 px-1.5 py-1 text-xs hover:bg-elev disabled:opacity-60 dark:disabled:opacity-40"
                  disabled={attrPts <= 0}
                  onClick={() => addAttr(a)}
                >
                  {t(ATTR_NAME[a])} {stats.attrs[a]} <span className="text-emerald-700 dark:text-emerald-400">+</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <div className="mb-1 text-[10px] text-mute2">{t('套裝（裝備 + 技能 + 屬性整組切換）')}</div>
            <div className="flex gap-1.5">
              {hero.loadouts.map((l, i) => (
                <button
                  key={i}
                  className={`flex-1 rounded px-2 py-1 text-xs ${i === hero.active ? 'bg-ink text-invink' : 'border border-line2 text-ink3 hover:bg-elev'}`}
                  onClick={() => update((h) => { h.active = i })}
                >
                  {t(l.name)}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] text-mute3">
            <span>{t('擊殺')} {hero.kills} · {t('陣亡')} {hero.deaths}</span>
            <button className="rounded px-2 py-1.5 hover:bg-elev hover:text-ink3" onClick={() => setPendingReset(true)}>{t('重置')}</button>
          </div>
          {pendingReset && <div className="mt-2 space-y-2 rounded border border-red-400 p-3 text-sm" role="alert">
            <p>{txt('確定清除角色、夥伴、裝備和遠征紀錄嗎？這個動作無法復原。', 'Erase this hero, party, items and expedition records? This cannot be undone.')}</p>
            <button className="mr-3 rounded border border-line2 px-3 py-2" onClick={() => setPendingReset(false)}>{txt('取消', 'Cancel')}</button>
            <button className="rounded bg-red-700 px-3 py-2 text-white" onClick={reset}>{txt('清除存檔', 'Erase save')}</button>
          </div>}
        </div>
            <div className="ember-train">
              <span className="ember-kicker">{txt('快速培養', 'QUICK TRAINING')}</span>
              <h3>{t(lo.name)}</h3>
              <p>{txt('分配這套配置的剩餘點數，保留已學會的技能與屬性。每 3 點屬性分 1 點給體質。', 'Spend unused points in this set. Keep existing skills and attributes. Every third point goes to vitality.')}</p>
              <div className="ember-paths">
                {LINES.map(line => <button key={line} aria-pressed={trainingLine === line} onClick={() => setTrainingLine(line)}>{t(LINE_NAME[line])}</button>)}
              </div>
              <dl>
                <div><dt>{t(ATTR_NAME[plan.primary])}</dt><dd>{stats.attrs[plan.primary]} → {stats.attrs[plan.primary] + plan.points - plan.vital}</dd></div>
                <div><dt>{t(ATTR_NAME.vit)}</dt><dd>{stats.attrs.vit} → {stats.attrs.vit + plan.vital}</dd></div>
                <div><dt>{txt('技能點', 'Skill points')}</dt><dd>+{plan.spent}</dd></div>
              </dl>
              <button className="ember-cta" onClick={train} disabled={plan.points + plan.spent === 0}>
                {plan.points + plan.spent === 0 ? txt('沒有可分配的點數', 'No points to spend') : txt('套用配點', 'Apply training')}
              </button>
            </div>
          </div>}
          {tab === 'party' && <>
        {/* ── 隊伍 ── */}
        <div className="min-w-0 flex-1 rounded border border-line bg-panel p-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-xs font-medium tracking-widest text-mute">{t('🤝 AI 夥伴')}</span>
            <button
              className="ml-auto rounded border border-line2 px-2 py-1 text-[10px] text-mute hover:bg-elev"
              onClick={() => setParty(autoParty(cap))}
            >
              {t('自動組隊')}
            </button>
            {party.length > 0 && (
              <button className="rounded border border-line2 px-2 py-1 text-[10px] text-mute hover:bg-elev" onClick={() => setParty([])}>
                {t('解散')}
              </button>
            )}
          </div>
          <div className="ember-members">
            {(hero.roster ?? []).map((r) => {
              const k = ALLY_BY_ID[r.kind]
              if (!k) return null
              const joined = party.includes(r.id)
              // AI 龍才有本機工具狀態可以顯示；人形夥伴顯示稀有度
              const tail = joined ? t('已入隊')
                : k.cat === 'ai' ? allyState(r.kind).why : t(RARITY_NAME[k.rarity])
              // 隊伍滿了就按不動。不擋的話 setParty 會默默把他切掉 ——
              // 按了有反應但人沒進來，那比按不動更難懂。
              const full = !joined && slotsLeft <= 0
              return (
                <button
                  key={r.id}
                  disabled={full}
                  title={full
                    ? t('隊伍已滿（上限 {cap} 人，含你）。要換人先把某個夥伴請下場', { cap })
                    : `${t(k.desc)} · ${t(ALLY_CAT_NAME[k.cat])} · ${t(ALLY_ROLE_NAME[k.role])}`
                      + ` · Lv.${r.level} ${k.secret ? t('（跟著你的等級）') : `${r.xp}/${recruitXpForLevel(r.level)}`}`}
                  className={`flex items-center gap-1.5 rounded border px-2 py-1 text-left text-xs ${joined ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40' : 'border-line hover:bg-elev'} ${full ? 'opacity-45' : ''}`}
                  onClick={() => setParty((p) => (joined ? p.filter((x) => x !== r.id) : [...p, r.id]))}
                >
                  <MemberPortrait kind={r.kind} />
                  {/* 彩蛋夥伴給一個記號。神話色在清單裡跟傳說的金色很接近，
                      光靠顏色分不出「這隻是解鎖來的、不能重複取得」。 */}
                  {k.secret && <span className="flex-none" style={{ color: tone(RARITY_COLOR.mythic) }}>✦</span>}
                  <span className="h-2 w-2 flex-none rounded-full" style={{ background: tone(k.color) }} />
                  <span className="flex-none font-medium" style={{ color: k.cat === 'human' ? tone(RARITY_COLOR[k.rarity]) : undefined }}>{t(k.name)}</span>
                  <span className="flex-none rounded px-1 text-[9px]" style={{ color: tone(ALLY_ROLE_COLOR[k.role]), border: `1px solid ${tone(ALLY_ROLE_COLOR[k.role])}55` }}>
                    {t(ALLY_ROLE_NAME[k.role])}
                  </span>
                  <span className="flex-none text-[10px]" style={{ color: tone(LINE_COLOR[k.line]) }}>{t(LINE_NAME[k.line])}</span>
                  <span className="flex-none text-[10px] text-mute">Lv.{r.level}</span>
                  <span className="ml-auto truncate text-[10px] text-mute2">{tail}</span>
                </button>
              )
            })}
          </div>
          {/* 人數與上限。上限做成可設定而不是寫死，是因為這件事沒有唯一正解：
              人少每個夥伴的存在感強、回合跑得快；人多容錯高、畫面熱鬧。
              那是口味不是平衡問題。 */}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-mute3">
            <span>{t('隊伍 {n} / {cap} 人（含你）', { n: party.length + 1, cap })}</span>
            <label className="ml-auto flex items-center gap-1">
              <span>{t('上限')}</span>
              <select
                className="rounded border border-line2 bg-transparent px-1 py-0.5 text-[10px] text-ink2"
                value={cap}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  update((h) => { h.partyCap = next })
                  // 調小之後把超出的人請下場。留著的話畫面顯示「5 / 3 人」，
                  // 而且下一場真的會帶五個 —— 那個設定就變成假的。
                  if (partyRef.current.length > next - 1) setParty(partyRef.current.slice(0, next - 1))
                }}
              >
                {Array.from({ length: PARTY_CAP_MAX - PARTY_CAP_MIN + 1 }, (_, i) => PARTY_CAP_MIN + i)
                  .map((n) => <option key={n} value={n}>{t('{n} 人', { n })}</option>)}
              </select>
            </label>
          </div>

          {/* ── 彩蛋夥伴：沒解鎖也看得到線索 ──
              全部藏起來的話，玩家不會知道有這回事，也就不會去追。
              給線索但不說死，跟彩蛋技能同一套原則。 */}
          {SECRET_ALLIES.some((k) => !hasSecretAlly(hero, k.id)) && (
            <div className="mt-2 border-t border-line pt-2">
              <div className="mb-1 text-[10px] text-mute2">{t('✦ 還沒現身的夥伴')}</div>
              <div className="flex flex-col gap-0.5">
                {SECRET_ALLIES.filter((k) => !hasSecretAlly(hero, k.id)).map((k) => (
                  <div key={k.id} className="flex items-baseline gap-1.5 text-[10px] text-mute3">
                    <span className="flex-none" style={{ color: tone(RARITY_COLOR.mythic) }}>✦</span>
                    <span className="min-w-0 flex-1">{t(k.secret?.hint ?? '')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── 寵物 ── */}
          <div className="mt-3 border-t border-line pt-2">
            <div className="mb-1 flex items-center gap-2">
              <span className="text-xs font-medium tracking-widest text-mute">{t('🐾 寵物')}</span>
              <span className="text-[10px] text-mute3">{t('打王有機會遇到')}</span>
            </div>
            {hero.pets.length === 0 && (
              <div className="text-[11px] text-mute3">{t('還沒有寵物。去打地城的王試試')}</div>
            )}
            <div className="flex flex-col gap-1">
              {hero.pets.map((p) => {
                const on = hero.activePet === p.id
                return (
                  <button
                    key={p.id}
                    title={t(p.desc)}
                    onClick={() => update((h) => { h.activePet = h.activePet === p.id ? undefined : p.id })}
                    className={`flex items-center gap-2 rounded border px-2 py-1 text-left text-[11px] ${
                      on ? 'border-pink-400/70 bg-pink-100 dark:bg-pink-400/10' : 'border-line hover:bg-elev'
                    }`}
                  >
                    <PetIcon art={p.art} />
                    <span className={on ? 'text-pink-700 dark:text-pink-200' : 'text-ink3'}>{t(p.name)}</span>
                    <span className="text-mute2">Lv.{p.level}</span>
                    <span className="text-mute3">{p.xp}/{petXpForLevel(p.level)}</span>
                    {on && <span className="ml-auto text-pink-700 dark:text-pink-300">{t('出戰中')}</span>}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
          </>}
        {tab === 'skills' && <SkillBook hero={hero} career={career} haste={stats.haste} onTrain={addSkill} />}

        {tab === 'gear' && (
          <div className="gear-room">
            <div className="gear-statline">
              <b>{t(lo.name)} · Lv.{hero.level}</b>
              <span>{t('攻擊')} {stats.atk} · {t('防禦')} {stats.def} · {t('生命')} {stats.hpMax}</span>
              <button className="rounded bg-emerald-700 px-3 py-1 text-sm text-white hover:bg-emerald-600" onClick={equipBest}>
                {t('⚡ 一鍵擇優裝備')}
              </button>
            </div>
            <div className="gear-doll">
              <div className="gear-figure">
                <Illustration className="gear-backdrop" sprite={townArt(2)} />
                <Illustration className="gear-standing" sprite={playerArt(hero.look,career)} />
                <b>{CALLINGS[career].name[en ? 1 : 0]}</b>
              </div>
              {SLOTS.map((s, index) => {
                const it = itemById(hero, lo.equipped[s])
                const count = forSlot(hero,s)
                return <div className="gear-slot" key={s} data-equipment={s}
                  style={{ gridColumn: index < 4 ? 1 : 3, gridRow: index%4 + 1 }}>
                  <button type="button" data-choose-slot={s} onClick={() => {
                    setFSlot(s)
                    setFUpgrade(false)
                    setFRarity('all')
                    setCompareId('')
                    setTab('bag')
                  }}>
                    {it ? <ItemIcon it={it} size={48} /> : <Illustration className="gear-empty" sprite={equipmentArt(SLOT_ICON[s])}/>}
                    <span>
                      <small>{t(SLOT_NAME[s])} · {count} {txt('件','items')}</small>
                      <strong>{it ? itemLabel(it.name) + (it.plus ? ' +' + it.plus : '') : t('（空）')}</strong>
                      <small>{it ? t(RARITY_NAME[it.rarity]) + ' · iLv ' + it.ilvl : t('挑選')}</small>
                    </span><b>›</b>
                  </button>
                  {it && <button type="button" className="gear-takeoff" onClick={()=>unequip(s)}>{t('卸下')}</button>}
                </div>
              })}
            </div>
          </div>
        )}
        {tab === 'bag' && (
          <>
            {/* 篩選列 */}
            <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-line pb-2 text-xs">
              <select
                className="rounded border border-line2 bg-panel px-1.5 py-0.5"
                value={fSlot} onChange={(e) => setFSlot(e.target.value as Slot | 'all')}
              >
                <option value="all">{t('全部部位')}</option>
                {SLOTS.map((s2) => <option key={s2} value={s2}>{t(SLOT_NAME[s2])}</option>)}
              </select>
              <select
                className="rounded border border-line2 bg-panel px-1.5 py-0.5"
                value={fRarity} onChange={(e) => setFRarity(e.target.value as Rarity | 'all')}
              >
                <option value="all">{t('全部品質')}</option>
                {RARITY_ORDER.map((r) => <option key={r} value={r}>{t(RARITY_NAME[r])}</option>)}
              </select>
              <select
                className="rounded border border-line2 bg-panel px-1.5 py-0.5"
                value={fSort} onChange={(e) => setFSort(e.target.value as 'score' | 'ilvl' | 'rarity')}
              >
                <option value="score">{t('依分數')}</option>
                <option value="ilvl">{t('依等級')}</option>
                <option value="rarity">{t('依品質')}</option>
              </select>
              <label className="flex items-center gap-1 text-mute">
                <input type="checkbox" checked={fUpgrade} onChange={(e) => setFUpgrade(e.target.checked)} />
                {t('只看可升級')}
              </label>
              <span className="text-mute3">{bagView.length} / {hero.bag.length}</span>
              <button
                className="ml-auto rounded bg-emerald-700 px-2 py-0.5 text-white hover:bg-emerald-600"
                onClick={equipBest}
              >
                {t('⚡ 一鍵擇優裝備')}
              </button>
              <button
                className="rounded border border-line2 px-2 py-0.5 text-mute hover:bg-elev"
                title={t('每個部位保留最好的三件與裝備中的，其餘賣掉')}
                onClick={sellJunk}
              >
                {t('🧹 清雜物')}
              </button>
            </div>

            <div ref={bagListRef} className="flex max-h-[52vh] flex-col gap-1 overflow-y-auto">
              {hero.bag.length === 0 && <div className="text-xs text-mute2">{t('背包空空的，去打點怪吧')}</div>}
              {hero.bag.length > 0 && bagView.length === 0 && (
                <div className="text-xs text-mute2">{t('沒有符合篩選條件的裝備')}</div>
              )}
              {bagView.map((it) => {
                const equipped = Object.values(lo.equipped).includes(it.id)
                const inUse = hero.loadouts.some(l => Object.values(l.equipped).includes(it.id))
                const better = !equipped && isUpgrade(hero, it)
                // 強化結果的色調：減少動態模式下震動與粒子都不出現，
                // 顏色是那種模式裡唯一看得見結果的線索
                const fxTone = enhFx?.id === it.id
                  ? enhFx.outcome === 'up'
                    ? 'border-amber-400 bg-amber-400/10 dark:border-amber-500/70'
                    : enhFx.outcome === 'down'
                      ? 'border-sky-400 bg-sky-400/10 dark:border-sky-500/70'
                      : 'border-line'
                  : 'border-line'
                return (
                  <div key={it.id} data-enh-row className={`flex flex-wrap items-center gap-2 rounded border px-2 py-1 text-xs ${fxTone}`}>
                    <ItemIcon it={it} />
                    <span className="w-12 flex-none text-mute2">{t(SLOT_NAME[it.slot])}</span>
                    <div className="gear-info"><ItemLine it={it} /></div>
                    <button type="button" className="gear-compare" aria-expanded={compareId===it.id}
                      onClick={()=>setCompareId(compareId===it.id ? '' : it.id)}>
                      {compareId===it.id ? txt('收合','Close') : txt('比較','Compare')}
                    </button>
                    {better && <span className="flex-none text-emerald-700 dark:text-emerald-400" title={t('比目前裝著的好')}>▲</span>}
                    <span className="flex-none text-mute3">{itemScore(it)}</span>
                    <button
                      className="flex-none text-amber-700 dark:text-amber-400/90 hover:text-amber-300 disabled:opacity-50 dark:disabled:opacity-30"
                      disabled={enhancing || !canEnhance(it) || (it.plus ?? 0) >= MAX_PLUS}
                      title={it.locked ? t('請先解除裝備鎖定') : !canEnhance(it)
                        ? t(CANNOT_ENHANCE_MSG)
                        : t('強化到 +{p}：成功 {s}%，碎裂 {d}%，費用 {g} 金', {
                          p: (it.plus ?? 0) + 1,
                          s: Math.round(odds(it.plus ?? 0, hero).success * 100),
                          d: Math.round(odds(it.plus ?? 0, hero).destroy * 100),
                          g: enhanceCost(it),
                        })}
                      onClick={(e) => doEnhance(it, false, e.currentTarget)}
                    >⚒</button>
                    {canEnhance(it) && !!(hero.tickets?.protect ?? 0) && odds(it.plus ?? 0, hero).destroy > 0 && (
                      <button
                        className="flex-none text-sky-700 dark:text-sky-400/90 hover:text-sky-300 disabled:opacity-50 dark:disabled:opacity-30"
                        disabled={enhancing}
                        title={t('用一張保護符強化：失敗也不會碎（剩 {n} 張）', { n: hero.tickets?.protect ?? 0 })}
                        onClick={(e) => doEnhance(it, true, e.currentTarget)}
                      >🛡️</button>
                    )}
                    {!equipped && <button className="flex-none text-emerald-700 dark:text-emerald-400 hover:text-emerald-300" onClick={() => equip(it)}>{t('裝備')}</button>}
                    <button disabled={enhancing} className="rounded border border-line2 px-2 py-1 hover:bg-elev"
                      aria-pressed={!!it.locked} title={txt('鎖定後無法販售或強化', 'Locked items cannot be sold or enhanced')}
                      onClick={() => update(h => {
                        const item = itemById(h, it.id)
                        if (item) item.locked = !item.locked
                      })}>{it.locked ? txt('已鎖定', 'Locked') : txt('鎖定', 'Lock')}</button>
                    {!inUse && !it.unique && !it.locked && <button disabled={enhancing} className="flex-none text-mute2 hover:text-red-400" onClick={() => sell(it)}>{t('賣')}</button>}
                    {!equipped && inUse && <span className="flex-none text-mute2">{txt('其他套裝', 'Other set')}</span>}
                    {equipped && <span className="flex-none text-mute3">{t('使用中')}</span>}
                    {compareId===it.id && <ComparePanel hero={hero} it={it} />}
                  </div>
                )
              })}
            </div>

            {/* 強化特效層。畫在清單外面、用點擊當下的螢幕座標定位：
                碎裝的列會立刻從清單裡消失，特效不能掛在列裡面跟著死。
                退級只震動不上粒子，不需要畫布。 */}
            {enhFx && enhFxArea && !enhFx.reduced && enhFx.outcome !== 'down' && (
              <canvas
                ref={enhFxCanvasRef}
                aria-hidden
                className="pointer-events-none fixed z-50"
                style={{ left: enhFxArea.x, top: enhFxArea.y, width: enhFxArea.w, height: enhFxArea.h }}
              />
            )}
            {/* 減少動態模式的碎裂：不閃不炸，只把紅框留在原地一下，
                讓「東西沒了」至少有個顏色上的交代 */}
            {enhFx && enhFx.reduced && enhFx.outcome === 'destroy' && (
              <div
                aria-hidden
                className="pointer-events-none fixed z-50 rounded border-2 border-red-500/70 bg-red-500/15"
                style={{ left: enhFx.rect.x - 2, top: enhFx.rect.y - 2, width: enhFx.rect.w + 4, height: enhFx.rect.h + 4 }}
              />
            )}
          </>
        )}

        {tab === 'shop' && (
          <>
            <div className="mb-2 text-[11px] text-mute2">
              {t('身上有 {n} 金。價格會隨等級走，所以任何時候都買得起一點東西。', { n: hero.gold })}
            </div>
            <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
              {SHOP.map((e) => {
                const price = e.price(hero)
                const why = e.blocked?.(hero)
                const poor = hero.gold < price
                return (
                  <button
                    key={e.id}
                    onClick={() => buy(e)}
                    disabled={!!why}
                    title={t(e.desc)}
                    className={`flex flex-col gap-0.5 rounded border px-2.5 py-2 text-left ${
                      why ? 'border-line opacity-40'
                        : poor ? 'border-line hover:bg-elev'
                          : 'border-amber-300 dark:border-amber-700/50 hover:bg-amber-950/30'}`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span>{e.icon}</span>
                      <span className="font-medium text-ink2">{t(e.name)}</span>
                      <span className={`ml-auto ${poor ? 'text-mute3' : 'text-amber-700 dark:text-amber-300'}`}>🪙 {price}</span>
                    </div>
                    <div className="text-[10px] leading-snug text-mute2">{why ? t(why) : t(e.desc)}</div>
                  </button>
                )
              })}
            </div>
          </>
        )}

        {tab === 'gacha' && (
          <>
            <div className="mb-2 text-[11px] text-mute2">
              {t('券打王與超級菁英會掉，也能在商店買。有券優先用券，沒券才扣金幣。十連付九抽的錢，最後一抽保底稀有。')}
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {([
                ['ally', t('🎴 夥伴招募'), hero.tickets?.ally ?? 0, ALLY_PULL_GOLD, rollAllies,
                  t('抽人形夥伴。重複不會浪費，會轉成那一隻的經驗')],
                ['gear', t('⚔️ 裝備召喚'), hero.tickets?.gear ?? 0, GEAR_PULL_GOLD, rollGear,
                  t('抽裝備。有低機率直接掉獨一無二的彩蛋裝備')],
              ] as const).map(([key, title, tickets, price, fn, desc]) => {
                const cost1 = pullCost(1, tickets, price)
                const cost10 = pullCost(TEN, tickets, price)
                return (
                  <div key={key} className="rounded border border-line bg-app/50 p-3">
                    <div className="mb-1 flex items-center gap-2 text-xs">
                      <span className="font-medium text-ink2">{title}</span>
                      <span className="ml-auto text-mute2">{t('券 {n} 張', { n: tickets })}</span>
                    </div>
                    <div className="mb-2 text-[10px] leading-snug text-mute2">{desc}</div>
                    <div className="flex gap-2">
                      <button
                        className="flex-1 rounded border border-amber-300 dark:border-amber-700/60 px-2 py-1 text-xs text-amber-700 dark:text-amber-200 hover:bg-amber-950/40"
                        onClick={() => fn(1)}
                      >
                        {pullButtonLabel(t('單抽'), cost1)}
                      </button>
                      <button
                        className="flex-1 rounded border border-amber-300 dark:border-amber-700/60 px-2 py-1 text-xs text-amber-700 dark:text-amber-200 hover:bg-amber-950/40"
                        onClick={() => fn(TEN)}
                      >
                        {pullButtonLabel(t('十連'), cost10)}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            {pulls.length > 0 && (
              <div className="mt-3 border-t border-line pt-2">
                <div className="mb-1 text-[10px] tracking-widest text-mute2">{t('抽卡結果')}</div>
                <div className="grid gap-1 md:grid-cols-2 lg:grid-cols-5">
                  {pulls.map((r, i) => (
                    <div key={i} className="rounded border border-line px-2 py-1 text-[11px]">
                      <div className="truncate" style={{ color: tone(r.color) }}>{r.label}</div>
                      <div className="truncate text-[10px] text-mute2">{r.note}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'secret' && (
          <>
            <div className="mb-2 text-[11px] text-mute2">
              {t('藏起來的常駐技能。條件都做得到，但不會不小心達成 —— 沒解鎖時只給線索，自己去湊。')}
            </div>
            <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
              {SECRETS.map((sc) => {
                const got = hero.secrets?.includes(sc.id)
                return (
                  <div
                    key={sc.id}
                    className={`rounded border px-2.5 py-2 ${got ? 'border-violet-300 dark:border-violet-500/60 bg-violet-50 dark:bg-violet-950/25' : 'border-line'}`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span>{got ? '🔮' : '🔒'}</span>
                      <span className={got ? 'font-medium text-violet-700 dark:text-violet-200' : 'text-mute2'}>
                        {got ? t(sc.name) : t('？？？')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] leading-snug text-mute2">
                      {got ? t(sc.desc) : t(sc.hint)}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-2 text-[10px] text-mute3">
              {t('目前：連續陣亡 {a} · 暴擊 {b} · 超級菁英 {c} · 無藥水通關 {d} · 強化碎裂 {e}', {
                a: hero.tally?.deathStreak ?? 0, b: hero.tally?.crits ?? 0,
                c: hero.tally?.superKills ?? 0, d: hero.tally?.cleanClears ?? 0,
                e: hero.tally?.breaks ?? 0,
              })}
            </div>
          </>
        )}
          </fieldset>
          {tab === 'hero' && persistence === 'ready' && <AdventureSave hero={hero} battle={battle} status={persistence} onRestore={restore} />}
        </section>}
      </div>
    </div>
  )
}
