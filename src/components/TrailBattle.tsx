import { Emblem, Illustration } from './Illustration'
import { unitArt, playerArt, skillArt } from '@/rpg/artwork'
import { CALLINGS, ORDERS, TACTICS, type Tactic } from '@/rpg/guild'
import BattleScene from './BattleScene'
import { MedalStars } from './TrailMap'
import { t, useLang } from '@/i18n'
import { CAMP_CHOICES, guardianTip, trailBounty, type CampChoice } from '@/rpg/expedition'
import { manaCost, type Battle } from '@/rpg/engine'
import { DUNGEON_BY_ID, SKILL_BY_ID, ZONE_BY_ID } from '@/rpg/data'
import type { Hero } from '@/rpg/types'

export interface BattleControls {
  hero: Hero; battle: Battle; auto: boolean; paused: boolean; speed: 1 | 2
  restart: number | null
  onAuto: () => void; onPause: () => void; onSpeed: () => void
  onPotion: () => void; onGuardMode: () => void; onQuit: () => void; onCancel: () => void
  onChoice: (choice: CampChoice) => void
  onSignature: () => void; onTactic: (mode: Tactic) => void
  onOrder: (id: string | null) => void; onGuard: () => void
  onFocus: (uid: string) => void; onDrink: (type: 'hp' | 'mp') => void
}

const CHOICE_TEXT: Record<CampChoice, readonly [string, string, string, string, string]> = {
  spring: ['potion', '林間泉水', 'Forest spring', '全隊回復 45% 生命與魔力，可喚回倒下的夥伴。', 'Restore 45% HP and MP to everyone, including fallen allies.'],
  edge: ['sword', '磨利刀鋒', 'Hone blades', '這次遠征剩餘的戰鬥，全隊攻擊力提高 25%。', 'The party deals 25% more attack damage for this run.'],
  oath: ['holy', '立下誓約', 'Take an oath', '之後的敵人生命與攻擊各加 20%，經驗與金幣加 50%。可疊加。', 'Future enemies gain 20% HP and attack. Gain 50% more XP and gold. Stacks.'],
  feast: ['potion', '圍爐休整', 'Camp feast', '全隊回復 60% 生命與魔力，重置所有技能冷卻。', 'Restore 60% HP and MP to all and reset cooldowns.'],
  ward: ['shield', '刻上護印', 'Carve a ward', '全隊防禦加 50% 再加 20，技能吸血加 12 個百分點。', 'Gain 50% defense plus 20, and 12 points of skill life steal.'],
}

function Gauge({ value, max, mana = false }: { value: number; max: number; mana?: boolean }) {
  return <div className={'ember-gauge' + (mana ? ' mana' : '')}>
    <i style={{ width: Math.min(100, Math.max(0, value / Math.max(max, 1) * 100)) + '%' }} />
  </div>
}

export default function TrailBattle(p: BattleControls) {
  const en = useLang() === 'en'
  const txt = (zh: string, english: string) => en ? english : zh
  const { hero, battle: b, paused, auto } = p
  const run = b.expedition
  const art = b.artState
  const tactic = hero.guild?.tactic ?? 'manual'
  const ix = en ? 1 : 0
  const area = b.kind === 'field' ? ZONE_BY_ID[b.placeId] : DUNGEON_BY_ID[b.placeId]
  const stages = [txt('前哨', 'Outpost'), txt('隘口', 'Pass'), txt('守關者', 'Guardian')]
  const charged = b.foes.find(f => f.charge && f.hp > 0)
  const report = run && b.over ? hero.trails?.last : undefined
  const ready = b.phase === 'input' && !paused
  const side = [b.hero, ...b.allies, ...(b.pet ? [b.pet] : [])]
  const controls = !b.over && !run?.camp
  return <div className="ember-layout ember-combat">
    <div className="ember-main">
      <div className="ember-scene">
        <BattleScene battle={b} tick={b.tick} paused={paused} onTarget={controls ? p.onFocus : undefined} />
        <div className="ember-fighthead">
          <span><b>{t(area?.name ?? b.placeId)}</b> {run ? stages[run.stage - 1] + ' ' + run.stage + '/3'
            : b.kind === 'field' ? txt('野外', 'Field') : txt('地城 ', 'Room ') + b.room + '/' + b.rooms}</span>
          <span>{txt('回合', 'Turn')} {b.tick}</span>
        </div>
        {controls && (paused || charged) && <div className={'ember-signal' + (paused ? '' : ' threat')} role="status">
          {paused ? txt('戰鬥已暫停', 'Battle paused') : b.guarding ? txt('已架盾，準備迎擊', 'Shield raised') : txt('重擊將至，按 G 格擋！', 'Heavy strike coming. Press G to guard!')}
        </div>}
        {b.over && <div className="ember-end" role="status">
          <Emblem name={b.result==='win' ? 'crest' : 'helmet'} size={50} />
          <h2>{b.result === 'win' ? txt(run ? '遠征成功' : '地城通關', 'Victory') : txt('隊伍倒下了', 'Defeat')}</h2>
          {report && <><MedalStars stars={report.stars} /><p>+{report.xp} XP · +{report.gold} {txt('金幣', 'gold')} {report.gear} {txt('件裝備', 'items')}</p></>}
          {!report && p.restart !== null && <p>{p.restart}{txt(' 秒後自動再戰', 's until the next fight')}</p>}
        </div>}
      </div>
      {controls && <div className="ember-commands">
        <div className="ember-switches">
          <button type="button" aria-pressed={auto} onClick={p.onAuto}>{auto ? txt('自動戰鬥', 'Auto battle') : txt('手動下令', 'Manual turns')}</button>
          <button type="button" onClick={p.onSpeed} title={txt('戰鬥速度', 'Battle speed')}>{p.speed}×</button>
          <button type="button" onClick={p.onPause}>{paused ? txt('繼續', 'Resume') : txt('暫停', 'Pause')}</button>
          <button type="button" aria-pressed={hero.autoPotion !== false} onClick={p.onPotion}>{txt('自動喝藥', 'Auto potion')}</button>
          <button type="button" aria-pressed={!!hero.play?.autoGuard} onClick={p.onGuardMode} title={txt('自動模式下格擋首領重擊', 'Block charged boss hits in auto mode')}>{txt('自動格擋', 'Auto guard')}</button>
          <button type="button" className="ember-retreat" onClick={p.onQuit}>{t('撤退')}</button>
        </div>
        <div className="ember-enemies" aria-label={txt('選擇集火目標', 'Choose a focus target')}>
          {b.foes.map(foe => <button type="button" key={foe.uid} onClick={() => p.onFocus(foe.uid)} aria-pressed={b.focus === foe.uid}
            title={t('點選集火。再點一次取消')} disabled={paused}>
            <span>{foe.charge ? '⚠ ' : foe.elite ? '★ ' : ''}{t(foe.name)}</span>
            <small>{foe.hp} / {foe.hpMax}</small>
            <Gauge value={foe.hp} max={foe.hpMax} />
          </button>)}
        </div>
        {art && <div className="signature" data-charge={art.charge}>
          <button type="button" className="signature-trigger" data-signature={art.path} disabled={!ready || art.charge!==100}
            title={CALLINGS[art.path].desc[ix]} aria-keyshortcuts="R" onClick={p.onSignature}>
            <Emblem name={art.path} size={30} />
            <strong>{CALLINGS[art.path].art[ix]}</strong><kbd>R</kbd>
          </button>
          <div className="signature-meter">
            <div><span>{txt('奧義','Signature')} · {txt('精通','Rank')} {art.rank}</span><b>{art.charge} / 100</b></div>
            <div role="progressbar" aria-label={txt('奧義能量','Charge')} aria-valuenow={art.charge} aria-valuemin={0} aria-valuemax={100}>
              <span style={{width:art.charge+'%'}} />
            </div>
          </div>
          <select aria-label={txt('自動戰術','Auto tactic')} value={tactic} onChange={e=>p.onTactic(e.target.value as Tactic)}>
            {TACTICS.map(mode=><option value={mode} key={mode}>{ORDERS[mode][ix]}</option>)}
          </select>
        </div>}
        <div className="ember-orders" role="group" aria-label={t('戰鬥指令')}>
          <button type="button" disabled={!ready} onClick={() => p.onOrder(null)} aria-keyshortcuts="0 Space">{t('普攻')}<kbd>0</kbd></button>
          {b.hero.skills.map((id, i) => {
            const skill = SKILL_BY_ID[id]
            if (!skill) return null
            const cd = b.hero.cds[id] ?? 0, cost = manaCost(id, hero, b.build?.skills)
            return <button type="button" key={id} title={t(skill.desc)} disabled={!ready || cd > 0 || b.hero.mp < cost}
              onClick={() => p.onOrder(id)} aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}>
              <Illustration sprite={skillArt(id)} className="skill-thumb" />{t(skill.name)}{cd > 0 ? <small>CD {cd}</small> : cost > 0 ? <small>{cost} MP</small> : null}{i < 9 && <kbd>{i + 1}</kbd>}
            </button>
          })}
          <button type="button" data-guard disabled={paused || !!b.guarding} className={charged ? 'guard-now' : ''} onClick={p.onGuard} aria-keyshortcuts="G">
            <Emblem name="faith" size={20} />{b.guarding ? t('格擋中') : t('格擋')}<kbd>G</kbd>
          </button>
          {(['hp', 'mp'] as const).map(key => <button type="button" key={key} aria-keyshortcuts={key === 'hp' ? 'H' : 'M'}
            disabled={paused || hero.potions[key] <= 0 || b.hero[key] >= (key === 'hp' ? b.hero.hpMax : b.hero.mpMax)}
            onClick={() => p.onDrink(key)}><Emblem name={key} size={19} />{key === 'hp' ? txt('補血', 'Heal') : txt('補魔', 'Mana')} ×{hero.potions[key]} <kbd>{key === 'hp' ? 'H' : 'M'}</kbd></button>)}
        </div>
        <small>{paused ? txt('按「繼續」恢復戰鬥。', 'Resume to continue.') : auto
          ? txt('自動中，點技能可指定下一回合的動作。', 'Auto is on. Choose a skill to direct the next turn.')
          : ready ? txt('輪到你了。空白鍵普攻，數字鍵選技能，F 換目標。', 'Your turn. Space to attack, numbers for skills, F for next target.')
          : txt('正在結算這一回合…', 'Resolving this turn…')}</small>
      </div>}
      {run?.camp && !b.over && <div className="ember-camp">
        <header><h2>{txt('抵達營地', 'Camp reached')} · {txt('選一項再出發', 'Pick one and continue')}</h2>
          <button type="button" className="ember-retreat" onClick={p.onQuit}>{t('撤退')}</button></header>
        <p>{txt('生命、魔力和冷卻會帶到下一場。切去工作也會在這裡等你。', 'HP, MP and cooldowns carry over. The party will wait here while you work.')}</p>
        <div>{CAMP_CHOICES[run.stage - 1].map(choice => {
          const copy = CHOICE_TEXT[choice]
          return <button type="button" key={choice} data-choice={choice} onClick={() => p.onChoice(choice)}>
            <Emblem name={choice === 'spring' ? 'hp' : choice === 'feast' ? 'fire' : choice === 'ward' ? 'faith' : choice === 'edge' ? 'melee' : 'quest'} size={38} />
            <strong>{copy[en ? 2 : 1]}</strong><span>{copy[en ? 4 : 3]}</span>
          </button>
        })}</div>
      </div>}
      {b.over && <div className="ember-complete">
        {report && <p>{report.won ? report.newStars ? txt('新的星章獎勵', 'New star rewards') + ' · ' +
          txt('裝備券', 'Gear tickets') + ' ×' + report.tickets + (report.firstClear ? ' · ' + txt('夥伴券', 'Ally ticket') + ' ×1' : '')
          : txt('已保留本次戰利品。試著換一條路線，或挑戰英雄難度。', 'Loot saved. Try another route or Heroic difficulty.')
          : txt('已保留途中獲得的戰利品。可以先編隊、換裝，或在營地補給。', 'Loot saved. Recruit allies, change equipment or rest at camp.')}</p>}
        {p.restart !== null && <button type="button" className="ember-party" onClick={p.onCancel}>{txt('取消自動再戰', 'Cancel repeat')}</button>}
        <button type="button" className="ember-cta" onClick={p.onQuit}>{txt('返回地圖', 'Return to map')}</button>
      </div>}
    </div>
    <aside className="ember-atlas ember-battle-side">
      {run && <div className="ember-path" aria-label={txt('路線進度', 'Route progress')}>
        {stages.map((name, i) => <span key={i} className={i < run.stage ? 'active' : ''}>
          <b>{i + 1 < run.stage || i + 1 === run.stage && (run.camp || b.result === 'win') ? '✓' : i + 1}</b>{name}
        </span>)}
      </div>}
      <div className="ember-atlas-title"><h2>{txt('隊伍狀態', 'Party status')}</h2>
        <span>{side.filter(c => c.hp > 0).length} / {side.length}</span></div>
      <div className="ember-health">
        {side.map(unit => <div key={unit.uid}>
          <div><strong><Illustration className="party-avatar" sprite={unit.side === 'hero' ? playerArt(b.heroLook,art?.path ?? b.heroWeapon ?? 'melee') : unitArt(unit.art)} />{t(unit.name)}</strong>
            <span>{unit.hp}/{unit.hpMax} HP {unit.mpMax > 0 && ' · ' + unit.mp + ' MP'}</span></div>
          <Gauge value={unit.hp} max={unit.hpMax} />
          {unit.mpMax > 0 && <Gauge value={unit.mp} max={unit.mpMax} mana />}
          {unit.effects && <small>{Object.entries(unit.effects).map(([effect, turns]) => t(SKILL_BY_ID[effect]?.name || effect) + ' ' + turns).join(' · ')}</small>}
        </div>)}
      </div>
      {run && <div className="ember-bounty">
        <strong>{txt('戰利品', 'Earnings')} ×{Number(trailBounty(run).toFixed(2))}</strong>
        <span>+{run.tally.xp} XP · {run.tally.gold} {txt('金幣', 'gold')} · {run.tally.kills} {txt('擊殺', 'kills')}</span>
        {run.stage === 3 || run.stage === 2 && run.camp ? <span className="ember-tip">{t(guardianTip(b.placeId))}</span> : null}
        <small>{run.choices.map(k => CHOICE_TEXT[k]?.[en ? 2 : 1]).join(' / ')}</small>
      </div>}
      <div className="ember-log" role="log" aria-label={t('戰鬥紀錄')} aria-live="off">
        {[...b.log].slice(-24).reverse().map((line, i) => <div key={i} data-kind={line.kind}>{line.text}</div>)}
      </div>
    </aside>
  </div>
}
