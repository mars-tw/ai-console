// 戰鬥的「手感」層：揮擊軌跡、命中火花、畫面震動、死亡溶解
//
// 這一層刻意跟戰鬥邏輯完全分離。引擎只丟出「誰、發生了什麼、第幾回合」，
// 這裡負責把它變成看得爽的東西。時間一律用牆鐘（秒），跟回合脫鉤，
// 所以戰鬥速度調快調慢，動畫都不會變成慢動作或快轉。

/** 一個特效活多久（秒）。死亡最長，因為要播完倒下再溶解。 */
export const FX_LIFE: Record<string, number> = {
  attack: 0.42,
  hurt: 0.9,
  crit: 1.1,
  heal: 1.0,
  die: 0.85,
  skill: 1.1,
}

/** 緩動：一開始快、結尾慢，砍下去才有重量 */
export const easeOut = (t: number) => 1 - (1 - t) * (1 - t)
/** 先衝出去再收回來（舊版：單純的正弦，沒有預備動作）*/
export const lunge = (t: number) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI)

/**
 * 攻擊的位移曲線：預備 → 突進 → 收招。
 *
 * 原本用單純的正弦，看起來像原地抽搐 —— 沒有蓄力、沒有停頓、回得跟去得一樣快。
 * 真正有打擊感的節奏是：先往後拉一點（預備），快速衝出去（突進），
 * 在最前面停一下（命中的停頓），再慢慢退回來。
 *
 * 回傳 0..1 的「前進比例」，負值代表往後拉。
 */
export function attackCurve(t: number): number {
  if (t <= 0 || t >= 1) return 0
  if (t < 0.22) return -0.18 * Math.sin((t / 0.22) * Math.PI)   // 預備：往後
  if (t < 0.42) return easeOut((t - 0.22) / 0.20)               // 突進：快速衝出
  if (t < 0.62) return 1                                        // 停頓：命中的那一下
  return 1 - easeOut((t - 0.62) / 0.38)                         // 收招：慢慢退回
}

/** 攻擊動作分成三段，姿勢跟著換 */
export function attackPose(t: number): 'ready' | 'strike' | 'idle' {
  if (t <= 0 || t >= 1) return 'idle'
  return t < 0.22 ? 'ready' : t < 0.72 ? 'strike' : 'idle'
}

/**
 * 待機時的呼吸起伏。
 *
 * 沒有這個，角色在等下一個行動的空檔就是完全靜止的雕像 ——
 * 那才是「不流暢」的主因，不是幀率（實測繪製只要 0.11ms/幀）。
 */
export function idleBob(nowSec: number, phase: number): number {
  return Math.sin(nowSec * 2.2 + phase * 6.3) * 1.2
}

/**
 * 命中頓幀：受擊後極短時間內把畫面「凍住」一下。
 * 這是 2D 動作遊戲打擊感最便宜也最有效的一招 —— 少了它，
 * 傷害數字再大都像在看試算表。
 */
export const HITSTOP = 0.06

/** 依受擊強度算畫面震動位移（像素） */
export function shake(age: number, power: number): [number, number] {
  const t = age / 0.22
  if (t >= 1) return [0, 0]
  const decay = (1 - t) ** 2
  // 用 age 當種子做偽亂數，同一幀重畫結果一致，不會抖成雜訊
  const a = Math.sin(age * 137.3) * 43758.5453
  const b = Math.sin(age * 91.7) * 24634.6345
  const amp = power * decay
  return [(a - Math.floor(a) - 0.5) * amp, (b - Math.floor(b) - 0.5) * amp * 0.6]
}

/**
 * 畫一道揮擊弧線。
 * dir = 1 由左往右砍（我方），-1 由右往左砍（敵方）。
 */
export function drawSlash(
  c: CanvasRenderingContext2D, x: number, y: number, t: number, dir: number, crit: boolean,
) {
  if (t >= 1) return
  const p = easeOut(t)
  const alpha = t < 0.25 ? t / 0.25 : 1 - (t - 0.25) / 0.75
  const r = 26 + p * 12
  const a0 = (-0.85 + p * 1.5) * dir
  const a1 = a0 + 0.75 * dir

  c.save()
  c.translate(x + dir * 14, y - 22)
  c.globalAlpha = Math.max(0, alpha) * 0.9
  c.lineCap = 'round'
  // 外層粗弧＋內層細弧，做出刀光的厚度
  for (const [w, col] of [[7, crit ? '#fde68a' : '#e2e8f0'], [3, '#ffffff']] as const) {
    c.lineWidth = w
    c.strokeStyle = col
    c.beginPath()
    c.arc(0, 0, r, Math.min(a0, a1), Math.max(a0, a1))
    c.stroke()
  }
  c.restore()
}

/** 命中火花：從命中點往外炸的短線 */
export function drawSparks(
  c: CanvasRenderingContext2D, x: number, y: number, t: number, crit: boolean,
) {
  if (t >= 1) return
  const n = crit ? 10 : 6
  const reach = (crit ? 26 : 17) * easeOut(t)
  c.save()
  c.globalAlpha = Math.max(0, 1 - t)
  c.strokeStyle = crit ? '#fbbf24' : '#fca5a5'
  c.lineWidth = crit ? 2 : 1.5
  c.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (crit ? 0.3 : 0)
    const dx = Math.cos(a), dy = Math.sin(a) * 0.75
    c.beginPath()
    c.moveTo(x + dx * reach * 0.45, y + dy * reach * 0.45)
    c.lineTo(x + dx * reach, y + dy * reach)
    c.stroke()
  }
  c.restore()
}

/** 暴擊時在命中點閃一下的白光 */
export function drawCritFlash(c: CanvasRenderingContext2D, x: number, y: number, t: number) {
  if (t >= 0.35) return
  const p = t / 0.35
  c.save()
  c.globalAlpha = (1 - p) * 0.75
  const r = 10 + p * 34
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.5, 'rgba(253,224,71,0.55)')
  g.addColorStop(1, 'rgba(253,224,71,0)')
  c.fillStyle = g
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fill()
  c.restore()
}

/** 治療：往上飄的綠色光點 */
export function drawHealMotes(
  c: CanvasRenderingContext2D, x: number, y: number, t: number,
) {
  if (t >= 1) return
  c.save()
  c.globalAlpha = Math.max(0, 1 - t) * 0.9
  c.fillStyle = '#86efac'
  for (let i = 0; i < 5; i++) {
    const ph = (t + i * 0.19) % 1
    const dx = Math.sin((i * 2.1 + t * 4)) * 11
    c.fillRect(Math.round(x + dx - 1), Math.round(y - 8 - ph * 40), 2, 2)
  }
  c.restore()
}

/**
 * 死亡：先往後倒、再由下往上溶解。
 * 回傳這一幀要套的變形與裁切比例，讓呼叫端自己畫精靈。
 */
export function deathTransform(t: number): {
  alpha: number; tilt: number; sink: number; dissolve: number
} {
  const fall = Math.min(1, t / 0.35)          // 前段：倒下
  const fade = Math.max(0, (t - 0.3) / 0.7)   // 後段：溶解
  return {
    alpha: 1 - fade * 0.95,
    tilt: easeOut(fall) * 0.9,                // 弧度
    sink: easeOut(fall) * 6,
    dissolve: fade,
  }
}

/** Camp remains a still scene after the final hit. No idle render loop. */
export function drawCamp(ctx: CanvasRenderingContext2D, ground: number, evening: boolean) {
  ctx.save()
  ctx.fillStyle = evening ? 'rgba(13, 23, 60, .55)' : 'rgba(33, 31, 55, .24)'
  ctx.fillRect(-12, -8, 504, 286)
  ctx.translate(344, ground - 6)
  const box = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  const shade = '#291f25'
  box('#16242b73', -50, -4, 126, 13)
  // Canvas tent with a dark opening, ridge pole, and a pennant.
  for (let i = 0; i < 17; i++) {
    const x = i * 2, y = -68 + i * 4
    box(shade, -x - 4, y, 2 * x + 56, 6)
    box('#9c5734', x + 1, y, 47, 4)
    box('#cf7841', x + 2, y, 38, 4)
    box('#f1b45e', -x, y, 2 * x + 2, 4)
    if (i >= 5) {
      box('#793e29', 9 - x, y, (x - 9) * 2, 4)
      box(shade, 10 - x, y, (x - 10) * 2, 4)
      box('#594037', 10 - x, y, 4, 4)
    }
  }
  box('#674532', -40, -5, 126, 5)
  box('#ecb857', -40, -5, 126, 2)
  box(shade, -2, -94, 4, 29)
  box('#ffa84a', -2, -96, 4, 4)
  box('#db5033', 2, -90, 17, 12)
  box('#ae3829', 19, -87, 6, 9)
  box('#fff2ad', 8, -88, 3, 8)
  box('#fff2ad', 5, -85, 9, 3)
  // Campfire and a pool of warm light beside the party.
  ctx.translate(-104, 9)
  const glow = ctx.createRadialGradient(0, -15, 1, 0, -15, evening ? 95 : 73)
  glow.addColorStop(0, '#ffbb48ee')
  glow.addColorStop(.42, '#ffa74d77')
  glow.addColorStop(1, '#ffae5a00')
  ctx.fillStyle = glow
  ctx.fillRect(-100, -114, 200, 200)
  box('#34232d88', -30, -1, 60, 9)
  for (let i = 0; i < 8; i++) {
    const x = -22 + i * 6, y = Math.round(4 - Math.cos(i * Math.PI / 3.5) * 3)
    box('#382f33', x, y - 4, 8, 6)
    box('#99807a', x + 1, y - 4, 6, 3)
  }
  for (let i = 0; i < 3; i++) {
    box('#5a3028', -21 + i * 5, -3 - i * 3, 32, 5)
    box('#f49347', -20 + i * 5, -3 - i * 3, 30, 2)
  }
  const flame = [
    '    r     ', '    rr    ', '   roo    ', ' r roor  r', ' roooor  r',
    ' rooyyo ro', 'rooywyrooo', 'royywwoyor', ' oywwyyyo ', '  oyyyoo  ',
  ]
  const colors: Record<string, string> = { r: '#cb412a', o: '#fa742b', y: '#ffc646', w: '#fff6a4' }
  flame.forEach((row, y) => [...row].forEach((key, x) => {
    if (key !== ' ') box(colors[key], x * 3 - 15, y * 4 - 46, 3, 4)
  }))
  for (const [x, y] of [[-12, -52], [2, -58], [7, -38], [14, -65], [-19, -31]]) box('#ffdb6c', x, y, 2, 3)
  ctx.restore()
}

export function drawMarker(ctx: CanvasRenderingContext2D, x: number, y: number, kind: 'focus' | 'guard' | 'danger') {
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.fillStyle = '#101921'
  ctx.fillRect(-7, -15, 14, 13)
  ctx.fillRect(-4, -2, 8, 2)
  ctx.fillStyle = kind === 'danger' ? '#ff7b61' : kind === 'focus' ? '#ffdb75' : '#89defe'
  if (kind === 'danger') {
    ctx.fillRect(-2, -13, 4, 6)
    ctx.fillRect(-2, -6, 4, 3)
  } else {
    ctx.fillRect(-5, -12, 10, kind === 'guard' ? 6 : 3)
    ctx.fillRect(-3, -9, 6, 5)
    ctx.fillRect(-1, -4, 2, 2)
  }
  ctx.restore()
}
