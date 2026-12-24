<script lang="ts">
  import { onDestroy } from 'svelte'
  import { build, firstParts, firstTotals, partsToTake, revert, unbuilt, type Line } from '../calc.ts'
  import { mass, num, pct } from '../format.ts'
  import { catalog, closeToast, notify } from '../state.svelte.ts'
  import type { PlanData } from '../types.ts'
  import Icon from './Icon.svelte'
  import Stepper from './Stepper.svelte'

  let { data = $bindable(), picked = $bindable(), lines, readonly }: {
    data: PlanData
    /** How many of which block to build next, by slug. */
    picked: Record<string, number>
    lines: Line[]
    readonly: boolean
  } = $props()
  let hideBuilt = $state(false)

  const sorted = $derived(lines.toSorted((a, b) => a.entry.category.localeCompare(b.entry.category) || a.entry.name.localeCompare(b.entry.name, 'en', { numeric: true })))
  const left = (l: Line) => unbuilt(l, data.built)
  const done = (l: Line) => l.block.count - left(l)
  const total = $derived(lines.reduce((n, l) => n + l.block.count, 0))
  const built = $derived(lines.reduce((n, l) => n + done(l), 0))
  const standing = $derived(sorted.filter((l) => done(l) > 0))
  const shown = $derived(hideBuilt ? sorted.filter((l) => left(l) > 0) : sorted)

  const next = $derived(partsToTake(lines, data, picked, data.settings.optionalParts, catalog()))
  const count = $derived(next.lines.reduce((n, l) => n + l.block.count, 0))
  const weight = $derived(next.parts.reduce((n, p) => n + p.mass, 0))
  const missing = $derived(next.parts.filter((p) => p.missing > 0).length)
  const firsts = $derived(firstParts(next.lines, catalog()))
  const first = $derived(firstTotals(firsts))

  const pick = (l: Line, n: number) => (picked = { ...picked, [l.entry.slug]: n })
  function markBuilt() {
    const text = `${num(count)} ${count === 1 ? 'block is' : 'blocks are'} marked as built.`
    const before = $state.snapshot({ have: data.have, built: data.built })
    const after = build(lines, before, picked, data.settings.optionalParts, catalog())
    data.have = after.have
    data.built = after.built
    picked = {}
    alerts.push(notify(text, false, () => {
      data.have = revert($state.snapshot(data.have), before.have, after.have)
      data.built = revert($state.snapshot(data.built), before.built, after.built)
    }))
  }
  const alerts: number[] = []
  onDestroy(() => alerts.forEach(closeToast))
</script>

<div class="cols">
  <section class="panel stack">
    <div class="row spread"><h2>What do you want to build next?</h2><span class="soft">{num(built)} of {num(total)} blocks built</span></div>
    <div class="bar" role="img" aria-label="{pct((built / total) * 100)} built"><div style:width="{(built / total) * 100}%"></div></div>
    <div class="row spread">
      <label class="check"><input type="checkbox" bind:checked={hideBuilt} />Hide built</label>
      <div class="row">
        <button type="button" onclick={() => (picked = Object.fromEntries(lines.map((l) => [l.entry.slug, left(l)])))}>Pick all</button>
        <button type="button" disabled={!count} onclick={() => (picked = {})}>Pick none</button>
      </div>
    </div>
    <ul>
      {#each shown as l (l.entry.slug)}
        {const n = $derived(Math.min(picked[l.entry.slug] ?? 0, left(l)))}
        <li class={['part', !left(l) && 'done']}>
          <input type="checkbox" checked={n > 0} disabled={!left(l)} aria-label="Build all {l.entry.name}" onchange={(e) => pick(l, e.currentTarget.checked ? left(l) : 0)} />
          <Icon entry={l.entry} />
          <span class="grow name"><span>{l.entry.name}</span><span class="soft small">{done(l) ? `${num(done(l))} of ${num(l.block.count)} built` : 'Not built yet'}</span></span>
          {#if left(l)}
            <span class="pick"><Stepper label="{l.entry.name} to build next" value={n} max={left(l)} onchange={(v) => pick(l, v)} /></span>
            <span class="n of">of {num(left(l))}</span>
          {:else}<span class="n good">Built</span>{/if}
        </li>
      {:else}
        <li class="empty">Everything is built.</li>
      {/each}
    </ul>
    {#if standing.length && !readonly}
      <details>
        <summary>Correct what is built</summary>
        <ul>
          {#each standing as l (l.entry.slug)}
            <li class="part">
              <Icon entry={l.entry} />
              <span class="grow">{l.entry.name}</span>
              <Stepper label="{l.entry.name} built" value={done(l)} max={l.block.count} onchange={(n) => (data.built = { ...data.built, [l.entry.slug]: n })} />
              <span class="n of">of {num(l.block.count)}</span>
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  </section>

  <section class="panel stack take" aria-label="Parts to take along">
    <h2>Take these along</h2>
    {#if !count}
      <p class="soft">Pick blocks, and the parts for them show up here.</p>
    {:else}
      <p class="soft small">For {num(count)} {count === 1 ? 'block' : 'blocks'}{weight ? `, ${mass(weight)} in all` : ''}.</p>
      {#if first.length}<p class="note small"><b>To place them:</b> {first.map((t) => `${num(t.n)} × ${t.name}`).join(', ')}. The rest goes in when you weld.{#if firsts.some((f) => f.guessed)}{' '}Which part comes first is partly a guess.{/if}</p>{/if}
      <ul>
        {#each next.parts as p (p.slug)}
          <li class="part">
            <Icon entry={catalog().get(p.slug)} />
            <span class="grow name"><span>{p.name}</span><span class="small {p.missing ? 'warn' : 'good'}">{p.missing ? `${num(p.missing)} not collected yet` : 'Collected'}</span></span>
            <span class="n">{num(p.need)}</span>
          </li>
        {:else}
          <li class="soft">The wiki lists no parts for {count === 1 ? 'this block' : 'these blocks'}.</li>
        {/each}
      </ul>
      <label class="check small"><input type="checkbox" bind:checked={data.settings.optionalParts} />Include parts for full integrity</label>
      {#if !readonly}
        <button type="button" class="primary" onclick={markBuilt}>Mark as built</button>
        {#if missing}<p class="soft small">This also checks off their parts under <i>Collect parts</i>.</p>{/if}
      {/if}
    {/if}
  </section>
</div>

<style>
  .cols { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr) minmax(280px, 380px); align-items: start; }
  .bar { height: 12px; border-radius: 6px; background: var(--raised); overflow: hidden; }
  .bar div { height: 100%; background: var(--good); }
  .part { display: flex; align-items: center; gap: 10px; border-top: 1px solid var(--line); padding: 8px 0; }
  .name { display: grid; line-height: 1.3; }
  .done .name span:first-child { text-decoration: line-through; color: var(--soft); }
  .of { width: 72px; }
  summary { cursor: pointer; padding: 6px 0; }
  @media (max-width: 900px) { .cols { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 560px) {
    .part:has(.pick) { flex-wrap: wrap; }
    .part:has(.pick) .name { flex-basis: calc(100% - 90px); }
    .pick { margin-left: 30px; }
  }
</style>
