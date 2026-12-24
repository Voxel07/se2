export interface Component {
  item: string
  name: string
  critical: number
  optional: number
}
export interface Thruster {
  class: string
  thrustN: number
  effSpace: number
  effAtmo: number
  resource: string
  consumption: number
}
export interface Flow {
  resource: string
  maxIn: number
  maxOut: number
}
export interface Storage {
  resource: string
  capacity: number
  slots?: number
  slotMass?: number
}
export interface Recipe {
  location: string
  seconds: number
  inputs: { item: string; name: string; amount: number }[]
}
export interface EntryData {
  mass: number
  health?: number
  pcu?: number
  sizeM?: number
  components?: Component[]
  thruster?: Thruster
  flows?: Flow[]
  storage?: Storage
  inventoryKg?: number
  isCargo?: boolean
  recipes?: Recipe[]
  /** The part that has to go in before all others, once someone entered it. */
  first?: FirstPart
}
export interface FirstPart {
  item: string
  count: number
}
export interface Entry {
  slug: string
  kind: 'block' | 'item'
  name: string
  category: string
  sourceUrl?: string
  hasIcon: boolean
  data: EntryData
  origin: 'wiki' | 'edited' | 'custom'
  wikiChanged?: boolean
}
export type Catalog = Map<string, Entry>

export const DIRECTIONS = ['up', 'down', 'forward', 'backward', 'left', 'right'] as const
export type Direction = (typeof DIRECTIONS)[number]

export interface PlanBlock {
  slug: string
  count: number
  /** Thrusters only: how many push the ship in each direction. */
  dirs?: Partial<Record<Direction, number>>
}

/** `exact` means only the ones listed in `thrusters`. */
export type SizePref = 'any' | 'small' | 'large' | 'exact'

export interface PlanSettings {
  /** The build stays where it is. Nothing about flying is worked out, and thrusters are blocks like any other. */
  stationary: boolean
  /** Gravity in g. 0 means space. */
  gravity: number
  /** 0 = vacuum, 1 = full atmosphere. */
  atmosphere: number
  /** How full the cargo is, 0 to 100. */
  cargoPct: number
  /** Extra lift on top of what hovering takes, in percent. */
  marginPct: number
  /** Wanted acceleration in m/s² for steering, and for all directions in space. */
  accel: number
  thrusterClasses: string[]
  sizePref: SizePref
  /** The thrusters to use, by slug, when `sizePref` is `exact`. */
  thrusters: string[]
  /** Degrees the ship should be able to lean in gravity without sliding. 0 means no target. */
  leanDeg: number
  /** m/s the ship is allowed to reach. */
  topSpeed: number
  /** Also plan thrusters for the five directions other than up. */
  allDirections: boolean
  /** Share of the other blocks' maximum power draw to include, 0 to 100. */
  otherLoadPct: number
  /** Count solar panels and wind turbines as running. */
  solarAndWind: boolean
  /** Include the parts that only add integrity. */
  optionalParts: boolean
  /** Flight time to size batteries and tanks for. */
  targetMinutes: number
}

export interface PlanData {
  blocks: PlanBlock[]
  /** Parts already collected, by item slug. */
  have: Record<string, number>
  /** Blocks that already stand in the game, by slug. */
  built: Record<string, number>
  /** Reactor fuel and ice on board, by item slug. */
  fuel: Record<string, number>
  settings: PlanSettings
}
export interface Plan {
  id: string
  name: string
  data: PlanData
  createdAt: string
  updatedAt: string
  /** Bytes of the ship that is kept with it for the 3D view, if there is one. */
  blueprint?: number
  /** Its owner had it open while signed in, so everyone who is signed in can change it. */
  together?: boolean
}
/** A build in the list, without its content. */
export type PlanSummary = Omit<Plan, 'data'>
export interface SyncStatus {
  running: boolean
  phase: string
  total: number
  done: number
  added: number
  updated: number
  removed: number
  failed: number
  pages: number
  error?: string
  startedAt: string
  finishedAt?: string
}
/** Who is signed in, and how the server is set up. */
export interface Me {
  /** A login for administrators is set up. */
  login: boolean
  /** Name of the signed-in administrator, or empty. */
  admin: string
  /** For administrators: how many change requests wait for a decision. */
  requests?: number
  /** How long edits to a build are collected before they are sent. */
  saveSeconds: number
}
export interface TrafficPoint {
  time: string
  requests: number
  users: number
  millis: number
  bytes: number
  clientErrors: number
  serverErrors: number
  limited: number
}
export interface TrafficStats {
  stepMinutes: number
  points: TrafficPoint[]
  routes: { route: string; requests: number; errors: number; millis: number; slowest: number; bytes: number }[]
  users: number
  activeNow: number
  builds: number
  startedAt: string
  rateLimit: number
  /** Bytes the server's data takes up, and may take up. 0 means no limit. */
  storageUsed: number
  storageLimit: number
}
/** What a visitor would like to change in the catalog. */
export interface ChangeRequest {
  id: string
  /** Empty for a new entry. */
  slug: string
  kind: Entry['kind']
  name: string
  /** New values by field: name, category and those of EntryData. null takes one away. */
  changes: Partial<Record<'name' | 'category' | keyof EntryData, unknown>>
  note: string
  state: 'open' | 'accepted' | 'declined'
  createdAt: string
  browser: string
}
export interface AdminPlan {
  id: string
  name: string
  browser: string
  kinds: number
  bytes: number
  createdAt: string
  updatedAt: string
  openedAt: string
}
export interface BlueprintResult {
  name: string
  blocks: { name: string; count: number; dirs?: Partial<Record<Direction, number>> }[]
  unknown: number
  total: number
}
/** Every block of a blueprint with its place. backend/internal/blueprint/view.go explains it. */
export interface BlueprintView {
  name: string
  kinds: string[]
  turns: [number, number, number, number][]
  colors: string[]
  blocks: number[]
  /** How many blocks, from the first on, can be edited. */
  main: number
}
/** What the editor did to a blueprint. backend/internal/blueprint/ship.go explains it. */
export interface BlueprintChanges extends Pick<BlueprintView, 'kinds' | 'turns' | 'colors'> {
  remove: number[]
  change: number[]
  add: number[]
}
