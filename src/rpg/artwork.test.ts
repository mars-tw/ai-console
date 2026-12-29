import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assetUrl, frameOf, unitArt } from './artwork'
import { formation } from './formation'
import { PARTY_CAP_MAX } from './types'

const sheets = ['studio','team','profiles','station','desk-banner','atlas','guild','camp','meadow',
  'lands','highlands','dungeons','heroes','strike','allies','dragons','pets','beasts','guardians',
  'spirits','equipment','tokens','spells']

describe('illustrated game and office assets', () => {
  it('ships the complete source sheets as local WebP files', () => {
    for (const key of sheets) {
      const url = new URL('../../public' + assetUrl(key), import.meta.url)
      const buffer = readFileSync(url)
      expect(buffer.subarray(0,4).toString()).toBe('RIFF')
      expect(buffer.subarray(8,12).toString()).toBe('WEBP')
      expect(buffer.readUInt32LE(4) + 8).toBe(buffer.length)
    }
  })

  it('uses transparent gaps rather than slicing through adjacent units', () => {
    const frame = (id: string) => frameOf(unitArt(id)!,1536,1024)
    const wisp = frame('icewisp')
    const yeti = frame('yeti')
    expect(wisp.sx + wisp.sw).toBeGreaterThan(457)
    expect(wisp.sx + wisp.sw).toBeLessThan(483)
    expect(yeti.sx).toBeLessThan(483)
    expect(yeti.sx + yeti.sw).toBeGreaterThan(1020)
    expect(frame('boss-ogre').sh).toBeLessThan(505)
    expect(frame('boss-lich').sh).toBeGreaterThan(486)
  })

  it('gives each party member, pet and foe a distinct place in the stage', () => {
    const party = Array.from({length:PARTY_CAP_MAX},(_,i)=>formation(i === 0
      ? { side:'hero',art:'hero' } : { side:'ally',art:'ally-knight' },i,PARTY_CAP_MAX))
    party.push(formation({ side:'pet', art:'pet-emberfox' },5,PARTY_CAP_MAX))
    for (let n=1; n<=4; n++) {
      const row = Array.from({length:n},(_,i)=>formation({ side:'foe',art:'yeti' },i,n))
      const scene = [...party,...row]
      expect(new Set(scene.map(p=>p.x+','+p.y)).size).toBe(scene.length)
      for (const { x,y,height } of scene) {
        expect(x-height/2).toBeGreaterThanOrEqual(0)
        expect(x+height/2).toBeLessThanOrEqual(480)
        expect(y-height).toBeGreaterThanOrEqual(90)
        expect(y+10).toBeLessThan(252)
      }
    }
  })
})
