import { useEffect, useState } from 'react'
import { useCityStore } from '../../state/useCityStore'
import { getDistrict } from '../../data/city'
import { RIDE_FARE } from '../../data/contracts'
import { formatPercent, SectionLabel } from '../ui'
import { Icon } from '../Icons'
import { PanelShell } from './PanelShell'

/** How close to the street spot under a halt counts as being there. */
const HALT_REACH = 4

export function TransitPanel() {
  const city = useCityStore((s) => s.city)
  const jump = useCityStore((s) => s.jump)
  const events = useCityStore((s) => s.events)
  const overlay = useCityStore((s) => s.overlay)
  const setOverlay = useCityStore((s) => s.setOverlay)
  const stats = useCityStore((s) => s.stats)
  const upgrades = useCityStore((s) => s.upgrades)
  const credits = useCityStore((s) => s.credits)
  const engine = useCityStore((s) => s.engine)
  const rideTo = useCityStore((s) => s.rideTo)
  const playerX = useCityStore((s) => s.player.x)
  const playerY = useCityStore((s) => s.player.y)
  const [, setTick] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  if (!city) return null
  const delayed = events.some((e) => e.type === 'transit')
  const fare = upgrades.includes('pass') ? 0 : RIDE_FARE
  const halts = city.stations.map((station) => {
    const street = engine?.stationStreet(station) ?? null
    return { station, street, distance: street ? Math.hypot(street.x - playerX, street.y - playerY) : Infinity }
  })
  const nearest = halts.reduce((best, halt) => (halt.distance < best.distance ? halt : best), halts[0])
  const atHalt = nearest.distance <= HALT_REACH ? nearest : null
  const boarding = city.trains.filter((t) => t.stopped).length
  const trainsByLine = new Map<string, typeof city.trains>()
  for (const train of city.trains) {
    const list = trainsByLine.get(train.lineId) ?? []
    list.push(train)
    trainsByLine.set(train.lineId, list)
  }

  return (
    <PanelShell
      title="TRANSIT"
      subtitle="MAGLEV SPINE // METRO GRID // SURFACE LINKS"
      icon="transit"
      wide
      footer={
        <>
          <span>LINES {city.rails.length}</span>
          <span className="panel-footer__sep">//</span>
          <span>TRAINS {city.trains.length}</span>
          <span className="panel-footer__sep">//</span>
          <span style={{ color: delayed ? '#ffb347' : '#63ff9b' }}>{delayed ? 'DELAYS DETECTED' : 'ALL LINES NOMINAL'}</span>
          <button className="panel-footer__action" onClick={() => setOverlay(overlay === 'transit' ? 'none' : 'transit')}>
            <Icon name="grid" size={12} /> {overlay === 'transit' ? 'CLEAR LAYER' : 'SHOW LAYER'}
          </button>
        </>
      }
    >
      <div className="transit-summary">
        <div className="transit-summary__block">
          <span>STREET TRAFFIC</span>
          <strong>{formatPercent(stats.traffic)}</strong>
          <div className="transit-summary__bar"><i style={{ width: `${stats.traffic}%` }} /></div>
        </div>
        <div className="transit-summary__block">
          <span>ON-TIME RATE</span>
          <strong style={{ color: delayed ? '#ffb347' : '#63ff9b' }}>{formatPercent(stats.transit)}</strong>
          <div className="transit-summary__bar"><i style={{ width: `${stats.transit}%`, background: delayed ? '#ffb347' : '#63ff9b' }} /></div>
        </div>
        <div className="transit-summary__block">
          <span>TRAINS BOARDING</span>
          <strong>{boarding} / {city.trains.length}</strong>
          <div className="transit-summary__bar"><i style={{ width: `${(boarding / city.trains.length) * 100}%` }} /></div>
        </div>
        <div className="transit-summary__block">
          <span>YOUR FARE</span>
          <strong>{fare ? `${fare} CR` : 'FREE'}</strong>
          <div className="transit-summary__bar"><i style={{ width: `${fare ? Math.min(100, (credits / fare) * 100) : 100}%` }} /></div>
        </div>
      </div>

      <SectionLabel>RIDE THE MAGLEV</SectionLabel>
      <p className="settings-note">
        {delayed
          ? 'Trains are on hold. Rides resume when the delay clears.'
          : atHalt
            ? `You are at ${atHalt.station.name.split(' // ')[0]}. Pick a destination.`
            : `Walk to any halt to board. The nearest is ${nearest.station.name.split(' // ')[0]}, ${Math.round(nearest.distance)} cells away.`}
      </p>
      <div className="halt-grid">
        {halts.map(({ station, street, distance }) => {
          const here = atHalt?.station.id === station.id
          return (
            <div key={station.id} className={`halt-row ${here ? 'halt-row--here' : ''}`}>
              <i style={{ background: station.color }} />
              <span>
                <strong>{station.name.split(' // ')[0]}</strong>
                <small>{getDistrict(station.district).name}</small>
              </span>
              {here ? (
                <em>YOU ARE HERE</em>
              ) : atHalt ? (
                <button className="mini-btn mini-btn--primary" disabled={delayed || credits < fare} onClick={() => rideTo(station.id)}>RIDE</button>
              ) : (
                <button
                  className="mini-btn"
                  disabled={!street}
                  onClick={() => {
                    jump((e) => street && e.walkPlayerTo(street.x, street.y))
                    useCityStore.getState().setPlayerFollow(true)
                  }}
                >
                  WALK {Math.round(distance)}
                </button>
              )}
            </div>
          )
        })}
      </div>

      <SectionLabel>ACTIVE LINES</SectionLabel>
      <div className="line-list">
        {city.rails.map((rail) => {
          const trains = trainsByLine.get(rail.id) ?? []
          const mid = rail.axis === 'x' ? (rail.from + rail.to) / 2 : rail.coord
          const midY = rail.axis === 'x' ? rail.coord : (rail.from + rail.to) / 2
          return (
            <div key={rail.id} className="line-row">
              <div className="line-row__id" style={{ borderColor: `${rail.color}66` }}>
                <span style={{ background: rail.color, boxShadow: `0 0 8px ${rail.color}` }} />
                <strong>{rail.name.split(' / ').pop()}</strong>
                <small>{rail.kind.toUpperCase()}</small>
              </div>
              <div className="line-row__track">
                <div className="line-row__rail" style={{ background: `linear-gradient(90deg, ${rail.color}22, ${rail.color}66, ${rail.color}22)` }}>
                  {trains.map((train) => {
                    const progress = Math.max(0, Math.min(1, (train.pos - rail.from) / (rail.to - rail.from)))
                    return (
                      <span
                        key={train.id}
                        className="line-row__train"
                        style={{
                          left: `${progress * 100}%`,
                          background: rail.color,
                          boxShadow: `0 0 7px ${rail.color}`,
                          opacity: delayed && train.id.endsWith('0') ? 0.35 : 1,
                        }}
                      />
                    )
                  })}
                </div>
                <div className="line-row__labels">
                  <span>{rail.from}</span>
                  <span>{trains.length} TRAINS · {trains.filter((t) => t.stopped).length} BOARDING</span>
                  <span>{rail.to}</span>
                </div>
              </div>
              <div className="line-row__status">
                <span className="line-row__state" style={{ color: delayed ? '#ffb347' : '#63ff9b' }}>
                  {delayed ? 'HOLD' : 'LIVE'}
                </span>
                <button
                  className="mini-btn"
                  onClick={() => jump((e) => e.focusCell(mid, midY, 0.72))}
                  title="Focus line"
                >
                  <Icon name="locate" size={11} /> FOCUS
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </PanelShell>
  )
}
