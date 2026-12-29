import type { Hero, Item, Slot } from './types'
import { activeLoadout, computeStats, itemById } from './engine'

/** Use the combat calculations to compare gear. Preview never mutates the current set. */
export function compareGear(h: Hero, candidate: Item) {
  const active = activeLoadout(h)
  const before = computeStats(h)
  const current = itemById(h, active.equipped[candidate.slot])
  const equipped = { ...active.equipped }
  const removing = current?.id === candidate.id
  if (removing) delete equipped[candidate.slot]
  else equipped[candidate.slot] = candidate.id
  const simulated = { ...h, loadouts: h.loadouts.map((set, index) =>
    index === h.active ? { ...active, equipped } : set) }
  const after = computeStats(simulated)
  return { current, before, after, removing }
}

export function forSlot(hero: Hero, slot: Slot) {
  return hero.bag.filter(item => item.slot === slot).length
}
