<script lang="ts">
  import { applyPicks, cargoShare, idleThrusters, LARGE_FROM_M, maxLoad, mismatched, motion, recommend, sameThrusters, switchThrusters, takeBack, THRUSTER_CLASSES, thrustByDirection, tilts, upgrades, type Line, type Recommendation, type Weight } from '../calc.ts'
  import { angle, distance, force, fromUnit, mass, num, pct, rate, seconds, splitSize, SPEED_UNITS, toUnit, type SpeedUnit } from '../format.ts'
  import { app, catalog, notify, setSpeedUnit } from '../state.svelte.ts'
  import type { Entry, PlanBlock, PlanData, SizePref } from '../types.ts'
  import Icon from './Icon.svelte'
  import MassScale from './MassScale.svelte'
  import NumberField from './NumberField.svelte'
  import Upgrades from './Upgrades.svelte'

  let { data = $bindable(), lines, w, readonly }: { data: PlanData; lines: Line[]; w: Weight; readonly: boolean } = $props()
  const s = $derived(data.settings)

  const places = [
    { name: 'Planet surface', gravity: 1, atmosphere: 1 },
    { name: 'Space', gravity: 0, atmosphere: 0 },
  ]
  const sizes: { value: SizePref; name: string }[] = [
    { value: 'any', name: 'Any size' },
    { value: 'small', name: 'Small' },
    { value: 'large', name: 'Large' },
    { value: 'exact', name: 'Pick exactly' },
  ]

  const dirs = $derived(thrustByDirection(lines, w.loaded, s))
  const limit = $derived(maxLoad(dirs[0].thrust, w.empty, s))
  const share = $derived(cargoShare(limit, w))
  const idle = $derived(idleThrusters(lines, s))
  /** Every thruster of the chosen types, to pick from. */
  const models = $derived(
    s.thrusterClasses.map((c) => ({
      name: c,
      list: [...catalog().values()].filter((e) => e.kind === 'block' && e.data.thruster?.class === c).sort((a, b) => (a.data.sizeM ?? 0) - (b.data.sizeM ?? 0)),
    })),
  )
  /** Types with something to suggest: when picking exactly, only those with a thruster picked. */
  const classes = $derived(s.sizePref === 'exact' ? models.filter((m) => m.list.some((e) => s.thrusters.includes(e.slug))).map((m) => m.name) : s.thrusterClasses)
  const plans = $derived(classes.map((c) => recommend(c, lines, catalog(), s)))
  const usable = $derived(plans.filter((p) => !p.problem && p.picks.length))
  const lightest = $derived(usable.length > 1 ? usable.reduce((a, b) => (b.addedMass < a.addedMass ? b : a)) : undefined)
  // What a full hold needs, next to what an empty one needs.
  const needs = $derived([
    { name: 'Empty', kg: w.empty },
    ...(w.loaded > w.empty && w.loaded < w.full ? [{ name: `Loaded ${pct(s.cargoPct)}`, kg: w.loaded }] : []),
    { name: 'Full', kg: w.full },
  ].map((c) => ({ ...c, required: thrustByDirection([], c.kg, s)[0].required })))

  // Without cargo space the ship is always empty.
  const loads = $derived([{ name: 'Empty', kg: w.empty }, ...(w.full > w.empty ? [{ name: 'Full', kg: w.full }] : [])])
  const moves = $derived(loads.map((l) => motion(dirs, l.kg, s)))
  const leans = $derived(tilts(dirs, w.loaded, s))
  const short = $derived(s.leanDeg > 0 ? (leans ?? []).filter((l) => l.hold + 1e-3 < s.leanDeg) : [])
  const better = $derived(upgrades('thrusters', lines, catalog(), s))

  // Thrusters already in the build can be swapped for ones that fit the selection.
  const wrong = $derived(mismatched(lines, s))
  const swaps = $derived(
    classes.map((c) => recommend(c, lines, catalog(), s, true)).filter((p) => p.removed.length && (p.problem || !sameThrusters(p, lines))),
  )
  const current = $derived(swaps[0]?.removed.map((r) => `${num(r.count)} × ${r.entry.name}`).join(', '))
  let swapped = $state.raw<{ before: PlanBlock[]; after: PlanBlock[] }>()
  function change(blocks: PlanBlock[], text: string) {
    swapped = { before: $state.snapshot(data.blocks), after: $state.snapshot(blocks) }
    data.blocks = blocks
    notify(text)
  }
  function undo() {
    data.blocks = takeBack($state.snapshot(data.blocks), swapped!.before, swapped!.after)
    swapped = undefined
  }
  function pickSize(v: SizePref) {
    // Starts with the thrusters the ship has.
    if (v === 'exact' && !s.thrusters.length) s.thrusters = lines.filter((l) => l.entry.data.thruster).map((l) => l.entry.slug)
    s.sizePref = v
  }
  const pickModel = (e: Entry, on: boolean) => (s.thrusters = on ? [...s.thrusters, e.slug] : s.thrusters.filter((x) => x !== e.slug))
  function toggle(c: string) {
    s.thrusterClasses = THRUSTER_CLASSES.filter((x) => (x === c) !== s.thrusterClasses.includes(x))
  }
</script>

<div class="cols">
  <section class="panel stack settings" aria-label="Conditions">
    <h2>Conditions</h2>
    <div class="seg">
      {#each places as p (p.name)}
        <button type="button" aria-pressed={s.gravity === p.gravity && s.atmosphere === p.atmosphere} onclick={() => Object.assign(s, { gravity: p.gravity, atmosphere: p.atmosphere })}>{p.name}</button>
      {/each}
    </div>
    <div class="two">
      <NumberField label="Gravity" unit="g" value={s.gravity} max={20} step={0.05} onchange={(n) => (s.gravity = n)} />
      <NumberField label="Atmosphere" unit="%" value={Math.round(s.atmosphere * 100)} max={100} step={5} onchange={(n) => (s.atmosphere = n / 100)} />
    </div>
    <p class="soft small">For other planets and moons, enter the values your ship's display shows there.</p>
    <label class="field"><span>Cargo load: <b class="n">{pct(s.cargoPct)}</b> of {mass(w.cargoCapacity)}</span>
      <input type="range" min="0" max="100" step="5" bind:value={s.cargoPct} />
    </label>
    <div class="two">
      <NumberField label="Lift reserve" unit="%" value={s.marginPct} max={500} onchange={(n) => (s.marginPct = n)} />
      <NumberField label="Acceleration" unit="m/s²" value={s.accel} min={0.1} max={200} onchange={(n) => (s.accel = n)} />
    </div>
    <p class="soft small">The reserve is lift beyond hovering, so the ship can climb. Acceleration applies to the other directions, and to all of them in space.</p>
    {#if s.gravity > 0}
      <NumberField label="Lean without sliding" unit="°" value={s.leanDeg} max={90} onchange={(n) => (s.leanDeg = n)} />
      <p class="soft small">How far the ship should lean and still stay in place. Thrusters for the four sides are then suggested too. 0 means no target.</p>
    {/if}

    <h3>Thrusters to use</h3>
    <div class="seg">
      {#each THRUSTER_CLASSES as c (c)}
        <button type="button" aria-pressed={s.thrusterClasses.includes(c)} onclick={() => toggle(c)}>{c}</button>
      {/each}
    </div>
    <div class="seg">
      {#each sizes as o (o.value)}
        <button type="button" aria-pressed={s.sizePref === o.value} onclick={() => pickSize(o.value)}>{o.name}</button>
      {/each}
    </div>
    {#if s.sizePref === 'exact'}
      {#each models as m (m.name)}
        <fieldset>
          <legend class="soft small">{m.name}</legend>
          {#each m.list as e (e.slug)}
            <label class="check"><input type="checkbox" checked={s.thrusters.includes(e.slug)} onchange={(ev) => pickModel(e, ev.currentTarget.checked)} />
              <span class="model"><span>{splitSize(e.name, e.data.sizeM).size || e.name}</span><span class="soft small">{force(e.data.thruster!.thrustN)}, {mass(e.data.mass)}</span></span></label>
          {/each}
        </fieldset>
      {/each}
      <p class="soft small">Only ticked thrusters are suggested.</p>
    {:else}
      <p class="soft small">Large means {LARGE_FROM_M} m and up.</p>
    {/if}
    <label class="check"><input type="checkbox" bind:checked={s.allDirections} />Plan all six directions, not just lift</label>
  </section>

  <div class="stack">
    <section class="panel stack">
      <h2>
        {#if !lines.length}Weight and lift
        {:else if !limit}In space, weight only limits acceleration
        {:else if dirs[0].thrust === 0}No upward thrust yet
        {:else if limit.hoverMass < w.empty}Too heavy to lift off, even empty
        {:else if limit.safeMass >= w.full}Lifts the ship with full cargo
        {:else if limit.hoverMass >= w.full}Lifts full cargo, but not with the full reserve
        {:else}Cannot lift full cargo{/if}
      </h2>
      <MassScale {w} {limit} />
      {#if limit && dirs[0].thrust > 0}
        <dl class="facts">
          <div><dt>Maximum cargo with reserve</dt><dd class="n {limit.safeCargo < 0 ? 'bad' : ''}">{limit.safeCargo < 0 ? 'None' : mass(Math.min(limit.safeCargo, w.cargoCapacity || Infinity))}</dd></div>
          <div><dt>Absolute maximum cargo</dt><dd class="n {limit.hoverCargo < 0 ? 'bad' : ''}">{limit.hoverCargo < 0 ? 'None' : mass(Math.min(limit.hoverCargo, w.cargoCapacity || Infinity))}</dd></div>
        </dl>
        {#if share && limit.hoverMass >= w.empty && limit.safeMass < w.full}
          <p class="note">You can fill <b class="n">{pct(share.most)}</b> of the cargo space, or <b class="n">{pct(share.safe)}</b> if you want to keep the {pct(s.marginPct)} lift reserve.</p>
        {/if}
      {/if}
      {#if idle}<p class="note warn">{idle}</p>{/if}
      <div class="scroll">
        <table class="lift">
          <thead><tr><th>Cargo</th><th class="r">Weight</th><th class="r">{limit ? 'Lift' : 'Upward thrust'} needed</th><th class="r">{limit ? 'Lift' : 'Upward thrust'} planned</th><th class="r">Missing</th></tr></thead>
          <tbody>
            {#each needs as c (c.name)}
              <tr>
                <td>{c.name}</td><td class="r n">{mass(c.kg)}</td><td class="r n">{force(c.required)}</td><td class="r n">{force(dirs[0].thrust)}</td>
                <td class="r n {c.required > dirs[0].thrust ? 'bad' : 'good'}">{c.required > dirs[0].thrust ? force(c.required - dirs[0].thrust) : 'None'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if w.cargo.length}
        <div>
          <h3>Cargo space</h3>
          <ul class="cargo">{#each w.cargo as c (c.entry.slug)}<li><Icon entry={c.entry} /><span class="grow"><b class="n">{num(c.count)} ×</b> {c.entry.name}</span><span class="n">{mass(c.capacity)}</span></li>{/each}</ul>
        </div>
      {/if}
    </section>

    {#if swapped && !readonly}
      <p class="note row spread"><span>The thrusters were changed.</span><button type="button" onclick={undo}>Undo</button></p>
    {/if}
    {#if wrong}{@render switching()}{/if}

    <section class="stack" aria-label="Suggested thrusters">
      <h2>Thrusters to add</h2>
      {#if !lines.length}
        <p class="panel soft">Add the ship's blocks first.</p>
      {:else if !plans.length}
        <p class="panel soft">{s.thrusterClasses.length ? 'Tick at least one thruster to use.' : 'Choose at least one thruster type.'}</p>
      {/if}
      <div class="cards">
        {#each lines.length ? plans : [] as p (p.class)}
          <article class="panel stack">
            <div class="row spread"><h3>{p.class}</h3>{#if p === lightest}<span class="good small">Lightest</span>{/if}</div>
            {#if !p.problem && !p.picks.length}
              <p class="good">The planned thrusters are enough.</p>
            {:else}
              {@render picks(p)}
              {#if !p.problem}
                <p class="soft small">Adds {mass(p.addedMass)}. Uses up to {rate(p.resource, p.consumption)}.</p>
                {#if !readonly}<button type="button" class={{ primary: !wrong }} onclick={() => change(applyPicks(data.blocks, p.picks), 'Thrusters added to the build.')}>Add to build</button>{/if}
              {/if}
            {/if}
          </article>
        {/each}
      </div>
    </section>
    {#if !wrong}{@render switching()}{/if}
    <Upgrades title="Better thruster sizes" {data} list={better} {readonly} onapply={change} />

    <section class="panel stack">
      <div class="row spread"><h2>Speeding up and slowing down</h2>
        <div class="seg" role="group" aria-label="Speed unit">
          {#each Object.keys(SPEED_UNITS) as SpeedUnit[] as u (u)}
            <button type="button" aria-pressed={app.speedUnit === u} onclick={() => setSpeedUnit(u)}>{u}</button>
          {/each}
        </div>
      </div>
      <div class="short">
        <NumberField label="Top speed" unit={app.speedUnit} value={toUnit(s.topSpeed, app.speedUnit)} min={1} max={toUnit(10000, app.speedUnit)} onchange={(n) => (s.topSpeed = fromUnit(n, app.speedUnit))} />
      </div>
      <div class="scroll">
        <table class="speed">
          <thead>
            <tr>
              <th rowspan="2">Direction</th>
              <th class="group first" colspan={loads.length}>To {num(toUnit(s.topSpeed, app.speedUnit))} {app.speedUnit}</th>
              <th class="group first" colspan={loads.length}>Back to 0</th>
              <th class="group first" colspan={loads.length}>Acceleration, m/s²</th>
              <th class="r first" rowspan="2">Thrust</th><th class="r" rowspan="2">Thrusters</th>
            </tr>
            <tr>{#each ['speed', 'stop', 'accel'] as k (k)}{#each loads as l, k (l.name)}<th class={['r', !k && 'first']}>{l.name}</th>{/each}{/each}</tr>
          </thead>
          <tbody>
            {#each dirs as d, i (d.dir)}
              <tr>
                <td class="cap">{d.dir}</td>
                {#each moves as m, k (k)}<td class={['r', !k && 'first']}>{@render run(m[i].toTopSpeed, m[i].toTopSpeedM, 'Never')}</td>{/each}
                {#each moves as m, k (k)}<td class={['r', !k && 'first']}>{@render run(m[i].toStop, m[i].toStopM, 'Cannot stop')}</td>{/each}
                {#each moves as m, k (k)}<td class={['r n', { first: !k, bad: m[i].accel < 0 }]}>{num(m[i].accel)}</td>{/each}
                <td class="r n first">{force(d.thrust)}</td><td class="r n">{num(d.count)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>

    {#if s.gravity > 0 && lines.length}
      <section class="panel stack">
        <h2>How far the ship can lean</h2>
        {#if leans}
          {#if s.leanDeg > 0}
            {#if short.length}<p class="note warn">Slides before {num(s.leanDeg)}° with {new Intl.ListFormat('en').format(short.map((l) => l.name.toLowerCase()))}. Add more {new Intl.ListFormat('en').format(short.map((l) => l.against))} thrusters.</p>
            {:else}<p class="good">Holds its place up to your target of {num(s.leanDeg)}° on every side.</p>{/if}
          {/if}
          <div class="scroll">
            <table>
              <thead><tr><th>Leaning</th><th>Held by</th><th class="r">Stays in place up to</th><th class="r">Keeps its height up to</th></tr></thead>
              <tbody>
                {#each leans as l (l.name)}
                  <tr><td>{l.name}</td><td class="soft">{l.against} thrusters</td><td class={['r n', s.leanDeg > 0 ? (short.includes(l) ? 'warn' : 'good') : l.hold < 5 && 'warn']}>{angle(l.hold)}</td><td class="r n">{angle(l.height)}</td></tr>
                {/each}
              </tbody>
            </table>
          </div>
          <p class="soft small">Up to the first angle the side thrusters stop the ship from sliding. Between the two it slides sideways but does not sink. Beyond the second it loses height.</p>
        {:else}
          <p class="warn">At this load the ship cannot hover level, so there is no safe angle.</p>
        {/if}
      </section>
    {/if}
  </div>
</div>

{#snippet picks(p: Recommendation)}
  {#if p.problem}
    <p class="warn">{p.problem}</p>
  {:else}
    <ul class="stack">
      {#each p.picks as k (k.entry.slug)}
        <li class="pick"><Icon entry={k.entry} />
          <span class="grow"><b class="n">{num(k.count)} ×</b> {k.entry.name}
            {#if Object.keys(k.dirs).some((d) => d !== 'up')}<span class="soft small dirs">{Object.entries(k.dirs).map(([d, n]) => `${n} ${d}`).join(', ')}</span>{/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet switching()}
  {#if swaps.length}
    <section class="stack" aria-label="Switch thrusters">
      <div><h2>Switch the thrusters you have</h2>
        <p class="soft small">{wrong ? 'Some thrusters in the build do not match your selection.' : 'A different set would also do.'} These replace {current}. Directions you do not plan here keep at least the thrust they have.</p></div>
      <div class="cards">
        {#each swaps as p (p.class)}
          <article class="panel stack">
            <h3>{p.class}</h3>
            {@render picks(p)}
            {#if !p.problem}
              <p class="soft small">Makes the ship {mass(Math.abs(p.massChange))} {p.massChange > 0 ? 'heavier' : 'lighter'}. Uses up to {rate(p.resource, p.consumption)}.</p>
              {#if !readonly}<button type="button" class={{ primary: wrong }} onclick={() => change(switchThrusters(lines, data.blocks, p.picks), 'Thrusters switched.')}>Switch to these</button>{/if}
            {/if}
          </article>
        {/each}
      </div>
    </section>
  {/if}
{/snippet}

{#snippet run(time: number | undefined, way: number | undefined, never: string)}
  {#if time === undefined}<span class="bad">{never}</span>
  {:else}<span class="n">{seconds(time)}</span><span class="soft small way">{distance(way!)}</span>{/if}
{/snippet}

<style>
  .cols { display: grid; gap: 16px; grid-template-columns: minmax(270px, 330px) minmax(0, 1fr); align-items: start; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: end; }
  .seg { display: flex; gap: 6px; flex-wrap: wrap; }
  .seg button { flex: 1 1 auto; padding: 6px 10px; }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin: 0; }
  dt { color: var(--soft); font-size: 0.875rem; }
  dd { margin: 0; font-size: 1.5rem; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }
  .pick { display: flex; gap: 10px; align-items: center; }
  fieldset { border: 0; margin: 0; padding: 0; }
  legend { padding: 0; }
  .model { display: flex; flex: 1; justify-content: space-between; align-items: baseline; gap: 10px; }
  .dirs { display: block; }
  .cap { text-transform: capitalize; }
  .short { max-width: 165px; }
  .way { display: block; white-space: nowrap; }
  .group { border-bottom: 0; text-align: center; }
  .first { border-left: 1px solid var(--line); }
  .cargo li { display: flex; gap: 10px; align-items: center; padding: 6px 0; border-top: 1px solid var(--line); }
  .cargo li:first-child { border-top: 0; }
  @media (max-width: 860px) { .cols { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 480px) {
    .lift :is(th, td) { padding-inline: 4px; }
    .lift th { font-size: 0.8125rem; }
    .lift :is(th, td):first-child { padding-left: 0; }
    .lift :is(th, td):last-child { padding-right: 0; }
    /* Too wide for a phone. The direction stays while the numbers scroll. */
    .speed :is(tr:first-child > th:first-child, td:first-child) { position: sticky; left: 0; background: var(--panel); padding-left: 0; }
  }
</style>
