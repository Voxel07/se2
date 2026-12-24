<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { byProducer, firstParts, firstTotals, parts, rawMaterials, revert, type FirstPick, type Line } from '../calc.ts'
  import { mass, num, pct } from '../format.ts'
  import { app, attempt, catalog, closeToast, notify, saveFirst } from '../state.svelte.ts'
  import type { Entry, PlanData } from '../types.ts'
  import BuildNext from './BuildNext.svelte'
  import EntryEditor from './EntryEditor.svelte'
  import Icon from './Icon.svelte'
  import Stepper from './Stepper.svelte'

  let { data = $bindable(), picked = $bindable(), lines, readonly }: { data: PlanData; picked: Record<string, number>; lines: Line[]; readonly: boolean } = $props()
  /** Collecting everything, or taking parts out to build with them. */
  let building = $state(untrack(() => Object.values(picked).some((n) => n > 0)))
  let hideDone = $state(false)
  let suggesting = $state.raw<Entry>()

  const list = $derived(parts(lines, data.have, data.settings.optionalParts, catalog()))
  const need = $derived(list.reduce((n, p) => n + p.need, 0))
  const have = $derived(list.reduce((n, p) => n + p.have, 0))
  const done = $derived(list.filter((p) => p.missing === 0).length)
  const raw = $derived(rawMaterials(list, catalog()))
  const groups = $derived(byProducer(list, catalog()).filter((g) => !hideDone || g.parts.some((p) => p.missing > 0)))
  /** The wiki's name for making things by hand is the only place that is not a block. */
  const placeName = (place: string) => (place === 'Backpack Building' ? 'Backpack' : place)
  const placeEntry = (places: string[]) => places.map((p) => catalog().get(p.replaceAll(' ', '_'))).find(Boolean)

  const first = $derived(firstParts(lines, catalog()))
  const guesses = $derived(first.filter((f) => f.guessed).length)
  const firstTotal = $derived(firstTotals(first))
  const enter = (f: FirstPick, item: string, count: number) => attempt(() => saveFirst(f.entry.slug, { item, count: Math.max(1, count) }))

  const set = (slug: string, n: number) => (data.have = { ...data.have, [slug]: n })
  /** Changes the whole list. Undo leaves alone what was entered since. */
  function setAll(after: Record<string, number>, text: string) {
    const before = $state.snapshot(data.have)
    data.have = after
    alerts.push(notify(text, false, () => (data.have = revert($state.snapshot(data.have), before, after))))
  }
  const alerts: number[] = []
  onDestroy(() => alerts.forEach(closeToast))
</script>

{#if !list.length}
  <div class="panel empty"><p>Add blocks and the parts they need show up here.</p></div>
{:else}
  <div class="row views" role="group" aria-label="What to do">
    <button type="button" aria-pressed={!building} onclick={() => (building = false)}>Collect parts</button>
    <button type="button" aria-pressed={building} onclick={() => (building = true)}>Build blocks</button>
  </div>
  {#if building}<BuildNext bind:data bind:picked {lines} {readonly} />{:else}
  <div class="cols">
    <div class="stack">
    <section class="panel stack">
      <div class="row spread">
        <h2>Parts checklist</h2>
        <span class="soft">{done} of {list.length} complete</span>
      </div>
      <div class="bar" role="img" aria-label="{pct((have / need) * 100)} collected"><div style:width="{(have / need) * 100}%"></div></div>
      <div class="row spread">
        <div class="row">
          <label class="check"><input type="checkbox" bind:checked={data.settings.optionalParts} />Include parts for full integrity</label>
          <label class="check"><input type="checkbox" bind:checked={hideDone} />Hide complete</label>
        </div>
        {#if !readonly}
          <div class="row">
            <button type="button" onclick={() => setAll(Object.fromEntries(list.map((p) => [p.slug, p.need])), 'All parts are checked.')}>Check all</button>
            <button type="button" onclick={() => setAll({}, 'The checklist is empty.')}>Clear</button>
          </div>
        {/if}
      </div>
      {#each groups as g (g.places.join())}
        <div>
          <div class="row place">
            {#if g.places.length}<Icon entry={placeEntry(g.places)} size={30} />{/if}
            <h3 class="grow">{g.places.map(placeName).join(' or ') || 'No recipe known'}</h3>
            <span class="soft small">{g.parts.filter((p) => !p.missing).length} of {g.parts.length} complete</span>
          </div>
          <ul>
            {#each hideDone ? g.parts.filter((p) => p.missing > 0) : g.parts as p (p.slug)}
              <li class={['part', p.missing === 0 && 'done']}>
                <input
                  type="checkbox" checked={p.missing === 0} disabled={readonly} aria-label="I have all {p.name}"
                  onchange={(e) => set(p.slug, e.currentTarget.checked ? p.need : 0)}
                />
                <Icon entry={catalog().get(p.slug)} />
                <span class="grow name"><span>{p.name}</span><span class="soft small">{p.mass ? mass(p.mass) : 'weight unknown'}</span></span>
                <span class="have"><Stepper label="{p.name} I have" value={p.have} max={p.need} disabled={readonly} onchange={(n) => set(p.slug, n)} /></span>
                <span class="n need">of {num(p.need)}</span>
                <span class="n left {p.missing ? 'warn' : 'good'}">{p.missing ? `${num(p.missing)} left` : 'Done'}</span>
              </li>
            {/each}
          </ul>
        </div>
      {:else}
        <p class="empty">Everything is collected.</p>
      {/each}
    </section>

    {#if first.length}
      <section class="panel stack">
        <h2>What goes in first</h2>
        <p class="soft small">A block needs this part before you can add the others. Take these along to place everything: {firstTotal.map((t) => `${num(t.n)} × ${t.name}`).join(', ')}.</p>
        {#if guesses}<p class="note warn small">Neither the wiki nor the game's files say which part comes first. For {guesses} of {first.length} blocks the first part on the wiki's list is only a guess. {app.me.admin ? 'Correct or confirm it once you know it.' : 'If you know it, suggest it.'}</p>{/if}
        <ul>
          {#each first as f (f.entry.slug)}
            <li class="part first">
              <Icon entry={f.entry} />
              <span class="grow name"><span>{f.entry.name}</span><span class="small {f.guessed ? 'warn' : 'good'}">{f.guessed ? 'Guess' : 'Entered'}</span></span>
              {#if !app.me.admin}
                <span><b class="n">{num(f.count)} ×</b> {f.name}</span>
                <button type="button" class="ok" aria-label="Suggest what goes into {f.entry.name} first" onclick={() => (suggesting = f.entry)}>Suggest</button>
              {:else}
                <select value={f.item} aria-label="First part of {f.entry.name}" onchange={(e) => enter(f, e.currentTarget.value, f.count)}>
                  {#if !f.entry.data.components?.some((c) => c.item === f.item)}<option value={f.item}>{f.name}</option>{/if}
                  {#each f.entry.data.components ?? [] as c (c.item)}<option value={c.item}>{c.name}</option>{/each}
                </select>
                <Stepper label="How many go into {f.entry.name} first" value={f.count} onchange={(n) => enter(f, f.item, n)} />
                {#if f.guessed}<button type="button" class="ok" onclick={() => enter(f, f.item, f.count)}>Confirm</button>
                {:else}<button type="button" class="plain ok" onclick={() => attempt(() => saveFirst(f.entry.slug, undefined))}>Clear</button>{/if}
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    </div>

    <section class="panel stack">
      <h2>Still to mine and refine</h2>
      <p class="soft small">What the missing parts break down to, using the first recipe the wiki lists for each.</p>
      <ul>
        {#each raw as r (r.slug)}
          <li class="part">
            <Icon entry={catalog().get(r.slug)} size={30} />
            <span class="grow">{r.name}</span>
            <span class="n">{num(r.amount)}</span>
          </li>
        {:else}
          <li class="soft">Nothing left to mine.</li>
        {/each}
      </ul>
    </section>
  </div>
  {/if}
{/if}

{#if suggesting}<EntryEditor entry={suggesting} onclose={() => (suggesting = undefined)} />{/if}

<style>
  .views { margin-bottom: 14px; }
  .cols { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr) minmax(240px, 320px); align-items: start; }
  .bar { height: 12px; border-radius: 6px; background: var(--raised); overflow: hidden; }
  .bar div { height: 100%; background: var(--good); }
  .part { display: flex; align-items: center; gap: 10px; border-top: 1px solid var(--line); padding: 8px 0; }
  .place { padding: 8px 0; }
  .name { display: grid; line-height: 1.3; }
  .done .name span:first-child { text-decoration: line-through; color: var(--soft); }
  .need { width: 72px; }
  .left { width: 84px; text-align: right; }
  .first select { width: 200px; }
  .ok { width: 88px; padding: 6px; }
  @media (max-width: 900px) { .cols { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 560px) {
    .part { flex-wrap: wrap; }
    .part .name { flex-basis: calc(100% - 90px); }
    .have { margin-left: 30px; }
    .left { flex: 1; }
    .first select { flex: 1 1 100%; }
  }
</style>
