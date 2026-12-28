import { SKILLS_OF_LINE } from './data'
import { activeLoadout, attrLeft, linePoints, skillLeft } from './engine'
import type { Attr, Hero, Line } from './types'

const FOCUS: Record<Line, Attr> = { melee: 'str', ranged: 'dex', magic: 'int', faith: 'fai' }

/** Allocate only remaining points. Never replace a build, item or another loadout. */
export function trainingPlan(h: Hero, line: Line) {
  const current = activeLoadout(h)
  const attrs = { ...current.attrs }
  const skills = { ...current.skills }
  const points = Math.max(0, attrLeft(h))
  const vital = Math.floor(points / 3)
  attrs.vit += vital
  attrs[FOCUS[line]] += points - vital
  const available = Math.max(0, skillLeft(h))
  let spent = 0
  const options = [...SKILLS_OF_LINE(line)].reverse()
  for (; spent < available; spent++) {
    const total = linePoints({ ...current, skills }, line)
    const next = options.find(skill => skill.req <= total && (skills[skill.id] ?? 0) < skill.maxLv)
    if (!next) break
    skills[next.id] = (skills[next.id] ?? 0) + 1
  }
  return { attrs, skills, spent, vital, primary: FOCUS[line], points }
}
