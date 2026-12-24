<script lang="ts">
  import { onDestroy } from 'svelte'
  import { assigned, removeOne, setDirection, takeBack, unitMass, type Line } from '../calc.ts'
  import { mass, num, splitSize } from '../format.ts'
  import { app, closeToast, notify } from '../state.svelte.ts'
  import { DIRECTIONS, type Direction, type Entry, type PlanBlock, type PlanData } from '../types.ts'
  import Icon from './Icon.svelte'
  import Stepper from './Stepper.svelte'

  let { data = $bindable(), lines, readonly }: { data: PlanData; lines: Line[]; readonly: boolean } = $props()

  let query = $state('')
  let category = $state('')
  let shown = $state(60)

  const blocks = $derived(app.entries.filter((e) => e.kind === 'block').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })))
  const categories = $derived([...new Set(blocks.map((b) => b.category))].sort())
  const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean))
  const found = $derived.by(() => {
    const text = (b: Entry) => `${b.name} ${b.category}`.toLowerCase()
    const hits = blocks.filter((b) => (!category || b.category === category) && words.every((w) => text(b).includes(w)))
    // Whole words first, so that "tank 5" finds the 5 m tank before the 1.5 m one.
    const whole = (b: Entry) => words.every((w) => ` ${text(b)} `.includes(` ${w} `))
    return [...hits.filter(whole), ...hits.filter((b) => !whole(b))]
  })
  const counts = $derived(new Map(data.blocks.map((b) => [b.slug, b.count])))
  const groups = $derived(Object.entries(Object.groupBy(lines, (l) => l.entry.category)).sort(([a], [b]) => a.localeCompare(b)))

  function add(e: Entry) {
    let b = data.blocks.find((b) => b.slug === e.slug)
    if (!b) {
      data.blocks.push({ slug: e.slug, count: 0, ...(e.data.thruster ? { dirs: {} } : {}) })
      b = data.blocks.at(-1)!
    }
    b.count++
    if (e.data.thruster) {
      b.dirs ??= {}
      b.dirs.up = (b.dirs.up ?? 0) + 1
    }
  }
  function remove(slug: string) {
    data.blocks = data.blocks.filter((b) => b.slug !== slug)
  }
  /** One click can take away hundreds. */
  function removeAll(b: PlanBlock, name: string) {
    const before = $state.snapshot(data.blocks), after = before.filter((x) => x.slug !== b.slug)
    const text = `Removed ${num(b.count)} × ${name}.`
    remove(b.slug)
    alerts.push(notify(text, false, () => (data.blocks = takeBack($state.snapshot(data.blocks), before, after))))
  }
  const alerts: number[] = []
  onDestroy(() => alerts.forEach(closeToast))
  function takeOne(slug: string) {
    const b = data.blocks.find((b) => b.slug === slug)
    if (!b) return
    if (b.count <= 1) remove(slug)
    else Object.assign(b, removeOne($state.snapshot(b)))
  }
  function setCount(b: PlanBlock, n: number) {
    if (n <= 0) return remove(b.slug)
    // Thrusters are counted like this in a stationary build. Their directions must not add up to more.
    let next = $state.snapshot(b)
    while (next.count > n) next = removeOne(next)
    Object.assign(b, next, { count: n })
  }
  function setDir(b: PlanBlock, d: Direction, n: number) {
    Object.assign(b, setDirection($state.snapshot(b), d, n))
    if (b.count <= 0) remove(b.slug)
  }
  function allUp(b: PlanBlock) {
    b.dirs = { ...b.dirs, up: (b.dirs?.up ?? 0) + b.count - assigned(b) }
  }
  $effect(() => {
    void [query, category]
    shown = 60
  })

  const stationary = $derived(data.settings.stationary)
  const planned = $derived(lines.reduce((n, l) => n + l.block.count, 0))
</script>

<div class={['cols', readonly && 'single']}>
  {#if !readonly}
    <section class="panel stack palette" aria-label="Blocks to add">
      <div class="row spread"><h2>Add blocks</h2><span class="soft small">{found.length} {found.length === 1 ? 'block' : 'blocks'}</span></div>
      <input type="search" placeholder="Search, for example cargo 2.5" bind:value={query} aria-label="Search blocks" />
      <select bind:value={category} aria-label="Category">
        <option value="">All categories</option>
        {#each categories as c (c)}<option>{c}</option>{/each}
      </select>
      <ul class="found">
        {#each found.slice(0, shown) as e (e.slug)}
          {const label = $derived(splitSize(e.name, e.data.sizeM))}
          {const n = $derived(counts.get(e.slug) ?? 0)}
          <li class="item">
            <button type="button" class="plain pick" onclick={() => add(e)} aria-label="Add {e.name}">
              <Icon entry={e} />
              <span class="grow name"><span>{label.name}</span><span class="soft small">{label.size}</span></span>
              {#if n}<span class="count n">{num(n)}</span>{/if}
            </button>
            <button type="button" class="plain step" disabled={!n} onclick={() => takeOne(e.slug)} aria-label="Remove one {e.name}">−</button>
            <!-- The name does the same, so the keyboard needs only one of the two. -->
            <button type="button" class="plain step" tabindex="-1" onclick={() => add(e)} aria-hidden="true">+</button>
          </li>
        {:else}
          <li class="empty small">Nothing matches. You can {app.me.admin ? 'add' : 'suggest'} missing blocks on the Data page.</li>
        {/each}
      </ul>
      {#if found.length > shown}<button type="button" onclick={() => (shown += 120)}>Show more</button>{/if}
    </section>
  {/if}

  <section class="panel stack" aria-label="Planned blocks">
    <div class="row spread"><h2>Planned blocks</h2>
      {#if lines.length}<span class="soft small">{num(planned)} {planned === 1 ? 'block' : 'blocks'}, {num(lines.reduce((n, l) => n + l.block.count * (l.entry.data.pcu ?? 0), 0))} PCU</span>{/if}
    </div>
    <label class="check"><input type="checkbox" bind:checked={data.settings.stationary} /><span>Stationary <span class="soft small">Never flies, so thrust, lift and flight time are left out.</span></span></label>
    {#each groups as [name, group] (name)}
      <div>
        <h3 class="soft">{name}</h3>
        <ul>
          {#each group! as { block, entry } (block.slug)}
            <li class="line">
              <div class="row head">
                <Icon {entry} />
                <span class="grow name"><span>{entry.name}</span><span class="soft small">{mass(unitMass(entry))} each</span></span>
                <span class="n total">{mass(unitMass(entry) * block.count)}</span>
                {#if (entry.data.thruster && !stationary) || readonly}
                  <span class="n qty">× {num(block.count)}</span>
                {:else}
                  <Stepper label="Number of {entry.name}" value={block.count} onchange={(n) => setCount(block, n)} />
                {/if}
                {#if !readonly}<button type="button" class="plain x" onclick={() => removeAll(block, entry.name)} aria-label="Remove {entry.name}">✕</button>{/if}
              </div>
              {#if entry.data.thruster && !stationary}
                <div class="dirs">
                  {#each DIRECTIONS as d (d)}
                    <div class="dir"><span class="soft small">{d}</span>
                      <Stepper label="{entry.name} pushing {d}" value={block.dirs?.[d] ?? 0} disabled={readonly} onchange={(n) => setDir(block, d, n)} />
                    </div>
                  {/each}
                </div>
                {#if block.count > assigned(block)}
                  <p class="note warn small row spread">
                    <span>{num(block.count - assigned(block))} without a direction. They count for weight and parts, not for thrust.</span>
                    {#if !readonly}<button type="button" onclick={() => allUp(block)}>Set to up</button>{/if}
                  </p>
                {/if}
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {:else}
      <div class="empty"><p>No blocks yet. Pick blocks from the list, or import a blueprint.</p></div>
    {/each}
  </section>
</div>

<style>
  .cols { display: grid; gap: 16px; grid-template-columns: minmax(280px, 380px) minmax(0, 1fr); align-items: start; }
  .single { grid-template-columns: minmax(0, 1fr); }
  .found { max-height: 62vh; overflow-y: auto; margin: 0 -8px; }
  .item { display: flex; align-items: center; border-radius: 8px; padding-right: 4px; }
  .item:hover { background: var(--raised); }
  .pick { flex: 1; justify-content: flex-start; text-align: left; padding: 6px 8px; font-weight: 450; }
  .pick:focus-visible, .step:focus-visible { outline-offset: -2px; }
  .item .pick:hover { border-color: transparent; }
  .name { display: grid; line-height: 1.3; }
  .count { background: var(--tint); border-radius: 6px; padding: 1px 8px; }
  .step { font-size: 1.3rem; color: var(--accent); width: 36px; padding: 0; flex: none; }
  .step:hover:not(:disabled) { background: var(--tint); }
  .step:disabled { opacity: 0.3; }
  h3 { padding: 8px 0 4px; font-size: 0.9rem; }
  .line { border-top: 1px solid var(--line); padding: 8px 0; display: grid; gap: 8px; }
  .head { flex-wrap: nowrap; }
  .total { text-align: right; min-width: 76px; }
  .qty { min-width: 56px; text-align: right; }
  .x { padding: 0; width: 36px; color: var(--soft); }
  .dirs { display: grid; grid-template-columns: repeat(auto-fill, minmax(138px, 1fr)); gap: 8px; }
  .dir { display: grid; gap: 2px; justify-items: start; text-transform: capitalize; }
  @media (max-width: 860px) {
    .cols { grid-template-columns: minmax(0, 1fr); }
    .found { max-height: 44vh; }
  }
  @media (max-width: 560px) {
    .head { flex-wrap: wrap; }
    .head .name { flex-basis: calc(100% - 100px); }
    .total { flex: 1; text-align: left; padding-left: 46px; }
  }
</style>
