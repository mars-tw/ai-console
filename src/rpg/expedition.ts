import { MONSTER_BY_ID, ZONES } from './data'
import type { Battle } from './engine'
import type { Hero, Monster } from './types'

/** A route is part of an existing field, not a new class, wallet or save slot. */
export type TrailTier = 'normal' | 'heroic'
export type CampChoice = 'spring' | 'edge' | 'oath' | 'ward' | 'feast'
export type TrailStage = 1 | 2 | 3
export type TrailRun = {
  tier: TrailTier
  level: number
  stage: TrailStage
  camp: boolean
  choices: CampChoice[]
  tally: { kills: number; gold: number; xp: number; gear: number; potions: number }
}
export type TrailReport = TrailRun['tally'] & {
  zone: string; tier: TrailTier; turns: number; won: boolean
  stars: number; newStars: number; tickets: number; firstClear: boolean
}
export type TrailRecord = { wins: number; stars: number; bestTurns: number }
export type TrailJournal = { records: Record<string, TrailRecord>; last?: TrailReport }

export const TRAILS = [...ZONES].sort((a, b) => a.minLevel - b.minLevel)
export const GUARDIANS: Record<string, string> = {
  meadow: 'boss-ogre', forest: 'boss-lich', ridge: 'boss-wyrm', dunes: 'boss-sandking',
  ruins: 'boss-lich', abyss: 'boss-wyrm', glacier: 'boss-frostjarl', void: 'starseer',
}
export type GuardianTrait = 'heavy' | 'siphon' | 'storm' | 'fury' | 'eclipse'
export const GUARDIAN_TRAITS: Record<string, GuardianTrait> = {
  meadow: 'heavy', forest: 'siphon', ridge: 'storm', dunes: 'fury',
  ruins: 'siphon', abyss: 'fury', glacier: 'storm', void: 'eclipse',
}

const GUARDIAN_TIPS: Record<GuardianTrait, string> = {
  heavy: '重擊前會先蓄力。按 G 格擋，傷害降低 70%。',
  siphon: '吸血重擊會回復傷害量的 60%。格擋可阻止吸血。',
  storm: '風暴會波及其他隊員，造成 40% 傷害。格擋能保護全隊。',
  fury: '生命低於 40% 時，狂怒重擊的傷害提高 30%。',
  eclipse: '日蝕會吸血並奪走 20% 魔力。格擋能阻止這兩種效果。',
}

export const guardianTip = (zone: string) => GUARDIAN_TIPS[GUARDIAN_TRAITS[zone] ?? 'heavy']

export const CAMP_CHOICES: ReadonlyArray<readonly CampChoice[]> = [
  ['spring', 'edge', 'oath'], ['feast', 'ward', 'oath'],
]

export function recordFor(h: Hero, zone: string, tier: TrailTier): TrailRecord {
  const row = h.trails?.records?.[zone + '/' + tier]
  return row ?? { wins: 0, stars: 0, bestTurns: 0 }
}

export function starCount(mask: number): number {
  return Number(!!(mask & 1)) + Number(!!(mask & 2)) + Number(!!(mask & 4))
}

export function journalProgress(h: Hero) {
  let stars = 0, clears = 0
  for (const zone of TRAILS) for (const tier of ['normal', 'heroic'] as const) {
    const mark = recordFor(h, zone.id, tier)
    stars += starCount(mark.stars)
    if (mark.wins) clears++
  }
  return { stars, clears, max: TRAILS.length * 6 }
}

export function canExplore(h: Hero, zone: string, tier: TrailTier) {
  const area = TRAILS.find(z => z.id === zone)
  return !!area && h.level >= area.minLevel &&
    (tier === 'normal' || (tier === 'heroic' && recordFor(h, zone, 'normal').wins > 0))
}

export function recommendedTrail(h: Hero) {
  const open = TRAILS.filter(z => z.minLevel <= h.level)
  return open.find(z => !recordFor(h, z.id, 'normal').wins) ?? open.at(-1) ?? TRAILS[0]
}

export function newTrail(h: Hero, zone: string, tier: TrailTier): TrailRun {
  const area = TRAILS.find(z => z.id === zone)
  if (!area || !canExplore(h, zone, tier)) throw new Error('Trail unavailable')
  return {
    tier, level: tier === 'heroic' ? Math.max(area.minLevel + 1, h.level) : area.minLevel,
    stage: 1, camp: false, choices: [],
    tally: { xp: 0, gold: 0, kills: 0, gear: 0, potions: 0 },
  }
}

export const oaths = (run: TrailRun) => run.choices.filter(choice => choice === 'oath').length
export const trailBounty = (run: TrailRun) => (run.tier === 'heroic' ? 1.4 : 1) * (1 + 0.5 * oaths(run))

/** Build fights at a fixed level for the entire run. Art does not decide rewards. */
export function encounter(zone: string, run: TrailRun): Monster[] {
  const area = TRAILS.find(z => z.id === zone)
  if (!area) throw new Error('Unknown trail')
  const boss = run.stage === 3
  const heroic = run.tier === 'heroic'
  const count = boss ? 1 : run.stage === 1 ? (run.level >= 8 ? 2 : 1) : (run.level >= 14 ? 3 : 2)
  const level = run.level
  // Skill ranks, gear and armor mitigation all grow with level. Use the
  // starting level so that a level-up at camp never changes the next fight.
  const depth = Math.log2(1 + Math.max(level - 2, 0) / 8)
  const strength = 1 + depth * (heroic ? 1.05 : 0.73) * (boss ? 1.4 : 0.75)
  const ferocity = 1 + depth * (heroic ? 0.95 + depth * 0.24 : 0.87)
  const armor = 1 + depth * (heroic ? 0.23 : 0.1)
  const danger = 1 + oaths(run) * 0.2
  return Array.from({ length: count }, (_, i) => {
    const art = boss ? GUARDIANS[zone] : area.monsters[(i + run.stage - 1) % area.monsters.length]
    const base = MONSTER_BY_ID[art]
    return {
      ...base, level, boss,
      hp: Math.round((32 + level * 16) * strength * (boss ? 5.2 : run.stage === 2 ? 1.15 : 1) * danger * (heroic ? 1.55 : 1)),
      atk: Math.round((6 + level * 2.3) * ferocity * (boss ? 1.8 : 1) * danger * (heroic ? 1.32 : 1)),
      def: Math.round((2 + level * 1.1) * armor * (boss ? 1.4 : 1) * (heroic ? 1.3 : 1)),
      xp: Math.round((12 + level * 8) * (boss ? 3.2 : 1)),
      gold: Math.round((5 + level * 4) * (boss ? 3 : 1)),
    }
  })
}

/** Apply a camp choice once. HP, MP and cooldowns carry across all three fights. */
export function chooseAtCamp(b: Battle, choice: CampChoice): boolean {
  const run = b.expedition
  if (!run || !run.camp || run.stage >= 3 || b.over || b.hero.hp <= 0 || b.foes.length
    || run.choices.length !== run.stage - 1 || !CAMP_CHOICES[run.stage - 1].includes(choice)) return false
  for (const unit of [b.hero, ...b.allies, ...(b.pet ? [b.pet] : [])]) {
    if (choice === 'spring' || choice === 'feast') {
      const ratio = choice === 'spring' ? 0.45 : 0.6
      unit.hp = Math.min(unit.hpMax, unit.hp + Math.round(unit.hpMax * ratio))
      unit.mp = Math.min(unit.mpMax, unit.mp + Math.round(unit.mpMax * ratio))
      if (choice === 'feast') unit.cds = {}
    }
    if (choice === 'edge') unit.atk = Math.round(unit.atk * 1.25)
    if (choice === 'ward') {
      unit.def += Math.round(20 + unit.def * 0.5)
      unit.leech = Math.min(0.5, unit.leech + 0.12)
    }
  }
  run.choices.push(choice)
  run.camp = false
  run.stage = run.stage === 1 ? 2 : 3
  b.room = run.stage
  b.focus = undefined
  b.guarding = false
  b.phase = 'input'
  b.queue = []
  b.order = undefined
  return true
}

/** Award each objective once per region and difficulty. The mask is cumulative. */
export function trailReward(h: Hero, b: Battle): TrailReport | null {
  const run = b.expedition
  if (!run || !b.over || !b.result || b.settled) return null
  const won = b.result === 'win' && run.stage === 3 && run.choices.length === 2
  const prior = recordFor(h, b.placeId, run.tier)
  const stars = won ? 1 | (!b.potionUsed ? 2 : 0) | (oaths(run) ? 4 : 0) : 0
  const newStars = stars & ~prior.stars
  const tickets = starCount(newStars)
  const firstClear = won && prior.wins === 0
  const key = b.placeId + '/' + run.tier
  const records = { ...h.trails?.records }
  if (won) {
    records[key] = { wins: prior.wins + 1, stars: prior.stars | stars,
      bestTurns: prior.bestTurns ? Math.min(prior.bestTurns, b.tick) : b.tick }
    b.tickets.gear += tickets
    if (firstClear) b.tickets.ally += 1
  }
  const last: TrailReport = { ...run.tally, zone: b.placeId, tier: run.tier, turns: b.tick, won, stars, newStars, tickets, firstClear }
  h.trails = { records, last }
  return last
}
