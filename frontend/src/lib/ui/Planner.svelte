<script lang="ts">
  import { untrack } from 'svelte'
  import { assigned, estimate, G, idleThrusters, maxLoad, resolve, thrustByDirection, weight, weightless } from '../calc.ts'
  import { duration, force, mass, num, rate } from '../format.ts'
  import { app, catalog } from '../state.svelte.ts'
  import type { PlanData } from '../types.ts'
  import BuildTab from './BuildTab.svelte'
  import PartsTab from './PartsTab.svelte'
  import EnergyTab from './EnergyTab.svelte'
  import ThrustTab from './ThrustTab.svelte'

  let { data = $bindable(), readonly = false }: { data: PlanData; readonly?: boolean } = $props()

  type Tab = 'Build' | 'Parts' | 'Thrust' | 'Energy'
  const stationary = $derived(data.settings.stationary)
  const tabs = $derived<Tab[]>(stationary ? ['Build', 'Parts', 'Energy'] : ['Build', 'Parts', 'Thrust', 'Energy'])
  // In the address, so that it is still open after loading the page again.
  let chosen = $state<Tab>(untrack(() => tabs).find((t) => `#${t.toLowerCase()}` === location.hash) ?? 'Build')
  const tab = $derived(tabs.includes(chosen) ? chosen : 'Build')
  function show(t: Tab) {
    chosen = t
    history.replaceState(null, '', t === 'Build' ? location.pathname : `#${t.toLowerCase()}`)
  }

  /** Blocks picked on the Parts tab to be built next. Kept here, so that they stay when the tab changes. */
  let picked = $state<Record<string, number>>({})

  const found = $derived(resolve(data, catalog()))
  const lines = $derived(found.lines)
  /** With reactor fuel and ice, which weigh something too. */
  const loaded = $derived([...lines, ...found.fuel])
  const w = $derived(weight(loaded, data.settings.cargoPct))
  const up = $derived(thrustByDirection(lines, w.loaded, data.settings)[0])
  const limit = $derived(maxLoad(up.thrust, w.empty, data.settings))
  const idle = $derived(idleThrusters(lines, data.settings))
  const est = $derived(estimate(loaded, catalog(), data.settings))

  const unweighed = $derived(weightless(lines))
  const guessed = $derived(lines.filter((l) => l.guessed).map((l) => l.entry))
  /** `why` explains a coloured value on hover; the full text is on the tabs. */
  interface Cell { name: string; value: string; tone?: string; why?: string }
  const weights = $derived.by((): Cell[] => {
    /** What can still be lifted on top of this weight. */
    const left = (name: string, on: number): Cell => {
      if (!lines.length) return { name, value: '–' }
      if (!limit) return { name, value: 'Not limited' }
      const spare = limit.hoverMass - on
      if (spare < 0) return { name, value: mass(spare), tone: 'bad', why: 'Too heavy to lift' }
      return limit.safeMass < on ? { name, value: mass(spare), tone: 'warn', why: 'Less than the reserve' } : { name, value: mass(spare), tone: 'good' }
    }
    const plain: Cell[] = [{ name: 'Empty weight', value: mass(w.empty) }, { name: 'Full weight', value: mass(w.full) }]
    if (stationary) return plain
    const most = left('Max lift', w.loaded)
    if (limit && lines.length) most.value = mass(limit.hoverMass)
    return [
      ...plain,
      most,
      left('Spare lift, empty', w.empty),
      left('Spare lift, full', w.full),
    ]
  })
  const times = $derived.by((): Cell[] => {
    const f = est.flight
    if (stationary) {
      const power = f.supplies[0], u = power.hover
      const why = u.draw > 0 && u.seconds === 0 ? 'Nothing on board gives power' : u.overload ? 'The blocks use more power than can be supplied' : ''
      return [
        { name: 'Power generated', value: lines.length ? rate('Electricity', power.generated) : '–' },
        { name: 'Power used', value: lines.length ? rate('Electricity', u.draw) : '–' },
        { name: 'Runs for', value: u.draw <= 0 ? '–' : u.seconds === 0 ? 'No supply' : duration(u.seconds), why, tone: why && 'warn' },
      ]
    }
    const space = data.settings.gravity <= 0
    const none = !lines.length || (!space && f.hoverThrottle === Infinity)
    const show = (t: number) => (none ? '–' : t === 0 ? 'No supply' : duration(t))
    const why = none ? '' : est.assumed ? 'With suggested thrusters' : !space && !f.canHover ? 'At full lift, but sinking' : ''
    const tone = why && 'warn'
    return [
      { name: space ? 'Drifting time' : 'Hover time', value: show(f.hoverSeconds), tone, why },
      { name: 'Flight time', value: space && !f.mainDir ? '–' : show(f.flightSeconds), tone, why },
    ]
  })
  const short = $derived(w.empty * data.settings.gravity * G - up.thrust)
  const flyer = $derived(lines.some((l) => l.entry.data.thruster))
  const loose = $derived(lines.reduce((n, l) => n + (l.entry.data.thruster ? l.block.count - assigned(l.block) : 0), 0))

  function move(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    show(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length])
    document.getElementById(`tab-${tab}`)?.focus()
  }
</script>

<div class="summary">
  <dl>
    {#each [...weights, ...times] as c (c.name)}
      <div title={c.why || undefined}><dt>{c.name}</dt><dd class="n {c.tone}">{c.value}</dd></div>
    {/each}
  </dl>
  <div class="tabs" role="tablist" aria-label="Plan sections">
    {#each tabs as t (t)}
      <button type="button" role="tab" id="tab-{t}" aria-selected={tab === t} aria-controls="tab-panel" tabindex={tab === t ? 0 : -1} onclick={() => show(t)} onkeydown={move}>{t}</button>
    {/each}
  </div>
</div>

{#if !stationary && lines.length && short > 0}
  <div class="note alarm row spread" role="alert">
    <p><b>Not enough lift to fly, even empty.</b>
      {#if up.thrust}The upward thrusters carry {mass(limit!.hoverMass)}, the empty ship weighs {mass(w.empty)}. It needs {force(short)} more.
      {:else if up.count}The upward thrusters give no thrust here. The empty ship needs {force(short)}.
      {:else}No thruster pushes up. The empty ship needs {force(short)}.{/if}
      {#if loose}{num(loose)} thrusters have no direction yet; set them on the Build tab.{/if}
      {#if idle && tab !== 'Thrust'}{idle}{/if}</p>
    <!-- Whoever has no thrusters may not want to fly at all. -->
    {#if !readonly && !flyer}<button type="button" onclick={() => (data.settings.stationary = true)}>It is stationary</button>{/if}
    {#if tab !== 'Thrust'}<button type="button" onclick={() => show('Thrust')}>Find thrusters</button>{/if}
  </div>
{/if}
{#if found.missing.length}
  <details class="note small">
    <summary class="warn">{num(found.missing.reduce((n, b) => n + b.count, 0))} blocks are not in the data and count for nothing here. Show them</summary>
    <p>{#if app.me.admin}Add them on the <a href="/data">Data page</a> under exactly these names, and they count.{:else}Suggest them on the <a href="/data">Data page</a> under exactly these names. They count once an administrator accepts them.{/if}</p>
    <ul>
      {#each found.missing as b (b.slug)}
        <li class="row"><span>{num(b.count)} × {b.slug.replaceAll('_', ' ')}</span>
          {#if !readonly}<button type="button" class="plain" onclick={() => (data.blocks = data.blocks.filter((x) => x.slug !== b.slug))}>Remove</button>{/if}</li>
      {/each}
    </ul>
  </details>
{/if}
{#if guessed.length}
  <p class="note small soft">The wiki has no weight for {guessed.map((e) => e.name).join(', ')}. The planner adds up {guessed.length > 1 ? 'their' : 'its'} parts instead, which is only an estimate. You can {app.me.admin ? 'enter' : 'suggest'} {guessed.length > 1 ? 'the weights' : 'the weight'} on the <a href="/data">Data page</a>.</p>
{/if}
{#if unweighed.length}
  <p class="note warn small">The wiki has no weight for {unweighed.map((e) => e.name).join(', ')}, so the real {stationary ? 'build' : 'ship'} is heavier than shown.{' '}You can {app.me.admin ? 'enter' : 'suggest'} {unweighed.length > 1 ? 'the weights' : 'the weight'} on the <a href="/data">Data page</a>.</p>
{/if}

<div role="tabpanel" id="tab-panel" aria-labelledby="tab-{tab}">
  {#if tab === 'Build'}<BuildTab bind:data {lines} {readonly} />
  {:else if tab === 'Parts'}<PartsTab bind:data bind:picked {lines} {readonly} />
  {:else if tab === 'Thrust'}<ThrustTab bind:data lines={loaded} {w} {readonly} />
  {:else}<EnergyTab bind:data {lines} {est} {readonly} />{/if}
</div>

<style>
  .summary { position: sticky; top: 0; z-index: 5; background: var(--bg); padding: 10px 0 12px; display: grid; gap: 12px; margin-bottom: 6px; }
  dl { display: grid; grid-auto-flow: column; justify-content: space-between; gap: 4px 14px; margin: 0; }
  dt { font-size: 0.875rem; color: var(--soft); }
  dd { margin: 0; font-size: clamp(1.05rem, 2vw, 1.4rem); line-height: 1.25; }
  .alarm { border: 1px solid var(--bad); }
  .alarm p { flex: 1 1 300px; }
  .alarm b { color: var(--bad); }
  summary { cursor: pointer; }
  .note { margin-bottom: 14px; max-width: none; }
  .tabs { display: flex; gap: 6px; }
  .tabs button { flex: 1; max-width: 160px; }
  @media (max-width: 860px) {
    /* Only the tabs stay in view, the numbers would fill the screen. */
    .summary { display: contents; }
    dl { grid-auto-flow: row; justify-content: stretch; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; margin: 12px 0; }
    .tabs { position: sticky; top: 0; z-index: 5; background: var(--bg); padding: 8px 0; margin-bottom: 10px; }
    .tabs button { padding: 6px; }
  }
</style>
