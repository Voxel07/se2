<script lang="ts">
  import { onDestroy } from 'svelte'
  import { api } from '../lib/api.ts'
  import { emptyPlan, normalizePlan, resolve, weight } from '../lib/calc.ts'
  import { deliver } from '../lib/deliver.ts'
  import { ago, mass, num } from '../lib/format.ts'
  import { findUuid, local, type LocalBuild } from '../lib/local.ts'
  import { attempt, catalog, copyText, go, leaving, notify } from '../lib/state.svelte.ts'
  import type { Plan, PlanBlock, PlanData, PlanSummary } from '../lib/types.ts'
  import DeleteBuilds from '../lib/ui/DeleteBuilds.svelte'
  import ImportDialog from '../lib/ui/ImportDialog.svelte'

  let plans = $state.raw<PlanSummary[]>()
  /** This browser's copies of the builds, by UUID. */
  let copies = $state.raw<Record<string, LocalBuild>>({})
  let opened = $state.raw<LocalBuild[]>([])
  /** Builds of this browser that the server does not list. */
  let lost = $state.raw<LocalBuild[]>([])
  let failed = $state(false)
  let session = $state.raw<{ days: number; expiresAt: string; buildDays: number }>()
  let importing = $state(false)
  let removing = $state<string>()
  let wanted = $state('')
  /** UUIDs of the builds that are ticked, to delete them together. */
  let ticked = $state.raw<string[]>([])
  let deleting = $state(false)
  const chosen = $derived(plans?.filter((p) => ticked.includes(p.id)) ?? [])

  async function load() {
    await leaving.save
    const p = await attempt(api.plans)
    const kept = local.list()
    failed = !p
    if (!p) return void (opened = kept.filter((b) => !b.mine))
    const ids = new Set(p.map((x) => x.id))
    copies = Object.fromEntries(kept.map((b) => [b.id, b]))
    opened = kept.filter((b) => !ids.has(b.id) && !b.mine)
    lost = kept.filter((b) => !ids.has(b.id) && b.mine)
    plans = p
    await refresh(p)
    // Changes to builds that signed-in people share.
    for (const b of opened) {
      if (!b.unsaved || !b.data) continue
      const saved = await deliver(b).catch(() => undefined)
      if (gone) return
      if (!saved) continue
      const copy = { ...saved, mine: false }
      local.put(copy)
      opened = opened.map((x) => (x.id === b.id ? copy : x))
    }
  }
  /** Sends changes the server did not get, and loads builds this browser has no
   *  current copy of, one at a time. Usually there are none. */
  async function refresh(list: PlanSummary[]) {
    for (const { id, updatedAt } of list) {
      const copy = copies[id]
      if (copy?.unsaved && copy.data) {
        const p = await deliver(copy).catch(() => undefined)
        if (gone) return
        if (p) {
          keep(p)
          plans = plans?.map((x) => (x.id === id ? p : x))
        }
        continue
      }
      if (copies[id]?.data && copies[id].updatedAt === updatedAt) continue
      const p = await api.plan(id).catch(() => undefined)
      if (gone) return
      if (!p) continue // Deleted in the meantime, or it will work next time.
      keep(p)
      if (!local.get(id)?.data) return // No room for more.
    }
  }
  function keep(p: Plan) {
    const copy = { ...p, mine: true }
    local.put(copy)
    copies = { ...copies, [p.id]: copy }
  }
  let gone = false
  onDestroy(() => (gone = true))
  load()
  api.session().then((s) => (session = s), () => {})

  async function create(name: string, blocks: PlanBlock[] = [], blueprint?: File) {
    const p = await attempt(() => api.createPlan(name, { ...emptyPlan(), blocks }))
    if (p && blueprint) await attempt(() => api.savePlanBlueprint(p.id, blueprint))
    if (p) go(`/plan/${p.id}`)
  }
  async function duplicate(p: PlanSummary) {
    const c = await attempt(async () => {
      // The server copies the ship, too.
      const c = await api.copyPlan(p.id)
      return api.savePlan(c.id, `${p.name.slice(0, 180)} copy`, c.data)
    })
    if (!c) return
    keep(c)
    plans = [c, ...(plans ?? [])]
    notify(`Copy created: ${c.name}`)
  }
  async function remove(p: PlanSummary) {
    if (removing !== p.id) return void (removing = p.id)
    if (await attempt(() => api.deletePlan(p.id))) {
      local.forget(p.id)
      plans = plans?.filter((x) => x.id !== p.id)
    }
    removing = undefined
  }
  async function removeChosen() {
    const ids = chosen.map((p) => p.id)
    const out = await attempt(() => api.deletePlans(ids))
    if (!out) return
    ids.forEach(local.forget)
    plans = plans?.filter((x) => !ids.includes(x.id))
    ticked = []
    notify(`${num(out.deleted)} ${out.deleted === 1 ? 'build' : 'builds'} deleted.`)
  }
  function forget(b: LocalBuild) {
    // The last copy there may be.
    if (b.mine && removing !== b.id) return void (removing = b.id)
    removing = undefined
    local.forget(b.id)
    opened = opened.filter((x) => x.id !== b.id)
    lost = lost.filter((x) => x.id !== b.id)
  }
  async function restore(b: LocalBuild) {
    const p = await attempt(() => api.createPlan(b.name, normalizePlan(b.data)))
    if (!p) return
    keep(p)
    plans = [p, ...(plans ?? [])]
    local.forget(b.id)
    lost = lost.filter((x) => x.id !== b.id)
    notify(`Restored: ${p.name}`)
  }
  function open(e: SubmitEvent) {
    e.preventDefault()
    const id = findUuid(wanted)
    if (id) go(`/plan/${id}`)
    else notify('There is no UUID in this text. It looks like 3f2b8c1e-5a7d-4e90-b1c2-8d6f0a9e7b34.', true)
  }
  function facts(data: PlanData | undefined) {
    if (!data) return ''
    const d = normalizePlan(data)
    const found = resolve(d, catalog())
    const w = weight([...found.lines, ...found.fuel], 100)
    const count = d.blocks.reduce((n, b) => n + b.count, 0)
    return `${num(count)} ${count === 1 ? 'block' : 'blocks'}, ${mass(w.empty)} empty, ${mass(w.full)} full`
  }
</script>

{#snippet about(id: string, name: string, data: PlanData | undefined)}
  <div class="grow about">
    <a href="/plan/{id}"><b>{name}</b><span class="soft small">{facts(data)}</span></a>
    <button type="button" class="plain id small soft" title="Copy the UUID" onclick={() => copyText(id, 'UUID copied.')}>{id}</button>
  </div>
{/snippet}

<div class="stack">
  <div class="row spread">
    <h1>Your builds</h1>
    <div class="row">
      <button type="button" onclick={() => (importing = true)}>Import blueprint</button>
      <button type="button" class="primary" onclick={() => create('New build')}>New build</button>
    </div>
  </div>

  {#if failed}
    <div class="panel empty"><p>Your builds could not be loaded.</p><button type="button" onclick={load}>Try again</button></div>
  {:else if !plans}
    <p class="soft" role="status">Loading…</p>
  {:else if !plans.length}
    <div class="panel empty">
      <p>Nothing planned yet. Start a new build, or import a blueprint to see what it takes to make it.</p>
      <button type="button" class="primary" onclick={() => create('New build')}>New build</button>
    </div>
  {:else}
    {#if plans.length > 1}
      <div class="row several">
        <label class="check"><input type="checkbox" checked={chosen.length === plans.length} indeterminate={chosen.length > 0 && chosen.length < plans.length}
          onchange={(e) => (ticked = e.currentTarget.checked ? plans!.map((p) => p.id) : [])} />Select all</label>
        {#if chosen.length}<button type="button" class="danger" onclick={() => (deleting = true)}>Delete {num(chosen.length)} selected</button>{/if}
      </div>
    {/if}
    <ul class="panel list">
      {#each plans as p (p.id)}
        <li class="row">
          {#if plans.length > 1}<input type="checkbox" checked={ticked.includes(p.id)} aria-label="Select {p.name}" onchange={() => (ticked = ticked.includes(p.id) ? ticked.filter((x) => x !== p.id) : [...ticked, p.id])} />{/if}
          {@render about(p.id, p.name, copies[p.id]?.data)}
          <span class="soft small when">changed {ago(p.updatedAt)}</span>
          {#if p.blueprint}<a class="button" href="/view/{p.id}">3D view</a>{/if}
          <button type="button" onclick={() => duplicate(p)}>Duplicate</button>
          <button type="button" class="danger" onclick={() => remove(p)} onblur={() => (removing = undefined)}>{removing === p.id ? 'Really delete?' : 'Delete'}</button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if lost.length}
    <h2>Only in this browser</h2>
    <p class="soft small">You made these here, but the server does not have them as yours. They were deleted, or this browser lost its cookie. Restore puts them back among your builds, without the ship of the 3D view.</p>
    <ul class="panel list">
      {#each lost as b (b.id)}
        <li class="row">
          {@render about(b.id, b.name, b.data)}
          <span class="soft small when">changed {ago(b.updatedAt)}</span>
          {#if b.data}<button type="button" onclick={() => restore(b)}>Restore</button>{/if}
          <button type="button" class="danger" onclick={() => forget(b)} onblur={() => (removing = undefined)}>{removing === b.id ? 'Really delete?' : 'Delete'}</button>
        </li>
      {/each}
    </ul>
  {/if}

  <h2>Opened from others</h2>
  <form class="row" onsubmit={open}>
    <input class="grow" bind:value={wanted} placeholder="Paste a UUID or link" aria-label="UUID or link of a build" />
    <button type="submit" disabled={!wanted.trim()}>Open build</button>
  </form>
  {#if opened.length}
    <ul class="panel list">
      {#each opened as b (b.id)}
        <li class="row">
          {@render about(b.id, b.name, b.data)}
          <span class="soft small when">changed {ago(b.updatedAt)}</span>
          <button type="button" onclick={() => forget(b)}>Remove from list</button>
        </li>
      {/each}
    </ul>
  {/if}

  <section class="note small stack hint" aria-label="How builds are kept">
    <p><b>No account needed.</b> A cookie in this browser marks builds as yours.
      {#if session}It lasts one year and is renewed on every visit. If you do not come back, it runs out on {new Date(session.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.{/if}</p>
    <p>Each build is on the server under its UUID, with a copy in this browser's local storage. Without the cookie you can still open a build with its UUID and save a copy, but no longer change the original. Private windows forget both when they close.{#if session?.buildDays}{' '}If the server runs out of room, builds that nobody opened for {num(session.buildDays)} days are deleted.{/if}</p>
  </section>
</div>

{#if deleting}<DeleteBuilds names={chosen.map((p) => p.name)} onconfirm={removeChosen} onclose={() => (deleting = false)} />{/if}
{#if importing}<ImportDialog action="Create build" onclose={() => (importing = false)} onimport={create} />{/if}

<style>
  .list { padding: 4px 18px; }
  /* The box is above those of the builds. */
  .several { padding-left: 19px; min-height: 40px; }
  li + li { border-top: 1px solid var(--line); }
  li { padding: 10px 0; }
  .about { flex-basis: 320px; display: grid; justify-items: start; }
  .about a { display: grid; color: var(--ink); text-decoration: none; padding: 4px 0; }
  .about a:hover b { color: var(--accent); }
  .id { padding: 0; min-height: 26px; font-weight: 400; overflow-wrap: anywhere; text-align: left; }
  .id:hover { color: var(--accent); }
  .hint { gap: 6px; }
  .hint p { max-width: 90ch; }
  form { max-width: 640px; }
  @media (max-width: 560px) { .when { flex-basis: 100%; } }
</style>
