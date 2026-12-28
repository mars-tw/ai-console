import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recruitCombatant } from './allies'
import { MONSTER_BY_ID, SKILL_BY_ID } from './data'
import {
  activeLoadout, attrLeft, collect, commitOrder, drinkPotion, guard, junkOf, leaveCamp, manaCost, needsCollection,
  newHero, rollItem, rollRarity, setFocus, skillLeft, startBattle, startExpedition, stepBattle, stepTurn,
} from './engine'
import type { Battle } from './engine'
import {
  CAMP_CHOICES, GUARDIANS, TRAILS, canExplore, encounter, guardianTip, journalProgress,
  newTrail, recommendedTrail, recordFor, starCount, trailBounty,
} from './expedition'
import { canEnhance, enhance } from './enhance'
import { trainingPlan } from './training'
import { LINES, type Hero } from './types'

beforeEach(() => {
  // Reproducible turns, hits and drops without touching the production RNG.
  let seed = 24037
  vi.spyOn(Math, 'random').mockImplementation(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2 ** 32
  })
})
afterEach(() => { vi.restoreAllMocks() })

function runToStop(b: Battle, h: Hero) {
  for (let i = 0; i < 100 && !b.over && !b.expedition?.camp; i++) {
    stepBattle(b, h)
    if (needsCollection(b)) collect(h, b)
  }
  expect(b.over || b.expedition?.camp).toBe(true)
}

function reachGuardian(zone = 'meadow', allies = false) {
  const h = newHero()
  h.level = 40
  const b = startExpedition(h, zone, allies ? [recruitCombatant(h.roster![0])] : [])
  b.hero.atk = 100000
  runToStop(b, h)
  expect(leaveCamp(b, 'edge')).toBe(true)
  runToStop(b, h)
  expect(leaveCamp(b, 'feast')).toBe(true)
  b.hero.atk = 1
  b.hero.hpMax = b.hero.hp = 100000
  b.hero.mpMax = b.hero.mp = 500
  b.foes[0].hpMax = 20000
  b.foes[0].hp = 10000
  return { h, b }
}

describe('expedition atlas and encounters', () => {
  it('gates areas by level, and Heroic by a clear in that exact region', () => {
    const h = newHero()
    expect(recommendedTrail(h).id).toBe('meadow')
    expect(canExplore(h, 'forest', 'normal')).toBe(false)
    expect(canExplore(h, 'meadow', 'heroic')).toBe(false)
    expect(() => startExpedition(h, 'void', [])).toThrow()
    expect(() => startExpedition(h, 'unknown', [])).toThrow()
    expect(() => startExpedition(h, 'meadow', [], 'heroic')).toThrow()
    h.level = 8
    h.trails = { records: { 'meadow/normal': { wins: 1, bestTurns: 22, stars: 5 } } }
    expect(canExplore(h, 'meadow', 'heroic')).toBe(true)
    expect(canExplore(h, 'forest', 'heroic')).toBe(false)
    expect(recommendedTrail(h).id).toBe('forest')
    expect(journalProgress(h)).toEqual({ stars: 2, clears: 1, max: 48 })
    const run = newTrail(h, 'meadow', 'heroic')
    expect(run.level).toBe(8)
    h.level++
    expect(encounter('meadow', run)[0].level).toBe(8)
    expect(trailBounty(run)).toBeCloseTo(1.4)
  })

  it.each(TRAILS)('can complete both tiers of $id and earn exactly six stars', zone => {
    const h = newHero()
    h.level = zone.minLevel
    h.autoPotion = false
    expect(MONSTER_BY_ID[GUARDIANS[zone.id]]).toBeDefined()
    expect(guardianTip(zone.id)).toBeTruthy()
    for (const tier of ['normal', 'heroic'] as const) {
      const b = startExpedition(h, zone.id, [], tier)
      b.hero.atk = 100000
      b.hero.hpMax = b.hero.hp = 100000
      for (let stage = 1; stage <= 3; stage++) {
        expect(b.room).toBe(stage)
        expect(b.foes.length).toBeGreaterThan(0)
        for (const foe of b.foes) expect(MONSTER_BY_ID[foe.art]).toBeDefined()
        if (stage === 3) expect(b.foes[0].art).toBe(GUARDIANS[zone.id])
        runToStop(b, h)
        if (stage < 3) expect(leaveCamp(b, 'oath')).toBe(true)
      }
      expect(b.result).toBe('win')
      expect(b.expedition?.tally.xp).toBeGreaterThan(0)
      expect(recordFor(h, zone.id, tier)).toEqual({ wins: 1, stars: 7, bestTurns: b.tick })
      expect(h.trails?.last).toMatchObject({ won: true, tickets: 3, tier, firstClear: true })
      expect(needsCollection(b)).toBe(false)
      const before = JSON.stringify(h)
      collect(h, b)
      expect(JSON.stringify(h)).toBe(before)
    }
    expect(journalProgress(h)).toEqual({ stars: 6, clears: 2, max: 48 })
    expect(h.tickets).toMatchObject({ ally: 3, gear: 7 })
  })

  it('keeps prior objectives and best turns without paying twice', () => {
    const { h, b } = reachGuardian()
    h.trails = { records: { 'meadow/normal': { wins: 1, bestTurns: 1, stars: 5 } } }
    const old = { ...h.tickets! }
    b.hero.atk = 100000
    runToStop(b, h)
    expect(recordFor(h, 'meadow', 'normal')).toEqual({ wins: 2, bestTurns: 1, stars: 7 })
    expect(h.trails?.last).toMatchObject({ stars: 3, newStars: 2, firstClear: false, tickets: 1 })
    expect(h.tickets).toMatchObject({ gear: old.gear + 1, ally: old.ally })
    expect(starCount(5)).toBe(2)
  })

  it('records a defeat with no kills and keeps earlier loot', () => {
    const h = newHero()
    h.autoPotion = false
    const b = startExpedition(h, 'meadow', [])
    b.hero.hp = 1
    b.foes[0].hp = b.foes[0].hpMax = 2000
    stepBattle(b, h)
    expect(b.result).toBe('lose')
    expect(needsCollection(b)).toBe(true)
    collect(h, b)
    collect(h, b)
    expect(h.deaths).toBe(1)
    expect(h.trails?.last).toMatchObject({ won: false, kills: 0, tickets: 0, stars: 0 })
    expect(h.trails?.records).toEqual({})
    expect(h.tickets).toMatchObject({ ally: 1, gear: 1 })
  })

  it('only actual potion use removes the clean-run star', () => {
    const { h, b } = reachGuardian()
    expect(drinkPotion(b, h, 'hp')).toBe(false)
    expect(b.expedition?.tally.potions).toBe(0)
    b.hero.mp--
    expect(drinkPotion(b, h, 'mp')).toBe(true)
    b.hero.atk = 100000
    runToStop(b, h)
    expect(h.trails?.last).toMatchObject({ stars: 1, tickets: 1, potions: 1 })
  })
})

describe('camp choices', () => {
  it('waits for one valid choice, blocks combat and carries resources forward', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [recruitCombatant(h.roster![0])])
    expect(leaveCamp(b, 'spring')).toBe(false)
    runToStop(b, h)
    const before = structuredClone(b)
    expect(leaveCamp(b, 'ward')).toBe(false)
    expect(guard(b)).toBe(false)
    expect(commitOrder(b, 'slash')).toBe(false)
    expect(drinkPotion(b, h, 'mp')).toBe(false)
    stepBattle(b, h)
    expect(b).toEqual(before)
    b.allies[0].hp = b.hero.mp = 0
    b.hero.cds.slash = 3
    expect(leaveCamp(b, 'spring')).toBe(true)
    expect(leaveCamp(b, 'edge')).toBe(false)
    expect(b.allies[0].hp).toBe(Math.round(b.allies[0].hpMax * .45))
    expect(b.hero.mp).toBe(Math.round(b.hero.mpMax * .45))
    expect(b.hero.cds.slash).toBe(3)
    runToStop(b, h)
    b.hero.cds.slash = 4
    expect(leaveCamp(b, 'feast')).toBe(true)
    expect(b.hero.cds).toEqual({})
    expect(b.expedition?.choices).toEqual(['spring', 'feast'])
  })

  it('applies equipment-independent buffs only to this run', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    const { atk, def, leech } = b.hero
    runToStop(b, h)
    leaveCamp(b, 'edge')
    expect(b.hero.atk).toBe(Math.round(atk * 1.25))
    runToStop(b, h)
    leaveCamp(b, 'ward')
    expect(b.hero.def).toBe(def + Math.round(20 + def / 2))
    expect(b.hero.leech).toBeCloseTo(leech + .12)
    expect(startExpedition(h, 'meadow', []).hero).toMatchObject({ atk, def, leech })
  })

  it('scales oath risk and reward without affecting a previous encounter', () => {
    const h = newHero()
    const run = newTrail(h, 'meadow', 'normal')
    const original = encounter('meadow', run)[0]
    for (const choices of CAMP_CHOICES) {
      expect(choices).toContain('oath')
      run.choices.push('oath')
    }
    expect(trailBounty(run)).toBe(2)
    const boosted = encounter('meadow', run)[0]
    expect(boosted.hp).toBe(Math.round(original.hp * 1.4))
    expect(boosted.atk).toBeGreaterThan(original.atk)
    expect(original.hp).toBe(48)
  })
})

describe('turns and tactics', () => {
  it('rejects invalid targets, unknown skills, cooldowns and insufficient mana before spending a turn', () => {
    const h = newHero()
    activeLoadout(h).skills = { slash: 3, cleave: 1 }
    const b = startExpedition(h, 'meadow', [])
    expect(commitOrder(b, 'meteor')).toBe(false)
    expect(commitOrder(b, 'slash', 'unknown')).toBe(false)
    b.hero.cds.cleave = 1
    expect(commitOrder(b, 'cleave')).toBe(false)
    b.hero.cds.cleave = 0
    b.hero.mp = manaCost('cleave', h) - 1
    expect(commitOrder(b, 'cleave', undefined, h)).toBe(false)
    expect(b.tick).toBe(0)
    h.secrets!.push('ascetic')
    expect(commitOrder(b, 'cleave', undefined, h)).toBe(true)
    expect(commitOrder(b, null)).toBe(false)
    expect(b.tick).toBe(1)
  })

  it('offers the same cooldown window in manual and automatic play', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.skills = ['cleave']
    b.foes[0].hp = b.foes[0].hpMax = 10000
    stepBattle(b, h)
    const first = b.hero.mp
    for (let i = 1; i < SKILL_BY_ID.cleave.cd; i++) {
      expect(commitOrder(b, 'cleave', undefined, h)).toBe(false)
      stepBattle(b, h)
      expect(b.hero.mp).toBe(first)
    }
    const manual = structuredClone(b)
    expect(commitOrder(manual, 'cleave', undefined, h)).toBe(true)
    stepBattle(manual, h)
    stepBattle(b, h)
    expect(manual.hero.mp).toBe(first - manaCost('cleave', h))
    expect(manual.hero.mp).toBe(b.hero.mp)
  })

  it('switches to auto in mid-turn without attacking twice or skipping enemies', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.foes[0].hp = b.foes[0].hpMax = 1000
    const hp = b.hero.hp
    expect(commitOrder(b, null)).toBe(true)
    expect(stepTurn(b, h)).toBe(true)
    const enemyHP = b.foes[0].hp
    stepBattle(b, h)
    expect(b.foes[0].hp).toBe(enemyHP)
    expect(b.hero.hp).toBeLessThan(hp)
    expect(b.phase).toBe('input')
    expect(b.tick).toBe(1)
    expect(b.log.every(row => !row.text.includes('斬擊'))).toBe(true)
  })

  it('snapshots the active build and spends a guard on the next incoming hit', () => {
    const h = newHero()
    activeLoadout(h).skills.slash = 5
    const b = startBattle(h, 'field', 'meadow', [])
    const before = structuredClone(b.build)
    activeLoadout(h).skills.slash = 1
    activeLoadout(h).attrs.str = 20
    h.active = 1
    expect(b.build).toEqual(before)
    b.foes = [b.foes[0]]
    b.foes[0].hp = b.foes[0].hpMax = 1000
    expect(guard(b)).toBe(true)
    expect(guard(b)).toBe(false)
    stepBattle(b, h)
    expect(b.guarding).toBe(false)
    expect(b.fx.some(fx => fx.kind === 'guard')).toBe(true)
  })

  it('cleave also hits the secondary target and retires a defeated focus', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.skills = ['cleave']
    b.foes.push({ ...structuredClone(b.foes[0]), uid: 'test-second', hp: 1000, hpMax: 1000 })
    b.foes[0].hp = 1
    setFocus(b, b.foes[0].uid)
    expect(commitOrder(b, 'cleave', b.focus, h)).toBe(true)
    stepBattle(b, h)
    expect(b.focus).toBeUndefined()
    expect(b.foes).toHaveLength(1)
    expect(b.foes[0].hp).toBeLessThan(1000)
    expect(b.hero.cds.cleave).toBeGreaterThan(0)
  })

  it('expires a timed effect without permanently changing stats', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.skills = ['aim', 'shoot']
    b.foes[0].hp = b.foes[0].hpMax = 50000
    const base = b.hero.crit
    expect(commitOrder(b, 'aim', undefined, h)).toBe(true)
    stepBattle(b, h)
    expect(b.hero.effects?.aim).toBe(4)
    for (let i = 0; i < 4; i++) stepBattle(b, h)
    expect(b.hero.effects?.aim).toBeUndefined()
    expect(b.hero.crit).toBe(base)
  })

  it('uses a guaranteed critical for snipe', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.skills = ['snipe']
    b.hero.crit = 0
    stepBattle(b, h)
    expect(b.critHits).toBe(1)
  })

  it('targets wounded allies with the healer instead of wasting the spell on a full-health caster', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [recruitCombatant(h.roster![0])])
    b.foes[0].hp = b.foes[0].hpMax = 5000
    b.hero.hp = 40
    h.autoPotion = false
    b.allies[0].skills = ['mend']
    commitOrder(b, null)
    stepTurn(b, h)
    stepTurn(b, h)
    expect(b.hero.hp).toBeGreaterThan(40)
    expect(b.allies[0].hp).toBe(b.allies[0].hpMax)
  })

  it.each(['forest', 'ridge', 'void'])('telegraphs the %s guardian and blocks secondary effects', zone => {
    const { h, b } = reachGuardian(zone, true)
    b.allies[0].skills = []
    b.allies[0].atk = 1
    stepBattle(b, h)
    expect(b.foes[0]).toMatchObject({ charge: 1, chargeTarget: b.hero.uid })
    const guarded = structuredClone(b)
    guard(guarded)
    stepBattle(guarded, h)
    stepBattle(b, h)
    expect(guarded.hero.hp).toBeGreaterThan(b.hero.hp)
    if (zone === 'ridge') expect(guarded.allies[0].hp).toBeGreaterThan(b.allies[0].hp)
    else expect(guarded.foes[0].hp).toBeLessThan(b.foes[0].hp)
    if (zone === 'void') expect(guarded.hero.mp).toBeGreaterThan(b.hero.mp)
    expect(guarded.guarding).toBe(false)
  })

  it('auto guard responds to a charge but does not spend an extra turn', () => {
    const { h, b } = reachGuardian('void')
    h.play = { auto: true, speed: 2, autoGuard: true }
    const tick = b.tick
    stepBattle(b, h)
    stepBattle(b, h)
    expect(b.hero.mp).toBe(b.hero.mpMax)
    expect(b.tick).toBe(tick + 2)
  })
})

describe('training and gear', () => {
  it.each(LINES)('respects the %s prerequisites, caps and previously assigned points', line => {
    const h = newHero()
    h.level = 30
    activeLoadout(h).attrs.dex = 1
    activeLoadout(h).skills.slash = 1
    const before = structuredClone(h)
    const plan = trainingPlan(h, line)
    expect(h).toEqual(before)
    expect(plan.points).toBe(attrLeft(h))
    expect(plan.spent).toBeLessThanOrEqual(skillLeft(h))
    expect(plan.skills.slash).toBeGreaterThanOrEqual(1)
    for (const [id, rank] of Object.entries(plan.skills)) {
      expect(rank).toBeLessThanOrEqual(SKILL_BY_ID[id].maxLv)
      if (id !== 'slash') expect(SKILL_BY_ID[id].line).toBe(line)
    }
    Object.assign(activeLoadout(h), { attrs: plan.attrs, skills: plan.skills })
    expect(attrLeft(h)).toBe(0)
    expect(trainingPlan(h, line).spent).toBe(0)
    expect(h.loadouts.slice(1)).toEqual(before.loadouts.slice(1))
  })

  it('protects locked, unique and off-set equipment from bulk sales', () => {
    const h = newHero()
    for (let i = 0; i < 8; i++) h.bag.push(rollItem(i + 1, 'feet', 'common'))
    h.bag[1].locked = true
    h.bag[2].unique = 'keepsake'
    h.loadouts[2].equipped.feet = h.bag[3].id
    const item = structuredClone(h.bag[1])
    expect(canEnhance(h.bag[1])).toBe(false)
    expect(enhance(h, h.bag[1], false).outcome).toBe('stay')
    expect(h.bag[1]).toEqual(item)
    const { keep, sold } = junkOf(h)
    for (const item of h.bag.slice(0, 4)) expect(keep.has(item.id)).toBe(true)
    expect(sold.length).toBeGreaterThan(0)
  })

  it('a higher drop bonus can improve a roll but never produces mythic gear', () => {
    vi.mocked(Math.random).mockReturnValue(.87)
    expect(rollRarity()).toBe('fine')
    expect(rollRarity(3)).toBe('legend')
    expect(rollRarity(200)).toBe('legend')
  })
})
