import { useState } from 'react'
import { t, useLang } from '@/i18n'
import { CALLINGS, MASTERY, ORDERS, STORY, TACTICS, masteryRank, questState, type Tactic } from '@/rpg/guild'
import { TRAILS, journalProgress, recordFor } from '@/rpg/expedition'
import { playerArt, zoneArt } from '@/rpg/artwork'
import { LINES, type Hero, type Line } from '@/rpg/types'
import { Emblem, Illustration } from './Illustration'

export function Journal({ hero, initial, onClaim, onTrack, onTravel, occupied }: {
  hero: Hero; initial?: string; onClaim: (id: string) => void; onTrack: (id: string) => void
  onTravel: (id: string) => void; occupied: boolean
}) {
  const en = useLang() === 'en'
  const i = en ? 1 : 0
  const txt = (zh: string, english: string) => en ? english : zh
  const [selected, select] = useState(() => initial || hero.guild?.tracked ||
    TRAILS.find(z => questState(hero, z.id).ready)?.id ||
    TRAILS.find(z => !questState(hero, z.id).clear)?.id || TRAILS[0].id)
  const z = TRAILS.find(zone => zone.id === selected) ?? TRAILS[0]
  const story = STORY[z.id]
  const q = questState(hero,z.id)
  const progress = journalProgress(hero)
  const tracked = hero.guild?.tracked === z.id
  const cleared = TRAILS.filter(x=>questState(hero,x.id).clear).length
  return <section className="quest-book">
    <div className="quest-summary">
      <div><span className="ember-kicker">{txt('遠征手記','CHRONICLE')}</span>
        <h2>{txt('尋回八顆星火','Eight lost embers')}</h2></div>
      <div><b>{cleared} / 8</b> {txt('章','chapters')} <b>★ {progress.stars} / {progress.max}</b></div>
    </div>
    <div className="quest-grid">
      <div className="quest-map">
        <img src="/office/illustrated/atlas.webp" alt={txt('星火大陸，各章地標可選取','Ember continent with selectable chapter locations')}/>
        {TRAILS.map((area, idx) => {
          const place = STORY[area.id]
          const state = questState(hero,area.id)
          return <button key={area.id} data-landmark={area.id} data-done={state.claimed} aria-pressed={area.id===z.id}
            aria-label={t(area.name) + ' · Lv.' + area.minLevel}
            style={{left:place.x+'%',top:place.y+'%'}} onClick={()=>select(area.id)}>
            <b>{state.claimed ? '✓' : state.ready ? '!' : idx+1}</b>
            <span>{t(area.name)}</span></button>
        })}
      </div>
      <aside className="quest-detail">
        <Illustration sprite={zoneArt(z.id)} className="quest-detail-image" />
        <div className="quest-description">
          <span className="ember-kicker">{txt('第 ','Chapter ')}{TRAILS.indexOf(z)+1}{en ? '' : ' 章'} · {t(z.name)}</span>
          <h3>{story.title[i]}</h3>
          <p>{story.hook[i]}</p>
          {q.clear && <p className="quest-after">{story.after[i]}</p>}
          <div className="quest-rule">{q.clear ? '✓' : '◇'} {txt('普通難度通關','Clear on Normal')} · Lv.{z.minLevel}+</div>
          <div className="quest-pay">
            <Emblem name="gold" />{q.gold} <Emblem name="hp" />× 2
            {q.claimed && <b>{txt('已領取','Claimed')}</b>}
          </div>
          {q.ready && <button className="ember-cta" data-claim={z.id} onClick={()=>onClaim(z.id)}>{txt('領取章節獎勵','Claim reward')}</button>}
          {!q.ready && <button className="ember-cta" data-travel={z.id} disabled={occupied}
            onClick={()=>onTravel(z.id)}>{occupied ? txt('先結束這場戰鬥','Finish this run first') : txt('查看路線','View route')} →</button>}
          <button className="quest-track" aria-pressed={tracked} onClick={()=>onTrack(z.id)}>
            {tracked ? txt('取消追蹤','Stop tracking') : txt('追蹤這一章','Track chapter')}
          </button>
        </div>
      </aside>
    </div>
    <div className="quest-chapters">
      {TRAILS.map((zone,idx)=>{
        const state = questState(hero,zone.id)
        return <button key={zone.id} onClick={()=>select(zone.id)} aria-pressed={zone.id===z.id}>
          <span>{String(idx+1).padStart(2,'0')} · {zone.id===hero.guild?.tracked ? txt('追蹤中','Tracked') :
            state.ready ? txt('可領獎','Reward') : state.claimed ? txt('已完成','Complete') : 'Lv.'+zone.minLevel}</span>
          <b>{STORY[zone.id].title[i]}</b>
          <small>{t(zone.name)} · {recordFor(hero,zone.id,'normal').wins} {txt('次通關','clears')}</small>
        </button>
      })}
    </div>
  </section>
}

export function Profession({ hero, line, onLine, onTactic }: {
  hero: Hero; line: Line; onLine: (line: Line) => void; onTactic: (mode: Tactic) => void
}) {
  const en = useLang() === 'en'
  const index = en ? 1 : 0
  const txt = (zh: string, english: string) => en ? english : zh
  const calling = CALLINGS[line]
  const xp = hero.guild?.mastery[line] ?? 0
  const rank = masteryRank(xp)
  return <div className="profession" data-profession={line}>
    <div className="profession-hero">
      <Illustration sprite={playerArt(hero.look,line)} className="profession-figure" />
    </div>
    <div className="profession-sheet">
      <div className="profession-title"><h3>{calling.name[index]}</h3>
        <small>{txt('精通','Mastery')} {rank} / 5</small></div>
      <div className="profession-choices">
        {LINES.map(key=><button key={key} data-job={key} aria-pressed={key===line} onClick={()=>onLine(key)}>
          <Emblem name={key} size={32} /><span>{CALLINGS[key].name[index]}</span>
        </button>)}
      </div>
      <div className="profession-skill"><b>{calling.art[index]}</b> {calling.desc[index]}</div>
      <p>{txt('每次行動蓄能 25，格擋重擊再加 25。蓄滿 100 可用一回合施放奧義。','Gain 25 charge per action and 25 for blocking a heavy hit. Spend 100 charge and a turn on your signature move.')}</p>
      <p>{txt('本職業擊殺','Enemies defeated')} {xp}{rank < 5 ? ' / ' + MASTERY[rank] : ''} · {txt('奧義威力','Power')} +{(rank-1)*5}%</p>
      <div className="profession-mode" role="group" aria-label={txt('自動戰鬥策略','Auto battle tactics')}>
        <span>{txt('自動戰術','Auto tactic')}</span>
        {TACTICS.map(mode => <button key={mode} data-tactic={mode} aria-pressed={(hero.guild?.tactic ?? 'manual')===mode} onClick={()=>onTactic(mode)}>{ORDERS[mode][index]}</button>)}
      </div>
      <p>{txt('轉職不洗點，職業與精通等級在出發時確定。','Changing class keeps your points. Class and rank are set at departure.')}</p>
    </div>
  </div>
}
