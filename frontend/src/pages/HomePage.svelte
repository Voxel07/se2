<script lang="ts">
  import { onDestroy } from 'svelte'
  import { api } from '../lib/api.ts'
  import { emptyPlan, normalizePlan, resolve, weight } from '../lib/calc.ts'
  import { ago, mass, num } from '../lib/format.ts'
  import { findUuid, local, type LocalBuild } from '../lib/local.ts'
  import { attempt, catalog, copyText, go, leaving, notify } from '../lib/state.svelte.ts'
  import type { Plan, PlanBlock, PlanData, PlanSummary } from '../lib/types.ts'
  import ImportDialog from '../lib/ui/ImportDialog.svelte'

  let plans = $state.raw<PlanSummary[]>()
  /** This browser's copies of the builds, by UUID. */
  let copies = $state.raw<Record<string, LocalBuild>>({})
  let opened = $state.raw<LocalBuild[]>([])
  let session = $state.raw<{ days: number; expiresAt: string; buildDays: number }>()
  let importing = $state(false)
  let removing = $state<string>()
  let wanted = $state('')

  async function load() {
    await leaving.save
    const p = (await attempt(api.plans)) ?? []
    const kept = local.list()
    const ids = new Set(p.map((x) => x.id))
    copies = Object.fromEntries(kept.map((b) => [b.id, b]))
    opened = kept.filter((b) => !ids.has(b.id))
    plans = p
    await refresh(p)
  }
  /** Sends changes the server did not get, and loads builds this browser has no
   *  current copy of, one at a time. Usually there are none. */
  async function refresh(list: PlanSummary[]) {
    for (const { id, updatedAt } of list) {
      const copy = copies[id]
      if (copy?.unsaved && copy.data) {
        const p = await api.savePlan(id, copy.name, copy.data).catch(() => undefined)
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

  async function create(name: string, blocks: PlanBlock[] = []) {
    const p = await attempt(() => api.createPlan(name, { ...emptyPlan(), blocks }))
    if (p) go(`/plan/${p.id}`)
  }
  async function duplicate(p: PlanSummary) {
    const c = await attempt(async () => api.createPlan(`${p.name.slice(0, 180)} copy`, (await api.plan(p.id)).data))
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
  function forget(b: LocalBuild) {
    local.forget(b.id)
    opened = opened.filter((x) => x.id !== b.id)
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
    return `${num(d.blocks.reduce((n, b) => n + b.count, 0))} blocks, ${mass(w.empty)} empty, ${mass(w.full)} full`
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

  {#if !plans}
    <p class="soft" role="status">Loading…</p>
  {:else if !plans.length}
    <div class="panel empty">
      <p>Nothing planned yet. Start a new build, or import a blueprint to see what it takes to make it.</p>
      <button type="button" class="primary" onclick={() => create('New build')}>New build</button>
    </div>
  {:else}
    <ul class="panel list">
      {#each plans as p (p.id)}
        <li class="row">
          {@render about(p.id, p.name, copies[p.id]?.data)}
          <span class="soft small when">changed {ago(p.updatedAt)}</span>
          <button type="button" onclick={() => duplicate(p)}>Duplicate</button>
          <button type="button" class="danger" onclick={() => remove(p)} onblur={() => (removing = undefined)}>{removing === p.id ? 'Really delete?' : 'Delete'}</button>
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

{#if importing}<ImportDialog action="Create build" onclose={() => (importing = false)} onimport={create} />{/if}

<style>
  .list { padding: 4px 18px; }
  li + li { border-top: 1px solid var(--line); }
  li { padding: 10px 0; }
  .about { flex-basis: 320px; display: grid; justify-items: start; }
  a { display: grid; color: var(--ink); text-decoration: none; padding: 4px 0; }
  a:hover b { color: var(--accent); }
  .id { padding: 0; min-height: 26px; font-weight: 400; overflow-wrap: anywhere; text-align: left; }
  .id:hover { color: var(--accent); }
  .hint { gap: 6px; }
  .hint p { max-width: 90ch; }
  form { max-width: 640px; }
  @media (max-width: 560px) { .when { flex-basis: 100%; } }
</style>
