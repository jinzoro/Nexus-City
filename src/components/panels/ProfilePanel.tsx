import type { CSSProperties } from 'react'
import { useCityStore } from '../../state/useCityStore'
import { rankFor, TRUSTED_REP } from '../../data/contracts'
import { DEFAULT_CITIZEN } from '../../engine/citizenSprite'
import { PixelCitizen } from '../../social/PixelCitizen'
import { useSocialStore } from '../../social/useSocialStore'
import { FACTIONS, buildCodex, GOALS } from '../../data/world'
import { getDistrict } from '../../data/city'
import { formatNumber, Meter, SectionLabel } from '../ui'
import { Icon } from '../Icons'
import { PanelShell } from './PanelShell'
import { AccountSection } from '../AccountSection'

const CODEX_HINT = {
  LANDMARK: 'NOT FILED // FIND AND CLICK THIS LANDMARK',
  DISTRICT: 'NOT FILED // VISIT THIS SECTOR',
  SYSTEM: 'NOT FILED // ASK AN OCCUPANT INSIDE A FACILITY',
  FACTION: 'NOT FILED // REACH 60 STANDING',
} as const

export function ProfilePanel() {
  const city = useCityStore((s) => s.city)
  const discovered = useCityStore((s) => s.discovered)
  const visited = useCityStore((s) => s.visitedDistricts)
  const tracked = useCityStore((s) => s.tracked)
  const getBuilding = useCityStore((s) => s.getBuilding)
  const jump = useCityStore((s) => s.jump)
  const factionRep = useCityStore((s) => s.factionRep)
  const codexFound = useCityStore((s) => s.codexFound)
  const pushToast = useCityStore((s) => s.pushToast)
  const citizen = useSocialStore((s) => s.profile)
  const credits = useCityStore((s) => s.credits)
  const jobsDone = useCityStore((s) => s.jobsDone)
  const ridesTaken = useCityStore((s) => s.ridesTaken)
  const creditsEarned = useCityStore((s) => s.creditsEarned)
  const goalsDone = useCityStore((s) => s.goalsDone)
  const bookmarks = useCityStore((s) => s.bookmarks)
  const festivalsThrown = useCityStore((s) => s.festivalsThrown)

  if (!city) return null
  const landmarkIds = city.landmarks.map((b) => b.id)
  const found = landmarkIds.filter((id) => discovered.includes(id)).length
  const progress = (found / landmarkIds.length) * 100
  const codex = buildCodex(city)
  const codexCount = codex.filter((entry) => codexFound.includes(entry.id)).length

  return (
    <PanelShell
      title="PROFILE"
      subtitle="CITIZEN TERMINAL // NEXUS ACCESS"
      icon="profile"
      wide
      footer={
        <>
          <span>ACCESS LEVEL 04</span>
          <span className="panel-footer__sep">//</span>
          <span>NODE {discovered.length} DISCOVERED</span>
          <span className="panel-footer__sep">//</span>
          <span>SESSION STABLE</span>
        </>
      }
    >
      <div className="profile-layout">
        <div className="profile-card">
          <div className="pixel-avatar" aria-hidden="true">
            <PixelCitizen profile={citizen ?? DEFAULT_CITIZEN} size={88} />
            <span className="pixel-avatar__scan" />
          </div>
          <div className="profile-card__id">
            <span className="profile-card__eyebrow">{citizen ? 'LINKED CITIZEN' : 'GUEST CITIZEN'}</span>
            <h3>{citizen?.handle ?? 'VISITOR'}</h3>
            <p>{rankFor(jobsDone).name}</p>
            <div className="profile-card__chips">
              <span className="chip chip--cyan">{credits.toLocaleString('en-US')} CR</span>
              <span className="chip">{jobsDone} {jobsDone === 1 ? 'JOB' : 'JOBS'}</span>
            </div>
          </div>
          <div className="profile-card__stats">
            <div><span>DISCOVERIES</span><strong>{discovered.length}</strong></div>
            <div><span>SECTORS</span><strong>{visited.length}/9</strong></div>
            <div><span>TRACKED</span><strong>{tracked.length}</strong></div>
            <div><span>RIDES</span><strong>{ridesTaken}</strong></div>
          </div>
        </div>

        <div className="profile-main">
          <SectionLabel
            action={<span className="codex-count">{goalsDone.length}/{GOALS.length} CLEARED</span>}
          >
            CITY GOALS
          </SectionLabel>
          <div className="goal-grid">
            {GOALS.map((goal) => {
              const value = goal.progress({
                visitedDistricts: visited,
                tracked,
                discovered,
                codexFound,
                bookmarks,
                festivalsThrown,
                jobsDone,
                ridesTaken,
                creditsEarned,
              })
              const done = goalsDone.includes(goal.id)
              const shown = done ? goal.target : Math.min(value, goal.target)
              const pct = (shown / goal.target) * 100
              return (
                <div key={goal.id} className={`goal-row ${done ? 'goal-row--done' : ''}`}>
                  <div className="goal-row__head">
                    <span className="goal-row__tick">{done ? '✓' : '○'}</span>
                    <strong>{goal.title}</strong>
                    <span className="goal-row__count">
                      {shown}/{goal.target}
                    </span>
                  </div>
                  <div className="goal-row__track">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <p>{goal.detail}</p>
                </div>
              )
            })}
          </div>

          <SectionLabel>LANDMARK SURVEY</SectionLabel>
          <div className="survey">
            <div className="survey__head">
              <span>KNOWN LANDMARKS</span>
              <strong>{found}/{landmarkIds.length}</strong>
            </div>
            <Meter label="SURVEY COMPLETE" value={progress} color="#22e6ff" detail={`${Math.round(progress)}%`} />
            <div className="survey__grid">
              {city.landmarks.map((landmark) => {
                const known = discovered.includes(landmark.id)
                return (
                  <button
                    key={landmark.id}
                    className={`survey__item ${known ? 'survey__item--known' : ''}`}
                    onClick={() => {
                      if (known) {
                        jump((e) => e.focusBuilding(landmark, 1.15))
                        return
                      }
                      pushToast({ title: 'UNDISCOVERED LANDMARK', message: `Something big stands in ${getDistrict(landmark.district).name}. Go and click it.`, severity: 'info' })
                      jump((e) => e.focusDistrict(landmark.district, 0.6))
                    }}
                    title={known ? landmark.name : 'Undiscovered landmark — jump to its sector'}
                  >
                    <span className="survey__item-dot" />
                    <span className="survey__item-name">{known ? landmark.name : '████████ ██████'}</span>
                    <span className="survey__item-code">{known ? landmark.district.toUpperCase() : '???'}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <SectionLabel>TRACKED NODES</SectionLabel>
          <div className="tracked-list">
            {tracked.length === 0 ? (
              <div className="tracked-list__quiet">NO TRACKED NODES // SELECT A STRUCTURE AND TRACK IT</div>
            ) : (
              tracked.map((id) => {
                const building = getBuilding(id)
                if (!building) return null
                return (
                  <button key={id} className="tracked-row" onClick={() => jump((e) => e.focusBuilding(building, 1.3))}>
                    <span className="tracked-row__dot" />
                    <span className="tracked-row__name">{building.name}</span>
                    <span className="tracked-row__meta">{building.h}M</span>
                    <Icon name="locate" size={11} />
                  </button>
                )
              })
            )}
          </div>

          <SectionLabel>VISITED SECTORS</SectionLabel>
          <div className="visited-grid">
            {city.districts.map((d) => (
              <button
                key={d.id}
                className={`visited-chip ${visited.includes(d.id) ? 'visited-chip--on' : ''}`}
                style={{ '--sector-color': d.color } as CSSProperties}
                onClick={() => jump((e) => e.focusDistrict(d.id, 0.92))}
              >
                <span />
                {d.code}
              </button>
            ))}
          </div>

          <SectionLabel>FACTION STANDING</SectionLabel>
          <p className="settings-note">Contracts raise standing. At {TRUSTED_REP} a faction trusts you and pays 25% more.</p>
          <div className="faction-grid">
            {FACTIONS.map((faction) => {
              const value = factionRep[faction.id] ?? 50
              return (
                <div key={faction.id} className="faction-row" style={{ '--faction-color': faction.color } as CSSProperties}>
                  <div className="faction-row__head">
                    <span className="faction-row__swatch" style={{ background: faction.color, boxShadow: `0 0 7px ${faction.color}` }} />
                    <strong style={{ color: faction.color }}>{faction.name}</strong>
                    <span className="faction-row__code">{faction.code}</span>
                    <span className="faction-row__value" style={{ color: faction.accent }}>{Math.round(value)}</span>
                  </div>
                  <div className="faction-row__track">
                    <i style={{ width: `${value}%`, background: faction.color }} />
                  </div>
                  <p>{faction.description}</p>
                </div>
              )
            })}
          </div>

          <SectionLabel action={<span className="codex-count">{codexCount}/{codex.length} FILED</span>}>CIVIC CODEX</SectionLabel>
          <div className="codex-grid">
            {codex.map((entry) => {
              const known =
                codexFound.includes(entry.id) ||
                (entry.id.startsWith('lm-') && discovered.includes(entry.id.slice(3))) ||
                (entry.id.startsWith('dist-') && visited.includes(entry.id.slice(5) as never))
              return (
                <button
                  key={entry.id}
                  className={`codex-card ${known ? 'codex-card--known' : ''}`}
                  style={{ '--codex-color': entry.color } as CSSProperties}
                  onClick={() => {
                    const { id, district } = entry
                    if (!known || !district) return
                    const landmark = city.landmarks.find((b) => `lm-${b.id}` === id)
                    jump((e) => (landmark ? e.focusBuilding(landmark, 1.15) : e.focusDistrict(district, 0.92)))
                  }}
                >
                  <span className="codex-card__category" style={{ color: entry.color }}>{entry.category}</span>
                  <strong>{known ? entry.title : '████████ █████'}</strong>
                  <small>{known ? entry.body : CODEX_HINT[entry.category]}</small>
                  {known ? <span className="codex-card__dot" style={{ background: entry.color }} /> : null}
                </button>
              )
            })}
          </div>

          <AccountSection />
        </div>
      </div>
    </PanelShell>
  )
}
