import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getLang, itemLabel, setLang, t } from '@/i18n'
import { ALLY_KINDS } from './allies'
import { ARMOR_NAMES, DUNGEONS, MONSTERS, PET_KINDS, PREFIXES, SKILLS, WEAPON_NAMES, ZONES } from './data'
import { guardianTip } from './expedition'
import { SECRETS, UNIQUES } from './secrets'
import { RARITY_NAME } from './types'

const original = getLang()
const han = /[\u3400-\u9fff]/
beforeEach(() => {
  vi.stubGlobal('document', { documentElement: { lang: '' } })
  vi.stubGlobal('localStorage', { setItem: vi.fn() })
  setLang('en')
})
afterEach(() => {
  setLang(original)
  vi.unstubAllGlobals()
})

describe('English adventure labels', () => {
  it('translates every equipment combination without leaking the rest of the dictionary', () => {
    const nouns = [...Object.values(WEAPON_NAMES).flat(), ...Object.values(ARMOR_NAMES).flat()]
    for (const prefix of Object.values(PREFIXES).flat()) {
      for (const noun of nouns) {
        const label = itemLabel(prefix + noun)
        expect(label).not.toMatch(han)
        expect(label).not.toContain("': '")
        expect(label).toBe(t(prefix) + t(noun))
      }
    }
    expect(itemLabel('皮帽')).toBe('Leather Cap')
    expect(itemLabel('精工鐵盔')).toBe('Masterwork Iron Helm')
  })

  it('covers the atlas, allies, skills, secrets, grades and guardian hints', () => {
    const labels = [...Object.values(RARITY_NAME), ...ZONES.map(area => guardianTip(area.id))]
    for (const row of [...DUNGEONS, ...ZONES, ...MONSTERS, ...PET_KINDS, ...SKILLS, ...SECRETS, ...UNIQUES, ...ALLY_KINDS]) {
      labels.push(row.name)
      if ('desc' in row && row.desc) labels.push(row.desc)
      if ('hint' in row && row.hint) labels.push(row.hint)
      if ('secret' in row && row.secret) labels.push(row.secret.hint)
    }
    expect(labels.filter(s => han.test(t(s)))).toEqual([])
  })
})
