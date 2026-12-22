<script lang="ts">
  import { api, ApiError } from '../lib/api.ts'
  import { app, attempt, go, notify } from '../lib/state.svelte.ts'
  import AllBuildsTab from '../lib/ui/AllBuildsTab.svelte'
  import RequestsTab from '../lib/ui/RequestsTab.svelte'
  import TrafficTab from '../lib/ui/TrafficTab.svelte'

  let { tab }: { tab: string | undefined } = $props()

  const PROBLEMS: Record<string, string> = {
    denied: 'This account is not allowed to use the admin page.',
    unavailable: 'The sign-in server does not answer. Try again later.',
    failed: 'Signing in did not work. Try again.',
  }
  const problem = new URLSearchParams(location.search).get('login')
  if (problem) {
    history.replaceState(null, '', location.pathname)
    notify(PROBLEMS[problem] ?? PROBLEMS.failed, true)
  }

  // These pages look like Beszel, the header included.
  $effect(() => {
    document.documentElement.classList.add('admin')
    return () => document.documentElement.classList.remove('admin')
  })

  /** Shows the sign-in again once the session has ended. */
  const signedIn = <T,>(fn: () => Promise<T>) =>
    attempt(async () => {
      try {
        return await fn()
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) app.me.admin = ''
        throw e
      }
    })
  async function logout() {
    if (!(await attempt(api.logout))) return
    app.me.admin = ''
    go('/')
  }
</script>

{#if !app.me.admin}
  <div class="card empty">
    <h1>Admin</h1>
    {#if app.me.login}
      <p>Sign in to see traffic and all builds, and to change the block data.</p>
      <!-- A target keeps the link from being handled inside the app. -->
      <a class="button go" href="/api/auth/login" target="_self">Sign in with Authentik</a>
    {:else}
      <p>No login is set up on this server. The README tells how to connect it to Authentik.</p>
    {/if}
  </div>
{:else}
  <div class="stack page">
    <div class="row">
      <nav aria-label="Admin">
        <a href="/admin" aria-current={tab !== 'builds' && tab !== 'requests' ? 'page' : undefined}>Traffic</a>
        <a href="/admin/builds" aria-current={tab === 'builds' ? 'page' : undefined}>All builds</a>
        <a href="/admin/requests" aria-current={tab === 'requests' ? 'page' : undefined}>Requests{app.me.requests ? ` (${app.me.requests})` : ''}</a>
      </nav>
      <span class="grow"></span>
      <span class="small soft">{app.me.admin}</span>
      <button type="button" onclick={logout}>Sign out</button>
    </div>
    {#if tab === 'builds'}<AllBuildsTab load={(q) => signedIn(() => api.allPlans(q))} />
    {:else if tab === 'requests'}<RequestsTab run={signedIn} />
    {:else}<TrafficTab load={(r) => signedIn(() => api.traffic(r))} />{/if}
  </div>
{/if}

<style>
  .page { gap: 16px; }
  nav { display: flex; gap: 2px; padding: 4px; border-radius: 8px; background: var(--raised); }
  nav a { padding: 5px 14px; border-radius: 6px; color: var(--soft); text-decoration: none; font-size: 0.9rem; font-weight: 550; }
  nav a[aria-current] { background: var(--panel); color: var(--ink); box-shadow: 0 1px 2px #0002; }
  .go { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
