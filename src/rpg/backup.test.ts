import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportBackup, previewBackup } from './backup'
import { collect, commitOrder, leaveCamp, newHero, startBattle, startExpedition, stepBattle, stepTurn } from './engine'
import {
  loadArena, loadBattle, loadHero, loadRestartIntent, recoveryExport, replaceSave, resetHero,
  saveArena, saveBattle, saveHero, saveRestartIntent, saveStatus, saveTurn,
} from './save'
import { _beatOnce, _reset, armRestart, drainPending, setAuto, setMounted, setRestart } from './session'

const HERO = 'ac_rpg_hero_v1'
const BATTLE = 'ac_rpg_battle_v1'
const PENDING = 'ac_rpg_pending_v2'
const memory = new Map<string, string>()
let denyRead = false, failKey = ''
const storage = {
  getItem(k: string) {
    if (denyRead) throw new Error('Read denied')
    return memory.get(k) ?? null
  },
  setItem(k: string, v: string) {
    if (k === failKey) throw new Error('Quota exceeded')
    memory.set(k, v)
  },
  removeItem(k: string) {
    if (k === failKey) throw new Error('Storage disabled')
    memory.delete(k)
  },
}

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn() })
  vi.stubGlobal('localStorage', storage)
  vi.spyOn(Math, 'random').mockReturnValue(.45)
  memory.clear()
  denyRead = false
  failKey = ''
  _reset()
  loadHero()
})
afterEach(() => {
  _reset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('durable turns and backup recovery', () => {
  it.each([HERO, BATTLE])('replays a torn write at %s once, keeping the paired battle', fail => {
    const h = loadHero()
    const b = startExpedition(h, 'meadow', [])
    expect(saveTurn(h, b)).toBe(true)
    b.hero.atk = 100000
    stepBattle(b, h)
    collect(h, b)
    expect(b.expedition?.camp).toBe(true)
    failKey = fail
    expect(saveTurn(h, b)).toBe(false)
    expect(memory.has(PENDING)).toBe(true)
    expect(saveStatus()).toBe('unavailable')
    failKey = ''
    expect(loadHero().gold).toBe(h.gold)
    expect(loadBattle()?.expedition).toEqual(b.expedition)
    expect(loadHero().kills).toBe(1)
    expect(memory.has(PENDING)).toBe(false)
    expect(saveStatus()).toBe('ready')
  })

  it('cannot erase the last good save when the transaction will not fit', () => {
    const old = memory.get(HERO)
    const h = loadHero()
    h.gold = 90
    failKey = PENDING
    expect(saveTurn(h, null)).toBe(false)
    expect(memory.get(HERO)).toBe(old)
    failKey = ''
    expect(saveTurn(h, null)).toBe(true)
    expect(loadHero().gold).toBe(90)
  })

  it('refuses to overwrite the real hero with a temporary one after a read failure', () => {
    const h = loadHero()
    h.gold = 4000
    saveHero(h)
    denyRead = true
    const fallback = loadHero()
    denyRead = false
    expect(saveStatus()).toBe('blocked')
    expect(saveHero(fallback)).toBe(false)
    expect(saveTurn(fallback, null)).toBe(false)
    expect(loadHero().gold).toBe(4000)
  })

  it.each(['{', 'null', '{"level":1,"loadouts":[]}', '{"level":1,"loadouts":[{}],"bag":[null]}'])('preserves invalid hero data %s', raw => {
    memory.set(HERO, raw)
    const h = loadHero()
    expect(saveStatus()).toBe('corrupt')
    expect(saveHero(h)).toBe(false)
    expect(saveBattle(null)).toBe(false)
    expect(memory.get(HERO)).toBe(raw)
    expect(JSON.parse(recoveryExport()).data[HERO]).toBe(raw)
    resetHero()
    expect(saveStatus()).toBe('ready')
  })

  it('does not replace a valid save with a corrupt redo record', () => {
    const before = memory.get(HERO)
    memory.set(PENDING, '{"version":2,"hero":{"level":3,"loadouts":[{}]},"battle":null}')
    loadHero()
    expect(saveStatus()).toBe('corrupt')
    expect(memory.get(HERO)).toBe(before)
    expect(memory.has(PENDING)).toBe(true)
  })

  it('restores camp, build, settings, equipment and progress without host data or combat logs', () => {
    const h = loadHero()
    h.play = { speed: 2, auto: false, autoGuard: true, paused: false }
    h.bag[0].locked = true
    h.party = ['kimi', 'codex']
    const b = startExpedition(h, 'meadow', [])
    b.hero.atk = 100000
    stepBattle(b, h)
    collect(h, b)
    memory.set('unrelated-host-setting', 'private')
    const raw = exportBackup(h, b)
    expect(raw).not.toContain('private')
    expect(recoveryExport()).not.toContain('private')
    const before = [...memory]
    const restored = previewBackup(raw)
    expect([...memory]).toEqual(before)
    expect(restored.battle?.expedition).toEqual(b.expedition)
    expect(restored.battle?.log).toEqual([])
    expect(restored.battle?.fx).toEqual([])
    expect(restored.battle?.build).toEqual(b.build)
    expect(restored.hero.bag[0].locked).toBe(true)
    expect(restored.hero.party).toEqual(h.party)
    expect(restored.hero.play).toEqual(h.play)
    saveArena({ placeId: 'meadow', kind: 'field' })
    saveRestartIntent({ dueAt: 1000 })
    expect(replaceSave(restored.hero, restored.battle)).toBe(true)
    expect(loadArena()).toBeNull()
    expect(loadRestartIntent()).toBeNull()
    expect(loadBattle()?.expedition?.camp).toBe(true)
    expect(memory.get('unrelated-host-setting')).toBe('private')
  })

  it('pauses an imported fight and continues the remaining queue only once', () => {
    const h = loadHero()
    const b = startExpedition(h, 'meadow', [])
    b.foes[0].hp = b.foes[0].hpMax = 1000
    commitOrder(b, null)
    stepTurn(b, h)
    const hp = b.foes[0].hp
    const restored = previewBackup(exportBackup(h, b))
    expect(restored.hero.play?.paused).toBe(true)
    replaceSave(restored.hero, restored.battle)
    _beatOnce()
    expect(loadBattle()?.queue).toEqual(b.queue)
    restored.hero.play!.paused = false
    saveHero(restored.hero)
    _beatOnce()
    expect(loadBattle()?.tick).toBe(1)
    expect(loadBattle()?.foes[0].hp).toBe(hp)
  })

  it('rejects bad file versions, invalid items, unsafe art paths and impossible stages before writing', () => {
    const h = loadHero()
    const data = JSON.parse(exportBackup(h, startExpedition(h, 'meadow', [])))
    const before = [...memory]
    for (const value of [
      {}, { ...data, version: 77 }, { ...data, hero: { ...data.hero, bag: [''] } },
      { ...data, hero: { ...data.hero, level: -1 } },
      { ...data, battle: { ...data.battle, hero: { ...data.battle.hero, art: '../image' } } },
      { ...data, battle: { ...data.battle, expedition: { ...data.battle.expedition, choices: ['ward'] } } },
      { ...data, battle: { ...data.battle, placeId: 'invalid' } },
    ]) expect(() => previewBackup(JSON.stringify(value))).toThrow()
    expect(() => previewBackup('{"__proto__":{}}')).toThrow()
    expect([...memory]).toEqual(before)
  })
})

describe('background handoff', () => {
  it('halts at each camp and never restarts an expedition', () => {
    const h = loadHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.atk = 9000
    saveTurn(h, b)
    setAuto(true)
    setMounted(false)
    setRestart(() => startBattle(h, 'field', 'meadow', []))
    for (let i = 0; i < 10; i++) _beatOnce()
    const camp = loadBattle()!
    expect(camp.expedition?.stage).toBe(1)
    expect(camp.tick).toBe(1)
    expect(loadHero().kills).toBe(1)
    leaveCamp(camp, 'edge')
    saveBattle(camp)
    for (let i = 0; i < 10; i++) _beatOnce()
    const camp2 = loadBattle()!
    expect(camp2.expedition?.stage).toBe(2)
    leaveCamp(camp2, 'oath')
    saveBattle(camp2)
    for (let i = 0; i < 10; i++) _beatOnce()
    expect(loadBattle()).toBeNull()
    expect(loadHero().trails?.last?.won).toBe(true)
    expect(loadHero().trails?.records['meadow/normal'].wins).toBe(1)
    expect(loadRestartIntent()).toBeNull()
    expect(loadArena()).toBeNull()
    armRestart(camp2)
    expect(loadRestartIntent()).toBeNull()
    expect(drainPending().length).toBeLessThanOrEqual(5)
  })

  it('persists auto drinking even on a turn with no kills or rewards', () => {
    const h = newHero()
    const b = startExpedition(h, 'meadow', [])
    b.hero.hp = 10
    b.foes[0].hp = b.foes[0].hpMax = 9999
    saveTurn(h, b)
    _beatOnce()
    expect(loadHero().potions.hp).toBe(2)
    expect(loadHero().kills).toBe(0)
    expect(loadBattle()?.expedition?.tally.potions).toBe(1)
  })

  it('respects paused and manual settings even if the module initially assumes auto', () => {
    const h = loadHero()
    h.play = { speed: 2, auto: true, paused: true, autoGuard: false }
    const b = startExpedition(h, 'meadow', [])
    saveTurn(h, b)
    _beatOnce()
    expect(loadBattle()?.tick).toBe(0)
    h.play = { ...h.play, auto: false, paused: false }
    saveHero(h)
    _beatOnce()
    expect(loadBattle()?.tick).toBe(0)
    h.play.auto = true
    saveHero(h)
    _beatOnce()
    expect(loadBattle()?.tick).toBe(1)
  })
})
