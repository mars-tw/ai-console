import { ALLY_BY_ID } from './allies'
import { PET_KINDS, SKILL_BY_ID } from './data'
import type { Battle } from './engine'
import { AFFIX_NAME, ATTRS, LINES, RARITY_NAME, SLOTS } from './types'
import type { Hero, Item } from './types'

export const count = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0
const text = (v: unknown): v is string => typeof v === 'string'
const record = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v)
const textArray = (v: unknown) => Array.isArray(v) && v.every(text)
const positive = (n: unknown) => count(n) && n > 0
const stats = (s: object) => record(s) && Object.values(s).every(count)
const validRank = (skills: Record<string, number>) => stats(skills)
  && Object.keys(skills).every(k => Object.hasOwn(SKILL_BY_ID, k))

function validItem(item: Item) {
  return item && text(item.id) && text(item.name) && SLOTS.includes(item.slot)
    && Object.hasOwn(RARITY_NAME, item.rarity) && (item.line === undefined || LINES.includes(item.line))
    && [item.ilvl, item.atk, item.def, item.plus ?? 0].every(count)
    && Array.isArray(item.affixes) && item.affixes.every(a => a && Object.hasOwn(AFFIX_NAME, a.key) && Number.isFinite(a.value))
    && (item.unique === undefined || text(item.unique))
    && (item.locked === undefined || typeof item.locked === 'boolean')
}

/** Validate after adding defaults from old local saves, before showing or persisting anything. */
export function validateHero(h: Hero) {
  if (!text(h.name) || !['hero', 'heroine'].includes(h.look) || !positive(h.level)
    || ![h.xp, h.gold, h.kills, h.deaths, h.potions.hp, h.potions.mp, h.tickets?.ally, h.tickets?.gear, h.tickets?.protect ?? 0].every(count)
    || !Array.isArray(h.bag) || !h.bag.every(validItem) || new Set(h.bag.map(item => item.id)).size !== h.bag.length
    || !Array.isArray(h.roster) || !h.roster.every(r => r && text(r.id) && Object.hasOwn(ALLY_BY_ID, r.kind) && positive(r.level) && count(r.xp))
    || !Array.isArray(h.pets) || !h.pets.every(p => p && text(p.id) && text(p.name) && text(p.desc)
        && PET_KINDS.some(k => k.art === p.art) && positive(p.level) && count(p.xp))
    || ![h.party, h.secrets, h.uniquesFound ?? [], h.secretAllies ?? []].every(textArray)
    || !h.tally || !stats(h.tally) || !h.loadouts.every(l => l && text(l.name)
      && stats(l.attrs) && validRank(l.skills) && record(l.equipped)
      && Object.keys(l.equipped).every(k => SLOTS.includes(k as typeof SLOTS[number])) && Object.values(l.equipped).every(text))) {
    throw new TypeError('Invalid hero save')
  }
}

export function validBattle(b: Battle) {
  const units = [b.hero, ...b.allies, ...b.foes, ...(b.pet ? [b.pet] : [])]
  if (!count(b.tick) || b.settled || b.hero.hp <= 0 || !textArray(b.queue) || !Array.isArray(b.loot) || !b.loot.every(validItem)
    || ![b.xp, b.gold, b.kills, b.critHits, b.superKills, b.tickets.ally, b.tickets.gear, b.potionDrops.hp, b.potionDrops.mp].every(count)
    || (b.heroLook && !['hero', 'heroine'].includes(b.heroLook))
    || (b.heroWeapon && !LINES.includes(b.heroWeapon))
    || (b.build && (!validRank(b.build.skills) || !Number.isFinite(b.build.haste)
      || !ATTRS.every(attr => Number.isFinite(b.build!.attrs[attr]))))
    || !b.log.every(row => row && text(row.text ?? '') && text(row.kind ?? ''))) return false
  return units.every(unit => unit && text(unit.uid) && text(unit.name) && text(unit.art) && /^[a-z0-9_-]+$/i.test(unit.art)
    && count(unit.hp) && positive(unit.hpMax) && count(unit.mp) && count(unit.mpMax)
    && [unit.atk, unit.def, unit.crit, unit.leech].every(Number.isFinite)
    && stats(unit.cds) && (!unit.effects || stats(unit.effects)) && textArray(unit.skills))
}
