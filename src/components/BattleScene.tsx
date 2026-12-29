// Artwork and animation run on the visible canvas only. The shared battle
// engine owns turn progression, including when this tab is not visible.

import { useEffect, useRef, type MouseEvent } from 'react'
import {
  BG_H, BG_W, drawBackground, drawCharacter, drawSkillFx,
  loadBattleArt,
} from '@/rpg/battleArt'
import {
  FX_LIFE, attackCurve, attackPose, deathTransform, drawCritFlash, drawHealMotes,
  drawMarker, drawSlash, drawSparks, idleBob, shake,
} from '@/rpg/battleFx'
import { t } from '@/i18n'
import type { Battle } from '@/rpg/engine'
import type { Combatant, FxEvent } from '@/rpg/types'
import { formation } from '@/rpg/formation'

type Slot = { c: Combatant } & ReturnType<typeof formation>

type HitZone = { id: string; x: number; y: number; radius: number }

export default function BattleScene({ battle, tick, paused = false, onTarget }: {
  battle: Battle; tick: number; paused?: boolean; onTarget?: (uid: string) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const hitZones = useRef<HitZone[]>([])
  const targetAt = (event: MouseEvent<HTMLCanvasElement>) => {
    if (!onTarget || paused || battle.over || battle.expedition?.camp) return
    const canvas = event.currentTarget
    const box = canvas.getBoundingClientRect()
    if (!box.width || !box.height) return
    const x = (event.clientX - box.left) * canvas.width / box.width
    const y = (event.clientY - box.top) * canvas.height / box.height
    let best = Infinity
    let target: string | undefined
    for (const zone of hitZones.current) {
      const distance = Math.hypot(zone.x - x, zone.y - y)
      if (distance < best && distance <= zone.radius && battle.foes.some(f => f.uid === zone.id && f.hp > 0)) {
        best = distance
        target = zone.id
      }
    }
    return target
  }
  // 特效以「牆鐘時間」播放，跟戰鬥回合脫鉤，動畫才會順
  const startedAt = useRef(new Map<string, number>())
  // 已經死掉但動畫還沒播完的單位：資料層早就把它們移出目標清單了，
  // 這裡自己留一份，否則怪會在最後一刀落下的瞬間憑空消失。
  const dying = useRef(new Map<string, { c: Combatant; slot: Slot; at: number }>())
  // 看過的每個單位。死亡動畫需要它 —— 引擎在單位死掉的**同一個 tick**
  // 就把它從 battle.foes 移除了，只掃當前清單的話永遠抓不到死亡事件，
  // 死亡動畫等於從來沒播過（實測才發現）。
  const seen = useRef(new Map<string, Slot>())

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const background = battle.expedition?.camp ? 'camp' : battle.placeId
    const art = loadBattleArt(battle.foes.map(f => f.art), background,
      battle.allies.map(a => a.art), battle.pet?.art)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0, timer = 0
    let onScreen = true, disposed = false
    const still = () => motion.matches || paused

    const now = () => performance.now() / 1000
    const key = (e: FxEvent) => `${e.uid}:${e.kind}:${e.tick}`

    // 新出現的特效記下開始時間
    for (const e of battle.fx) {
      if (!startedAt.current.has(key(e))) startedAt.current.set(key(e), now())
    }
    const currentFx = new Set(battle.fx.map(key))
    for (const id of startedAt.current.keys()) if (!currentFx.has(id)) startedAt.current.delete(id)
    const activeUntil = battle.fx.reduce((until, event) =>
      Math.max(until, (startedAt.current.get(key(event)) ?? 0) + (FX_LIFE[event.kind] ?? 1)), 0)

    /** 找某人身上還在播的某類特效，回傳進度 0..1 */
    const activeFx = (uid: string, kind: FxEvent['kind']) => {
      if (still()) return null
      let best: { e: FxEvent; age: number; t: number } | null = null
      for (const e of battle.fx) {
        if (e.uid !== uid || e.kind !== kind) continue
        const t0 = startedAt.current.get(key(e))
        if (t0 === undefined) continue
        const age = now() - t0
        const life = FX_LIFE[kind] ?? 1
        if (age > life) continue
        if (!best || age < best.age) best = { e, age, t: age / life }
      }
      return best
    }

    const draw = () => {
      if (disposed || document.hidden || !onScreen || !canvas.clientWidth) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.round(canvas.clientWidth * dpr)
      const height = Math.round(canvas.clientHeight * dpr)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      const scale = width / BG_W
      // Crop sky on shorter windows, keeping the ground at the same height.
      const crop = Math.max(0, (scale * BG_H - height) * .81)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'

      const ours = [battle.hero, ...battle.allies, ...(battle.pet ? [battle.pet] : [])]
      const place = (c: Combatant, index: number): Slot => {
        // Keep a fallen opponent's spot for the death animation. A party
        // change in a field fight must immediately free and reassign seats.
        const prior = c.side === 'foe' && seen.current.get(c.uid)
        const point = prior || formation(c, index, c.side === 'foe' ? battle.foes.length : 1 + battle.allies.length)
        const slot = { ...point, c }
        seen.current.set(c.uid, slot)
        return slot
      }
      const mine = ours.map(place).filter(slot => slot.c.hp > 0)
      const foes = battle.foes.map(place).filter(slot => slot.c.hp > 0)

      // 死亡事件從 fx 讀，不是從當前清單找 —— 死掉的怪已經被引擎移除了
      for (const e of battle.fx) {
        if (still() || e.kind !== 'die' || dying.current.has(e.uid)) continue
        const t0 = startedAt.current.get(key(e))
        if (t0 === undefined || now() - t0 > (FX_LIFE.die ?? 1)) continue
        const rec = seen.current.get(e.uid)
        if (!rec) continue
        dying.current.set(e.uid, { c: rec.c, slot: rec, at: t0 })
      }
      for (const [uid, d] of dying.current) {
        if (still() || now() - d.at > (FX_LIFE.die ?? 1)) {
          dying.current.delete(uid)
          seen.current.delete(uid)     // 動畫播完才放掉座位
        }
      }
      // 清掉已經不在場上、也沒在播動畫的舊紀錄（換波、換場）
      const live = new Set([...ours, ...battle.foes].map((c) => c.uid))
      for (const uid of [...seen.current.keys()]) {
        if (!live.has(uid) && !dying.current.has(uid)) seen.current.delete(uid)
      }

      // 全場震動：任何人受擊都會晃，暴擊晃更兇
      let sx = 0, sy = 0
      for (const c of [...ours, ...battle.foes]) {
        for (const [kind, power] of [['hurt', 3], ['crit', 7]] as const) {
          const e = activeFx(c.uid, kind)
          if (!e) continue
          const [dx, dy] = shake(e.age, power)
          sx += dx; sy += dy
        }
      }
      sx = Math.max(-9, Math.min(9, sx))
      sy = Math.max(-6, Math.min(6, sy))
      const tx = Math.round(sx * scale), ty = Math.round(sy * scale - crop)
      ctx.setTransform(scale, 0, 0, scale, tx, ty)
      hitZones.current = []

      drawBackground(ctx, background)

      // 死者先畫（躺在活人腳下）
      for (const { c, slot } of dying.current.values()) {
        const t = (now() - (dying.current.get(c.uid)?.at ?? 0)) / (FX_LIFE.die ?? 1)
        const { alpha, tilt, sink, dissolve } = deathTransform(t)
        const TOP = slot.height + 4
        const eaten = TOP * dissolve        // 由下往上被吃掉的高度

        ctx.save()
        // 溶解用「裁切掉下半部」做，不能用 destination-out ——
        // 那會連背景一起挖掉，地上會出現一個破洞。
        ctx.beginPath()
        ctx.rect(slot.x - 60, slot.y - TOP, 120, Math.max(0, TOP - eaten))
        ctx.clip()
        ctx.globalAlpha = Math.max(0, alpha)
        ctx.translate(slot.x, slot.y + sink)
        ctx.rotate(tilt * (c.side === 'foe' ? -1 : 1))
        ctx.translate(-slot.x, -slot.y)
        drawUnit(ctx, c, slot.x, slot.y, 'idle', false, slot.height)
        ctx.restore()

        // 打死牠的那一招也要看得到。特效綁在目標身上，但目標一死就被移出
        // 清單，只靠活人的迴圈畫的話，致命一擊的技能特效永遠不會出現。
        const deadFx = activeFx(c.uid, 'skill')
        if (deadFx?.e.skill) drawSkillFx(ctx, deadFx.e.skill, slot.x, slot.y, deadFx.t)

        // 溶解邊緣的一條亮線，讓「被吸走」看得出來
        if (dissolve > 0 && dissolve < 1) {
          ctx.save()
          ctx.globalAlpha = (1 - dissolve) * 0.8
          ctx.fillStyle = c.side === 'foe' ? '#fca5a5' : '#93c5fd'
          ctx.fillRect(slot.x - 22, slot.y - eaten, 44, 1)
          ctx.restore()
        }
      }

      /** 畫一個單位的精靈本體（含主角手上的武器）*/
      function drawUnit(
        c: CanvasRenderingContext2D, u: Combatant, x: number, y: number,
        stance: 'ready' | 'strike' | 'idle', hurting: boolean, height: number,
      ) {
        drawCharacter(c, u.side, u.art, x, y, battle.heroLook, battle.artState?.path ?? battle.heroWeapon ?? 'melee',
          !hurting && stance === 'strike', height)
      }

      // 後排先畫，前排後畫
      for (const s of [...mine, ...foes].sort((a, b) => a.y - b.y)) {
        const atk = activeFx(s.c.uid, 'attack')
        const critFx = activeFx(s.c.uid, 'crit')
        const hurt = critFx ?? activeFx(s.c.uid, 'hurt')
        const heal = activeFx(s.c.uid, 'heal')
        const facing = s.c.side === 'foe' ? -1 : 1

        /**
         * 出手：真的衝到目標面前，不是原地位移 15px。
         * 原本固定 15px，但角色到目標有 80px 以上，看起來像原地抽搐。
         * 這裡取「到最近目標距離的六成」，遠的目標就衝得遠。
         */
        const enemies = s.c.side === 'foe' ? mine : foes
        const near = enemies.length
          ? enemies.reduce((a, e) => (Math.abs(e.x - s.x) < Math.abs(a.x - s.x) ? e : a), enemies[0])
          : null
        const reach = near ? Math.min(70, Math.abs(near.x - s.x) * 0.6) : 18
        let dx = atk ? attackCurve(atk.t) * reach * facing : 0
        // 受擊：往後彈
        if (hurt && hurt.age < 0.18) dx -= facing * 5
        // 待機時的呼吸起伏，讓角色不是雕像
        const bob = still() || atk || (hurt && hurt.age < 0.3) ? 0 : idleBob(now(), s.c.uid.length * 0.37)

        const x = s.x + dx
        const y = s.y + bob
        ctx.save()
        // 受擊瞬間閃白
        if (hurt && hurt.age < 0.12) ctx.globalAlpha = 0.5
        drawUnit(ctx, s.c, x, y, atk ? attackPose(atk.t) : 'idle', !!hurt && hurt.age < 0.3, s.height)
        ctx.restore()

        // 揮擊弧線：只有「這回合沒有任何技能特效在播」時才畫。
        // 技能有自己的大圖，兩層疊在一起會變成一團看不懂的白光。
        const anySkillFx = battle.fx.some((e) => {
          if (e.kind !== 'skill') return false
          const t0 = startedAt.current.get(key(e))
          return t0 !== undefined && now() - t0 < (FX_LIFE.skill ?? 1)
        })
        if (atk && atk.t > 0.2 && !anySkillFx) {
          drawSlash(ctx, x, y, (atk.t - 0.2) / 0.8, facing, !!critFx)
        }
        // 這個單位畫出來多高：特效縮放與血條位置都要用它
        const top = s.height
        if (s.c.side === 'foe') {
          hitZones.current.push({ id: s.c.uid, x: x * scale + tx, y: (y - top * .48) * scale + ty,
            radius: Math.max(20 * dpr, top * .52 * scale) })
        }

        // 技能專屬特效（疊在目標身上，畫在命中火花之前）
        const skillFx = activeFx(s.c.uid, 'skill')
        if (skillFx?.e.skill) drawSkillFx(ctx, skillFx.e.skill, x, y, skillFx.t, top)

        // 命中特效
        if (hurt) {
          drawSparks(ctx, x, y - top * 0.55, hurt.t, hurt === critFx)
          if (hurt === critFx) drawCritFlash(ctx, x, y - top * 0.55, hurt.age)
        }
        if (heal) drawHealMotes(ctx, x, y, heal.t)

        // Use the open space above the rear rank and below the front rank.
        const barY = y - top - 8
        const track = s.y > 205 ? y + 5 : barY
        const bw = Math.min(47, Math.max(24, top * .62))
        const hp = Math.max(0, Math.min(1, s.c.hp / s.c.hpMax))
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x - bw/2 - 1, track, bw + 2, 5, 2.5)
        ctx.fillStyle = '#09101de6'
        ctx.fill()
        ctx.beginPath()
        ctx.roundRect(x - bw/2, track + 1, bw, 3, 1.5)
        ctx.clip()
        ctx.fillStyle = s.c.elite ? '#ffcf64' : s.c.side === 'foe' ? '#ff7760' : '#60e3b9'
        ctx.fillRect(x - bw/2, track + 1, bw * hp, 3)
        ctx.fillStyle = '#ffffff66'
        ctx.fillRect(x - bw/2, track + 1, bw * hp, .8)
        ctx.restore()

        if (s.c.charge) drawMarker(ctx, x, barY - 2, 'danger')
        else if (s.c.uid === battle.focus) drawMarker(ctx, x, barY - 2, 'focus')
        else if (s.c.side === 'hero' && battle.guarding) drawMarker(ctx, x, barY - 2, 'guard')

        // 跳字（暴擊字更大、往上彈更高）
        for (const [kind, color] of [['hurt', '#fca5a5'], ['crit', '#fbbf24'], ['heal', '#86efac']] as const) {
          const e = activeFx(s.c.uid, kind)
          if (!e || e.e.amount === undefined) continue
          const big = kind === 'crit'
          ctx.globalAlpha = Math.max(0, 1 - e.t)
          ctx.fillStyle = color
          ctx.font = `${big ? 'bold 15px' : '11px'} ui-sans-serif, system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.lineWidth = 3
          ctx.strokeStyle = 'rgba(0,0,0,0.65)'
          const label = `${kind === 'heal' ? '+' : ''}${e.e.amount}`
          const ty = barY - 4 - e.t * (big ? 34 : 22)
          ctx.strokeText(label, x, ty)
          ctx.fillText(label, x, ty)
          ctx.globalAlpha = 1
        }
      }

      // 全滅時壓暗
      if (battle.over) {
        ctx.fillStyle = battle.result === 'win' ? 'rgba(20,60,30,0.45)' : 'rgba(60,15,15,0.5)'
        ctx.fillRect(-12, -8, BG_W + 24, BG_H + 16)
      }
      // Keep action fluid. Stop drawing when paused, off-screen or at rest.
      if (still() || (now() >= activeUntil && (battle.over || battle.expedition?.camp))) return
      timer = window.setTimeout(requestFrame, now() < activeUntil ? 15 : 72)
    }

    function requestFrame() {
      window.clearTimeout(timer)
      cancelAnimationFrame(raf)
      if (!disposed && !document.hidden && onScreen) raf = requestAnimationFrame(draw)
    }
    const size = new ResizeObserver(requestFrame)
    size.observe(canvas)
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      requestFrame()
    })
    visibility.observe(canvas)
    motion.addEventListener('change', requestFrame)
    document.addEventListener('visibilitychange', requestFrame)
    void art.then(requestFrame)
    requestFrame()
    return () => {
      disposed = true
      size.disconnect()
      visibility.disconnect()
      motion.removeEventListener('change', requestFrame)
      document.removeEventListener('visibilitychange', requestFrame)
      window.clearTimeout(timer)
      cancelAnimationFrame(raf)
    }
  }, [battle, tick, paused])

  return (
    <canvas
      ref={ref}
      role="img"
      onClick={event => { const uid = targetAt(event); if (uid) onTarget?.(uid) }}
      onMouseMove={event => { event.currentTarget.style.cursor = targetAt(event) ? 'pointer' : 'default' }}
      title={onTarget && !paused ? t('點選集火。再點一次取消') : undefined}
      aria-label={[
        t('戰鬥畫面'),
        `${t(battle.hero.name)} ${battle.hero.hp}/${battle.hero.hpMax}`,
        ...battle.foes.filter((f) => f.hp > 0).map((f) => `${t(f.name)} ${f.hp}/${f.hpMax}`),
      ].join('，')}
      className="block w-full rounded border border-line"
      style={{ imageRendering: 'auto', background: '#0d1220' }}
    />
  )
}
