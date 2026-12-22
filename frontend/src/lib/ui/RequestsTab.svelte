<script lang="ts">
  import { api } from '../api.ts'
  import { differences } from '../changes.ts'
  import { ago, num } from '../format.ts'
  import { app, catalog, loadCatalog, notify, putEntry } from '../state.svelte.ts'
  import type { ChangeRequest } from '../types.ts'

  /** Runs an action as the signed-in administrator and shows its error, if any. */
  let { run }: { run: <T>(fn: () => Promise<T>) => Promise<T | undefined> } = $props()

  let list = $state.raw<ChangeRequest[]>()
  let busy = $state(false)

  async function load() {
    const r = await run(async () => {
      await loadCatalog()
      return api.openRequests()
    })
    if (!r) return
    list = r.requests
    app.me.requests = r.total
  }
  load()

  async function decide(q: ChangeRequest, accept: boolean) {
    busy = true
    const ok = await run(async () => {
      if (accept) {
        const entry = await api.acceptRequest(q.id)
        putEntry(entry.slug, entry)
      } else await api.declineRequest(q.id)
      return true
    })
    busy = false
    // Someone else may have decided it. Then the list is out of date.
    if (!ok) return load()
    notify(accept ? `${q.name}: changed for everyone.` : `${q.name}: declined.`)
    list = list!.filter((x) => x.id !== q.id)
    app.me.requests = Math.max(0, (app.me.requests ?? 1) - 1)
    if (!list.length && app.me.requests) await load()
  }
</script>

<section class="card">
  <header>
    <h1>Requests</h1>
    <p class="soft small">{!list ? 'Loading…' : app.me.requests ? `${num(app.me.requests)} waiting, the oldest first.` : 'Nobody is waiting for an answer.'} What you accept changes the data for everyone.</p>
  </header>
  {#each list ?? [] as q (q.id)}
    <article>
      <div class="row spread">
        <div class="grow">
          <h2>{q.name}{#if !q.slug}<span class="small soft">{q.kind === 'block' ? 'new block' : 'new item'}</span>{/if}</h2>
          <p class="soft small">Asked for {ago(q.createdAt)} by browser <code>{q.browser}</code></p>
        </div>
        <div class="row">
          <button type="button" disabled={busy} onclick={() => decide(q, false)}>Decline</button>
          <button type="button" class="primary" disabled={busy} onclick={() => decide(q, true)}>Accept</button>
        </div>
      </div>
      {#if q.note}<p class="note">{q.note}</p>{/if}
      <div class="scroll">
        <table>
          <thead><tr><th></th>{#if q.slug}<th>Now</th>{/if}<th>Wanted</th></tr></thead>
          <tbody>
            {#each differences(q, catalog().get(q.slug)) as d (d.field)}
              <tr>
                <th scope="row">{d.label}</th>
                {#if q.slug}<td>{#each d.now as line, i (i)}<div class={{ gone: !d.wanted.includes(line) }}>{line}</div>{:else}<span class="soft">Nothing</span>{/each}</td>{/if}
                <td>{#each d.wanted as line, i (i)}<div class={{ added: q.slug && !d.now.includes(line) }}>{line}</div>{:else}<span class="soft">Nothing</span>{/each}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </article>
  {/each}
</section>

<style>
  header { padding: 18px 20px; }
  h1 { font-size: 1.6rem; margin-bottom: 6px; }
  h2 { overflow-wrap: anywhere; }
  h2 span { margin-left: 8px; font-weight: 400; }
  article { display: grid; gap: 12px; padding: 16px 0; border-top: 1px solid var(--line); }
  article > :not(.scroll) { margin: 0 20px; }
  article .grow { flex-basis: 260px; }
  .note { overflow-wrap: anywhere; }
  th { white-space: nowrap; }
  td { width: 45%; vertical-align: top; overflow-wrap: anywhere; }
  tbody th { width: 10%; vertical-align: top; font-weight: 400; color: var(--soft); text-align: left; }
  tbody tr:last-child th { border-bottom: 0; }
  .gone { color: var(--soft); text-decoration: line-through; }
  .added { font-weight: 600; }
</style>
