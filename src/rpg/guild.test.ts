import { describe, expect, it } from 'vitest'
import { commitOrder, commitSignature, collect, computeStats, cooldownTurns, manaCost, guard, newHero, rollItem, startExpedition, stepBattle, stepTurn } from './engine'
import { CALLINGS, claimQuest, guildOf, masteryRank, normalizeGuild, questState, STORY } from './guild'
import { TRAILS } from './expedition'
import { DUNGEONS, MONSTERS, PET_KINDS, SKILLS_OF_LINE } from './data'
import { ALLY_KINDS } from './allies'
import { frameOf, playerArt, skillArt, unitArt, zoneArt } from './artwork'
import { compareGear } from './compareGear'
import { LINES } from './types'
import { exportBackup, previewBackup } from './backup'

describe('guild records and progression', () => {
  it('rewards a prior clear exactly once, even after export and reload', () => {
    const h = newHero()
    expect(claimQuest(h, 'unknown')).toBe(false)
    expect(claimQuest(h, 'meadow')).toBe(false)
    h.trails = { records: { 'meadow/normal': { wins: 4, stars: 7, bestTurns: 6 } } }
    const originalGold = h.gold
    const oldPotions = h.potions.hp
    const tickets = { ...h.tickets }
    guildOf(h).tracked = 'meadow'
    expect(claimQuest(h,'meadow')).toBe(true)
    expect(h.guild?.tracked).toBeUndefined()
    expect(h.gold).toBe(originalGold + 55)
    expect(h.potions.hp).toBe(oldPotions + 2)
    expect(h.tickets).toEqual(tickets)
    const fresh = previewBackup(exportBackup(h,null)).hero
    expect(questState(fresh,'meadow').claimed).toBe(true)
    expect(claimQuest(fresh,'meadow')).toBe(false)
    expect(fresh.gold).toBe(originalGold + 55)
  })
  it('keeps only recognized, nonnegative fields from a damaged book', () => {
    const guild = normalizeGuild({ path: 'evil', tactic: 'no', mastery: { melee: -5, magic: 34.2, faith: 5 }, tracked: 'no', redeemed: ['meadow','meadow','none'] } as never)
    expect(guild).toEqual({ tactic: 'manual', mastery: { faith:5 }, redeemed:['meadow'] })
    expect([0,11,12,40,100,250,1000].map(masteryRank)).toEqual([1,1,2,3,4,5,5])
  })
  it('counts kills for the class at departure and not a class changed mid-run', () => {
    const h = newHero()
    const old = structuredClone(h.loadouts)
    guildOf(h).path = 'magic'
    const b = startExpedition(h,'meadow',[])
    guildOf(h).path = 'melee'
    b.hero.atk = 100000
    stepBattle(b,h)
    collect(h,b)
    collect(h,b)
    expect(b.artState).toMatchObject({ path:'magic', charge:25 })
    expect(h.guild?.mastery).toEqual({ magic:1 })
    expect(h.loadouts).toEqual(old)
    expect(startExpedition(h,'meadow',[]).artState?.path).toBe('melee')
  })
})

describe('signature commands', () => {
  it.each(LINES)('resolves exactly one %s signature in the existing turn queue', path => {
    const hero = newHero()
    hero.autoPotion = false
    guildOf(hero).path = path
    const b = startExpedition(hero,'meadow',[])
    const foe = b.foes[0]
    foe.hp = foe.hpMax = 9999
    b.foes.push({ ...structuredClone(foe),uid:'other' })
    b.hero.hp = 50
    b.hero.mp = 10
    expect(commitSignature(b)).toBe(false)
    b.artState!.charge = 100
    expect(commitSignature(b)).toBe(true)
    expect(commitOrder(b,null)).toBe(false)
    expect(commitSignature(b)).toBe(false)
    const restored = previewBackup(exportBackup(hero,b))
    const run = restored.battle!
    expect(stepTurn(run,restored.hero)).toBe(true)
    expect(run.tick).toBe(1)
    expect(run.artState!.charge).toBe(0)
    expect(run.foes[0].hp).toBeLessThan(9999)
    expect(run.foes[1].hp < 9999).toBe(path === 'ranged')
    expect(!!run.guarding).toBe(path === 'melee')
    expect(run.hero.mp > 10).toBe(path === 'magic')
    expect(run.hero.hp > 50).toBe(path === 'faith')
    expect(CALLINGS[path].art[0]).toBeTruthy()
    expect(previewBackup(exportBackup(restored.hero,run)).battle?.queue).toEqual(run.queue)
  })
  it('saves full charge for a guardian and will not spend while camping', () => {
    const h = newHero()
    guildOf(h).tactic = 'boss'
    const b = startExpedition(h,'meadow',[])
    b.foes[0].hp = b.foes[0].hpMax = 9999
    b.artState!.charge = 100
    stepBattle(b,h)
    expect(b.artState!.charge).toBe(100)
    b.foes[0].champion = true
    stepBattle(b,h)
    expect(b.artState!.charge).toBe(0)
    b.artState!.charge = 100
    b.expedition!.camp = true
    expect(commitSignature(b)).toBe(false)
    expect(b.artState!.charge).toBe(100)
  })
  it('fills extra charge on a timed block and meters stay capped', () => {
    const h = newHero()
    const b = startExpedition(h,'meadow',[])
    Object.assign(b.foes[0],{ hp: 9999, hpMax:9999, champion:true, charge:1, chargeTarget:'hero' })
    guard(b)
    stepBattle(b,h)
    expect(b.artState!.charge).toBe(50)
    b.artState!.charge=95
    stepBattle(b,h)
    expect(b.artState!.charge).toBe(100)
    guildOf(h).tactic='ready'
    // The knight spends 100, then its granted guard blocks this same turn's heavy hit.
    expect(b.foes[0].charge).toBe(1)
    stepBattle(b,h)
    expect(b.guarding).toBe(false)
    expect(b.foes[0].charge).toBe(0)
    expect(b.artState!.charge).toBe(25)
  })
  it('refuses malformed guild data before applying a backup', () => {
    const raw = JSON.parse(exportBackup(newHero(),null))
    for (const guild of [false,0,[], '']) expect(() => previewBackup(JSON.stringify({...raw,
      hero:{...raw.hero,guild}}))).toThrow('Invalid guild record')
  })
  it('rejects invalid charges in an import and accepts a pre-guild fight', () => {
    const h=newHero()
    const b=startExpedition(h,'meadow',[])
    b.artState!.charge=101
    expect(()=>previewBackup(exportBackup(h,b))).toThrow()
    delete b.artState
    expect(previewBackup(exportBackup(h,b)).battle?.tick).toBe(0)
  })
})

describe('equipment and art', () => {
  it('compares real combat stats without mutating the bag or the other sets', () => {
    const h=newHero()
    const first=h.bag[0]
    const item=rollItem(8,'main','rare','melee')
    h.bag.push(item)
    const before=structuredClone(h)
    const delta=compareGear(h,item)
    expect(h).toEqual(before)
    expect(delta.current).toEqual(first)
    h.loadouts[h.active].equipped.main=item.id
    expect(computeStats(h)).toEqual(delta.after)
    const removal=compareGear(h,item)
    expect(removal.removing).toBe(true)
    delete h.loadouts[h.active].equipped.main
    expect(removal.after).toEqual(computeStats(h))
  })
  it('assigns all sixteen abilities a distinct illustration', () => {
    const cards = LINES.flatMap(line => SKILLS_OF_LINE(line).map(skill => skillArt(skill.id)))
    expect(cards.every(card => card.sheet === 'spells')).toBe(true)
    expect(new Set(cards.map(card => card.cell)).size).toBe(16)
  })

  it('applies each trained buff rank to mana cost without weakening an existing build', () => {
    const h = newHero()
    for (const [id,base] of [['berserk',12], ['ward',10], ['aim',10]] as const) {
      for (let i = 1; i <= 5; i++) expect(manaCost(id,h,{[id]:i})).toBe(base-i+1)
      expect(manaCost(id,null)).toBe(base)
    }
    expect(manaCost('focus',h,{focus:5})).toBe(0)
    expect(manaCost('volley',h,{volley:4})).toBe(manaCost('volley',h,{volley:1}))
    expect(cooldownTurns(8,.25)).toBe(6)
  })

  it('honors departure pricing for manual input and execution after switching builds', () => {
    const h = newHero()
    h.level = 9
    h.loadouts[h.active].skills = {shoot:8,aim:5}
    const b = startExpedition(h,'meadow',[])
    h.loadouts[h.active].skills = {aim:1}
    b.hero.mp = 5
    expect(commitOrder(b,'aim',undefined,h)).toBe(false)
    b.hero.mp++
    expect(commitOrder(b,'aim',undefined,h)).toBe(true)
    const potions = h.potions.mp
    stepTurn(b,h)
    expect(b.hero.effects?.aim).toBe(4)
    expect(b.hero.mp).toBe(0)
    expect(h.potions.mp).toBe(potions)
    expect(manaCost('aim',h)).toBe(10)
  })

  it('has illustrated plates for every zone, enemy, ally, pet and class', () => {
    const locations=[...TRAILS,...DUNGEONS]
    expect(new Set(locations.map(z=>JSON.stringify(zoneArt(z.id)))).size).toBe(13)
    expect(Object.keys(STORY)).toEqual(TRAILS.map(z=>z.id))
    for (const name of [...MONSTERS.map(m=>m.id),...ALLY_KINDS.map(u=>u.art || u.id),...PET_KINDS.map(p=>p.art)]) {
      expect(unitArt(name),name).toBeDefined()
    }
    for (const line of LINES) for (const sex of ['hero','heroine'] as const) {
      const art = playerArt(sex,line,true)
      const frame = frameOf(art,1774,887)
      expect(frame.sx).toBeGreaterThanOrEqual(0)
      expect(frame.sy).toBeGreaterThanOrEqual(0)
      expect(frame.sx+frame.sw).toBeLessThanOrEqual(1774)
      expect(frame.sy+frame.sh).toBeLessThanOrEqual(887)
    }
    expect(unitArt('__proto__')).toBeUndefined()
  })
})
