import { LINES, type Hero, type Line } from './types'
import { TRAILS, recordFor } from './expedition'

type Copy = readonly [string, string]
export const TACTICS = ['manual', 'ready', 'boss'] as const
export type Tactic = typeof TACTICS[number]
export interface Guild {
  path?: Line
  tactic: Tactic
  mastery: Partial<Record<Line, number>>
  redeemed: string[]
  tracked?: string
}
export interface ArtState { path: Line; charge: number; rank: number }
export const MASTERY = [0, 12, 40, 100, 250]
export const ORDERS: Record<Tactic, Copy> = {
  manual: ['手動保留', 'Hold'],
  ready: ['蓄滿施放', 'When ready'],
  boss: ['保留給首領', 'Bosses only'],
}
export const CALLINGS: Record<Line, { name: Copy; art: Copy; desc: Copy; effect: string }> = {
  melee: { name: ['誓劍騎士','Oathblade'], art: ['赤焰斷空','Ember cleave'], effect: 'execute',
    desc: ['集中攻擊一名敵人，並使自己下次受到的傷害降低 70%。','Strike one foe and guard the next hit for 70% less damage.'] },
  ranged: { name: ['巡林遊俠','Ranger'], art: ['風羽齊射','Gale volley'], effect: 'volley',
    desc: ['箭雨掃過全體敵人，優先削弱敵方人數。','Strike every enemy with a volley of arrows.'] },
  magic: { name: ['星辰法師','Astralist'], art: ['星落術','Starfall'], effect: 'meteor',
    desc: ['星火穿透目標一半防禦，恢復自己 25% 魔力。','Pierce half of one target’s defense and restore 25% of your MP.'] },
  faith: { name: ['曙光祭司','Dawnkeeper'], art: ['晨曦祝禱','Daybreak'], effect: 'smite',
    desc: ['聖光攻擊一名敵人，並回復全體存活隊員至少 30% 生命。','Strike a foe and restore at least 30% HP to every living party member.'] },
}
export const STORY: Record<string, { title: Copy; hook: Copy; after: Copy; x: number; y: number }> = {
  meadow: { title: ['停轉的風車','The silent mill'], x: 15, y: 68,
    hook: ['草原的風車一夜停轉。找回食人魔奪走的第一顆星火。','The mill fell silent overnight. Recover its ember from the ogre.'],
    after: ['風車再次轉動，麵粉袋裡藏著一封寫給森林守望者的信。','The sails turn again. A flour sack hides a letter for the forest warden.'] },
  forest: { title: ['樹心的回音','Whispering roots'], x: 24, y: 42,
    hook: ['狼群守著一棵發光的古樹。穿過幽暗林徑，將信交給守望者。','Wolves guard the glowing tree. Deliver the letter to its warden.'],
    after: ['守望者指向山崖。斷橋盡頭的烽火，已經熄了三天。','The warden points uphill. The beacon beyond the bridge has been dark for three nights.'] },
  ridge: { title: ['斷橋烽火','Signal on the ridge'], x: 18, y: 19,
    hook: ['在古龍盤旋的斷橋邊點燃烽火，替迷途的商隊引路。','Relight the beacon beneath the wyrm and guide a lost caravan home.'],
    after: ['商隊帶回一把沾滿金砂的鑰匙。','A merchant presses a sand-covered key into your hand.'] },
  dunes: { title: ['沙海的鑰匙','Key of the dunes'], x: 42, y: 77,
    hook: ['鑰匙在蠍王的領地發熱。找到通往迴廊的石門。','The key warms near the scorpion king. Look for the stone gate.'],
    after: ['金砂退去，石門後傳來久違的流水聲。','Sand drains away. Water flows behind the gate.'] },
  ruins: { title: ['消失的水道','Lost aqueduct'], x: 48, y: 32,
    hook: ['沿著古老水道追蹤怨靈，取回封住深淵的印記。','Follow the wraiths along the aqueduct and recover the abyss seal.'],
    after: ['印記裂成兩半，一半灼熱，一半冰冷。','The broken seal burns at one end and freezes at the other.'] },
  abyss: { title: ['熔岩之心','Heart of fire'], x: 69, y: 64,
    hook: ['深入火山裂隙，讓古龍之焰重鑄破碎的印記。','Enter the caldera and reforge the seal in dragon fire.'],
    after: ['重鑄的印記指向北方，霜雪裡閃著一點星光。','The reforged seal points north. A star glimmers beneath the frost.'] },
  glacier: { title: ['凍結的星軌','Frozen orbit'], x: 86, y: 40,
    hook: ['打倒霜霸，從冰層下取出星盤缺少的刻度。','Defeat the frost jarl and recover the astrolabe’s last piece.'],
    after: ['天上浮島間的門扉，終於和星盤重合。','At last, the portal aligns with the astrolabe.'] },
  void: { title: ['天門彼端','Beyond the gate'], x: 72, y: 17,
    hook: ['穿越浮島，向觀星者取回最後的星火，讓夜空重新亮起。','Cross the islands and reclaim the last ember from the star seer.'],
    after: ['八道微光回到夜空。英雄路線和未集齊的星章仍在等你。','The lights return to the night sky. Heroic routes and unfinished stars await.'] },
}

export const validPath = (v: unknown): v is Line => LINES.includes(v as Line)
export const masteryRank = (xp: number) => MASTERY.filter(goal => xp >= goal).length
export const knownTrail = (id: unknown) => TRAILS.some(z => z.id === id)

export function normalizeGuild(raw: Guild): Guild {
  const mastery: Guild['mastery'] = {}
  for (const line of LINES) {
    const n = raw.mastery?.[line]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) mastery[line] = n
  }
  return {
    path: validPath(raw.path) ? raw.path : undefined,
    tactic: TACTICS.includes(raw.tactic) ? raw.tactic : 'manual',
    mastery,
    tracked: knownTrail(raw.tracked) ? raw.tracked : undefined,
    redeemed: Array.isArray(raw.redeemed) ? [...new Set(raw.redeemed.filter(knownTrail))] : [],
  }
}

export function guildOf(h: Hero): Guild {
  return h.guild ??= { tactic: 'manual', mastery: {}, redeemed: [] }
}
export function questState(h: Hero, id: string) {
  const area = TRAILS.find(z => z.id === id)
  const clear = recordFor(h, id, 'normal').wins > 0
  const claimed = !!h.guild?.redeemed.includes(id)
  return { ready: !!area && clear && !claimed, clear, claimed, gold: area ? 40 + 15 * area.minLevel : 0 }
}
export function claimQuest(h: Hero, id: string) {
  const quest = questState(h, id)
  if (!quest.ready) return false
  guildOf(h).redeemed.push(id)
  h.gold += quest.gold
  h.potions.hp += 2
  if (h.guild?.tracked === id) delete h.guild.tracked
  return true
}
