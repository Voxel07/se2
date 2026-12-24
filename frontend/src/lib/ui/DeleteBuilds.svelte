<script lang="ts">
  import { num } from '../format.ts'
  import Dialog from './Dialog.svelte'

  /** Asks before several builds are deleted. onconfirm deletes them. */
  let { names, onconfirm, onclose }: { names: string[]; onconfirm: () => Promise<unknown>; onclose: () => void } = $props()
  const SHOWN = 8
  let busy = $state(false)
  const what = $derived(names.length === 1 ? '1 build' : `${num(names.length)} builds`)
  async function run() {
    busy = true
    await onconfirm()
    busy = false
    onclose()
  }
</script>

<Dialog title="Delete {what}?" {onclose}>
  <div class="stack">
    <ul>
      {#each names.slice(0, SHOWN) as n, i (i)}<li>{n}</li>{/each}
      {#if names.length > SHOWN}<li class="soft">and {num(names.length - SHOWN)} more</li>{/if}
    </ul>
    <p>Their ships and links stop working for everyone. This cannot be undone.</p>
    <div class="row">
      <button type="button" class="danger" disabled={busy} onclick={run}>{busy ? 'Deleting…' : `Delete ${what}`}</button>
      <button type="button" disabled={busy} onclick={onclose}>Keep them</button>
    </div>
  </div>
</Dialog>

<style>
  ul { list-style: disc; padding-left: 20px; overflow-wrap: anywhere; }
</style>
