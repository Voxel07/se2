<script lang="ts">
  import { untrack } from 'svelte'
  import { api } from '../api.ts'
  import { assigned } from '../calc.ts'
  import { num } from '../format.ts'
  import { planBlocks } from '../shipstats.ts'
  import { app, attempt } from '../state.svelte.ts'
  import type { BlueprintResult, PlanBlock } from '../types.ts'
  import BlueprintPicker from './BlueprintPicker.svelte'
  import Dialog from './Dialog.svelte'

  /** onimport gets the file if it is to be saved with the build. `into` is what the build has so far. */
  let { onclose, onimport, action, into }: { onclose: () => void; onimport: (name: string, blocks: PlanBlock[], file?: File) => void; action: string; into?: { blocks: boolean; ship: boolean } } = $props()

  let busy = $state(false)
  // In a build with other blocks, the ship is only a part of it.
  let keep = $state(untrack(() => !into?.blocks && !into?.ship))
  let result = $state.raw<{ file: File; name: string; blocks: PlanBlock[]; unmatched: BlueprintResult['blocks']; unknown: number; total: number }>()

  async function read(file: File, name?: string) {
    busy = true
    const r = await attempt(() => api.readBlueprint(file))
    busy = false
    if (!r) return
    result = { file, name: name ?? r.name, ...planBlocks(r.blocks, app.entries), unknown: r.unknown, total: r.total }
  }
  const loose = $derived(result?.blocks.reduce((n, b) => n + (b.dirs ? b.count - assigned(b) : 0), 0) ?? 0)
  const thrusters = $derived(result?.blocks.reduce((n, b) => n + (b.dirs ? b.count : 0), 0) ?? 0)
  const matched = $derived(result ? result.blocks.reduce((n, b) => n + b.count, 0) - result.unmatched.reduce((n, b) => n + b.count, 0) : 0)
</script>

<Dialog title="Import a blueprint" {onclose}>
  <div class="stack">
    {#if result}
      <p><b>{result.name}</b>: {num(matched)} of {num(result.total)} blocks recognised.</p>
      {#if result.unmatched.length}
        <div class="note stack small">
          <p class="warn">The wiki has no page for these blocks yet, so they add no weight or parts. They stay in the build and count as soon as {app.me.admin ? 'you add them on the Data page under the same name' : 'an administrator accepts them. You can suggest them on the Data page under the same name'}.</p>
          <ul>{#each result.unmatched as b (b.name)}<li>{num(b.count)} × {b.name}</li>{/each}</ul>
        </div>
      {/if}
      {#if result.unknown}<p class="warn small">{num(result.unknown)} blocks are unknown to the planner, for example from mods or a newer game version.</p>{/if}
      {#if loose}
        <p class="warn small">{num(loose)} of {num(thrusters)} thrusters come in without a direction{loose === thrusters ? ', because the ship has no cockpit to tell which way is forward' : ''}. Set it on the Build tab so they count as lift.</p>
      {:else if thrusters}
        <p class="soft small">All {num(thrusters)} thrusters come in with their direction, as seen from the cockpit.</p>
      {/if}
      <label class="check"><input type="checkbox" bind:checked={keep} />Save the blueprint with the build, to open it in the 3D view{into?.ship ? '. It replaces the ship that is there' : ''}</label>
      <div class="row">
        <button type="button" class="primary" disabled={!result.blocks.length} onclick={() => onimport(result!.name, result!.blocks, keep ? result!.file : undefined)}>{action}</button>
        <button type="button" onclick={() => (result = undefined)}>Choose another</button>
      </div>
    {:else}
      <BlueprintPicker {busy} onpick={read} />
    {/if}
  </div>
</Dialog>
