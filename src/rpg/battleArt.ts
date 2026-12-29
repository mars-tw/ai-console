// Reuse the same full-resolution sheets as the map. The original sprites
// remain available when a browser cannot decode a particular WebP.
import { assetUrl, frameOf, playerArt, unitArt, zoneArt, type Sprite } from './artwork'
import type { HeroLook, Line } from './types'

export const BG_W = 480
export const BG_H = 270

const images = new Map<string, HTMLImageElement>()
const loading = new Map<string, Promise<void>>()

function load(key: string, url: string): Promise<void> {
  if (images.has(key)) return Promise.resolve()
  const pending = loading.get(key)
  if (pending) return pending
  const img = new Image()
  const finished = new Promise<void>(resolve => {
    img.onload = () => { images.set(key, img); resolve() }
    img.onerror = () => resolve()
  })
  loading.set(key, finished)
  void finished.then(() => loading.delete(key))
  img.src = url
  return finished
}

async function sheet(s?: Sprite) {
  if (s) await load(s.sheet, assetUrl(s.sheet))
}

const FX_IDS = ['slash','cleave','shoot','volley','bolt','flame','meteor','smite','mend','execute','snipe','revive']
export async function loadBattleArt(monsters: string[], area: string, allies: string[], pet?: string | null) {
  const land = zoneArt(area)
  const entries = new Set([...monsters, ...allies, ...(pet ? [pet] : [])])
  await Promise.all([
    sheet(land), sheet(playerArt('hero','melee')), sheet(playerArt('hero','melee',true)),
    ...[...entries].map(key => sheet(unitArt(key))),
    ...FX_IDS.map(id => load('fx:' + id, '/office/rpg/fx/fx-' + id + '.png')),
  ])
  const fallback = []
  if (!images.has(land.sheet)) fallback.push(load('fallback:bg', '/office/rpg/bg/bg-meadow.png'))
  if (!images.has('heroes')) {
    for (const look of ['hero','heroine']) fallback.push(load(look, '/office/rpg/hero/' + look + '-stand.png'))
  }
  for (const key of entries) {
    const record = unitArt(key)
    if (!record || images.has(record.sheet)) continue
    const group = record.sheet === 'dragons' ? 'sprites' : record.sheet === 'pets' ? 'rpg/pets'
      : record.sheet === 'allies' ? 'rpg/recruits' : 'rpg/monsters'
    fallback.push(load('legacy:' + key, '/office/' + group + '/' + key + '.png'))
  }
  await Promise.all(fallback)
}

export function drawBackground(ctx: CanvasRenderingContext2D, area: string) {
  const card = zoneArt(area)
  const img = images.get(card.sheet)
  if (img) {
    const { sx, sy, sw, sh } = frameOf(card, img.width, img.height)
    ctx.drawImage(img, sx, sy, sw, sh, -12, -8, BG_W + 24, BG_H + 16)
    return
  }
  const bg = images.get('fallback:bg')
  if (bg) ctx.drawImage(bg,-12,-8,BG_W+24,BG_H+16)
  else { ctx.fillStyle = '#102131'; ctx.fillRect(-12, -8, BG_W+24, BG_H+16) }
}

const extent: Record<string, number> = {
  slime: 57, rat: 62, wolf: 76, goblin: 66, bandit: 74, golem: 87,
  wraith: 83, drake: 87, revenant: 91, scarab: 67, sandworm: 92, icewisp: 61, yeti: 91,
  voidling: 66, starseer: 109,
}
export function unitHeight(side: string, art: string) {
  if (side === 'hero') return 88
  if (side === 'ally') return art.startsWith('ally-') ? 69 : 56
  if (side === 'pet') return 35
  return art.startsWith('boss-') ? 111 : extent[art] ?? 65
}

// The strike atlas uses the transparent space between adjacent weapons.
// Keep a whole blade, arrow or staff in frame without flashing the next actor.
// Each seam runs from the top of a row to its bottom in source pixels.
const seams = [
  [[0,0], [0,444]],
  [[539,0], [539,62], [429,144], [428,444]],
  [[875,0], [875,195], [835,268], [836,444]],
  [[1395,0], [1395,86], [1366,112], [1342,145], [1336,181], [1310,214], [1310,444]],
  [[1774,0], [1774,444]],
]
const upperRow = [...seams]
upperRow[3] = [[1395,0], [1395,134], [1310,214], [1310,444]]
const masks = [upperRow, seams].flatMap(borders =>
  borders.slice(0,-1).map((left,i) => [...left, ...[...borders[i+1]].reverse()]))

function paintStrike(ctx: CanvasRenderingContext2D, img: HTMLImageElement, cell: number, x: number, y: number, scale: number) {
  const col = cell % 4
  const row = cell < 4 ? 0 : 444
  const factor = scale / 444
  ctx.translate(x, y)
  ctx.scale(factor, factor)
  ctx.translate(-(col + .5) * 443.5, row ? -439 : -425)
  ctx.beginPath()
  for (const [px,py] of masks[cell]) ctx.lineTo(px,py)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(img, 0, -row, 1774, 887)
}

function paint(ctx: CanvasRenderingContext2D, s: Sprite | undefined, x: number, y: number, scale: number, fallback: string) {
  const img = s && images.get(s.sheet)
  if (!s || !img) {
    const legacy = images.get(fallback)
    if (legacy) {
      const w = s?.sheet === 'dragons' ? 48 : legacy.width
      const h = s?.sheet === 'dragons' ? 48 : legacy.height
      ctx.drawImage(legacy,0,0,w,h,x-scale*w/h/2,y-scale,scale*w/h,scale)
    }
    return
  }
  const { sx, sy, sw, sh } = frameOf(s, img.width, img.height)
  const base = s.sheet === 'beasts' ? [.853,.858,.886,.886,.907,.897,.95,.87][s.cell]
    : s.sheet === 'spirits' ? [.943,.909,.941,.923,.951,.906][s.cell] : .973
  const width = scale*sw/sh
  ctx.save()
  ctx.fillStyle = 'rgba(20,15,34,.28)'
  ctx.beginPath()
  ctx.ellipse(x,y-1,scale*.29,scale*.047,0,0,Math.PI*2)
  ctx.fill()
  if (s.sheet === 'strike') paintStrike(ctx,img,s.cell,x,y,scale)
  else ctx.drawImage(img,sx,sy,sw,sh,x-width/2,y-scale*base,width,scale)
  ctx.restore()
}

export function drawCharacter(ctx: CanvasRenderingContext2D, side: string, art: string, x: number, y: number,
  look: HeroLook, line: Line, strike: boolean, height = unitHeight(side,art)) {
  const sprite = side === 'hero' ? playerArt(look, line, strike && images.has('strike')) : unitArt(art)
  paint(ctx, sprite, x, y, height, side === 'hero' ? look : 'legacy:' + art)
}

export function drawSkillFx(
  c: CanvasRenderingContext2D, skillId: string, x: number, footY: number, t: number,
  targetH = 44,
) {
  if (t >= 1) return
  const img = images.get(`fx:${skillId}`)
  if (!img) return
  // 特效大小跟著目標走。
  // 原本固定用素材的 72px，畫在 30px 的史萊姆身上會整隻蓋掉 ——
  // 看不到打中什麼，就沒有打擊感可言。
  const fit = Math.min(1, (targetH * 1.35) / img.height)
  // 前 25% 由小放大（衝擊感），之後維持並淡出
  const grow = (t < 0.25 ? 0.55 + (t / 0.25) * 0.45 : 1) * fit
  const alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35
  const w = img.width * grow
  const h = img.height * grow
  c.save()
  c.globalAlpha = Math.max(0, alpha)
  c.globalCompositeOperation = 'lighter'      // 發光疊加，像素風的特效這樣才亮
  c.drawImage(img, Math.round(x - w / 2), Math.round(footY - targetH * 0.55 - h / 2), w, h)
  c.restore()
}
