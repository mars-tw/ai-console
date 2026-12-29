import { useState } from 'react'
import { t, useLang } from '@/i18n'
import { SKILLS_OF_LINE } from '@/rpg/data'
import { activeLoadout, cooldownTurns, linePoints, manaCost, skillLeft } from '@/rpg/engine'
import { skillArt } from '@/rpg/artwork'
import { ATTR_NAME, LINES, LINE_NAME, type Hero, type Line } from '@/rpg/types'
import { Emblem, Illustration } from './Illustration'

export default function SkillBook({ hero, career, haste, onTrain }: {
  hero: Hero; career: Line; haste: number; onTrain: (id: string) => void
}) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const [selected, setSelected] = useState(() => SKILLS_OF_LINE(career)[0].id)
  const lo = activeLoadout(hero)
  const left = skillLeft(hero)
  return <div className="skill-book">
    <header>
      <span>{txt('點選招式查看效果，按 ＋ 投入 1 點。', 'Select an ability to inspect it. Press + to spend one point.')}</span>
      <b aria-live="polite">{txt('剩餘技能點','Available points')} <strong data-skill-points>{left}</strong></b>
    </header>
    <div className="skill-lines">
      {LINES.map(line => {
        const spent = linePoints(lo,line)
        return <section key={line} data-line={line}>
          <header><Emblem name={line} size={29}/><h3>{t(LINE_NAME[line])}</h3>
            <small>{t('已投 {n} 點', { n: spent })}</small></header>
          {SKILLS_OF_LINE(line).map(sk=>{
            const lv = lo.skills[sk.id] ?? 0
            const need = Math.max(0, sk.req - spent)
            const mp = manaCost(sk.id,hero)
            const cd = cooldownTurns(sk.cd,haste)
            const expanded = selected === sk.id
            const full = lv >= sk.maxLv
            const next = manaCost(sk.id,hero,{[sk.id]:lv+1})
            return <article key={sk.id} data-ability={sk.id} data-locked={!!need} data-selected={expanded}>
              <div>
                <button type="button" className="skill-select" aria-expanded={expanded}
                  onClick={()=>setSelected(expanded?'':sk.id)}>
                  <Illustration sprite={skillArt(sk.id)} className="skill-thumb"/>
                  <span>
                    <strong>{t(sk.name)} <small>{lv}/{sk.maxLv}</small></strong>
                    <small>{need ? (en ? need + ' more points' : '同系再投 ' + need + ' 點')
                      : mp + ' MP · ' + txt('冷卻 ', 'CD ') + cd}</small>
                  </span>
                </button>
                <button type="button" className="skill-add" data-train={sk.id}
                  aria-label={txt('升級','Train')+' '+t(sk.name)} disabled={!!need || left <= 0 || full}
                  onClick={()=>{setSelected(sk.id);onTrain(sk.id)}}>{full?'✓':'＋'}</button>
              </div>
              {expanded && <div className="skill-info">
                <p>{t(sk.desc)}</p>
                <small>{mp} MP · {txt('冷卻 ', 'CD ')}{cd}{txt(' 回合',' turns')}
                  {sk.kind!=='buff' && ' · '+t(ATTR_NAME[sk.scale])}</small>
                {!!need && <p>{txt('解鎖條件','Unlock at')} · {t(LINE_NAME[line])} {spent}/{sk.req}</p>}
                {next < mp && !full && <p>{txt('下級消耗','Next rank')} {next} MP</p>}
              </div>}
            </article>
          })}
        </section>
      })}
    </div>
  </div>
}
