<script lang="ts">
  import { api } from './lib/api.ts'
  import { app, attempt, link, loadCatalog } from './lib/state.svelte.ts'
  import type { SyncStatus } from './lib/types.ts'
  import Toasts from './lib/ui/Toasts.svelte'
  import AdminPage from './pages/AdminPage.svelte'
  import DataPage from './pages/DataPage.svelte'
  import HomePage from './pages/HomePage.svelte'
  import PlanPage from './pages/PlanPage.svelte'

  const route = $derived(app.path.split('/').filter(Boolean))
  let first = $state.raw<SyncStatus>()
  let failed = $state(false)

  // On the very first start the server is still reading the wiki.
  async function boot() {
    try {
      app.me = await api.me()
      const s = await api.syncStatus()
      first = s.running ? s : undefined
      await loadCatalog()
      failed = false
      if (s.running) setTimeout(boot, 3000)
    } catch {
      failed = true
      setTimeout(boot, 4000)
    }
  }
  attempt(boot)
</script>

<svelte:document onclick={link} />

<header>
  <nav aria-label="Main">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="30" height="30" /><span>SE2 Planner</span></a>
    <a href="/" aria-current={!route.length ? 'page' : undefined}>Builds</a>
    <a href={app.ship ? `/view/${app.ship}` : '/view'} aria-current={route[0] === 'view' ? 'page' : undefined}>3D view</a>
    <a href="/data" aria-current={route[0] === 'data' ? 'page' : undefined}>Data</a>
    {#if app.me.admin}<a href="/admin" aria-current={route[0] === 'admin' ? 'page' : undefined}>Admin</a>{/if}
    {#if app.actions}<div class="actions">{@render app.actions()}</div>{/if}
  </nav>
</header>

<main>
  {#if first && route[0] !== 'data'}<p class="note" role="status">Reading the wiki{first.total ? `: ${first.done} of ${first.total} pages` : ''}. The data fills in as pages are read.</p>{/if}
  {#if !app.catalogReady}
    {#if !failed}<p class="soft" role="status">Loading…</p>{/if}
  {:else if !route.length}<HomePage />
  {:else if route[0] === 'data'}<DataPage />
  {:else if route[0] === 'view'}
    <!-- The other pages do not need the shapes of all blocks. -->
    {#await import('./pages/ViewPage.svelte')}<p class="soft" role="status">Loading…</p>
    {:then { default: ViewPage }}<ViewPage id={route[1]} />
    {:catch}<p class="warn">This page could not be loaded. Reload it to try again.</p>{/await}
  {:else if route[0] === 'admin'}<AdminPage tab={route[1]} />
  {:else if route[0] === 'plan' && route[1]}{#key route[1]}<PlanPage id={route[1]} />{/key}
  {:else}<div class="panel empty"><h1>Page not found</h1><a class="button" href="/">Your builds</a></div>{/if}
</main>

<footer class="small soft">
  Data from the <a href="https://spaceengineers2.wiki.gg/" target="_blank" rel="noreferrer">Space Engineers 2 Wiki</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>. Game images belong to Keen Software House. This is a fan project.
  {#if app.me.login && !app.me.admin}<a href="/admin">Admin</a>{/if}
</footer>

<Toasts lasting={failed ? 'The planner server cannot be reached. Trying again…' : undefined} />

<style>
  header { background: var(--panel); border-bottom: 1px solid var(--line); }
  nav { max-width: 1320px; margin: 0 auto; padding: 0 clamp(16px, 3vw, 32px); display: flex; gap: 6px; align-items: stretch; min-height: 58px; }
  nav a { display: flex; align-items: center; gap: 10px; padding: 0 14px; text-decoration: none; white-space: nowrap; color: var(--soft); font-weight: 550; border-bottom: 3px solid transparent; border-top: 3px solid transparent; }
  nav a:hover { color: var(--ink); }
  nav a[aria-current] { color: var(--ink); border-bottom-color: var(--accent); }
  nav .brand { font-family: var(--display); font-weight: 700; font-size: 1.2rem; color: var(--ink); padding-left: 0; }
  .actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  @media (max-width: 560px) {
    nav { gap: 0; }
    nav a { padding: 0 10px; }
    /* The icon is enough where the buttons need the room. */
    nav:has(.actions) .brand span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  }
  @media (max-width: 460px) {
    nav .brand span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  }
  footer { max-width: 1320px; margin: 0 auto; padding: 0 clamp(16px, 3vw, 32px) 32px; }
  .note { margin-bottom: 14px; max-width: none; }
</style>
