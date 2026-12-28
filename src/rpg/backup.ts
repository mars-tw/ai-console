import type { Hero } from './types'
import type { Battle } from './engine'
import { normalizeBattle, normalizeHero } from './save'

const FORMAT = 'ai-console-adventure'
export const FILE_LIMIT = 4 * 1024 * 1024
export interface Backup { hero: Hero; battle: Battle | null }

export function exportBackup(hero: Hero, battle: Battle | null) {
  // Do not dump localStorage or PC settings. Exclude old combat logs and transient animations.
  return JSON.stringify({ game: FORMAT, version: 1, hero,
    battle: battle && !battle.over ? { ...battle, fx: [], log: [] } : null })
}

/** Parse and migrate in memory. No storage writes until the user confirms. */
export function previewBackup(raw: string): Backup {
  if (raw.length > FILE_LIMIT) throw new Error('File too large')
  const data = JSON.parse(raw, (key, value) => {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Invalid property')
    return value
  })
  if (data?.game !== FORMAT || data.version !== 1 || !data.hero || !Object.hasOwn(data, 'battle')) {
    throw new Error('Unknown save format')
  }
  const hero = normalizeHero(data.hero)
  const battle = data.battle === null ? null : normalizeBattle(data.battle)
  if (data.battle !== null && (!battle || !battle.foes.length && !battle.expedition?.camp)) {
    throw new Error('Invalid battle')
  }
  if (hero.play) hero.play.paused = !!battle && !battle.expedition?.camp
  return { hero, battle }
}
