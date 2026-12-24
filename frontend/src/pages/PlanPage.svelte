<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { api, ApiError, type OpenedPlan } from '../lib/api.ts'
  import { normalizePlan } from '../lib/calc.ts'
  import { outdated, versionOf } from '../lib/deliver.ts'
  import { ago } from '../lib/format.ts'
  import { local, type LocalBuild } from '../lib/local.ts'
  import { merge as join, type Version } from '../lib/merge.ts'
  import { app, attempt, copyText, go, leaving, notify } from '../lib/state.svelte.ts'
  import { DIRECTIONS, type PlanBlock, type PlanData } from '../lib/types.ts'
  import Dialog from '../lib/ui/Dialog.svelte'
  import ImportDialog from '../lib/ui/ImportDialog.svelte'
  import Planner from '../lib/ui/Planner.svelte'

  let { id }: { id: string } = $props()

  /** How often a build that is shared among signed-in people is looked at for changes. */
  const LOOK_SECONDS = 3

  let planId = $state(untrack(() => id))
  let name = $state('')
  let data = $state<PlanData>()
  let mine = $state(true)
  /** Also true for someone else's build that signed-in people share, if somebody is signed in here. */
  let editable = $state(true)
  let together = $state(false)
  let updatedAt = $state('')
  /** Whether a ship was saved with it. */
  let ship = $state(false)
  let problem = $state<'missing' | 'offline'>()
  let kept = $state.raw<LocalBuild>()
  let dialog = $state<'import' | 'share'>()
  let status = $state<'saved' | 'waiting' | 'saving' | 'error'>('saved')
  /** This browser holds the changes, so closing the page does not lose them. */
  let inBrowser = $state(true)

  /** What the server has. Empty when another tab has sent something else since. */
  let saved = ''
  /** The version from updatedAt, as text. It tells what was changed here from what others changed. */
  let base = ''
  /** What another tab changed and is about to send, so that this one does not send it too. */
  let theirs = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let takeOver: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined

  const current = () => JSON.stringify({ name: name.trim() || 'Untitled build', data })

  async function load() {
    problem = undefined
    try {
      const p = await api.plan(planId)
      if (p.id !== planId) {
        // An older link. Show the UUID it stands for.
        history.replaceState(null, '', `/plan/${p.id}`)
        planId = p.id
      }
      name = p.name
      mine = p.mine
      editable = p.editable
      together = !!p.together
      ship = !!p.blueprint
      updatedAt = p.updatedAt
      data = normalizePlan(p.data)
      saved = base = current()
      const copy = local.get(planId)
      if (editable && copy?.data && (copy.unsaved || Date.parse(copy.updatedAt) > Date.parse(p.updatedAt))) {
        // The page was closed before the server got the last changes, or another tab saved
        // while this one was loading.
        ;({ name, data } = copy.unsaved && copy.base ? join(versionOf(copy.base), versionOf(copy), versionOf(p)) : versionOf(copy))
      } else if (copy?.unsaved && together) {
        // Kept until someone signs in again.
      } else inBrowser = local.put({ ...p, data: p.data })
    } catch (e) {
      kept = local.get(planId)
      problem = e instanceof ApiError && e.status === 404 ? 'missing' : 'offline'
    }
  }
  load()

  function unsaved() {
    if (!editable || !data) return false
    const now = current()
    return now !== saved && now !== theirs
  }

  /** Edits go into local storage at once and to the server every few seconds. */
  function store(pending: boolean) {
    const { name, data } = JSON.parse(current()) as { name: string; data: PlanData }
    inBrowser = local.put({ id: planId, name, mine, updatedAt, data, unsaved: pending, base: pending && base ? (JSON.parse(base) as Version) : undefined })
  }
  function schedule() {
    // Others are waiting to see it.
    const seconds = together ? Math.min(1, app.me.saveSeconds) : app.me.saveSeconds
    if (!gone) timer ??= setTimeout(save, Math.max(0.5, seconds) * 1000)
  }

  /** Shows what another tab of this browser did to the build. The tab that made the change sends it. */
  function follow() {
    // Without room in the browser, the copy there is older than what this tab shows.
    if (!editable || !data || !inBrowser) return
    const copy = local.get(planId)
    if (!copy?.data) return
    updatedAt = copy.updatedAt
    const next = { name: copy.name, data: normalizePlan(copy.data) }
    const now = JSON.stringify(next)
    base = !copy.unsaved ? now : copy.base ? JSON.stringify(versionOf(copy.base)) : ''
    if (now !== current()) ({ name, data } = next)
    else if (copy.unsaved) return
    clearTimeout(takeOver)
    // A request of this tab that is under way may reach the server last, with older content.
    // Then this tab sends the build once more.
    saved = copy.unsaved || running ? '' : now
    theirs = copy.unsaved && !running ? now : ''
    if (!running) status = theirs ? 'waiting' : 'saved'
    // The other tab may be closed before it hears from the server.
    if (theirs) takeOver = setTimeout(() => { theirs = ''; void save() }, Math.max(5, app.me.saveSeconds * 3) * 1000)
  }

  /** Sends what is there now. One request at a time keeps the order. */
  function save(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    if (!running && unsaved()) running = send().finally(() => (running = undefined))
    return running ?? Promise.resolve()
  }
  async function send() {
    const next = current()
    const failedBefore = status === 'error'
    status = 'saving'
    const body = JSON.parse(next) as { name: string; data: PlanData }
    try {
      updatedAt = (await api.savePlan(planId, body.name, body.data, base ? updatedAt : undefined)).updatedAt
      saved = base = next
      const more = unsaved()
      store(more)
      status = more ? 'waiting' : 'saved'
      if (more) schedule()
    } catch (e) {
      if (outdated(e)) {
        const p = await api.plan(planId).catch(() => undefined)
        if (p) return receive(p)
      }
      status = 'error'
      if (!failedBefore) notify(`Not saved: ${(e as Error).message}`, true)
      const code = e instanceof ApiError ? e.status : 0
      if (!code || code === 412 || code === 429 || code >= 500) schedule()
    }
  }
  /** Takes over what someone else saved, and keeps what was changed here since. */
  function receive(p: OpenedPlan) {
    ship = !!p.blueprint
    together = !!p.together
    // The login has ended. The browser's copy still has what was not sent.
    if (!p.editable) return void (editable = false)
    const news = versionOf(p), now = JSON.parse(current()) as Version
    const next = base ? join(JSON.parse(base) as Version, now, news) : now
    saved = base = JSON.stringify(news)
    theirs = ''
    updatedAt = p.updatedAt
    // What did not change is left alone, also a name that is being typed.
    if (next.name !== now.name) name = next.name
    if (JSON.stringify(next.data) !== JSON.stringify(now.data)) data = next.data
    const more = unsaved()
    store(more)
    status = more ? 'waiting' : 'saved'
    if (more) schedule()
  }
  let looking = false
  /** Asks for changes of others. */
  async function look() {
    if (!together || !editable || !data || document.hidden || running || looking) return
    looking = true
    const at = updatedAt
    try {
      const p = await api.newerPlan(planId, at)
      if (p && !gone && !running && at === updatedAt) receive(p)
    } catch (e) {
      if (!gone && e instanceof ApiError && e.status === 404) {
        kept = local.get(planId)
        editable = false
        problem = 'missing'
      }
    } finally {
      looking = false
    }
  }
  $effect(() => {
    if (!together || !editable) return
    const every = setInterval(look, LOOK_SECONDS * 1000)
    return () => clearInterval(every)
  })

  /** Sends everything, also edits made while a request was under way. */
  async function flush() {
    if (running) await running
    await save()
  }

  $effect(() => {
    const changed = unsaved()
    untrack(() => {
      if (changed) {
        theirs = ''
        clearTimeout(takeOver)
        store(true)
        if (status === 'saved') status = 'waiting'
        schedule()
      } else if (status === 'waiting' && !theirs) {
        // Changed back before it was sent.
        store(false)
        status = 'saved'
      }
    })
  })
  $effect(() => {
    app.actions = actions
    return () => {
      if (app.actions === actions) app.actions = undefined
    }
  })
  $effect(() => {
    app.ship = ship ? planId : undefined
    return () => (app.ship = undefined)
  })
  let gone = false
  onDestroy(() => {
    leaving.save = flush()
    gone = true
    clearTimeout(timer)
    clearTimeout(takeOver)
  })

  function leave(e: BeforeUnloadEvent) {
    if (!unsaved()) return
    void flush()
    if (!inBrowser) e.preventDefault()
  }

  async function merge(_: string, blocks: PlanBlock[], file?: File) {
    for (const b of blocks) {
      const old = data!.blocks.find((x) => x.slug === b.slug)
      if (old) {
        old.count += b.count
        if (b.dirs) old.dirs = Object.fromEntries(DIRECTIONS.map((d) => [d, (old.dirs?.[d] ?? 0) + (b.dirs![d] ?? 0)]))
      }
      else data!.blocks.push(b)
    }
    dialog = undefined
    if (file && !(await attempt(() => api.savePlanBlueprint(planId, file)))) return
    if (file) ship = true
    notify('Blueprint added.')
  }
  async function copy() {
    const p = await attempt(() => api.copyPlan(planId))
    if (!p) return
    go(`/plan/${p.id}`)
    notify('Saved to your builds.')
  }
  async function restore() {
    const p = await attempt(() => api.createPlan(kept!.name, normalizePlan(kept!.data)))
    if (!p) return
    local.forget(planId)
    go(`/plan/${p.id}`)
    notify('Restored under a new UUID.')
  }
  const url = $derived(`${location.origin}/plan/${planId}`)
</script>

<svelte:window onbeforeunload={leave} onpagehide={flush} onstorage={(e) => local.changed(e, planId) && follow()} />
<!-- A tab the browser put to sleep may have missed changes. -->
<svelte:document onvisibilitychange={() => { if (document.hidden) void flush(); else { follow(); void look() } }} />

{#snippet actions()}
  {#if data && !problem}
    {#if mine}<button type="button" onclick={() => (dialog = 'import')}>Import</button>{/if}
    <button type="button" onclick={() => { void flush(); dialog = 'share' }}>Share</button>
  {/if}
{/snippet}

{#if problem === 'offline'}
  <div class="panel empty"><h1>The build could not be loaded</h1><p>The planner server does not answer.</p><button type="button" class="primary" onclick={load}>Try again</button></div>
{:else if problem}
  <div class="panel empty">
    <h1>The server does not have this build</h1>
    {#if kept?.data}
      <p>It was deleted, but this browser still has a copy of “{kept.name}”, last changed {ago(kept.updatedAt)}.</p>
      <div class="row"><button type="button" class="primary" onclick={restore}>Restore it</button><a class="button" href="/">Your builds</a></div>
    {:else}
      <p>Check the UUID, or ask the person who sent it.</p><a class="button" href="/">Your builds</a>
    {/if}
  </div>
{:else if data}
  {#if editable}
    <div class="row head">
      <span class="name"><span aria-hidden="true">{name || ' '}</span><input class="title" size="1" bind:value={name} maxlength="120" aria-label="Name of the build" /></span>
      <span class="small {status === 'error' ? 'bad' : 'soft'}" role="status" title={together ? undefined : `Changes are sent to the server every ${app.me.saveSeconds} seconds and when you leave the build.`}>{status === 'saving' ? 'Saving…' : status === 'error' ? 'Not on the server yet' : status === 'saved' ? 'Saved' : inBrowser ? 'Saved in this browser' : 'Not saved yet'}</span>
      {#if status === 'error'}<button type="button" onclick={save}>Try again</button>{/if}
      {#if together}<span class="small soft">Shared with everyone who is signed in. You see each other's changes.</span>{/if}
      {#if !mine}<button type="button" onclick={copy}>Save a copy</button>{/if}
    </div>
  {:else}
    <div class="row spread">
      <div class="grow opened"><h1>{name}</h1><p class="soft small">Made in another browser, changed {ago(updatedAt)}. You can try other settings here; nothing is saved.{#if together && app.me.login}{' '}<a href="/admin">Sign in</a> to change it together with its owner.{/if}</p></div>
      <button type="button" class="primary" onclick={copy}>Save a copy</button>
    </div>
  {/if}
  <Planner bind:data readonly={!editable} />

  {#if dialog === 'import'}<ImportDialog action="Add to this build" into={{ blocks: data.blocks.length > 0, ship }} onclose={() => (dialog = undefined)} onimport={merge} />
  {:else if dialog === 'share'}
    <Dialog title="Share this build" onclose={() => (dialog = undefined)}>
      <div class="stack">
        <p>Anyone with this UUID can open the build, see later changes and save their own copy. {together ? 'Everyone who is signed in can change it, too.' : 'Only the browser that made it can change it.'}</p>
        {#each [['UUID', planId], ['Link', url]] as [label, text] (label)}
          <div class="row"><label class="field grow"><span>{label}</span><input readonly value={text} onfocus={(e) => e.currentTarget.select()} /></label><button type="button" class="copy" onclick={() => copyText(text, `${label} copied.`)}>Copy {label === 'UUID' ? label : 'link'}</button></div>
        {/each}
        <p class="soft small">To open a build, paste its UUID on the Builds page.</p>
      </div>
    </Dialog>
  {/if}
{:else}
  <p class="soft" role="status">Loading…</p>
{/if}

<style>
  /* The hidden copy of the name makes the field as wide as its text. */
  .name { display: inline-grid; max-width: 100%; font-family: var(--display); font-size: 1.5rem; font-weight: 650; }
  .name > * { grid-area: 1 / 1; }
  .name > span { visibility: hidden; white-space: pre; overflow: hidden; padding: 0 12px 0 0; min-width: 80px; }
  .title { font: inherit !important; border-color: transparent !important; background: none !important; padding: 0 !important; }
  .title:hover, .title:focus { border-bottom-color: var(--line) !important; border-radius: 0 !important; }
  .opened { flex-basis: 280px; }
  .copy { align-self: end; min-width: 116px; }
</style>
