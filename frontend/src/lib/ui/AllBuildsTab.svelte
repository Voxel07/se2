<script lang="ts">
  import { untrack } from 'svelte'
  import { ago, bytes, num } from '../format.ts'
  import { notify } from '../state.svelte.ts'
  import type { AdminPlan } from '../types.ts'
  import DeleteBuilds from './DeleteBuilds.svelte'

  type Query = { search: string; sort: string; desc: boolean; page: number }
  type Result = { plans: AdminPlan[]; total: number; pageSize: number }
  let { load, remove }: {
    load: (q: Query) => Promise<Result | undefined>
    remove: (ids: string[]) => Promise<{ deleted: number } | undefined>
  } = $props()

  const COLUMNS = [
    { key: 'name', label: 'Name' },
    { key: 'browser', label: 'Browser' },
    { key: 'kinds', label: 'Kinds of block', right: true },
    { key: 'bytes', label: 'Size', right: true },
    { key: 'created', label: 'Created' },
    { key: 'updated', label: 'Changed' },
    { key: 'opened', label: 'Opened' },
  ]
  let search = $state('')
  let sort = $state('updated')
  let desc = $state(true)
  let page = $state(0)
  let result = $state.raw<Result>()
  const pages = $derived(result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1)

  /** Names by UUID. They stay ticked on other pages and in other searches. */
  let ticked = $state.raw<ReadonlyMap<string, string>>(new Map())
  let deleting = $state(false)
  let version = $state(0)
  const here = $derived(result?.plans.filter((p) => ticked.has(p.id)).length ?? 0)
  function tick(list: AdminPlan[], on: boolean) {
    const next = new Map(ticked)
    for (const p of list) on ? next.set(p.id, p.name) : next.delete(p.id)
    ticked = next
  }
  async function removeTicked() {
    const out = await remove([...ticked.keys()])
    if (!out) return
    notify(`${num(out.deleted)} ${out.deleted === 1 ? 'build' : 'builds'} deleted.`)
    ticked = new Map()
    version++
  }

  let asked = 0
  $effect(() => {
    void version
    const q = { search: search.trim(), sort, desc, page }
    // Waits for a pause in typing.
    const timer = setTimeout(async () => {
      const mine = ++asked
      const r = await load(q)
      if (!r || mine !== asked) return
      result = r
      // The last page may be gone after deleting.
      if (page && !r.plans.length) page = Math.max(0, Math.ceil(r.total / r.pageSize) - 1)
    }, untrack(() => result) ? 200 : 0)
    return () => clearTimeout(timer)
  })
  function order(key: string) {
    if (sort === key) desc = !desc
    else {
      sort = key
      desc = key !== 'name' && key !== 'browser'
    }
    page = 0
  }
</script>

<section class="card">
  <header>
    <div class="grow">
      <h1>All builds</h1>
      <p class="soft small">{result ? `${num(result.total)} ${search.trim() ? 'found' : 'on the server'}` : 'Loading…'}. Builds with the same browser code were made in the same browser.</p>
    </div>
    <input type="search" bind:value={search} oninput={() => (page = 0)} placeholder="Name, UUID or browser" aria-label="Search all builds" />
  </header>
  {#if ticked.size}
    <div class="row chosen">
      <span class="small">{num(ticked.size)} selected{here < ticked.size ? `, ${num(ticked.size - here)} of them not on this page` : ''}</span>
      <button type="button" class="danger" disabled={ticked.size > 1000} onclick={() => (deleting = true)}>Delete</button>
      <button type="button" class="plain" onclick={() => (ticked = new Map())}>Select none</button>
      {#if ticked.size > 1000}<span class="small warn">At most 1,000 at once.</span>{/if}
    </div>
  {/if}
  <div class="scroll">
    <table>
      <thead>
        <tr>
          <th class="tick"><input type="checkbox" aria-label="Select all on this page" checked={here > 0 && here === result?.plans.length} indeterminate={here > 0 && here < (result?.plans.length ?? 0)}
            onchange={(e) => tick(result?.plans ?? [], e.currentTarget.checked)} /></th>
          {#each COLUMNS as c (c.key)}
            <th class={{ r: c.right }} aria-sort={sort !== c.key ? undefined : desc ? 'descending' : 'ascending'}>
              <button type="button" class="plain" onclick={() => order(c.key)}>{c.label}<span aria-hidden="true">{sort !== c.key ? '↕' : desc ? '↓' : '↑'}</span></button>
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each result?.plans ?? [] as p (p.id)}
          <tr>
            <td class="tick"><input type="checkbox" aria-label="Select {p.name}" checked={ticked.has(p.id)} onchange={(e) => tick([p], e.currentTarget.checked)} /></td>
            <td class="name"><a href="/plan/{p.id}">{p.name}</a><span class="soft small">{p.id}</span></td>
            <td><button type="button" class="plain code" title="Show only this browser's builds" onclick={() => { search = p.browser; page = 0 }}>{p.browser}</button></td>
            <td class="r">{num(p.kinds)}</td>
            <td class="r">{bytes(p.bytes)}</td>
            <td class="when" title={new Date(p.createdAt).toLocaleString('en-GB')}>{ago(p.createdAt)}</td>
            <td class="when" title={new Date(p.updatedAt).toLocaleString('en-GB')}>{ago(p.updatedAt)}</td>
            <td class="when" title="Noted at most once a day: {new Date(p.openedAt).toLocaleString('en-GB')}">{ago(p.openedAt)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if result && !result.plans.length}<p class="empty">{search.trim() ? 'Nothing matches.' : 'Nobody has made a build yet.'}</p>{/if}
  {#if pages > 1}
    <footer class="row">
      <button type="button" disabled={!page} onclick={() => page--}>Previous</button>
      <span class="small soft">Page {page + 1} of {pages}</span>
      <button type="button" disabled={page + 1 >= pages} onclick={() => page++}>Next</button>
    </footer>
  {/if}
</section>
{#if deleting}<DeleteBuilds names={[...ticked.values()]} onconfirm={removeTicked} onclose={() => (deleting = false)} />{/if}

<style>
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 18px 20px; }
  header > div { flex-basis: 320px; }
  header input { max-width: 280px; }
  h1 { font-size: 1.6rem; margin-bottom: 6px; }
  th { padding: 4px 0; }
  .tick { width: 44px; padding-right: 0; vertical-align: middle; }
  .tick input { display: block; }
  .chosen { padding: 0 20px 14px; }
  th button { color: var(--soft); font-size: 0.875rem; min-height: 36px; padding: 4px 10px; gap: 6px; white-space: nowrap; }
  th[aria-sort] button { color: var(--ink); }
  td.r { font-variant-numeric: tabular-nums; }
  .name { min-width: 260px; }
  .name a { display: block; color: var(--ink); font-weight: 550; text-decoration: none; overflow-wrap: anywhere; }
  .name a:hover { text-decoration: underline; }
  .code { font-family: ui-monospace, Consolas, monospace; font-size: 0.875rem; font-weight: 400; min-height: 30px; padding: 0; }
  .code:hover { text-decoration: underline; }
  .when { white-space: nowrap; color: var(--soft); }
  footer { padding: 14px 20px; justify-content: center; }
</style>
