import type { HeroLook, Line } from './types'
import { LINES } from './types'

export type Sprite = {
  sheet: string
  cols: number
  rows: number
  cell: number
  /** Margin at each edge in local cell units, to avoid neighboring art. */
  inset: number
}
export const assetUrl = (sheet: string) => '/office/illustrated/' + sheet + '.webp'
const grid = (sheet: string, cols: number, rows: number, cell: number, inset = .005): Sprite =>
  ({ sheet, cols, rows, cell, inset })
const atlas = (sheet: string, cols: number, keys: string[]) =>
  Object.fromEntries(keys.map((key, i) => [key, grid(sheet, cols, Math.ceil(keys.length / cols), i)])) as Record<string, Sprite>
const zones = {
  meadow: grid('meadow', 1, 1, 0),
  camp: grid('camp', 1, 1, 0),
  ...atlas('lands', 2, ['forest','ridge','dunes','ruins']),
  ...atlas('highlands', 2, ['abyss','glacier','void','cave']),
  ...atlas('dungeons', 2, ['crypt','tomb','lair','rift']),
}
export const zoneArt = (zone: string): Sprite =>
  Object.hasOwn(zones, zone) ? zones[zone as keyof typeof zones] : zones.meadow
const units = {
  ...atlas('beasts', 4, ['slime','rat','wolf','goblin','bandit','golem','wraith','drake']),
  ...atlas('spirits', 3, ['revenant','scarab','sandworm','icewisp','yeti','voidling']),
  ...atlas('guardians', 3, ['boss-ogre','boss-lich','boss-sandking','boss-wyrm','boss-frostjarl','starseer']),
  ...atlas('allies', 4, ['ally-knight','ally-ranger','ally-mage','ally-cleric','ally-rogue','ally-bard','ally-miko','ally-dragoon']),
  ...atlas('dragons', 4, ['kimi','claude','codex','grok','qwen','cursor','gemini','guide']),
  ...atlas('pets', 3, ['pet-slimecat','pet-fluffbird','pet-emberfox','pet-mossturtle','pet-starmoth','compass']),
}
export const unitArt = (art: string): Sprite | undefined => Object.hasOwn(units, art) ? units[art] : undefined
export const playerArt = (look: HeroLook, path: Line, attack = false) =>
  grid(attack ? 'strike' : 'heroes', 4, 2, (look === 'heroine' ? 4 : 0) + Math.max(0, LINES.indexOf(path)))
export const townArt = (room: number) => grid('guild', 2, 2, room)
const equipment = atlas('equipment', 4, [
  'sword','axe','hammer','spear','bow','crossbow','dagger','staff','tome','orb','holy','shield','armor','robe','gloves','boots',
])
export const equipmentArt = (art: string) => art === 'helm' ? iconArt('helmet')
  : art === 'ring' ? equipment.holy : equipment[art] ?? iconArt('bag')

const skills = atlas('spells', 4, [
  'slash','cleave','berserk','execute', 'shoot','volley','aim','snipe',
  'bolt','flame','focus','meteor', 'mend','smite','ward','revive',
])
export const skillArt = (id: string) => Object.hasOwn(skills,id) ? skills[id] : iconArt('book')

const icons = {
  crest: 0, map: 1, helmet: 2, melee: 3, ranged: 4, magic: 5, faith: 6, book: 7, bag: 8,
  hp: 9, mp: 10, gold: 11, quest: 12, star: 13, chest: 14, fire: 15,
}
export type IconName = keyof typeof icons
export const iconArt = (name: IconName) => grid('tokens', 4, 4, icons[name], .009)

export function frameOf(s: Sprite, width: number, height: number) {
  const w = width / s.cols, h = height / s.rows
  const i = s.cell
  const x = i % s.cols, y = Math.floor(i / s.cols)
  // Apply the same cell boundaries in menus, the travel preview and combat.
  if (s.sheet === 'spirits' || s.sheet === 'guardians') {
    // Read only transparent gutters. The ice wisp and yeti do not share
    // the same vertical split as the revenant and beetle above them.
    const edges = s.sheet === 'guardians' ? [0,503,1019,1536]
      : y ? [0,470,1043,1536] : [0,531,1040,1536]
    const split = height * 494 / 1024
    return { sx: width * edges[x] / 1536, sy: y ? split : 0,
      sw: width * (edges[x + 1] - edges[x]) / 1536, sh: y ? height - split : split }
  }
  if (s.sheet === 'heroes') {
    const edges = [0, 453, 887, 1330, 1774]
    const split = height * 440 / 887
    return { sx: width * edges[x] / 1774, sy: y ? split : 0,
      sw: width * (edges[x + 1] - edges[x]) / 1774, sh: y ? height - split : split }
  }
  return {
    sx: (x + s.inset) * w,
    sy: (y + s.inset) * h,
    sw: w * (1 - 2 * s.inset),
    sh: h * (1 - 2 * s.inset),
  }
}
