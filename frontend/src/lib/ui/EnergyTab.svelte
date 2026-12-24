<script lang="ts">
  import { FUEL, fuels, grounded, isGenerator, isRenewable, powerUsers, recharge, storageOptions, takeBack, upgrades, type Estimate, type Fuel, type Line, type Mode, type PowerUser, type Resource, type Supply, type Usage } from '../calc.ts'
  import { amount, duration, mass, num, pct, rate } from '../format.ts'
  import { catalog, notify } from '../state.svelte.ts'
  import type { Entry, PlanBlock, PlanData } from '../types.ts'
  import Icon from './Icon.svelte'
  import NumberField from './NumberField.svelte'
  import Stepper from './Stepper.svelte'
  import Upgrades from './Upgrades.svelte'
  import UseChart, { type Part } from './UseChart.svelte'

  let { data = $bindable(), lines, est, readonly }: { data: PlanData; lines: Line[]; est: Estimate; readonly: boolean } = $props()
  const s = $derived(data.settings)
  /** Nothing flies, so there is one way to use power instead of three. */
  const still = $derived(grounded(lines, s))
  const f = $derived(est.flight)
  const electric = $derived(f.supplies[0])
  const hydrogen = $derived(f.supplies[1])

  // --- what can be put on board ---
  const blocks = $derived([...catalog().values()].filter((e) => e.kind === 'block').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })))
  const holds = (r: Resource) => blocks.filter((e) => e.data.storage?.resource === r)
  const generators = $derived(blocks.filter(isGenerator))
  const iceUsers = $derived(blocks.filter((e) => FUEL[e.slug]?.resource === 'Hydrogen'))
  const onBoard = $derived(fuels(lines, catalog()))
  const pieces = (x: Fuel) => data.fuel[x.entry.slug] ?? 0
  const empty = $derived(onBoard.filter((x) => !pieces(x)))
  const setFuel = (slug: string, n: number) => (data.fuel = { ...data.fuel, [slug]: n })
  const fill = (list: Fuel[]) => (data.fuel = { ...data.fuel, ...Object.fromEntries(list.map((x) => [x.entry.slug, Math.max(x.room, pieces(x))])) })
  const count = $derived(new Map(data.blocks.map((b) => [b.slug, b.count])))
  function set(e: Entry, n: number) {
    const b = data.blocks.find((b) => b.slug === e.slug)
    if (n <= 0) data.blocks = data.blocks.filter((b) => b.slug !== e.slug)
    else if (b) b.count = n
    else data.blocks.push({ slug: e.slug, count: n })
  }

  // --- what the thrusters need ---
  const uses = (resource: Resource) => est.lines.some((l) => l.entry.data.thruster?.resource === resource)
  /** Hydrogen only matters with thrusters that burn it, planned or built, or with something on board that holds or makes it. */
  const withHydrogen = $derived(uses('Hydrogen') || (!s.stationary && s.thrusterClasses.includes('Hydrogen')) || [...holds('Hydrogen'), ...iceUsers].some((e) => count.get(e.slug)))
  const hydrogenFirst = $derived(uses('Hydrogen') && !uses('Electricity'))
  const used = $derived(f.supplies.filter((x) => (!still || x.resource === 'Electricity') && (x.stored > 0 || x.generated > 0 || x.peak.draw > 0)))
  const options = $derived((['Electricity', 'Hydrogen'] as const).filter((r) => (still ? r === 'Electricity' && electric.otherLoad > 0 : uses(r))).map((r) => ({ resource: r, list: storageOptions(r, est.lines, catalog(), s) })))
  const needsBoth = $derived(options.length > 1 && options.every((o) => o.list.some((x) => x.count > 0)))

  const space = $derived(s.gravity <= 0)
  const noLift = $derived(!still && !space && f.hoverThrottle === Infinity)
  /** The columns. A mode the ship cannot do has nothing to show. */
  const modes = $derived<{ key: Mode; name: string; can: boolean }[]>(still ? [{ key: 'hover', name: 'Running', can: true }] : [
    { key: 'hover', name: space ? 'Drifting' : 'Hovering', can: !noLift },
    { key: 'cruise', name: 'Flying', can: !noLift && !(space && !f.mainDir) },
    { key: 'lift', name: 'Full lift', can: f.liftSeconds !== undefined },
  ])

  const able = $derived(modes.filter((m) => m.can))
  /** Where the power goes. What is not on board is left out. */
  const powerParts = (u: Usage): Part[] => [
    ...(uses('Electricity') ? [{ name: 'Thrusters', value: u.draw - electric.otherLoad, color: 'thrust' as const }] : []),
    ...(electric.iceLoad > 0 ? [{ name: 'O2/H2 generators', value: electric.iceLoad, color: 'ice' as const }] : []),
    ...(electric.otherLoad > electric.iceLoad ? [{ name: 'Other blocks', value: electric.otherLoad - electric.iceLoad, color: 'other' as const }] : []),
  ]

  /** What is behind the bar for other blocks. O2/H2 generators have their own. */
  const others = $derived(electric.otherLoad > 0 ? powerUsers(est.lines).filter((x) => !x.ice) : [])
  const SHOWN = 6

  const better = $derived(upgrades('storage', est.lines, catalog(), s))
  let swapped = $state.raw<{ before: PlanBlock[]; after: PlanBlock[] }>()
  function change(next: PlanBlock[], text: string) {
    swapped = { before: $state.snapshot(data.blocks), after: $state.snapshot(next) }
    data.blocks = next
    notify(text)
  }
  function undo() {
    data.blocks = takeBack($state.snapshot(data.blocks), swapped!.before, swapped!.after)
    swapped = undefined
  }

  const charge = $derived(recharge(est.lines, electric))
  const idleRenewables = $derived(!s.solarAndWind && est.lines.some((l) => isGenerator(l.entry) && isRenewable(l.entry)))
  /** Why the ship cannot charge its batteries by itself. */
  const stuck = $derived.by(() => {
    if (charge && charge.surplus > 0) return 'The reactor fuel is not enough for a full charge'
    if (electric.generated > 0) return `The other blocks use all of the ${rate('Electricity', electric.generated)} generated`
    if (empty.some((x) => x.resource === 'Electricity')) return 'The reactors have no fuel'
    return idleRenewables ? 'Solar panels and wind turbines are switched off' : 'Nothing on board generates power'
  })

  // --- words ---
  const last = (t: number) => (t === 0 ? 'No supply' : duration(t))
  function generatorTime(x: Supply, u: Usage): string {
    if (u.draw <= 0) return '–'
    if (u.generators === Infinity) return 'Unlimited'
    // Only sun and wind, and they do not cover it all.
    return x.fuelled > 0 ? duration(u.generators) : 'Not enough alone'
  }
  function storeTime(u: Usage): string {
    if (u.draw <= 0) return '–'
    if (u.generators === Infinity) return 'Not needed'
    // They are strong enough to help, but not to carry on alone.
    return u.store > 0 ? duration(u.store) : 'Too weak alone'
  }
  function output(e: Entry): string {
    const kw = e.data.flows?.find((x) => x.resource === 'Electricity')?.maxOut ?? 0
    if (!kw) return 'Output not known'
    const fuel = FUEL[e.slug] && catalog().get(FUEL[e.slug].item)
    if (fuel) return `${rate('Electricity', kw)}, burns ${fuel.name}`
    return rate('Electricity', kw) + (!s.solarAndWind && isRenewable(e) && count.get(e.slug) ? ', switched off' : '')
  }
  function fromIce(e: Entry): string {
    const flow = (r: string) => e.data.flows?.find((x) => x.resource === r)
    return `${rate('Hydrogen', flow('Hydrogen')?.maxOut ?? 0)} from ice, uses ${rate('Electricity', flow('Electricity')?.maxIn ?? 0)}`
  }
</script>

{#snippet block(e: Entry, note: string)}
  <li class="store">
    <Icon entry={e} />
    <!-- The size stays in one piece when a name needs two lines. -->
    <span class="grow name"><span>{e.name.replace(/ m$/, '\u00a0m')}</span><span class="soft small">{note}</span></span>
    <Stepper compact label="Number of {e.name}" value={count.get(e.slug) ?? 0} disabled={readonly} onchange={(n) => set(e, n)} />
  </li>
{/snippet}

{#snippet storage(r: Resource)}
  <ul>{#each holds(r) as e (e.slug)}{@render block(e, amount(r, e.data.storage!.capacity))}{/each}</ul>
{/snippet}

{#snippet fuel(resource: Resource, title: string, button: string)}
  {const list = $derived(onBoard.filter((x) => x.resource === resource))}
  {#if list.length}
    <div>
      <h3 class="soft">{title}</h3>
      <ul>
        {#each list as x (x.entry.slug)}
          {const n = $derived(pieces(x))}
          <li class="store">
            <Icon entry={x.entry} />
            <span class="grow name"><span>{x.entry.name}</span>
              <span class="soft small">{#if !n}None{:else}{mass(n * x.entry.data.mass)}, {resource === 'Hydrogen' ? `makes ${amount(resource, n * x.gives)}` : `${duration((n * x.gives * 3600) / x.output)} at full power`}{/if}</span></span>
            <Stepper label="{x.entry.name} on board" value={n} max={10_000_000} disabled={readonly} onchange={(v) => setFuel(x.entry.slug, v)} />
          </li>
          {#if resource === 'Hydrogen' && n > x.room}<li class="soft small">The generators hold {num(x.room)}. The rest has to travel in the cargo space and counts on top of the cargo load.</li>{/if}
        {/each}
      </ul>
      {#if !readonly && list.some((x) => pieces(x) < x.room)}<button type="button" onclick={() => fill(list)}>{button}</button>{/if}
    </div>
  {/if}
{/snippet}

{#snippet user(x: PowerUser)}
  <li class="user"><Icon entry={x.entry} size={28} /><span class="grow"><b class="n">{num(x.count)} ×</b> {x.entry.name}</span><span class="n">{rate('Electricity', (x.draw * s.otherLoadPct) / 100)}</span></li>
{/snippet}

{#snippet hydrogenPanel()}
  <section class="panel stack">
    <h2>Hydrogen</h2>
    <div><h3 class="soft">Tanks</h3>{@render storage('Hydrogen')}</div>
    <div><h3 class="soft">O2/H2 generators</h3>
      <ul>{#each iceUsers as e (e.slug)}{@render block(e, fromIce(e))}{/each}</ul></div>
    {@render fuel('Hydrogen', 'Ice on board', 'Fill the generators')}
    <p class="soft small">Tanks start full. Ice adds to the weight, and the generators need electricity to turn it into hydrogen.</p>
  </section>
{/snippet}

<!-- One supply in the flight time table, with its parts if something on board makes it. -->
{#snippet supply(x: Supply)}
  {const h2 = $derived(x.resource === 'Hydrogen')}
  {#if used.length > 1}
    <tr><th>{x.resource}</th>
      {#each modes as m (m.key)}
        {const u = $derived(x[m.key])}
        <td class="r"><span class={['n', { bad: m.can && u.draw > 0 && u.seconds === 0 }]}>{!m.can ? '–' : u.draw <= 0 ? 'Not used' : last(u.seconds)}</span>
          {#if m.can && f.lasts[m.key].outFirst === x.resource}<span class="soft small sub">then only {h2 ? 'electric' : 'hydrogen'} thrusters</span>{/if}</td>
      {/each}
    </tr>
  {/if}
  <!-- Without an end there is nothing to split. -->
  {#if x.generated > 0 && modes.some((m) => m.can && x[m.key].seconds < Infinity)}
    <tr class="part"><th>{h2 ? 'From ice' : 'Generators'}</th>{#each modes as m (m.key)}<td class="r n">{m.can ? generatorTime(x, x[m.key]) : '–'}</td>{/each}</tr>
    {#if x.stored > 0}
      <tr class="part"><th>{x.fuelled > 0 ? 'Then' : 'With'} {h2 ? 'tanks' : 'batteries'}</th>{#each modes as m (m.key)}<td class="r n">{m.can ? storeTime(x[m.key]) : '–'}</td>{/each}</tr>
    {/if}
  {/if}
{/snippet}

<div class="cols">
  <div class="stack">
    {#if withHydrogen && hydrogenFirst}{@render hydrogenPanel()}{/if}
    <section class="panel stack">
      <h2>Electricity</h2>
      <div><h3 class="soft">Generators</h3>
        <ul>{#each generators as e (e.slug)}{@render block(e, output(e))}{/each}</ul></div>
      <label class="check"><input type="checkbox" bind:checked={s.solarAndWind} />Solar panels and wind turbines are running</label>
      {@render fuel('Electricity', 'Reactor fuel on board', 'Fill the reactors')}
      <div><h3 class="soft">Batteries</h3>{@render storage('Electricity')}</div>
      <label class="field"><span>Power draw of all blocks{s.stationary ? '' : ' but thrusters'}: <b class="n">{pct(s.otherLoadPct)}</b> of their maximum</span>
        <input type="range" min="0" max="100" step="5" bind:value={s.otherLoadPct} />
      </label>
      <p class="soft small">Batteries start full. Sun and wind count at full output. Fuel adds to the weight.</p>
    </section>
    {#if withHydrogen && !hydrogenFirst}{@render hydrogenPanel()}{/if}
  </div>

  <div class="stack">
    {#if still && !s.stationary}
      <p class="note small soft">There are no thrusters yet, so this is only what the other blocks use. For a build that never flies, choose <i>Stationary</i> on the Build tab.</p>
    {:else if est.assumed}
      <p class="note warn small">No thruster pushes up yet. These times assume the suggested {new Intl.ListFormat('en').format(est.assumed.picks.map((k) => `${num(k.count)} × ${k.entry.name}`))}.</p>
    {:else if !still && !space && !noLift && !f.canHover}
      <p class="note warn small">At this load the ship is too heavy to hover. The times are for the upward thrusters at full power.</p>
    {/if}
    {#each empty as x (x.entry.slug)}
      <p class="note warn small row spread" role="status">
        <span class="grow">No {x.entry.name} on board, so {x.resource === 'Hydrogen' ? 'the O2/H2 generators make no hydrogen' : 'the reactors that burn it give no power'}.</span>
        {#if !readonly}<button type="button" onclick={() => fill([x])}>Fill up</button>{/if}
      </p>
    {/each}
    {#if idleRenewables}
      <p class="note warn small row spread" role="status">
        <span class="grow">The solar panels and wind turbines are switched off, so they give no power.</span>
        <button type="button" onclick={() => (s.solarAndWind = true)}>Switch on</button>
      </p>
    {/if}
    {#if uses('Hydrogen') && !hydrogen.maxOutput}<p class="note warn small" role="status">No hydrogen on board, so the hydrogen thrusters cannot run. Add a hydrogen tank, or O2/H2 generators and ice.</p>{/if}
    {#if electric.peak.draw > 0 && !electric.maxOutput}<p class="note warn small" role="status">Nothing on board gives electricity, which {uses('Electricity') ? 'the thrusters' : 'the other blocks'} need. Add a battery or a generator.</p>{/if}

    {#if used.length}
      <section class="panel stack">
        <h2>{still ? 'Running time' : 'Flight time'}</h2>
        <div class="scroll">
          <table class="lasts">
            <thead><tr><td></td>{#each modes as m (m.key)}<th class="r">{m.name}</th>{/each}</tr></thead>
            <tbody>
              <tr class="total"><th>In total</th>
                {#each modes as m (m.key)}
                  {const t = $derived(f.lasts[m.key])}
                  <td class="r"><span class={['n', { bad: m.can && t.seconds === 0 }]}>{m.can ? last(t.seconds) : '–'}</span>
                    {#if m.can && t.overload && t.seconds > 0}<span class="bad small sub">more than can be supplied</span>{/if}</td>
                {/each}
              </tr>
              {#each used as x (x.resource)}{@render supply(x)}{/each}
            </tbody>
          </table>
        </div>
        {#if used.some((x) => x.peak.overload && x.maxOutput > 0)}<p class="note warn">The {used.filter((x) => x.peak.overload && x.maxOutput > 0).map((x) => `${x.resource === 'Hydrogen' ? 'tanks and O2/H2 generators' : 'batteries and generators'} (${rate(x.resource, x.maxOutput)} of ${rate(x.resource, x.peak.draw)})`).join(' and the ')} cannot deliver {still ? 'what the blocks use' : 'the most this ship can use, so thrusters would run weaker than planned'}. Add more of them.</p>{/if}
      </section>
    {/if}

    <div class="charts">
      <UseChart title="Power in and out" resource="Electricity"
        figures={[
          { name: 'Stored', value: amount('Electricity', electric.stored) },
          ...(onBoard.some((x) => x.resource === 'Electricity') ? [{ name: 'In reactor fuel', value: amount('Electricity', electric.fuel) }] : []),
          { name: 'Can supply', value: rate('Electricity', electric.maxOutput) },
        ]}
        available={{ name: 'Generated', value: electric.generated }}
        rows={able.map((m) => ({ name: m.name, value: electric[m.key].draw, bad: electric[m.key].overload, parts: powerParts(electric[m.key]) }))}>
        {#if others.length}
          <div>
            <h3 class="soft">Other blocks that use power</h3>
            <ul>{#each others.slice(0, SHOWN) as x (x.entry.slug)}{@render user(x)}{/each}</ul>
            {#if others.length > SHOWN}
              <details><summary class="small">{others.length - SHOWN} more</summary>
                <ul>{#each others.slice(SHOWN) as x (x.entry.slug)}{@render user(x)}{/each}</ul></details>
            {/if}
            {#if s.otherLoadPct < 100}<p class="soft small">At {pct(s.otherLoadPct)} of their maximum.</p>{/if}
          </div>
        {/if}
      </UseChart>
      <div class="stack">
        {#if uses('Hydrogen') || hydrogen.stored > 0 || hydrogen.generated > 0}
          <!-- Tanks can give thousands of times what thrusters use, so that is a number and not a bar. -->
          <UseChart title={still ? 'Hydrogen on board' : 'Hydrogen use'} resource="Hydrogen"
            figures={[
              { name: 'In tanks', value: amount('Hydrogen', hydrogen.stored) },
              ...(hydrogen.fuelled > 0 ? [{ name: 'From ice', value: amount('Hydrogen', hydrogen.fuel) }] : []),
              { name: 'Can supply', value: rate('Hydrogen', hydrogen.maxOutput) },
            ]}
            rows={still ? [] : [
              ...able.map((m) => ({ name: m.name, value: hydrogen[m.key].draw, bad: hydrogen[m.key].overload })),
              { name: 'Max used', value: hydrogen.peak.draw, bad: hydrogen.peak.overload },
            ]} />
        {/if}
        <section class="panel stack">
          <h2>Recharge batteries</h2>
          {#if charge}
            <dl class="times">
              <div><dt>On its own</dt>
                <dd class={['big n', { bad: charge.alone === Infinity }]}>{charge.alone === Infinity ? 'Not possible' : duration(charge.alone)}</dd>
                {#if charge.alone === Infinity}<dd class="soft small">{stuck}</dd>{/if}</div>
              <div><dt>{s.stationary ? 'With enough power' : 'Connected to a base'}</dt>
                <dd class="big n">{charge.fastest === Infinity ? 'Not known' : duration(charge.fastest)}</dd>
                {#if charge.fastest === Infinity}<dd class="soft small">A battery has no input entered</dd>{/if}</div>
            </dl>
          {:else}
            <p class="soft">Add a battery to see how long it takes to charge.</p>
          {/if}
        </section>
      </div>
    </div>

    {#if swapped && !readonly}
      <p class="note row spread"><span>The build was changed.</span><button type="button" onclick={undo}>Undo</button></p>
    {/if}
    <Upgrades title="Better battery and tank sizes" {data} list={better} {readonly} onapply={change} />

    <section class="panel stack">
      <h2>{still ? 'Reach a running time' : 'Reach a flight time'}</h2>
      <div class="target"><NumberField label={still ? 'Running for' : s.gravity > 0 ? 'Hovering for' : 'Flying for'} unit="minutes" value={s.targetMinutes} min={1} max={100000} onchange={(n) => (s.targetMinutes = n)} /></div>
      {#if !options.length}
        <p class="soft">{still ? 'Nothing uses power yet. Once something does, this shows how many batteries are needed.' : 'Add thrusters first. Then this shows how many batteries or tanks are needed.'}</p>
      {:else}
        {#if needsBoth}<p>The ship has electric and hydrogen thrusters. Add one from each list.</p>{/if}
        {#each options as o (o.resource)}
          <div>
            <h3 class="soft">{o.resource === 'Electricity' ? 'Batteries' : 'Hydrogen tanks'} to add, any one of these</h3>
            <ul>
              {#each o.list as p (p.entry.slug)}
                <li class="store">
                  <Icon entry={p.entry} />
                  <span class="grow name"><span><b class="n">{num(p.count)} ×</b> {p.entry.name}</span>
                    <span class="soft small">{p.count ? `Adds ${mass(p.addedMass)}${p.limitedByOutput ? '. Needed for output, not for endurance' : ''}` : 'Already enough'}</span></span>
                  {#if p.count && !readonly}<button type="button" onclick={() => set(p.entry, (count.get(p.entry.slug) ?? 0) + p.count)}>Add</button>{/if}
                </li>
              {:else}
                <li class="warn">No number of {o.resource === 'Electricity' ? 'batteries' : 'tanks'} reaches this{still ? '.' : ': their own weight becomes too much for the thrusters.'}</li>
              {/each}
            </ul>
          </div>
        {/each}
      {/if}
    </section>
  </div>
</div>

<style>
  .cols { display: grid; gap: 16px; grid-template-columns: minmax(290px, 390px) minmax(0, 1fr); align-items: start; }
  .store { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--line); }
  h3 + ul { margin-top: 6px; }
  .user { display: flex; align-items: center; gap: 10px; padding: 5px 0; font-size: 0.9375rem; }
  summary { cursor: pointer; padding: 6px 0; }
  .name { display: grid; line-height: 1.3; }
  .charts { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr)); }
  dl { display: grid; gap: 14px; margin: 0; }
  dt { font-size: 0.875rem; color: var(--soft); }
  dd { margin: 0; }
  .big { font-size: 1.4rem; line-height: 1.3; }
  .times { grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); }
  tbody th { padding-left: 0; white-space: nowrap; }
  tbody td { vertical-align: top; }
  th:last-child, td:last-child { padding-right: 0; }
  tbody tr:last-child > * { border-bottom: 0; }
  .total th { color: var(--ink); }
  .total .n { font-size: 1.25rem; line-height: 1.2; }
  .part th { padding-left: 14px; font-weight: 400; }
  .part td { font-weight: 500; }
  .sub { display: block; line-height: 1.3; }
  .target { max-width: 220px; }
  @media (max-width: 860px) { .cols { grid-template-columns: minmax(0, 1fr); } }
  /* On a phone the names go above their numbers, so that all three columns fit. */
  @media (max-width: 480px) {
    .lasts tr { display: grid; grid-template-columns: repeat(3, 1fr); border-bottom: 1px solid var(--line); }
    .lasts tbody tr:last-child { border-bottom: 0; }
    .lasts :is(th, td) { padding: 0 0 8px; border: 0; }
    .lasts thead td { display: none; }
    .lasts tbody th { grid-column: 1 / -1; padding: 8px 0 2px; }
    .lasts td { font-size: 0.9375rem; }
    .total .n { font-size: 1.1rem; }
  }
</style>
