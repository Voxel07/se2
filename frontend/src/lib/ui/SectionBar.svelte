<script lang="ts">
  import type { Cut } from '../edit.ts'
  import type { Editor } from '../editor.svelte.ts'
  import { num } from '../format.ts'
  import type { Ship3D } from '../ship3d.ts'

  /** cut is only to be read outside. */
  let { scene, editor, count, cut = $bindable() }: { scene: Ship3D; editor?: Editor; count: number; cut?: Cut } = $props()

  // As the pilot sees it.
  const sides = $derived.by(() => {
    const { front, right, top } = scene.sides()
    const back = ([axis, way]: typeof top): typeof top => [axis, -way]
    return { top, bottom: back(top), front, back: back(front), left: back(right), right }
  })
  type Side = keyof typeof sides
  let side = $state<Side>('top')
  const [from, to] = $derived((void count, scene.extent(sides[side][0])))

  function set(next?: Cut) {
    cut = next
    scene.section(next)
    editor?.recut()
  }
  const go = (at: number) => cut && set({ ...cut, at: Math.min(to, Math.max(from, at)) })
  function hide(next: Side) {
    // The other half of the same section, or a new one through the middle.
    const same = cut && sides[next][0] === cut.axis, [axis, way] = sides[next]
    side = next
    const [lo, hi] = scene.extent(axis)
    set({ axis, side: way, at: same ? cut!.at : Math.round((lo + hi) / 2) })
  }
  export function toggle() {
    if (cut) set()
    else if (count) hide(side)
  }
  /** Returns whether the key means something here. */
  export function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
    if (e.key.toLowerCase() === 'c') toggle()
    else if (cut && e.key === ',') go(cut.at - cut.side)
    else if (cut && e.key === '.') go(cut.at + cut.side)
    else return false
    return true
  }
</script>

{#if cut}
  <div class="section small" role="group" aria-label="Section">
    <label>Hide <select value={side} onchange={(e) => { hide(e.currentTarget.value as Side); scene.focus() }}>
      {#each Object.keys(sides) as s (s)}<option>{s}</option>{/each}
    </select></label>
    <!-- The canvas gets the keys back after the mouse was used here. -->
    <input type="range" min={from} max={to} value={cut.at} oninput={(e) => go(e.currentTarget.valueAsNumber)} onpointerup={() => scene.focus()}
      aria-label="Place of the section" aria-valuetext="{num((cut.at - from) / 4)} metres" title=", and ." />
    <span class="n">{num((cut.at - from) / 4)} m</span>
    <button type="button" class="plain" onclick={() => { toggle(); scene.focus() }} aria-label="Show all of the ship" title="C">✕</button>
  </div>
{/if}

<style>
  .section {
    position: absolute; left: 10px; top: 10px; width: min(420px, calc(100% - 140px)); display: flex; align-items: center; gap: 8px;
    padding: 4px 4px 4px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--raised);
  }
  label { display: flex; align-items: center; gap: 6px; }
  .section select { width: auto; min-height: 32px; padding: 2px 6px; }
  input { flex: 1 1 60px; }
  .n { min-width: 6ch; text-align: right; }
  button { min-height: 32px; padding: 2px 10px; }
  @media (max-width: 560px) {
    .section { flex-wrap: wrap; justify-content: space-between; gap: 0 4px; width: calc(100% - 98px); padding-left: 8px; }
    input { order: 1; flex-basis: 100%; margin-right: 8px; }
  }
</style>
