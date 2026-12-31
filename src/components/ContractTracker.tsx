import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { REACH, contractColor, contractKindLabel, distanceToLot } from '../data/contracts'
import { useCityStore } from '../state/useCityStore'
import { Icon } from './Icons'

/** HUD card for the running contract: where to go, how far, and the action. */
export function ContractTracker() {
  const contract = useCityStore((s) => s.contract)
  const introDone = useCityStore((s) => s.introDone)
  const getBuilding = useCityStore((s) => s.getBuilding)
  const setPanel = useCityStore((s) => s.setPanel)
  const interact = useCityStore((s) => s.interact)
  const walkToContract = useCityStore((s) => s.walkToContract)
  const abandonContract = useCityStore((s) => s.abandonContract)
  const jobsDone = useCityStore((s) => s.jobsDone)
  const step = contract?.steps[contract.step]
  const building = getBuilding(step?.buildingId ?? null)
  const distance = useCityStore((s) => (building ? Math.round(distanceToLot(s.player.x, s.player.y, building)) : 0))
  const inReach = useCityStore((s) => building !== null && distanceToLot(s.player.x, s.player.y, building) <= REACH)
  const walking = useCityStore((s) => s.player.path.length > 0)
  const playerStop = useCityStore((s) => s.playerStop)
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!contract) return
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000)
    return () => window.clearInterval(timer)
  }, [contract])

  if (!introDone) return null

  if (!contract || !step || !building) {
    return (
      <button className="job-card job-card--idle" onClick={() => setPanel('jobs')}>
        <Icon name="jobs" size={16} />
        <span>
          <strong>{jobsDone === 0 ? 'NEED CREDITS?' : 'NO ACTIVE CONTRACT'}</strong>
          <small>{jobsDone === 0 ? 'Pick your first job on the board' : 'Open the job board'}</small>
        </span>
        <kbd>J</kbd>
      </button>
    )
  }

  const color = contractColor(contract)
  const left = Math.ceil(contract.rushSeconds - (Date.now() - contract.startedAt) / 1000)
  const clock = `${Math.floor(Math.max(0, left) / 60)}:${String(Math.max(0, left) % 60).padStart(2, '0')}`

  return (
    <section className="job-card" style={{ '--job-color': color } as CSSProperties} aria-label="Active contract">
      <header className="job-card__head">
        <span>{contractKindLabel(contract.kind)} · STOP {contract.step + 1}/{contract.steps.length}</span>
        <span className={left > 0 ? 'job-card__rush' : 'job-card__late'}>{left > 0 ? `RUSH ${clock}` : 'NO RUSH BONUS'}</span>
      </header>
      <strong className="job-card__title">{contract.title}</strong>
      <p className="job-card__stop">
        {step.action.toLowerCase()} at <em>{building.name}</em>
      </p>
      {inReach ? (
        <button className="job-card__do" onClick={interact}>
          <kbd>E</kbd> {step.action}
        </button>
      ) : (
        <div className="job-card__actions">
          <span className="job-card__distance">{distance} CELLS</span>
          <button className="mini-btn" onClick={walking ? playerStop : walkToContract}>
            {walking ? 'STOP' : 'AUTO-WALK'}
          </button>
          <button className="mini-btn" onClick={abandonContract} title="Drop the contract (−1 standing)">
            DROP
          </button>
        </div>
      )}
    </section>
  )
}
