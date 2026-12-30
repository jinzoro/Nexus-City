/**
 * Street contracts: the citizen's reason to walk. A contract is a short list
 * of buildings to reach on foot; finishing it pays credits and raises standing
 * with the faction that posted it.
 */
import type { Building, CityData, CityEvent, FactionId } from '../types'
import { getDistrict } from './city'
import { getFaction } from './world'
import { lotEdgeCells } from '../engine/walkGrid'

export type ContractKind = 'courier' | 'survey' | 'response'

export interface ContractStep {
  buildingId: string
  /** What the citizen does on arrival, e.g. "PICK UP PARCEL". */
  action: string
}

export interface Contract {
  id: string
  kind: ContractKind
  faction: FactionId
  title: string
  brief: string
  steps: ContractStep[]
  /** Index of the step the citizen is walking towards. */
  step: number
  pay: number
  rep: number
  /** Seconds allowed for the rush bonus. */
  rushSeconds: number
  /** Epoch ms the contract was accepted; 0 while it is only on the board. */
  startedAt: number
}

export type UpgradeId = 'boots1' | 'boots2' | 'pass' | 'rig'

export interface Upgrade {
  id: UpgradeId
  name: string
  detail: string
  cost: number
  requires?: UpgradeId
}

export const UPGRADES: Upgrade[] = [
  { id: 'boots1', name: 'KINETIC BOOTS', detail: 'Walk and sprint 25% faster.', cost: 300 },
  { id: 'pass', name: 'MAGLEV PASS', detail: 'Ride between halts for free.', cost: 450 },
  { id: 'rig', name: 'COURIER RIG', detail: 'Every contract pays 25% more.', cost: 900 },
  { id: 'boots2', name: 'GRAV BOOTS', detail: 'Walk and sprint 60% faster.', cost: 1500, requires: 'boots1' },
]

export const STARTING_CREDITS = 40
export const RIDE_FARE = 15
export const GOAL_REWARD = 100
/** Standing at which a faction starts paying you a trusted-contractor rate. */
export const TRUSTED_REP = 65
export const TRUSTED_BONUS = 0.25
export const RIG_BONUS = 0.25
export const RUSH_BONUS = 0.5
/** How close (in cells) the citizen must stand to a lot to interact with it. */
export const REACH = 2.4

const RANKS: Array<{ jobs: number; name: string }> = [
  { jobs: 0, name: 'DRIFTER' },
  { jobs: 3, name: 'RUNNER' },
  { jobs: 8, name: 'OPERATOR' },
  { jobs: 16, name: 'FIXER' },
  { jobs: 30, name: 'CITY LEGEND' },
]

export function rankFor(jobsDone: number) {
  let index = 0
  while (index + 1 < RANKS.length && jobsDone >= RANKS[index + 1].jobs) index += 1
  return { name: RANKS[index].name, next: RANKS[index + 1] ?? null, floor: RANKS[index].jobs }
}

export function speedMultiplier(upgrades: UpgradeId[]) {
  if (upgrades.includes('boots2')) return 1.6
  if (upgrades.includes('boots1')) return 1.25
  return 1
}

/** Final payout, itemised so the UI can explain it. */
export function payoutFor(contract: Contract, rep: number, upgrades: UpgradeId[], elapsedSeconds: number) {
  const rush = elapsedSeconds <= contract.rushSeconds
  const trusted = rep >= TRUSTED_REP
  const rig = upgrades.includes('rig')
  const factor = 1 + (rush ? RUSH_BONUS : 0) + (trusted ? TRUSTED_BONUS : 0) + (rig ? RIG_BONUS : 0)
  return { total: Math.round(contract.pay * factor), rush, trusted, rig }
}

/** Distance from a point to the edge of a building's lot; 0 when inside it. */
export function distanceToLot(x: number, y: number, b: Building) {
  const dx = Math.max(b.x - x, 0, x - (b.x + b.w))
  const dy = Math.max(b.y - y, 0, y - (b.y + b.d))
  return Math.hypot(dx, dy)
}

const COURIER_JOBS: Array<{ faction: FactionId; title: string; brief: string; pick: string; drop: string }> = [
  { faction: 'kuro', title: 'HOT BROTH RUN', brief: 'Six bowls, no lids, one very impatient customer.', pick: 'COLLECT THE BOWLS', drop: 'SERVE THE ORDER' },
  { faction: 'kuro', title: 'QUIET PARCEL', brief: 'Sealed box. It hums. Nobody asked you to mention that.', pick: 'COLLECT THE PARCEL', drop: 'HAND IT OVER' },
  { faction: 'guild', title: 'SPARE PARTS', brief: 'A lift motor is down and the replacement is across town.', pick: 'LOAD THE MOTOR', drop: 'DELIVER TO THE CREW' },
  { faction: 'aureus', title: 'BOARDROOM PAPERS', brief: 'Actual paper. Aureus does not trust the mesh with this one.', pick: 'SIGN FOR THE PAPERS', drop: 'DELIVER THE PAPERS' },
  { faction: 'verdant', title: 'SEEDLING TRANSFER', brief: 'Live cuttings. Keep them upright and out of the drizzle.', pick: 'COLLECT THE CUTTINGS', drop: 'PLANT THE CUTTINGS' },
  { faction: 'cortex', title: 'COLD DRIVE', brief: 'One data core that must never touch a network.', pick: 'COLLECT THE CORE', drop: 'DOCK THE CORE' },
]

const SURVEY_JOBS: Array<{ faction: FactionId; title: string; brief: string; action: string }> = [
  { faction: 'civic', title: 'METER ROUND', brief: 'The Synod wants eyes on three grid meters. Yours will do.', action: 'READ THE METER' },
  { faction: 'guild', title: 'FACADE INSPECTION', brief: 'Panels are coming loose. Check three sites before they fall.', action: 'INSPECT THE FACADE' },
  { faction: 'verdant', title: 'AIR SAMPLES', brief: 'Bottle the air at three points. Label them. Do not sniff them.', action: 'TAKE A SAMPLE' },
  { faction: 'cortex', title: 'SIGNAL SWEEP', brief: 'Something is whispering on the mesh. Triangulate it.', action: 'SCAN THE NODE' },
]

const RESPONSE_JOBS: Partial<Record<CityEvent['type'], { faction: FactionId; title: string; brief: string; action: string }>> = {
  power: { faction: 'guild', title: 'RESTART THE BREAKERS', brief: 'The sector is dark. Reset two breakers by hand.', action: 'RESET THE BREAKER' },
  crime: { faction: 'civic', title: 'EYES ON THE STREET', brief: 'Patrols are stretched. Check two sites and report in.', action: 'FILE A REPORT' },
  network: { faction: 'cortex', title: 'PATCH THE RELAYS', brief: 'Two relays are drowning in noise. Pull the bad boards.', action: 'SWAP THE BOARD' },
  transit: { faction: 'civic', title: 'STRANDED COMMUTERS', brief: 'Guide two groups off the stalled platforms.', action: 'GUIDE THEM OUT' },
  festival: { faction: 'kuro', title: 'FEED THE PARADE', brief: 'The crowd is hungry and two stalls are out of noodles.', action: 'RESTOCK THE STALL' },
  rain: { faction: 'verdant', title: 'CLEAR THE DRAINS', brief: 'Drizzle is pooling. Unblock two drains before it spreads.', action: 'CLEAR THE DRAIN' },
}

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]

const centre = (b: Building) => ({ x: b.x + b.w / 2, y: b.y + b.d / 2 })
const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

let serial = 0

function makeContract(
  from: { x: number; y: number },
  stops: Building[],
  base: Pick<Contract, 'kind' | 'faction' | 'title' | 'brief' | 'rep'> & { actions: string[] },
  bonus = 0,
): Contract {
  let distance = 0
  let last = from
  for (const stop of stops) {
    distance += between(last, centre(stop))
    last = centre(stop)
  }
  const { actions, ...rest } = base
  serial += 1
  return {
    ...rest,
    id: `job-${Date.now().toString(36)}-${serial}`,
    steps: stops.map((b, i) => ({ buildingId: b.id, action: actions[Math.min(i, actions.length - 1)] })),
    step: 0,
    pay: Math.round((30 + distance * 0.9 + stops.length * 8 + bonus) / 5) * 5,
    // Streets are a grid, so allow for detours; long hauls need a sprint.
    rushSeconds: Math.round(8 + distance * 0.22 + stops.length * 2),
    startedAt: 0,
  }
}

export interface OfferContext {
  city: CityData
  /** Walk mask: 1 = blocked, including pockets no street leads to. */
  mask: Uint8Array
  player: { x: number; y: number }
  events: CityEvent[]
}

function stopNear(ctx: OfferContext, origin: { x: number; y: number }, min: number, max: number, used: Set<string>) {
  const pool = ctx.city.buildings.filter((b) => {
    if (used.has(b.id) || b.status === 'OFFLINE') return false
    const d = between(origin, centre(b))
    return d >= min && d <= max && lotEdgeCells(b, ctx.mask).length > 0
  })
  if (!pool.length) return null
  const choice = pick(pool)
  used.add(choice.id)
  return choice
}

function courierOffer(ctx: OfferContext, haul: number, job: (typeof COURIER_JOBS)[number]): Contract | null {
  const used = new Set<string>()
  const from = stopNear(ctx, ctx.player, 6, 26, used)
  const to = from && stopNear(ctx, centre(from), haul, haul + 22, used)
  if (!from || !to) return null
  return makeContract(ctx.player, [from, to], {
    kind: 'courier',
    faction: job.faction,
    title: job.title,
    brief: job.brief,
    rep: 2,
    actions: [job.pick, job.drop],
  })
}

function surveyOffer(ctx: OfferContext): Contract | null {
  const used = new Set<string>()
  const stops: Building[] = []
  let origin: { x: number; y: number } = ctx.player
  for (let i = 0; i < 3; i++) {
    const stop = stopNear(ctx, origin, 8, 26, used)
    if (!stop) return null
    stops.push(stop)
    origin = centre(stop)
  }
  const job = pick(SURVEY_JOBS)
  return makeContract(ctx.player, stops, {
    kind: 'survey',
    faction: job.faction,
    title: job.title,
    brief: job.brief,
    rep: 3,
    actions: [job.action],
  })
}

function responseOffer(ctx: OfferContext): Contract | null {
  const event = [...ctx.events].reverse().find((e) => e.district && RESPONSE_JOBS[e.type])
  if (!event?.district) return null
  const job = RESPONSE_JOBS[event.type]
  if (!job) return null
  const used = new Set<string>()
  const first = stopNear(ctx, getDistrict(event.district).center, 0, 16, used)
  const second = first && stopNear(ctx, centre(first), 5, 20, used)
  if (!first || !second) return null
  return makeContract(
    ctx.player,
    [first, second],
    { kind: 'response', faction: job.faction, title: job.title, brief: job.brief, rep: 5, actions: [job.action] },
    40,
  )
}

/** A fresh board: a short run, a long haul, a survey and any live emergency. */
export function createOffers(ctx: OfferContext): Contract[] {
  const short = pick(COURIER_JOBS)
  const long = pick(COURIER_JOBS.filter((job) => job.faction !== short.faction))
  return [responseOffer(ctx), courierOffer(ctx, 14, short), surveyOffer(ctx), courierOffer(ctx, 48, long)].filter(
    (offer): offer is Contract => offer !== null,
  )
}

export function contractKindLabel(kind: ContractKind) {
  return kind === 'courier' ? 'COURIER' : kind === 'survey' ? 'SURVEY' : 'EMERGENCY'
}

export function contractColor(contract: Contract) {
  return getFaction(contract.faction).color
}
