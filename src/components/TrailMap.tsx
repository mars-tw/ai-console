import { t, useLang } from '@/i18n'
import { DUNGEONS, MONSTER_BY_ID } from '@/rpg/data'
import { GUARDIANS, TRAILS, canExplore, guardianTip, journalProgress, recommendedTrail, recordFor } from '@/rpg/expedition'
import type { TrailTier, TrailReport } from '@/rpg/expedition'
import type { Hero } from '@/rpg/types'
import { ALLY_BY_ID, recruitById } from '@/rpg/allies'
import { STORY } from '@/rpg/guild'
import { mainLineOf } from '@/rpg/engine'
import { playerArt, unitArt, zoneArt } from '@/rpg/artwork'
import { Emblem, Illustration } from './Illustration'

type Mode = 'trail' | 'field' | 'dungeon'
export interface MapCursor { mode: Mode; region: string; dungeon: string; tier: TrailTier }
export interface MapProps {
  cursor?: MapCursor
  onSelect: (cursor: MapCursor) => void
  onPotion: () => void
  hero: Hero
  onGo: (mode: Mode, id: string, tier: TrailTier) => void
  onParty: () => void
  onMap: (region: string) => void
  auto: boolean
  onAuto: () => void
}

export function MedalStars({ stars }: { stars: number }) {
  const en = useLang() === 'en'
  return <span className="ember-stars" role="img" aria-label={(en ? 'Stars earned' : '已得星數') + ' ' + [1, 2, 4].filter(n => stars & n).length + '/3'}>
    {[1, 2, 4].map(n => <span key={n} className={stars & n ? 'earned' : 'unearned'}><Emblem name="star" size={17} /></span>)}
  </span>
}

export function MemberPortrait({ kind }: { kind: string }) {
  const ally = ALLY_BY_ID[kind]
  const art = ally?.art || kind
  return <Illustration sprite={unitArt(art)} className="ember-recruit" />
}

export function ReportLine({ report }: { report: TrailReport }) {
  const en = useLang() === 'en'
  return <div className="ember-recap">
    <span>{en ? 'Last expedition' : '上次遠征'} · {report.tier === 'heroic' ? en ? 'Heroic' : '英雄' : en ? 'Normal' : '普通'}</span>
    <strong>{t(TRAILS.find(z => z.id === report.zone)?.name ?? '')} · {report.won ? en ? 'Cleared' : '通關' : en ? 'Defeated' : '戰敗'}</strong>
    <MedalStars stars={report.stars} />
    {report.tickets > 0 && <span className="ember-tip">{en ? 'Gear tickets' : '裝備券'} ×{report.tickets}
      {report.firstClear && (en ? ' · Ally ticket ×1' : ' · 夥伴券 ×1')}</span>}
    <span>{report.turns} {en ? 'turns' : '回合'} · +{report.xp} XP · +{report.gold} {en ? 'gold' : '金幣'}</span>
  </div>
}

export function TrailMap({ hero, onGo, onParty, auto, onAuto, onPotion, cursor, onSelect, onMap }: MapProps) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const current: MapCursor = cursor ?? { mode: 'trail', region: hero.guild?.tracked ?? recommendedTrail(hero).id, tier: 'normal', dungeon: DUNGEONS[0].id }
  const { mode, region, dungeon, tier } = current
  const select = (change: Partial<MapCursor>) => onSelect({ ...current, ...change })
  const areas = mode === 'dungeon' ? DUNGEONS : TRAILS
  const selected = mode === 'dungeon' ? dungeon : region
  const area = areas.find(row => row.id === selected) ?? areas[0]
  const dg = DUNGEONS.find(row => row.id === area.id)
  const record = recordFor(hero, area.id, tier)
  const heroic = canExplore(hero, area.id, 'heroic')
  const locked = hero.level < area.minLevel
  const firstMonster = TRAILS.find(row => row.id === area.id)?.monsters[0]
  const monster = dg?.boss ?? firstMonster ?? 'slime'
  const guardian = MONSTER_BY_ID[dg?.boss ?? GUARDIANS[area.id]]
  const progress = journalProgress(hero)
  const crew = (hero.party ?? []).flatMap(id => {
    const member = recruitById(hero, id)
    return member ? [member.kind] : []
  })
  const path = hero.guild?.path ?? mainLineOf(hero)
  const story = STORY[region]
  const action = mode === 'trail' ? txt('開始遠征', 'Start expedition') : mode === 'field' ? txt('前往練功', 'Start hunting') : txt('進入地城', 'Enter dungeon')
  return <div className="ember-layout" data-testid="trail-map">
    <div className="ember-main">
      <div className={'ember-panorama' + (tier === 'heroic' ? ' is-heroic' : '')}>
        <Illustration sprite={zoneArt(area.id)} className="ember-land" />
        <button type="button" className="ember-world" onClick={()=>onMap(region)}>
          <Emblem name="map" size={26} /> {txt('世界地圖','World map')} ↗
        </button>
        <div className="ember-particles" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <i key={i} style={{ left: (11 + i * 10) + '%', bottom: (9 + i * 19 % 42) + '%', animationDelay: -i * 0.77 + 's' }} />)}</div>
        <div className="ember-place">
          <span className="ember-kicker">{dg ? txt('地城', 'DUNGEON') : mode === 'field' ? txt('野外', 'FIELD') : txt('遠征', 'TRAIL')} {String(areas.findIndex(z => z.id === area.id) + 1).padStart(2, '0')} / {String(areas.length).padStart(2, '0')}</span>
          <h2>{t(area.name)}</h2>
          <p>{mode === 'trail' ? story.title[en ? 1 : 0] : t(area.desc)}</p>
          <div className="ember-tags">
            <span>Lv. {tier === 'heroic' ? Math.max(hero.level, area.minLevel + 1) : area.minLevel + '+'}</span>
            <span>{dg ? dg.rooms + txt(' 間', ' rooms') : mode === 'trail' ? txt('3 場戰鬥', '3 encounters') : txt('連續戰鬥', 'Endless waves')}</span>
            {dg && <span>{txt('建議 ', 'Suggested party: ')}{dg.partySize}{txt(' 人', '')}</span>}
          </div>
        </div>
        <div className="ember-scene-actors" aria-hidden="true" key={area.id}>
          <div className="ember-party-art">
            {crew.slice(0, 4).reverse().map(kind => <MemberPortrait key={kind} kind={kind} />)}
            {hero.activePet && <Illustration sprite={unitArt(hero.pets.find(p => p.id === hero.activePet)?.art ?? '')} className="ember-pet" />}
            <Illustration sprite={playerArt(hero.look,path)} className="ember-avatar" />
          </div>
          <Illustration sprite={unitArt(monster)} className={'ember-foe' + (dg ? ' boss' : '')} />
          {!dg && <Illustration sprite={unitArt(TRAILS.find(z => z.id === selected)?.monsters[1] ?? 'rat')} className="ember-foe small" />}
        </div>
      </div>
      <div className="ember-launch">
        <div className="ember-mission">
          {mode === 'trail' ? <>
            <div className="ember-tier" aria-label={txt('難度', 'Difficulty')}>
              <button type="button" aria-pressed={tier === 'normal'} onClick={() => select({ tier: 'normal' })}>{txt('普通', 'Normal')}</button>
              <button type="button" aria-pressed={tier === 'heroic'} onClick={() => select({ tier: 'heroic' })} disabled={!heroic}
                title={heroic ? txt('敵人隨等級成長，經驗和金幣多 40%', 'Scaling enemies and 40% more XP and gold') : txt('先通過這條普通路線', 'Clear this route on Normal first')}>{txt('英雄', 'Heroic')}{!heroic && ' ◇'}</button>
            </div>
            <Illustration sprite={unitArt(GUARDIANS[area.id])} className="rpg-guardian" />
            <strong title={t(guardianTip(area.id))}>{txt('守關者', 'Guardian')} · {t(guardian.name)}</strong>
            <MedalStars stars={record.stars} />
          </> : <strong>{mode === 'field' ? txt('自動練功，隨時撤退', 'Hunt until you withdraw') : txt('首領', 'Boss') + ' · ' + t(guardian.name)}</strong>}
        </div>
        <p>{mode === 'trail' ? tier === 'heroic' ? txt('敵人隨等級成長，經驗與金幣多 40%。', 'Enemies scale with you. Earn 40% more XP and gold.')
          : txt('途中停靠兩次營地。普通通關後解鎖英雄難度。', 'Choose at two camps. Clear Normal to unlock Heroic.')
          : mode === 'field' ? txt('自動模式下切換分頁也會練功。撤退後保留已取得的獎勵。', 'Auto continues in other tabs. Withdraw and keep your earnings.')
          : txt('隊友不足會自動補位，不會超過你設定的人數上限。', 'Open party slots fill automatically, up to your party limit.')}</p>
        {mode === 'trail' && <div className="ember-goals" aria-label={txt('星章目標', 'Star goals')}>
          {[txt('擊敗守關者', 'Defeat guardian'), txt('全程不用藥水', 'No potions'), txt('立誓後通關', 'Win with an oath')].map((goal, i) =>
            <span key={i} className={record.stars & (1 << i) ? 'earned' : ''}>{record.stars & (1 << i) ? '★' : '☆'} {goal}</span>)}
        </div>}
        <div className="ember-launch-row">
          <button type="button" className="ember-party" onClick={onParty}>{txt('編隊', 'Party')} · {crew.length + 1}/{hero.partyCap ?? 4}</button>
          <button type="button" className="ember-party" onClick={onAuto} aria-pressed={auto}>
            {auto ? txt('自動戰鬥', 'Auto battle') : txt('手動下令', 'Manual turns')}</button>
          <button type="button" className="ember-party" onClick={onPotion} aria-pressed={hero.autoPotion !== false}>
            {hero.autoPotion !== false ? txt('自動喝藥', 'Auto potion') : txt('手動喝藥', 'Manual potion')}</button>
          <button type="button" className="ember-cta" disabled={locked} onClick={() => onGo(mode, area.id, tier)}>
            {locked ? txt('需要等級 ', 'Requires Lv. ') + area.minLevel : action} {!locked && <span aria-hidden="true">➜</span>}
          </button>
        </div>
        {mode === 'trail' && <small>{record.wins ? txt('已通關 ', 'Clears ') + record.wins + txt(' 次　最佳 ', ' · Best ') + record.bestTurns + txt(' 回合', ' turns')
          : txt('首通獲得夥伴券 1 張，每顆新星章再得裝備券 1 張。', 'First clear earns 1 ally ticket. Each new star earns 1 gear ticket.')}</small>}
      </div>
      {hero.trails?.last && <ReportLine report={hero.trails.last} />}
    </div>
    <aside className="ember-atlas">
      <div className="ember-atlas-title"><h2>{txt('選擇目的地', 'Destinations')}</h2>
        <span title={txt('全部遠征星章', 'Expedition stars')}>★ {progress.stars} / {progress.max}</span></div>
      <div className="ember-modes">
        {(['trail', 'field', 'dungeon'] as const).map((key, i) => <button key={key} type="button" aria-pressed={mode === key}
          onClick={() => select({ mode: key, tier: 'normal' })}>
          {[txt('遠征', 'Expedition'), txt('野外', 'Field'), txt('地城', 'Dungeon')][i]}</button>)}
      </div>
      <div className="ember-routes">
        {areas.map((z, i) => {
          const open = hero.level >= z.minLevel
          const done = recordFor(hero, z.id, 'normal')
          return <button type="button" key={z.id} data-zone={z.id} aria-pressed={selected === z.id} className={!open ? 'is-locked' : ''}
            onClick={() => select(dg ? { dungeon: z.id } : { region: z.id, tier: 'normal' })}>
            <span className="ember-node" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
            <Illustration sprite={zoneArt(z.id)} className="rpg-route-image" />
            <span className="ember-route-name">{t(z.name)}{hero.guild?.tracked===z.id && ' ◆'}<small>Lv. {z.minLevel}+</small></span>
            {!open ? <span className="rpg-locked" aria-label={txt('未解鎖','Locked')}>{txt('未解鎖','Locked')}</span>
              : mode === 'trail' ? <MedalStars stars={done.stars} /> : <b aria-hidden="true">›</b>}
          </button>
        })}
      </div>
    </aside>
  </div>
}
