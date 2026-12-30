import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import {
  type Contract,
  RIG_BONUS,
  TRUSTED_BONUS,
  TRUSTED_REP,
  UPGRADES,
  contractColor,
  contractKindLabel,
  rankFor,
} from '../../data/contracts'
import { getFaction } from '../../data/world'
import { useCityStore } from '../../state/useCityStore'
import { SectionLabel } from '../ui'
import { Icon } from '../Icons'
import { PanelShell } from './PanelShell'

export function JobsPanel() {
  const offers = useCityStore((s) => s.offers)
  const contract = useCityStore((s) => s.contract)
  const credits = useCityStore((s) => s.credits)
  const jobsDone = useCityStore((s) => s.jobsDone)
  const upgrades = useCityStore((s) => s.upgrades)
  const factionRep = useCityStore((s) => s.factionRep)
  const getBuilding = useCityStore((s) => s.getBuilding)
  const refreshOffers = useCityStore((s) => s.refreshOffers)
  const acceptContract = useCityStore((s) => s.acceptContract)
  const abandonContract = useCityStore((s) => s.abandonContract)
  const buyUpgrade = useCityStore((s) => s.buyUpgrade)
  const startCooldown = useCityStore((s) => s.startCooldown)
  const boardReady = useCityStore((s) => (s.cooldowns.board ?? 0) <= Date.now())
  const rank = rankFor(jobsDone)

  useEffect(() => {
    if (useCityStore.getState().offers.length === 0) refreshOffers()
  }, [refreshOffers])

  const card = (job: Contract, active: boolean) => {
    const faction = getFaction(job.faction)
    const trusted = (factionRep[job.faction] ?? 50) >= TRUSTED_REP
    const bonus = (trusted ? TRUSTED_BONUS : 0) + (upgrades.includes('rig') ? RIG_BONUS : 0)
    return (
      <article key={job.id} className={`job-offer ${active ? 'job-offer--active' : ''}`} style={{ '--job-color': contractColor(job) } as CSSProperties}>
        <header>
          <span className="job-offer__kind">{contractKindLabel(job.kind)}</span>
          <span className="job-offer__faction">{faction.name}{trusted ? ' · TRUSTED' : ''}</span>
        </header>
        <h3>{job.title}</h3>
        <p>{job.brief}</p>
        <ol>
          {job.steps.map((step, i) => (
            <li key={step.buildingId} className={active && i < job.step ? 'job-offer__done' : ''}>
              {getBuilding(step.buildingId)?.name ?? 'UNKNOWN NODE'}
            </li>
          ))}
        </ol>
        <footer>
          <strong>{Math.round(job.pay * (1 + bonus))} CR</strong>
          <small>+{Math.round(job.pay * 0.5)} CR if done in {Math.floor(job.rushSeconds / 60)}:{String(job.rushSeconds % 60).padStart(2, '0')}</small>
          {active ? (
            <button className="mini-btn" onClick={abandonContract}>DROP</button>
          ) : (
            <button className="mini-btn mini-btn--primary" onClick={() => acceptContract(job.id)} disabled={contract !== null}>
              ACCEPT
            </button>
          )}
        </footer>
      </article>
    )
  }

  return (
    <PanelShell
      title="JOBS"
      subtitle="STREET CONTRACTS // PAID IN CREDITS"
      icon="jobs"
      wide
      footer={
        <>
          <span>FINISHED {jobsDone}</span>
          <span className="panel-footer__sep">//</span>
          <span>{rank.next ? `${rank.next.jobs - jobsDone} MORE TO ${rank.next.name}` : 'TOP RANK REACHED'}</span>
        </>
      }
    >
      <div className="jobs-summary">
        <div><span>WALLET</span><strong>{credits.toLocaleString('en-US')} CR</strong></div>
        <div><span>RANK</span><strong>{rank.name}</strong></div>
        <div className="jobs-summary__track">
          <span>{rank.next ? `NEXT RANK: ${rank.next.name}` : 'NOTHING LEFT TO PROVE'}</span>
          <div className="goal-row__track">
            <i style={{ width: `${rank.next ? ((jobsDone - rank.floor) / (rank.next.jobs - rank.floor)) * 100 : 100}%` }} />
          </div>
        </div>
      </div>

      {contract ? (
        <>
          <SectionLabel>RUNNING NOW</SectionLabel>
          {card(contract, true)}
        </>
      ) : null}

      <SectionLabel
        action={
          <button
            className="mini-btn"
            disabled={!boardReady}
            title="Draw new contracts near your citizen"
            onClick={() => {
              refreshOffers()
              startCooldown('board', 15)
            }}
          >
            <Icon name="reset" size={11} /> NEW BOARD
          </button>
        }
      >
        JOB BOARD
      </SectionLabel>
      {contract ? <p className="settings-note">You can carry one contract at a time. Finish or drop the current one to take another.</p> : null}
      <div className="job-grid">{offers.map((offer) => card(offer, false))}</div>

      <SectionLabel>GEAR</SectionLabel>
      <div className="gear-grid">
        {UPGRADES.map((u) => {
          const owned = upgrades.includes(u.id)
          const locked = u.requires !== undefined && !upgrades.includes(u.requires)
          return (
            <div key={u.id} className={`gear-row ${owned ? 'gear-row--owned' : ''}`}>
              <div>
                <strong>{u.name}</strong>
                <p>{locked ? 'Needs Kinetic Boots first.' : u.detail}</p>
              </div>
              <button className="mini-btn mini-btn--primary" disabled={owned || locked || credits < u.cost} onClick={() => buyUpgrade(u.id)}>
                {owned ? 'OWNED' : `${u.cost} CR`}
              </button>
            </div>
          )
        })}
      </div>
    </PanelShell>
  )
}
