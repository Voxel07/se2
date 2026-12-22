<script lang="ts">
  import { onDestroy } from 'svelte'
  import { api } from '../lib/api.ts'
  import { ago, amount, force, mass, num } from '../lib/format.ts'
  import { app, attempt, loadCatalog, notify } from '../lib/state.svelte.ts'
  import type { ChangeRequest, Entry, SyncStatus } from '../lib/types.ts'
  import EntryEditor from '../lib/ui/EntryEditor.svelte'
  import Icon from '../lib/ui/Icon.svelte'

  let query = $state('')
  let kind = $state<'' | 'block' | 'item'>('')
  let category = $state('')
  let origin = $state('')
  let limit = $state(100)
  let editing = $state.raw<{ entry?: Entry }>()
  let sync = $state.raw<SyncStatus>()
  let requests = $state.raw<ChangeRequest[]>([])
  const STATES = { open: 'Waiting for an administrator', accepted: 'Accepted', declined: 'Declined' }

  async function loadRequests() {
    if (!app.me.admin) requests = (await attempt(api.requests)) ?? requests
  }
  loadRequests()

  const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean))
  const byKind = $derived(app.entries.filter((e) => !kind || e.kind === kind))
  const categories = $derived([...new Set(byKind.map((e) => e.category))].sort())
  const list = $derived(
    byKind
      .filter((e) => (!category || e.category === category) && (!origin || (origin === 'mine' ? e.origin !== 'wiki' : origin === 'first' ? e.kind === 'block' && !e.data.first : e.wikiChanged)))
      .filter((e) => words.every((w) => `${e.name} ${e.category}`.toLowerCase().includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })),
  )
  const mine = $derived(app.entries.filter((e) => e.origin !== 'wiki').length)
  const stale = $derived(app.entries.filter((e) => e.wikiChanged).length)
  $effect(() => {
    void [query, kind, category, origin]
    limit = 100
  })

  let timer: ReturnType<typeof setTimeout>
  async function poll(wasRunning: boolean) {
    const s = await attempt(api.syncStatus)
    if (!s) return
    sync = s
    if (s.running) timer = setTimeout(() => poll(true), 1000)
    else if (wasRunning) {
      await attempt(loadCatalog)
      if (s.error) notify(`Update stopped: ${s.error}`, true)
      else notify(s.added + s.updated + s.removed ? `Data updated: ${s.added} new, ${s.updated} changed, ${s.removed} removed.` : 'The data was already up to date.')
    }
  }
  poll(false)
  onDestroy(() => clearTimeout(timer))

  async function start(full: boolean) {
    clearTimeout(timer)
    const s = await attempt(() => api.startSync(full))
    if (!s) return
    sync = s
    poll(true)
  }

  /** The most useful facts about an entry, in a few words. */
  function facts(e: Entry): string {
    const d = e.data
    const out: string[] = []
    if (d.thruster) out.push(`${force(d.thruster.thrustN)} thrust`)
    if (d.storage?.capacity) out.push(`stores ${amount(d.storage.resource, d.storage.capacity)}${d.storage.resource === 'Electricity' ? '' : ` ${d.storage.resource.toLowerCase()}`}`)
    if (d.isCargo && d.inventoryKg) out.push(`holds ${mass(d.inventoryKg)}`)
    const made = d.flows?.find((f) => f.resource === 'Electricity' && f.maxOut > 0 && !d.storage)
    if (made) out.push(`makes ${num(made.maxOut)} kW`)
    if (d.components?.length) out.push(`${d.components.length} ${d.components.length === 1 ? 'kind' : 'kinds'} of part`)
    if (d.first) out.push(`first ${num(d.first.count)} × ${app.entries.find((x) => x.slug === d.first!.item)?.name ?? d.first.item}`)
    if (d.recipes?.length) out.push(`from ${d.recipes[0].inputs.map((i) => `${num(i.amount)} ${i.name}`).join(', ')}`)
    return out.join(', ')
  }
</script>

<div class="stack">
  <div class="row spread">
    <h1>Block and part data</h1>
    <button type="button" class="primary" onclick={() => (editing = {})}>{app.me.admin ? 'Add entry' : 'Suggest an entry'}</button>
  </div>

  <section class="panel row spread" aria-label="Wiki update">
    <div class="grow stack status">
      {#if sync?.running}
        <p role="status">{sync.phase}{sync.total ? `: ${sync.done} of ${sync.total}` : '…'}</p>
        <div class="bar"><div style:width="{sync.total ? (sync.done / sync.total) * 100 : 0}%"></div></div>
      {:else if sync?.finishedAt}
        <p>{sync.error ? 'The last update did not finish' : 'Checked with the wiki'} {ago(sync.finishedAt)}. {app.entries.length} entries, {mine} of them edited or added by hand.</p>
        {#if sync.error}<p class="bad small">{sync.error}</p>{/if}
        {#if sync.failed}<p class="warn small">{sync.failed} pages could not be read. The next update tries them again.</p>{/if}
      {:else}<p>The wiki has not been read yet.</p>{/if}
      <p class="soft small">{app.me.admin ? 'An update reads only pages that changed. Your edits are kept, and everyone sees them.' : 'Everyone uses the same data. Is something wrong or missing? Suggest a change, and an administrator looks at it.'}</p>
    </div>
    {#if app.me.admin}
      <div class="row">
        <button type="button" disabled={sync?.running} onclick={() => start(false)}>Update from wiki</button>
        <button type="button" class="plain" disabled={sync?.running} onclick={() => start(true)} title="Reads every page again. Takes about four minutes.">Read everything again</button>
      </div>
    {/if}
  </section>

  {#if requests.length}
    <details class="panel">
      <summary>Your suggestions ({requests.length})</summary>
      <ul>
        {#each requests as q (q.id)}
          <li class="row"><span class="grow">{q.name}</span><span class="soft small">{ago(q.createdAt)}</span><span class={['small', q.state === 'accepted' ? 'good' : q.state === 'declined' ? 'bad' : 'warn']}>{STATES[q.state]}</span></li>
        {/each}
      </ul>
    </details>
  {/if}

  <section class="filters">
    <input type="search" placeholder="Search name or category" bind:value={query} aria-label="Search" />
    <select bind:value={kind} onchange={() => (category = '')} aria-label="Type"><option value="">Blocks and items</option><option value="block">Blocks</option><option value="item">Items</option></select>
    <select bind:value={category} aria-label="Category"><option value="">All categories</option>{#each categories as c (c)}<option>{c}</option>{/each}</select>
    <select bind:value={origin} aria-label="Source"><option value="">All sources</option><option value="mine">Edited or added by hand ({mine})</option><option value="first">First part not entered</option><option value="stale">Edited, wiki changed since ({stale})</option></select>
  </section>

  <section class="panel">
    <div class="scroll">
      <table>
        <thead><tr><th>Name</th><th class="cat">Category</th><th class="r">Mass</th><th class="facts">Details</th><th></th></tr></thead>
        <tbody>
          {#each list.slice(0, limit) as e (e.slug)}
            <tr>
              <td><div class="name"><Icon entry={e} size={32} /><span>{e.name}{#if e.origin !== 'wiki'}<span class={['small tag', e.wikiChanged && 'warn']}>{e.origin === 'custom' ? 'Added by hand' : e.wikiChanged ? 'Edited, wiki changed since' : 'Edited'}</span>{/if}</span></div></td>
              <td class="cat soft">{e.category}</td>
              <td class="r n">{e.data.mass ? mass(e.data.mass) : '–'}</td>
              <td class="facts soft small">{facts(e)}</td>
              <td class="r"><button type="button" onclick={() => (editing = { entry: e })} aria-label="{app.me.admin ? 'Edit' : 'Suggest a change to'} {e.name}">{app.me.admin ? 'Edit' : 'Suggest'}</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if !list.length}<p class="empty">Nothing matches.</p>{/if}
    {#if list.length > limit}<button type="button" class="more" onclick={() => (limit += 200)}>Show more ({list.length - limit} left)</button>{/if}
  </section>
</div>

{#if editing}<EntryEditor entry={editing.entry} onclose={() => { editing = undefined; void loadRequests() }} />{/if}

<style>
  li { padding: 8px 0; border-top: 1px solid var(--line); }
  summary + ul { margin-top: 10px; }
  .status { gap: 6px; flex-basis: 320px; }
  .bar { height: 10px; background: var(--raised); border-radius: 5px; overflow: hidden; }
  .bar div { height: 100%; background: var(--accent); }
  .filters { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr; gap: 10px; }
  .name { display: flex; gap: 10px; align-items: center; }
  .tag { display: block; color: var(--accent); }
  .tag.warn { color: var(--warn); }
  .more { margin-top: 14px; }
  @media (max-width: 800px) {
    .filters { grid-template-columns: 1fr 1fr; }
    .facts, .cat { display: none; }
    th, td { padding: 8px 6px; }
    td button { padding: 4px 8px; font-size: 0.875rem; }
  }
</style>
