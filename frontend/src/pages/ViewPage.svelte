<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { api, ApiError } from '../lib/api.ts'
  import { type Cut, Ship } from '../lib/edit.ts'
  import { Editor } from '../lib/editor.svelte.ts'
  import { ago, num } from '../lib/format.ts'
  import { open } from '../lib/openship.svelte.ts'
  import { ownModels } from '../lib/ownmodels.ts'
  import { pcuOf } from '../lib/pcu.ts'
  import { addresses, farAway, type ModelFiles, OWN, qualities, storedQuality, storeQuality } from '../lib/quality.ts'
  import type { Ship3D, Spot } from '../lib/ship3d.ts'
  import { app, attempt, go, leaving, notify, rename } from '../lib/state.svelte.ts'
  import type { PlanSummary } from '../lib/types.ts'
  import BlueprintPicker from '../lib/ui/BlueprintPicker.svelte'
  import EditPanel from '../lib/ui/EditPanel.svelte'
  import IconButton from '../lib/ui/IconButton.svelte'
  import Keys from '../lib/ui/Keys.svelte'
  import Loader from '../lib/ui/Loader.svelte'
  import SaveShip from '../lib/ui/SaveShip.svelte'
  import SectionBar from '../lib/ui/SectionBar.svelte'
  import ViewCube from '../lib/ui/ViewCube.svelte'

  /** The UUID of a build whose ship is to be shown. */
  let { id }: { id?: string } = $props()

  const ship = $derived(open.ship)
  const name = $derived(open.name)
  let busy = $state(false)
  let scene = $state.raw<Ship3D>()
  let editor = $state.raw<Editor>()
  let section = $state.raw<SectionBar>()
  let cut = $state.raw<Cut>()
  let downloading = $state(false)
  let saving = $state(false)
  let copying = $state(false)
  let saves = $state(0)
  let failed = $state(false)
  let picked = $state.raw<{ name: string; count: number }>()
  let models = $state({ done: 0, of: 0 })
  /** Until the ship is there with its models. */
  let loading = $state(true)
  let files = $state.raw<ModelFiles>({})
  let quality = $state(OWN)
  let full = $state(false)
  let fps = $state(0)
  let keys = $state(false)

  /** This browser's builds that have a ship, for the page without one. */
  let stored = $state.raw<PlanSummary[]>([])
  $effect(() => {
    if (!ship && !id) api.plans().then((list) => (stored = list.filter((p) => p.blueprint)), () => {})
  })

  const count = $derived(editor?.count ?? ship?.count ?? 0)
  const tally = $derived(editor?.tally ?? ship?.tally() ?? new Map<string, number>())
  const unknown = $derived(tally.get('') ?? 0)
  const saved = $derived(saves >= 0 && !!open.stored && !(editor ?? ship)?.unsaved)
  const pcu = $derived(pcuOf(tally, app.entries))

  async function read(file: File, title?: string, info?: File) {
    busy = true
    const v = await attempt(() => api.viewBlueprint(file))
    busy = false
    if (!v) return
    open.open(new Ship(v), title ?? v.name, file, info)
  }
  onDestroy(() => {
    leaving.save = open.flush()
    fill(false)
  })
  const leave = () => !open.ship?.unsaved || confirm('Your changes to this ship are not saved yet. Leave them?')
  function close() {
    if (!leave()) return
    go('/view')
    open.close()
    fill(false)
  }
  const here = () => rename(open.stored ? `/view/${open.stored}` : '/view')

  /** Opens the ship that was saved with a build. */
  async function fetchShip(from: string) {
    if (!leave()) return here()
    busy = true
    try {
      const plan = await api.plan(from)
      if (!plan.blueprint) throw new Error('No ship was saved with this build.')
      const file = await api.planBlueprint(plan.id), view = await api.viewBlueprint(file)
      if (id !== from) return
      open.openStored(new Ship(view), plan, file)
      here()
    } catch (e) {
      if (id !== from) return
      notify(e instanceof ApiError && e.status === 404 ? 'The server does not have this build.' : (e as Error).message, true)
      here()
    } finally {
      busy = false
    }
  }
  $effect(() => {
    if (id && id !== open.stored) untrack(() => void fetchShip(id!))
  })

  /** Makes a build of one's own from someone else's, and opens its ship. */
  async function copy() {
    copying = true
    const from = open.stored!, p = await attempt(() => api.copyPlan(from))
    copying = false
    if (!p) return
    notify('Saved to your builds.')
    // Another ship may have been opened meanwhile.
    if (open.stored === from) go(`/view/${p.id}`)
  }

  /** Puts the ship into its build on the server. */
  async function save() {
    if (saving || open.locked || !ship || !scene || !count) return
    saving = true
    const mine = ship, picture = scene.picture(), title = [...(name.trim() || 'Ship')].slice(0, 100).join('')
    const kept = await attempt(() => open.keep(async () => {
      // Files that the editor cannot change are kept as they are.
      if (mine.opened && !mine.main) return open.file!.file
      return new File([await api.editBlueprint({ ...mine.changes(), name: title, pcu: pcu.pcu }, await picture, open.file)], 'ship.zip')
    }))
    saving = false
    if (!kept) return
    open.stored = kept
    here()
    saves++
  }
  $effect(() => {
    if (editor && tally) untrack(() => open.changed())
  })
  async function stats() {
    const id = open.locked ? open.stored : (open.build ?? (await open.share()))
    if (id) go(`/plan/${id}`)
  }

  /** The page fills the window by itself, for browsers that do not let it take the screen. */
  async function fill(on: boolean) {
    full = on
    try {
      if (on) {
        await document.documentElement.requestFullscreen()
        // Esc stops a tool. Where the browser allows it, it has to be held to leave.
        await (navigator as { keyboard?: { lock(keys: string[]): Promise<void> } }).keyboard?.lock(['Escape'])
      } else if (document.fullscreenElement) await document.exitFullscreen()
    } catch { /* The window is enough. */ }
    scene?.focus()
  }

  function click(s: Spot, add: boolean) {
    if (editor) return editor.click(s, add)
    const i = s.docked ?? s.hit?.i
    scene?.select(i === undefined ? [] : [i])
    const b = i === undefined ? undefined : ship?.blocks[i]
    picked = b ? { name: ship!.kinds[b[0]], count: tally.get(ship!.kinds[b[0]])! } : undefined
  }
  function edit() {
    if (open.locked) return
    picked = undefined
    scene!.select()
    editor = new Editor(ship!, scene!)
    open.editing = true
  }

  async function load(s: Ship3D) {
    fps = 0
    loading = true
    const wanted = quality
    const broken = await s.loadModels(addresses(files, quality), farAway(files, quality), (done, of) => (models = { done, of }))
    // Another quality may have been chosen meanwhile, or another ship opened.
    if (scene === s && quality === wanted) loading = false
    if (broken.length) notify(`These models could not be read: ${broken.join(', ')}`, true)
  }

  /** Runs for the canvas of each opened ship. */
  function draw(canvas: HTMLCanvasElement) {
    let left = false
    let s: Ship3D | undefined
    const mine = ship!
    ;(async () => {
      try {
        const { Ship3D } = await import('../lib/ship3d.ts')
        if (left) return
        s = new Ship3D(canvas, mine, click, ownModels)
      } catch (e) {
        console.error(e)
        failed = true
        return
      }
      scene = s
      s.onrate = (v) => (fps = v)
      if (!mine.opened || open.editing) edit()
      // Without models the simple shapes stay.
      const list = await api.models().catch(() => ({}))
      if (left) return
      files = list
      quality = storedQuality(list)
      await load(s)
    })()
    return () => {
      left = true
      s?.dispose()
      mine.cut = undefined
      scene = editor = picked = cut = undefined
      failed = downloading = false
      loading = true
      models = { done: 0, of: 0 }
      fps = 0
    }
  }

  function key(e: KeyboardEvent) {
    const on = e.target as Element
    if (!scene || downloading) return
    if (editor && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      return editor.leave()
    }
    if (on.closest('input:not([type=checkbox]), select, textarea')) return
    const onShip = on.tagName === 'CANVAS', ctrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
    if (ctrl && e.key.toLowerCase() === 's') void save()
    else if (!editor?.key(e, onShip) && !section?.key(e) && !((onShip || e.key === 'F6') && scene.key(e))) return
    e.preventDefault()
  }
</script>

<svelte:window onkeydown={key} />

<svelte:document onfullscreenchange={() => { if (!document.fullscreenElement) full = false }} />

<div class={['stack', { full: full && ship }]}>
  <div class="stack bars">
    <div class="row spread head">
      <div class="row title">
        <h1>{ship ? name : '3D view'}</h1>
        {#if ship}
          <p class="row small soft stats">
            <span>{num(count)} {count === 1 ? 'block' : 'blocks'}</span>
            {#if pcu.pcu}<span title={pcu.unknown ? `The PCU of ${num(pcu.unknown)} blocks are not known` : undefined}>{pcu.unknown ? 'at least ' : ''}{num(pcu.pcu)} PCU</span>{/if}
            <!-- Not as an alert, which would lie over the buttons. -->
            <span role="status">{saving ? 'Saving…' : saved && !open.locked ? 'Saved' : ''}</span>
          </p>
        {/if}
      </div>
      {#if ship}
        <div class="row tools">
          <IconButton icon="open" label="Open another" onclick={close} />
          {#if open.locked}
            <button type="button" class="primary" onclick={copy} disabled={copying}>Save a copy</button>
          {:else}
            <IconButton icon="save" label="Save" keys="Ctrl+S" more="Keeps the ship on the server with its build" class={editor ? 'primary' : ''} onclick={save} disabled={!scene || !count || saving} />
            <!-- Takes the place of Edit. A double click there must not save the ship. -->
            {#if editor}<IconButton icon="download" label="Download" more="A zip file for the game's folder" onclick={() => (downloading = true)} disabled={!editor.count} />{/if}
            {#if !editor && ship.main}<IconButton icon="edit" label="Edit" class="primary" onclick={edit} disabled={!scene} />{/if}
          {/if}
        </div>
      {/if}
    </div>
    {#if ship}
      <div class="row tools">
        {#if qualities(files).length}
          <label class="check">Models
            <select bind:value={quality} disabled={!scene} onchange={() => { storeQuality(quality); void load(scene!) }}>
              {#each qualities(files) as q (q.id)}<option value={q.id}>{q.name}</option>{/each}
            </select>
          </label>
        {/if}
        <IconButton icon="sectionView" label="Section view" keys="C" onclick={() => section?.toggle()} disabled={!scene || (!count && !cut)} aria-pressed={!!cut} />
        <IconButton icon="resetView" label="Reset view" keys="F6" onclick={() => scene?.reset()} disabled={!scene} />
        <IconButton icon="stats" label="Stats" more="Weight, thrust, flight time and parts on the Builds page" onclick={stats} disabled={!count || open.sharing} />
        {#if open.locked}<p class="small soft">Made in another browser. Save a copy to change it.</p>{/if}
        {#if editor}
          <!-- Last, so that the others stay where they are. -->
          <IconButton icon="undo" label="Undo" keys="Ctrl+Z" onclick={() => editor!.undo()} disabled={!editor.canUndo} />
          <IconButton icon="redo" label="Redo" keys="Ctrl+Y" onclick={() => editor!.redo()} disabled={!editor.canRedo} />
        {/if}
      </div>
    {/if}
  </div>

  {#if !ship && id}
    <div class="panel"><Loader text="Opening the ship…" /></div>
  {:else if !ship}
    {#if stored.length}
      <section class="panel stack">
        <h2>Your saved ships</h2>
        <ul class="ships">
          {#each stored as p (p.id)}<li><a href="/view/{p.id}"><b>{p.name}</b> <span class="soft small">changed {ago(p.updatedAt)}</span></a></li>{/each}
        </ul>
      </section>
    {/if}
    <div class="panel stack">
      <h2>Open a blueprint</h2>
      <BlueprintPicker {busy} onpick={read} />
    </div>
    <div class="panel stack">
      <h2>Build a new ship</h2>
      <p>Start with an empty grid and place blocks in the browser. The result is a blueprint that the game can load.</p>
      <div class="row"><button type="button" onclick={() => open.open(new Ship(), 'New ship')}>New ship</button></div>
    </div>
  {:else}
    <div class={{ editing: editor }}>
      <div class="view stack">
        {#key ship}
          <div class="stage">
            <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role -->
            <canvas {@attach draw} class={{ pointing: editor }} tabindex="0" role="application" aria-label="3D view of {name}. Shift and the arrow keys turn it, plus and minus zoom, Home resets."></canvas>
            {#if failed}<p class="cover">This browser cannot show 3D graphics.</p>
            {:else if loading}
              <!-- The ship can be turned meanwhile. -->
              <div class="cover"><div class="wait"><Loader text={models.of ? 'Loading models…' : 'Drawing the ship…'} {...models} /></div></div>
            {/if}
            {#if scene}
              <SectionBar bind:this={section} bind:cut {scene} {editor} {count} />
              <ViewCube {scene} />
            {/if}
            {#if fps && !loading}<p class={['fps small soft', { below: cut }]} aria-hidden="true">{num(Math.round(fps))} fps</p>{/if}
            <div class="screen"><IconButton icon={full ? 'fullscreenExit' : 'fullscreen'} label={full ? 'Leave full screen' : 'Full screen'} onclick={() => fill(!full)} /></div>
            <div class="foot">
              <div class="line">
                <p class="picked small" role="status">
                  {#if editor?.status}<b>{editor.status}</b>
                  {:else if picked}<b>{picked.name || 'Unknown block'}</b> <span class="soft">{num(picked.count)} in this ship</span>{/if}
                </p>
                {#if editor && !keys}<IconButton icon="keys" label="Show the keys" onclick={() => { keys = true; scene?.focus() }} />{/if}
              </div>
              {#if editor && keys}<Keys onclose={() => { keys = false; scene?.focus() }} />{/if}
            </div>
          </div>
        {/key}
        {#if unknown && !editor}<p class="warn small">{num(unknown)} blocks are unknown to the planner and shown as small cubes.</p>{/if}
        {#if !ship.main && ship.opened}<p class="small soft">This file can only be looked at. The editor needs the game's own <code>grid.json.vrb</code>.</p>{/if}
      </div>
      {#if editor}<EditPanel {editor} />{/if}
    </div>
  {/if}
</div>

{#if editor?.frame}
  {const f = $derived(editor.frame)}
  <div class={['frame', { touching: f.to.x < f.from.x }]} style:left="{Math.min(f.from.x, f.to.x)}px" style:top="{Math.min(f.from.y, f.to.y)}px"
    style:width="{Math.abs(f.to.x - f.from.x)}px" style:height="{Math.abs(f.to.y - f.from.y)}px"></div>
{/if}
{#if downloading && editor && scene}<SaveShip {editor} {scene} opened={open.file} bind:name={open.name} onclose={() => (downloading = false)} />{/if}

<style>
  .ships { max-height: 40vh; overflow-y: auto; }
  .ships li + li { border-top: 1px solid var(--line); }
  .ships a { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; color: var(--ink); text-decoration: none; }
  .ships a:hover b { color: var(--accent); }
  .editing { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); align-items: start; }
  .stage { position: relative; height: max(320px, calc(100dvh - 200px)); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--panel); }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
  canvas.pointing { cursor: crosshair; }
  canvas:global(.corner) { cursor: grab; }
  canvas:active { cursor: grabbing; }
  canvas:focus-visible { outline-offset: -3px; }
  .full { position: fixed; inset: 0; z-index: 10; padding: 10px; gap: 10px; background: var(--bg); grid-template-rows: auto minmax(0, 1fr); align-content: stretch; }
  .full h1 { font-size: 1.3rem; }
  .full > div:last-child { min-height: 0; }
  /* The row is as high as the window, so that the panel scrolls instead of growing. */
  .full .editing { align-items: stretch; gap: 10px; grid-template-rows: minmax(0, 1fr); }
  .full .view { grid-template-rows: minmax(0, 1fr); gap: 6px; height: 100%; }
  .full .stage { height: 100%; }
  .full .editing > :global(section) { overflow-y: auto; }
  .frame { position: fixed; z-index: 11; pointer-events: none; border: 1px solid var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .frame.touching { border-style: dashed; }
  .fps { position: absolute; left: 10px; top: 10px; padding: 2px 8px; border-radius: 6px; background: color-mix(in srgb, var(--panel) 80%, transparent); font-variant-numeric: tabular-nums; pointer-events: none; }
  /* Under the controls of the section. */
  .fps.below { top: 60px; }
  .screen { position: absolute; right: 10px; top: 10px; }
  .cover { position: absolute; inset: 0; display: grid; place-items: center; margin: auto; pointer-events: none; }
  .wait { border: 1px solid var(--line); border-radius: 12px; background: color-mix(in srgb, var(--panel) 88%, transparent); }
  /* Over the ship, which can still be used beside and between its parts. */
  .foot { position: absolute; left: 10px; right: 10px; bottom: 10px; max-height: 60%; display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 8px; pointer-events: none; }
  .line { display: flex; align-items: end; justify-content: space-between; gap: 10px; }
  .line > :global(span) { margin-left: auto; pointer-events: auto; }
  .picked { min-width: 0; padding: 6px 12px; border-radius: 8px; background: var(--raised); border: 1px solid var(--line); pointer-events: none; }
  .bars { gap: 10px; }
  .full .bars { gap: 6px; }
  .tools { gap: 6px; }
  .tools .check { margin-right: 6px; }
  .tools select { width: auto; }
  /* The buttons stay at the height of the name, and the view does not jump when the numbers grow. */
  .head { flex-wrap: nowrap; }
  .head .tools { flex: none; flex-wrap: nowrap; }
  .title { flex: 1 1 0; min-width: 0; flex-wrap: nowrap; gap: 16px; }
  .title h1 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stats { flex: none; flex-wrap: nowrap; gap: 14px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .stats span { flex: none; }
  .stats span:empty { display: none; }
  @media (max-width: 720px) {
    .title { flex-direction: column; align-items: stretch; gap: 2px; }
    .stats { overflow: hidden; gap: 6px; }
  }
  @media (max-width: 560px) {
    /* Always two lines, so that the ship does not jump when "Saved" comes and goes. */
    .fps.below { top: 88px; }
    .stats { flex-wrap: wrap; align-content: start; gap: 0 6px; line-height: 1.4; min-height: 2.8em; }
  }
  .picked:empty, .picked:not(:has(b)) { display: none; }
  @media (max-width: 860px) {
    .editing { grid-template-columns: minmax(0, 1fr); }
    /* The ship stays in sight while a block is chosen. */
    .editing .view { position: sticky; top: 0; z-index: 1; background: var(--bg); padding: 6px 0; }
    .editing .stage { height: 46dvh; }
    .full .editing { grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); }
    .full .editing .view { padding: 0; }
    .full .editing .stage { height: 100%; }
  }
</style>
