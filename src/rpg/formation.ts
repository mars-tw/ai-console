import { unitHeight } from './battleArt'
import type { Combatant } from './types'

type Unit = Pick<Combatant, 'side' | 'art'>
// Source coordinates are in the 480 × 270 battle stage. Reserve a separate
// pet spot so equipping a pet never shuffles the human formation.
const party = [[183,220], [109,172], [84,235], [40,172], [29,235]]
const enemies = [
  [[310,218]],
  [[310,224], [406,189]],
  [[293,229], [362,179], [431,230]],
  [[285,231], [338,172], [390,231], [442,172]],
]

export function formation(unit: Unit, index: number, count: number) {
  const foe = unit.side === 'foe'
  const row = foe ? enemies[Math.min(4, Math.max(1,count)) - 1] : party
  const [x,y] = unit.side === 'pet' ? [131,235] : row[index] ?? row[0]
  const max = foe && count >= 3 ? (count === 3 ? 78 : 65)
    : unit.side === 'ally' && count >= 5 ? 54 : 112
  return { x,y, height: Math.min(max,unitHeight(unit.side,unit.art)) }
}
