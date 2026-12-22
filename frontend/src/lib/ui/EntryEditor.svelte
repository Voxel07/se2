<script lang="ts">
  import { untrack } from 'svelte'
  import { api } from '../api.ts'
  import { THRUSTER_CLASSES } from '../calc.ts'
  import { app, attempt, notify, putEntry, saveFirst } from '../state.svelte.ts'
  import type { Entry, EntryData } from '../types.ts'
  import Dialog from './Dialog.svelte'
  import NumberField from './NumberField.svelte'

  let { entry, onclose }: { entry?: Entry; onclose: () => void } = $props()
  const original = untrack(() => entry)

  let kind = $state<Entry['kind']>(original?.kind ?? 'block')
  let name = $state(original?.name ?? '')
  let category = $state(original?.category ?? '')
  let d = $state<EntryData>(original ? $state.snapshot(original.data) as EntryData : { mass: 0 })
  let busy = $state(false)
  let note = $state('')
  /** Everyone else can only ask for a change. */
  const admin = !!app.me.admin

  const items = $derived(app.entries.filter((e) => e.kind === 'item'))
  const categories = $derived([...new Set(app.entries.filter((e) => e.kind === kind).map((e) => e.category))].sort())
  const resources = ['Electricity', 'Hydrogen', 'Oxygen', 'Water']
  const nameOf = (slug: string) => items.find((i) => i.slug === slug)?.name ?? slug.replaceAll('_', ' ')
  const unit = (r: string, stored = false) => (r === 'Electricity' ? (stored ? 'kWh' : 'kW') : stored ? 'L' : 'L/s')

  async function save(e: SubmitEvent) {
    e.preventDefault()
    // The first part has its own place on the server, apart from the other values.
    const { first, ...data } = $state.snapshot(d) as EntryData
    const { first: oldFirst, ...oldData } = original?.data ?? {}
    const firstChanged = JSON.stringify(first) !== JSON.stringify(oldFirst)
    data.components = data.components?.filter((c) => c.item).map((c) => ({ ...c, name: nameOf(c.item) }))
    for (const r of data.recipes ?? []) r.inputs = r.inputs.filter((i) => i.item).map((i) => ({ ...i, name: nameOf(i.item) }))
    data.recipes = data.recipes?.filter((r) => r.inputs.length)
    const body = { kind, name, category: category || 'Other', data }
    // Saving an untouched entry would cut it off from later wiki updates.
    const same = original && JSON.stringify([body.name, body.category, data]) === JSON.stringify([original.name, original.category, oldData])
    if (same && !firstChanged) return onclose()
    busy = true
    const ok = await attempt(async () => {
      if (!admin) return api.request({ ...body, slug: original?.slug ?? '', note, data: { ...data, first: first?.item ? first : undefined } })
      const entry = same ? original : await (original ? api.saveEntry(original.slug, body) : api.addEntry(body))
      const slug = entry.slug
      if (!same) putEntry(slug, entry)
      if (firstChanged) await saveFirst(slug, first?.item ? first : undefined)
      return true
    })
    if (ok) {
      notify(!admin ? 'Sent. An administrator decides about it.' : original ? 'Changes saved.' : 'Entry added.')
      onclose()
    }
    busy = false
  }
  async function reset() {
    if (!original) return
    const entry = await attempt(() => api.resetEntry(original.slug))
    if (entry === undefined) return
    putEntry(original.slug, entry)
    notify(original.origin === 'custom' ? 'Entry deleted.' : 'Back to the wiki data.')
    onclose()
  }
</script>

{#snippet itemSelect(value: string, set: (v: string) => void)}
  <select {value} onchange={(e) => set(e.currentTarget.value)} aria-label="Part">
    <option value="">Choose a part</option>
    {#if value && !items.some((i) => i.slug === value)}<option {value}>{nameOf(value)}</option>{/if}
    {#each items as i (i.slug)}<option value={i.slug}>{i.name}</option>{/each}
  </select>
{/snippet}

<Dialog title={admin ? (original ? `Edit ${original.name}` : 'Add an entry') : original ? `Suggest a change: ${original.name}` : 'Suggest an entry'} {onclose} wide>
  <form class="stack" onsubmit={save}>
    {#if !admin}<p class="note small">Change what is wrong or missing. Everyone uses the same data, so an administrator looks at it first.</p>{/if}
    {#if admin && original?.wikiChanged}<p class="note warn">The wiki changed this entry after it was edited here. Go back to the wiki data to see the new values.</p>{/if}
    <div class="grid">
      <label class="field"><span>Name</span><input bind:value={name} required maxlength="120" /></label>
      {#if !original}
        <label class="field"><span>Type</span><select bind:value={kind}><option value="block">Block</option><option value="item">Item or component</option></select></label>
      {/if}
      <label class="field"><span>Category</span><input bind:value={category} list="categories" maxlength="120" /></label>
      <datalist id="categories">{#each categories as c (c)}<option value={c}></option>{/each}</datalist>
      <NumberField label="Mass" unit="kg" value={d.mass} onchange={(n) => (d.mass = n)} />
      {#if kind === 'block'}
        <NumberField label="Size" unit="m" value={d.sizeM ?? 0} onchange={(n) => (d.sizeM = n)} />
        <NumberField label="PCU" value={d.pcu ?? 0} onchange={(n) => (d.pcu = n)} />
      {/if}
    </div>

    {#if kind === 'block'}
      <fieldset>
        <legend>Parts</legend>
        {#each d.components ?? [] as c, i (i)}
          <div class="parts">
            {@render itemSelect(c.item, (v) => (c.item = v))}
            <NumberField label="Needed" value={c.critical} onchange={(n) => (c.critical = n)} />
            <NumberField label="For full integrity" value={c.optional} onchange={(n) => (c.optional = n)} />
            <button type="button" class="plain" aria-label="Remove part" onclick={() => (d.components = d.components!.filter((_, x) => x !== i))}>✕</button>
          </div>
        {/each}
        <button type="button" onclick={() => (d.components = [...(d.components ?? []), { item: '', name: '', critical: 1, optional: 0 }])}>Add part</button>
      </fieldset>

      <fieldset>
        <legend>Goes in first</legend>
        <div class="parts">
          {@render itemSelect(d.first?.item ?? '', (v) => (d.first = v ? { item: v, count: d.first?.count ?? 1 } : undefined))}
          {#if d.first}{const first = $derived(d.first)}<NumberField label="How many" value={first.count} min={1} max={100000} step={1} onchange={(n) => (first.count = Math.round(n))} />{/if}
        </div>
        <p class="soft small">The part a block needs before you can add the others. Leave it empty if you do not know.</p>
      </fieldset>

      <fieldset>
        <legend>Inventory</legend>
        <div class="grid">
          <NumberField label="Holds up to" unit="kg" value={d.inventoryKg ?? 0} onchange={(n) => (d.inventoryKg = n)} />
          <label class="check"><input type="checkbox" checked={d.isCargo ?? false} onchange={(e) => (d.isCargo = e.currentTarget.checked)} />Counts as cargo</label>
        </div>
      </fieldset>

      <fieldset>
        <legend><label class="check"><input type="checkbox" checked={!!d.thruster} onchange={(e) => (d.thruster = e.currentTarget.checked ? { class: 'Atmospheric', thrustN: 0, effAtmo: 1, effSpace: 0, resource: 'Electricity', consumption: 0 } : undefined)} />Is a thruster</label></legend>
        {#if d.thruster}
          {const t = $derived(d.thruster)}
          <div class="grid">
            <label class="field"><span>Thruster type</span><select bind:value={t.class}>{#each THRUSTER_CLASSES as c (c)}<option>{c}</option>{/each}</select></label>
            <NumberField label="Thrust" unit="N" value={t.thrustN} onchange={(n) => (t.thrustN = n)} />
            <label class="field"><span>Runs on</span><select bind:value={t.resource}><option>Electricity</option><option>Hydrogen</option></select></label>
            <NumberField label="Use at full power" unit={unit(t.resource)} value={t.consumption} onchange={(n) => (t.consumption = n)} />
            <NumberField label="Thrust in space" unit="0 to 1" value={t.effSpace} max={1} onchange={(n) => (t.effSpace = n)} />
            <NumberField label="Thrust in atmosphere" unit="0 to 1" value={t.effAtmo} max={1} onchange={(n) => (t.effAtmo = n)} />
          </div>
        {/if}
      </fieldset>
    {/if}

    <fieldset>
      <legend><label class="check"><input type="checkbox" checked={!!d.storage} onchange={(e) => (d.storage = e.currentTarget.checked ? { resource: 'Electricity', capacity: 0 } : undefined)} />Stores energy or gas</label></legend>
      {#if d.storage}
        {const st = $derived(d.storage)}
        <div class="grid">
          <label class="field"><span>Stores</span><select bind:value={st.resource}>{#each resources as r (r)}<option>{r}</option>{/each}</select></label>
          <NumberField label="Capacity when full" unit={unit(st.resource, true)} value={st.capacity} onchange={(n) => (st.capacity = n)} />
          {#if kind === 'block'}
            <NumberField label="Power cell slots" step={1} max={1000} value={st.slots ?? 0} onchange={(n) => (st.slots = Math.round(n))} />
            <NumberField label="Weight per cell" unit="kg" value={st.slotMass ?? 0} onchange={(n) => (st.slotMass = n)} />
          {/if}
        </div>
      {/if}
    </fieldset>

    {#if kind === 'block'}
      <fieldset>
        <legend>Power and gas connections</legend>
        {#each d.flows ?? [] as f, i (i)}
          <div class="parts">
            <select bind:value={f.resource} aria-label="Resource">{#each resources as r (r)}<option>{r}</option>{/each}</select>
            <NumberField label="Takes up to" unit={unit(f.resource)} value={f.maxIn} onchange={(n) => (f.maxIn = n)} />
            <NumberField label="Gives up to" unit={unit(f.resource)} value={f.maxOut} onchange={(n) => (f.maxOut = n)} />
            <button type="button" class="plain" aria-label="Remove connection" onclick={() => (d.flows = d.flows!.filter((_, x) => x !== i))}>✕</button>
          </div>
        {/each}
        <button type="button" onclick={() => (d.flows = [...(d.flows ?? []), { resource: 'Electricity', maxIn: 0, maxOut: 0 }])}>Add connection</button>
      </fieldset>
    {:else}
      <fieldset>
        <legend>Recipes</legend>
        {#each d.recipes ?? [] as r, ri (ri)}
          <div class="stack recipe">
            <div class="parts">
              <label class="field"><span>Made in</span><input bind:value={r.location} maxlength="120" /></label>
              <NumberField label="Time" unit="s" value={r.seconds} onchange={(n) => (r.seconds = n)} />
              <span></span>
              <button type="button" class="plain" aria-label="Remove recipe" onclick={() => (d.recipes = d.recipes!.filter((_, x) => x !== ri))}>✕</button>
            </div>
            {#each r.inputs as c, i (i)}
              <div class="parts">
                {@render itemSelect(c.item, (v) => (c.item = v))}
                <NumberField label="Amount" value={c.amount} onchange={(n) => (c.amount = n)} />
                <span></span>
                <button type="button" class="plain" aria-label="Remove ingredient" onclick={() => (r.inputs = r.inputs.filter((_, x) => x !== i))}>✕</button>
              </div>
            {/each}
            <div><button type="button" onclick={() => r.inputs.push({ item: '', name: '', amount: 1 })}>Add ingredient</button></div>
          </div>
        {/each}
        <button type="button" onclick={() => (d.recipes = [...(d.recipes ?? []), { location: '', seconds: 0, inputs: [{ item: '', name: '', amount: 1 }] }])}>Add recipe</button>
      </fieldset>
    {/if}

    {#if !admin}<label class="field"><span>How do you know? (optional)</span><input bind:value={note} maxlength="500" placeholder="For example: seen in the game, version 2.1" /></label>{/if}
    <div class="row spread">
      <div class="row">
        <button type="submit" class="primary" disabled={busy}>{!admin ? 'Send request' : original ? 'Save changes' : 'Add entry'}</button>
        <button type="button" onclick={onclose}>Cancel</button>
      </div>
      <div class="row">
        {#if original?.sourceUrl}<a href={original.sourceUrl} target="_blank" rel="noreferrer">Wiki page</a>{/if}
        {#if admin && original && original.origin !== 'wiki'}<button type="button" class="danger" onclick={reset}>{original.origin === 'custom' ? 'Delete entry' : 'Back to wiki data'}</button>{/if}
      </div>
    </div>
  </form>
</Dialog>

<style>
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; align-items: end; }
  fieldset { border: 1px solid var(--line); border-radius: 10px; padding: 12px; margin: 0; display: grid; gap: 12px; justify-items: start; }
  fieldset > * { width: 100%; }
  fieldset > button { width: auto; }
  legend { font-family: var(--display); font-weight: 600; padding: 0 6px; width: auto; }
  .parts { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 40px; gap: 8px; align-items: end; }
  .recipe { border-bottom: 1px solid var(--line); padding-bottom: 12px; }
  .plain { padding: 0; }
</style>
