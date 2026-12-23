<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { api } from '../lib/api.ts'
  import { type Cut, Ship } from '../lib/edit.ts'
  import { Editor } from '../lib/editor.svelte.ts'
  import { num } from '../lib/format.ts'
  import { open } from '../lib/openship.svelte.ts'
  import { ownModels } from '../lib/ownmodels.ts'
  import { pcuOf } from '../lib/pcu.ts'
  import { addresses, farAway, type ModelFiles, OWN, qualities, storedQuality, storeQuality } from '../lib/quality.ts'
  import type { Ship3D, Spot } from '../lib/ship3d.ts'
  import { app, attempt, go, leaving, notify } from '../lib/state.svelte.ts'
  import BlueprintPicker from '../lib/ui/BlueprintPicker.svelte'
  import EditPanel from '../lib/ui/EditPanel.svelte'
  import SaveShip from '../lib/ui/SaveShip.svelte'
  import SectionBar from '../lib/ui/SectionBar.svelte'
  import ViewCube from '../lib/ui/ViewCube.svelte'

  const ship = $derived(open.ship)
  const name = $derived(open.name)
  let busy = $state(false)
  let scene = $state.raw<Ship3D>()
  let editor = $state.raw<Editor>()
  let section = $state.raw<SectionBar>()
  let cut = $state.raw<Cut>()
  let saving = $state(false)
  let failed = $state(false)
  let picked = $state.raw<{ name: string; count: number }>()
  let models = $state({ done: 0, of: 0 })
  let files = $state.raw<ModelFiles>({})
  let quality = $state(OWN)
  let full = $state(false)
  let fps = $state(0)

  const count = $derived(editor?.count ?? ship?.count ?? 0)
  const tally = $derived(editor?.tally ?? ship?.tally() ?? new Map<string, number>())
  const unknown = $derived(tally.get('') ?? 0)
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
  function close() {
    if (ship?.unsaved && !confirm('Your changes to this ship are not downloaded yet. Leave them?')) return
    open.close()
    fill(false)
  }
  $effect(() => {
    if (editor && tally) untrack(() => open.changed())
  })
  async function stats() {
    const id = open.build ?? (await open.share())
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
    picked = undefined
    scene!.select()
    editor = new Editor(ship!, scene!)
    open.editing = true
  }

  async function load(s: Ship3D) {
    fps = 0
    const broken = await s.loadModels(addresses(files, quality), farAway(files, quality), (done, of) => (models = { done, of }))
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
      failed = saving = false
      models = { done: 0, of: 0 }
      fps = 0
    }
  }

  function key(e: KeyboardEvent) {
    const on = e.target as Element
    if (!scene || saving) return
    if (editor && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      return editor.leave()
    }
    if (on.closest('input:not([type=checkbox]), select, textarea')) return
    const onShip = on.tagName === 'CANVAS', ctrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
    if (editor && ctrl && e.key.toLowerCase() === 's') {
      if (editor.count) saving = true
    } else if (!editor?.key(e, onShip) && !section?.key(e) && !((onShip || e.key === 'F6') && scene.key(e))) return
    e.preventDefault()
  }
</script>

<svelte:window onkeydown={key} />

<svelte:document onfullscreenchange={() => { if (!document.fullscreenElement) full = false }} />

<div class={['stack', { full: full && ship }]}>
  <div class="row spread">
    <div class="row title">
      <h1>{ship ? name : '3D view'}</h1>
      {#if ship}
        <p class="row small soft stats">
          <span>{num(count)} {count === 1 ? 'block' : 'blocks'}</span>
          {#if pcu.pcu}<span title={pcu.unknown ? `The PCU of ${num(pcu.unknown)} blocks are not known` : undefined}>{pcu.unknown ? 'at least ' : ''}{num(pcu.pcu)} PCU</span>{/if}
          {#if models.done < models.of}<span title="Loading models">Models {models.done} of {models.of}</span>
          {:else if fps}<span aria-hidden="true">{num(Math.round(fps))} fps</span>{/if}
        </p>
      {/if}
    </div>
    {#if ship}
      <div class="row">
        {#if qualities(files).length}
          <label class="check">Models
            <select bind:value={quality} disabled={!scene} onchange={() => { storeQuality(quality); void load(scene!) }}>
              {#each qualities(files) as q (q.id)}<option value={q.id}>{q.name}</option>{/each}
            </select>
          </label>
        {/if}
        {#if editor}
          <button type="button" title="Ctrl+Z" onclick={() => editor!.undo()} disabled={!editor.canUndo}>Undo</button>
          <button type="button" title="Ctrl+Y" onclick={() => editor!.redo()} disabled={!editor.canRedo}>Redo</button>
        {/if}
        <button type="button" title="C" onclick={() => section?.toggle()} disabled={!scene || (!count && !cut)} aria-pressed={!!cut}>Section</button>
        <button type="button" onclick={() => scene?.reset()} disabled={!scene} title="F6">Reset view</button>
        <button type="button" onclick={() => fill(!full)} aria-pressed={full}>Full screen</button>
        <button type="button" onclick={stats} disabled={!count || open.sharing} title="Weight, thrust, flight time and parts on the Builds page">Stats</button>
        <button type="button" onclick={close}>Open another</button>
        {#if editor}<button type="button" class="primary" title="Ctrl+S" onclick={() => (saving = true)} disabled={!editor.count}>Download</button>
        {:else if ship.main}<button type="button" class="primary" onclick={edit} disabled={!scene}>Edit</button>{/if}
      </div>
    {/if}
  </div>

  {#if !ship}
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
            {:else if !scene}<p class="cover soft" role="status">Drawing the ship…</p>{/if}
            {#if scene}
              <SectionBar bind:this={section} bind:cut {scene} {editor} {count} />
              <ViewCube {scene} />
            {/if}
            <p class="picked small" role="status">
              {#if editor?.status}<b>{editor.status}</b>
              {:else if picked}<b>{picked.name || 'Unknown block'}</b> <span class="soft">{num(picked.count)} in this ship</span>{/if}
            </p>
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
{#if saving && editor && scene}<SaveShip {editor} {scene} opened={open.file} bind:name={open.name} onclose={() => (saving = false)} />{/if}

<style>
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
  .cover { position: absolute; inset: 0; display: grid; place-items: center; margin: auto; pointer-events: none; }
  .picked { position: absolute; left: 10px; bottom: 10px; max-width: calc(100% - 20px); padding: 6px 12px; border-radius: 8px; background: var(--raised); border: 1px solid var(--line); pointer-events: none; }
  /* Its size does not follow the numbers. Otherwise the buttons wrap when they grow, and the view jumps while building. */
  .title { flex: 1 1 560px; min-width: 0; flex-wrap: nowrap; gap: 16px; }
  .title h1 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .stats { flex: none; flex-wrap: nowrap; gap: 14px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .stats span { flex: none; }
  @media (max-width: 720px) {
    .title { flex-basis: 100%; flex-direction: column; align-items: stretch; gap: 2px; }
    .stats { overflow: hidden; gap: 6px; }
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
