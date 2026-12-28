// 戰鬥畫面的素材載入與繪製
//
// 三種來源湊成一個畫面：
//   背景  public/office/rpg/bg/*.png       （不透明，鋪滿）
//   怪物  public/office/rpg/monsters/*.png （側面朝左，站在右半邊）
//   主角  public/office/rpg/hero/*.png     （四個動作）
//   隊友  重用辦公室那七隻龍的側面走路格（本來就朝右，正好面向敵人）
//
// 素材沒到齊時一律退回色塊，畫面不會開天窗。

import { CELL, FOOT_Y, SHEET_COLS, SKINS } from '@/pixel/sprites'
import { F } from '@/pixel/sprites'

export const BG_W = 480
export const BG_H = 270

const images = new Map<string, HTMLImageElement>()
const failed = new Set<string>()
const loading = new Map<string, Promise<void>>()

function load(key: string, url: string) {
  if (images.has(key) || failed.has(key) || loading.has(key)) return
  const img = new Image()
  const finished = new Promise<void>(resolve => {
    img.onload = () => { images.set(key, img); resolve() }
    img.onerror = () => { failed.add(key); resolve() }
  })
  loading.set(key, finished)
  void finished.then(() => loading.delete(key))
  img.src = url
}

const WEAPON_LINES = ['melee', 'ranged', 'magic', 'faith'] as const
/** 有專屬特效圖的技能。增益類（狂化、瞄準、凝神、庇護）沒有圖，不畫也合理 */
const FX_IDS = ['slash', 'cleave', 'shoot', 'volley', 'bolt', 'flame',
                'meteor', 'smite', 'mend', 'execute', 'snipe', 'revive'] as const

/** 一次把戰鬥要用的素材都排進載入佇列（重複呼叫不會重載）*/
export function loadBattleArt(monsterIds: string[], bgId: string, allyKeys: string[],
                              petArt?: string | null) {
  load(`bg:${bgId}`, `/office/rpg/bg/${bgId}.png`)
  for (const m of monsterIds) load(`mon:${m}`, `/office/rpg/monsters/${m}.png`)
  // 男女兩組都先載：換性別時不用等圖
  for (const who of ['hero', 'heroine']) {
    for (const pose of ['stand', 'attack', 'cast', 'hurt']) {
      load(`hero:${who}-${pose}`, `/office/rpg/hero/${who}-${pose}.png`)
    }
  }
  if (petArt) load(`pet:${petArt}`, `/office/rpg/pets/${petArt}.png`)
  // 技能特效開場就全部預載。
  // 原本做成「第一次用到才載」，但載入是非同步的、特效窗口只有 0.75 秒 ——
  // 結果每個技能的第一次施放永遠看不到特效。12 張小圖，預載成本可以忽略。
  for (const id of FX_IDS) load(`fx:${id}`, `/office/rpg/fx/fx-${id}.png`)

  for (const w of WEAPON_LINES) load(`wpn:${w}`, `/office/rpg/weapons/weapon-${w}.png`)
  // 隊友有兩種來源：龍用辦公室那張動作總表切格，人形夥伴是一張獨立的站姿圖。
  // 用 art 的前綴分辨（人形一律 ally-xxx），比多傳一個型別參數乾淨。
  for (const k of allyKeys) {
    if (k.startsWith('ally-')) load(`rec:${k}`, `/office/rpg/recruits/${k}.png`)
    else load(`ally:${k}`, `/office/sprites/${k}.png`)
  }
  return Promise.all(loading.values())
}

/**
 * 主角每個姿勢裡「手」的位置，相對於腳底中心點。
 * 主角圖是空手畫的，武器另外疊上去，所以換裝備看得出來；
 * 代價就是這張對照表要人工對一次。
 */
const HAND: Record<string, { x: number; y: number; rot: number }> = {
  'hero-stand': { x: 9, y: -20, rot: 0.25 },
  'hero-attack': { x: 20, y: -34, rot: -0.6 },
  'hero-cast': { x: 17, y: -30, rot: -0.2 },
  'hero-hurt': { x: -4, y: -22, rot: 0.9 },
}

export const bgImage = (id: string) => images.get(`bg:${id}`)
export const monImage = (id: string) => images.get(`mon:${id}`)
export const heroImage = (pose: string) => images.get(`hero:${pose}`)
export const petImage = (art: string) => images.get(`pet:${art}`)

/**
 * 畫技能特效：疊在目標身上，前段放大衝出來、後段淡出。
 * 素材還沒生好或不存在時什麼都不畫 —— 技能照樣會結算，只是少個花。
 */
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

/** 畫寵物。比主角矮一截，站在隊伍的最外側 */
export function drawPet(c: CanvasRenderingContext2D, art: string, x: number, footY: number) {
  const img = petImage(art)
  // 素材還沒載完、或舊存檔指到已經移除的寵物時，就什麼都不畫。
  // 原本會補一塊粉紅方塊當佔位 —— 那在開發時有用，但玩家看到的是
  // 隊伍裡多了一個突兀的色塊，比暫時少一隻寵物難看得多。
  if (!img) return
  c.drawImage(img, Math.round(x - img.width / 2), Math.round(footY - img.height))
}

/**
 * 畫一隻隊友：從辦公室的動作總表裁「側面」那一格。
 * 側面素材朝右，正好面向站在右邊的敵人，所以不用鏡射。
 */
export function drawAlly(
  c: CanvasRenderingContext2D, key: string, x: number, footY: number, stepping: boolean, scale = 1,
) {
  // 人形夥伴：單張站姿圖，畫法跟主角一樣（腳底對齊）。
  // 出手的動感由 attackCurve 的位移做，不另外出攻擊圖 —— 一整排隊友
  // 每人各兩張圖成本太高，而位移本來就是打擊感的主要來源。
  const rec = images.get(`rec:${key}`)
  if (rec) {
    c.drawImage(rec, Math.round(x - (rec.width * scale) / 2), Math.round(footY - rec.height * scale),
      Math.round(rec.width * scale), Math.round(rec.height * scale))
    return
  }
  const sheet = images.get(`ally:${key}`)
  const frame = stepping ? F.sideStep : F.sideStand
  const w = CELL * scale
  const h = CELL * scale
  const dx = Math.round(x - w / 2)
  const dy = Math.round(footY - FOOT_Y * scale)
  if (!sheet) {
    c.fillStyle = SKINS[key]?.color ?? '#888'
    c.fillRect(dx + w * 0.3, dy + h * 0.35, w * 0.4, h * 0.6)
    return
  }
  const sx = (frame % SHEET_COLS) * CELL
  const sy = Math.floor(frame / SHEET_COLS) * CELL
  c.drawImage(sheet, sx, sy, CELL, CELL, dx, dy, w, h)
}

/** 畫一隻怪物（素材沒到就畫灰色剪影，至少看得出位置與大小）*/
export function drawMonster(
  c: CanvasRenderingContext2D, id: string, x: number, footY: number, fallbackH = 44,
) {
  const img = monImage(id)
  if (!img) {
    c.fillStyle = '#6b7280'
    c.fillRect(Math.round(x - fallbackH * 0.3), Math.round(footY - fallbackH),
      Math.round(fallbackH * 0.6), fallbackH)
    return { w: fallbackH * 0.6, h: fallbackH }
  }
  c.drawImage(img, Math.round(x - img.width / 2), Math.round(footY - img.height))
  return { w: img.width, h: img.height }
}

/**
 * 把裝備中的武器畫進主角手裡。
 * line 是主手武器的技能線（melee/ranged/magic/faith）；沒裝武器就不畫。
 */
export function drawWeapon(
  c: CanvasRenderingContext2D, line: string | null, pose: string, x: number, footY: number,
) {
  if (!line) return
  const img = images.get(`wpn:${line}`)
  const hand = HAND[pose] ?? HAND['hero-stand']
  if (!img) return
  c.save()
  c.translate(Math.round(x + hand.x), Math.round(footY + hand.y))
  c.rotate(hand.rot)
  // 以握把（圖的左下角）為支點，武器才會像「握著」而不是浮在旁邊
  c.drawImage(img, 0, -img.height)
  c.restore()
}

/** 這個單位畫出來大概多高（像素）。血條要貼著頭頂，不能用固定高度 */
export function unitHeight(side: string, art: string, pose = 'hero-stand'): number {
  if (side === 'foe') return monImage(art)?.height ?? 44
  if (side === 'hero') return heroImage(pose)?.height ?? 56
  if (side === 'pet') return petImage(art)?.height ?? 26
  if (art.startsWith('ally-')) return images.get(`rec:${art}`)?.height ?? 56
  return 44          // 龍隊友是 48 格切出來的，實際身體約 44
}

/** 畫主角 */
export function drawHero(
  c: CanvasRenderingContext2D, pose: string, x: number, footY: number,
) {
  const img = heroImage(pose) ?? heroImage('hero-stand')
  if (!img) {
    c.fillStyle = '#e8eef4'
    c.fillRect(Math.round(x - 10), Math.round(footY - 48), 20, 48)
    return { w: 20, h: 48 }
  }
  c.drawImage(img, Math.round(x - img.width / 2), Math.round(footY - img.height))
  return { w: img.width, h: img.height }
}
