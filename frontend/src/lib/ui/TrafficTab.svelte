<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { bytes, duration, millis, num } from '../format.ts'
  import type { TrafficPoint, TrafficStats } from '../types.ts'
  import AreaChart from './AreaChart.svelte'

  let { load }: { load: (range: string) => Promise<TrafficStats | undefined> } = $props()

  const RANGES = { '1h': '1 hour', '12h': '12 hours', '24h': '24 hours', '1w': '1 week', '30d': '30 days' }
  let range = $state<keyof typeof RANGES>('1h')
  let stats = $state.raw<TrafficStats>()
  let loading = $state(false)
  let hover = $state<number>()
  let now = $state(Date.now())

  let asked = 0
  async function refresh() {
    const mine = ++asked
    loading = true
    const s = await load(range)
    if (mine !== asked) return
    loading = false
    now = Date.now()
    if (!s) return
    if (s.points.length !== stats?.points.length) hover = undefined
    stats = s
  }
  $effect(() => {
    void range
    untrack(refresh)
  })
  const timer = setInterval(() => !document.hidden && refresh(), 30_000)
  onDestroy(() => clearInterval(timer))

  const step = $derived(!stats ? '' : stats.stepMinutes === 1 ? 'minute' : stats.stepMinutes < 60 ? `${stats.stepMinutes} minutes` : `${stats.stepMinutes / 60} hours`)
  const times = $derived(stats?.points.map((p) => Date.parse(p.time)) ?? [])
  const of = (key: Exclude<keyof TrafficPoint, 'time'>) => stats!.points.map((p) => p[key])
  const total = $derived(stats?.points.reduce((n, p) => n + p.requests, 0) ?? 0)
</script>

{#if !stats}
  <p class="soft" role="status">Loading…</p>
{:else}
  <section class="card top">
    <div class="grow">
      <h1>SE2 Planner</h1>
      <ul class="facts">
        <li><span class="dot" aria-hidden="true"></span>Up {duration((now - Date.parse(stats.startedAt)) / 1000)}</li>
        <li><b>{num(stats.activeNow)}</b> active now</li>
        <li><b>{num(stats.users)}</b> {stats.users === 1 ? 'user' : 'users'} in {RANGES[range]}</li>
        <li><b>{num(total)}</b> {total === 1 ? 'request' : 'requests'} in {RANGES[range]}</li>
        <li><b>{num(stats.builds)}</b> {stats.builds === 1 ? 'build' : 'builds'}</li>
        <li class={stats.storageLimit && stats.storageUsed > stats.storageLimit * 0.9 ? 'warn' : ''}><b>{bytes(stats.storageUsed)}</b> stored{stats.storageLimit ? ` of ${bytes(stats.storageLimit)}` : ''}</li>
        <li>{stats.rateLimit ? `Limit ${num(stats.rateLimit)} requests a minute` : 'No rate limit'}</li>
      </ul>
    </div>
    <select bind:value={range} aria-label="Time range">{#each Object.entries(RANGES) as [k, label] (k)}<option value={k}>{label}</option>{/each}</select>
  </section>

  <div class={['charts', loading && 'loading']}>
    <AreaChart title="Requests" note="Answered every {step}" {times} stepMinutes={stats.stepMinutes} format={num} bind:hover
      series={[{ label: 'Requests', color: 'var(--blue)', values: of('requests') }]} />
    <AreaChart title="Users" note="Different browsers every {step}" {times} stepMinutes={stats.stepMinutes} format={num} bind:hover
      series={[{ label: 'Users', color: 'var(--aqua)', values: of('users') }]} />
    <AreaChart title="Response time" note="Average for the API, without files and pages" {times} stepMinutes={stats.stepMinutes} format={millis} bind:hover
      series={[{ label: 'Response time', color: 'var(--blue)', values: of('millis') }]} />
    <AreaChart title="Bandwidth" note="Sent every {step}" {times} stepMinutes={stats.stepMinutes} format={bytes} bind:hover
      series={[{ label: 'Sent', color: 'var(--orange)', values: of('bytes') }]} />
    <div class="wide">
      <AreaChart title="Errors and blocked requests" note="Every {step}" {times} stepMinutes={stats.stepMinutes} format={num} bind:hover
        series={[
          { label: 'Refused or not found', color: 'var(--orange)', values: of('clientErrors') },
          { label: 'Server error', color: 'var(--blue)', values: of('serverErrors') },
          { label: 'Rate limited', color: 'var(--aqua)', values: of('limited') },
        ]} />
    </div>
  </div>

  <section class={['card', loading && 'loading']}>
    <header><h2>Requests by address</h2><p class="soft small">In the last {RANGES[range]}</p></header>
    <div class="scroll">
      <table>
        <thead><tr><th>Address</th><th class="r">Requests</th><th class="r">Errors</th><th class="r">Average</th><th class="r">Slowest</th><th class="r">Sent</th></tr></thead>
        <tbody>
          {#each stats.routes as r (r.route)}
            <tr><td class="route">{r.route}</td><td class="r">{num(r.requests)}</td><td class="r">{num(r.errors)}</td><td class="r">{millis(r.millis)}</td><td class="r">{millis(r.slowest)}</td><td class="r">{bytes(r.bytes)}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if !stats.routes.length}<p class="empty">No requests in this time.</p>{/if}
  </section>
{/if}

<style>
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 18px 20px; }
  .top > div { flex-basis: 320px; }
  .top select { width: 150px; }
  h1 { font-size: 1.6rem; margin-bottom: 8px; }
  /* The separator before the first fact of each line is cut off. */
  .facts { display: flex; flex-wrap: wrap; gap: 4px 0; overflow: hidden; color: var(--soft); font-size: 0.875rem; }
  .facts li { display: flex; align-items: center; gap: 5px; position: relative; left: -25px; padding-left: 25px; }
  .facts li::before { content: ''; position: absolute; left: 12px; width: 1px; height: 16px; background: var(--line); }
  .facts b { color: var(--ink); font-weight: 600; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #22c55e; margin-right: 3px; }
  .charts { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
  .wide { grid-column: 1 / -1; }
  .loading { opacity: 0.6; }
  header { padding: 18px 20px 8px; }
  td.r { font-variant-numeric: tabular-nums; }
  .route { overflow-wrap: anywhere; }
  @media (max-width: 860px) { .charts { grid-template-columns: 1fr; } }
</style>
