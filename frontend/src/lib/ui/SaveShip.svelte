<script lang="ts">
  import { api } from '../api.ts'
  import type { Editor } from '../editor.svelte.ts'
  import { num } from '../format.ts'
  import { pcuOf } from '../pcu.ts'
  import type { Ship3D } from '../ship3d.ts'
  import { app, attempt } from '../state.svelte.ts'
  import Dialog from './Dialog.svelte'

  let { editor, scene, opened, name = $bindable(), onclose }: {
    editor: Editor; scene: Ship3D; opened?: { file: File; info?: File }; name: string; onclose: () => void
  } = $props()

  let busy = $state(false)
  let done = $state(false)

  const ship = $derived(editor.ship)
  const loose = $derived(ship.loose())
  const overlaps = $derived(ship.overlaps())
  const pcu = $derived(pcuOf(ship.tally(), app.entries).pcu)

  async function save(e: SubmitEvent) {
    e.preventDefault()
    busy = true
    const zip = await attempt(async () => api.editBlueprint({ ...ship.changes(), name: name.trim(), pcu }, await scene.picture(), opened))
    busy = false
    if (!zip) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(zip)
    a.download = `${name.trim().replace(/[<>:"/\\|?*]/g, '-')}.zip`
    a.click()
    // Some browsers read it only after a moment.
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    ship.markSaved()
    done = true
  }
  function show(blocks: number[]) {
    onclose()
    editor.use('select')
    editor.select(blocks)
  }
</script>

<Dialog title="Download blueprint" {onclose}>
  <form class="stack" onsubmit={save}>
    <label class="field"><span>Name</span><input bind:value={name} required maxlength="100" /></label>
    <p class="small soft">{num(ship.count)} {ship.count === 1 ? 'block' : 'blocks'}{pcu ? `, ${num(pcu)} PCU` : ''}</p>
    {#if overlaps.length}
      <p class="note warn small row spread">
        <span>{num(overlaps.length)} blocks take up the same place as others. The game does not load such a ship.</span>
        <button type="button" onclick={() => show(overlaps)}>Select them</button>
      </p>
    {/if}
    {#if loose.length}
      <p class="note warn small row spread">
        <span>{num(loose.length)} {loose.length === 1 ? 'block is' : 'blocks are'} not held by the rest of the ship and will fall off.</span>
        <button type="button" onclick={() => show(loose)}>Select them</button>
      </p>
    {/if}
    <button class="primary" disabled={busy || !name.trim() || !ship.count}>{busy ? 'Writing…' : 'Download'}</button>
    {#if done}
      <div class="stack small" role="status">
        <p class="good">The blueprint is downloaded.</p>
        <p>Unpack the zip file into <code>%AppData%\SpaceEngineers2\AppData\Blueprints</code>, so that this folder has a folder with the ship's name. Then open your blueprints in the game.</p>
      </div>
    {/if}
  </form>
</Dialog>

<style>
  code { overflow-wrap: anywhere; background: var(--raised); padding: 1px 5px; border-radius: 4px; }
</style>
