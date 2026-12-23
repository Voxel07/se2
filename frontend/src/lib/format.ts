const nf = (digits: number) => new Intl.NumberFormat('en', { maximumFractionDigits: digits })
const f0 = nf(0)
const f1 = nf(1)
const f2 = nf(2)

export const num = (n: number) => (Math.abs(n) >= 100 ? f0 : Math.abs(n) >= 10 ? f1 : f2).format(n)

const scaled = (n: number, units: string[]) => {
  let i = 0
  while (Math.abs(n) >= 1000 && i < units.length - 1) {
    n /= 1000
    i++
  }
  return `${num(n)} ${units[i]}`
}

export const mass = (kg: number) => scaled(kg, ['kg', 't', 'kt'])
export const force = (n: number) => scaled(n, ['N', 'kN', 'MN', 'GN'])
export const power = (kw: number) => scaled(kw, ['kW', 'MW', 'GW'])
export const energy = (kwh: number) => scaled(kwh, ['kWh', 'MWh', 'GWh'])
export const litres = (l: number) => scaled(l, ['L', 'kL', 'ML'])
export const pct = (n: number) => `${f0.format(n)}\u00a0%`

/** Block names end in their size. This takes it off, to show it on its own. */
export function splitSize(name: string, sizeM?: number): { name: string; size: string } {
  const m = /^(.*\S) ([\d.]+ m)$/.exec(name)
  return m ? { name: m[1], size: m[2] } : { name, size: sizeM ? `${sizeM} m` : '' }
}

/** Resource amounts and rates, in the unit the game uses for them. */
export const amount = (resource: string, n: number) => (resource === 'Electricity' ? energy(n) : litres(n))
export const rate = (resource: string, n: number) => (resource === 'Electricity' ? power(n) : `${litres(n)}/s`)

export function duration(seconds: number): string {
  if (seconds === Infinity) return 'Unlimited'
  if (seconds < 1) return '0 s'
  const s = Math.floor(seconds)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d) return `${f0.format(d)} d ${h} h`
  if (h) return `${h} h ${m} min`
  if (m) return `${m} min ${s % 60} s`
  return `${s} s`
}

/** Like duration, but keeps fractions of short times. */
export const seconds = (s: number) => (s < 60 ? `${num(s)} s` : duration(s))

/** Speeds are kept in m/s. These are the units they can be shown and entered in. */
export const SPEED_UNITS = { 'm/s': 1, 'km/h': 3.6 }
export type SpeedUnit = keyof typeof SPEED_UNITS
export const toUnit = (ms: number, unit: SpeedUnit) => Math.round(ms * SPEED_UNITS[unit] * 100) / 100
export const fromUnit = (n: number, unit: SpeedUnit) => n / SPEED_UNITS[unit]

export const distance = (m: number) => scaled(m, ['m', 'km'])
export const angle = (deg: number) => (deg >= 180 ? 'Any' : `${Math.floor(deg + 1e-3)}°`)

export function ago(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  const rel = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (min < 1) return 'just now'
  if (min < 60) return rel.format(-min, 'minute')
  if (min < 60 * 24) return rel.format(-Math.round(min / 60), 'hour')
  return rel.format(-Math.round(min / 1440), 'day')
}

/** For the admin page. */
export const bytes = (n: number) => scaled(n, ['B', 'kB', 'MB', 'GB', 'TB'])
export const millis = (ms: number) => scaled(ms, ['ms', 's'])
