<script lang="ts">
  import { onDestroy } from 'svelte'
  import type { Cells } from '../edit.ts'
  import type { Ship3D } from '../ship3d.ts'
  import { cubeSides, onScreen, sideStyle } from '../viewcube.ts'

  let { scene }: { scene: Ship3D } = $props()

  const SIZE = 60, AXES = ['X', 'Y', 'Z']
  /** Where right, up and towards the viewer are in the ship. */
  let eye = $state.raw<[Cells, Cells, Cells]>([[1, 0, 0], [0, 1, 0], [0, 0, 1]])
  // svelte-ignore state_referenced_locally
  const mine = scene
  mine.onlook = (e) => (eye = e)
  onDestroy(() => (mine.onlook = undefined))

  const sides = $derived(cubeSides(scene.sides()))
  const cube = $derived.by(() => {
    const [x, y, z] = [0, 1, 2].map((a) => onScreen([0, 1, 2].map((n) => Number(n === a)) as Cells, eye))
    // The page counts down where the ship counts up.
    return `matrix3d(${x},0,${y.map((v) => -v)},0,${z},0,0,0,0,1)`
  })
  /** The axes run along three edges of the cube and a little further, clear of the names. */
  const lines = $derived(AXES.map((name, a) => {
    const at = (far: number) => onScreen([0, 1, 2].map((n) => (n === a ? far : -SIZE / 2)) as Cells, eye)
    const way = onScreen([0, 1, 2].map((n) => Number(n === a)) as Cells, eye)
    // An edge can be seen with one of its two sides.
    const front = [0, 1, 2].some((n) => n !== a && onScreen([0, 1, 2].map((m) => -Number(m === n)) as Cells, eye)[2] > 1e-3)
    return { name, from: at(-SIZE / 2), to: at(SIZE * 0.68), text: at(SIZE * 0.8), front, seen: Math.hypot(way[0], way[1]) > 0.3 }
  }))

  // A drag turns the view, as in Fusion. A click goes to the side.
  let from: { x: number; y: number } | undefined
  let dragged = false
  function down(e: PointerEvent) {
    if (e.button || !e.isPrimary) return
    from = { x: e.clientX, y: e.clientY }
    dragged = false
  }
  function drag(e: PointerEvent) {
    if (!from || !e.isPrimary) return
    const x = e.clientX - from.x, y = e.clientY - from.y
    if (!dragged && Math.hypot(x, y) < 5) return
    // Only now, because a click would go to the whole cube otherwise.
    if (!dragged) (e.currentTarget as Element).setPointerCapture(e.pointerId)
    dragged = true
    from = { x: e.clientX, y: e.clientY }
    scene.orbit(-x * 0.012, -y * 0.012)
  }
  function go(way: Cells) {
    if (!dragged) scene.lookFrom(way)
    dragged = false
  }
</script>

<svelte:window onpointerup={() => (from = undefined)} onpointercancel={() => (from = undefined)} />

{#snippet axes(front: boolean)}
  <svg viewBox="-60 -60 120 120" aria-hidden="true">
    {#each lines as l, a (l.name)}
      {#if l.seen && l.front === front}
        <g class="axis{a}"><line x1={l.from[0]} y1={l.from[1]} x2={l.to[0]} y2={l.to[1]} /><text x={l.text[0]} y={l.text[1]}>{l.name}</text></g>
      {/if}
    {/each}
  </svg>
{/snippet}

<div class="viewcube" role="group" aria-label="Look at the ship from a side" onpointerdown={down} onpointermove={drag}>
  {@render axes(false)}
  <div class="cube" style:transform={cube}>
    {#each sides as s (s.name)}
      <div class="side" style:transform={sideStyle(s, SIZE / 2)}>
        {#each s.parts as part, n (n)}
          <!-- The keyboard gets the six sides, the mouse the edges and corners, too. -->
          <button type="button" tabindex={n === 4 ? 0 : -1} aria-hidden={n !== 4} aria-label={n === 4 ? s.name : undefined}
            title={n === 4 ? `${s.name}, along ${AXES[s.axis]}` : undefined} onclick={() => go(part)}></button>
        {/each}
        <span aria-hidden="true">{s.name}</span>
      </div>
    {/each}
  </div>
  <!-- Edges that can be seen lie over the cube. -->
  <div class="over">{@render axes(true)}</div>
</div>

<style>
  /* Beside the button for the full screen, or under it where there is little room. */
  .viewcube { position: absolute; right: 56px; top: 6px; width: 120px; height: 120px; touch-action: none; user-select: none; pointer-events: none; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .over { position: absolute; inset: 0; pointer-events: none; }
  .cube { position: absolute; left: 50%; top: 50%; width: 0; height: 0; transform-style: preserve-3d; }
  .side {
    position: absolute; left: -30px; top: -30px; width: 60px; height: 60px; display: grid; grid-template: 13px 1fr 13px / 13px 1fr 13px;
    backface-visibility: hidden; background: var(--raised); border: 1px solid var(--soft); pointer-events: auto; cursor: pointer;
  }
  .side span { position: absolute; inset: 0; display: grid; place-items: center; font: 600 0.72rem var(--display); pointer-events: none; }
  .side button { min-height: 0; padding: 0; border: 0; border-radius: 0; background: none; }
  .side button:hover { background: color-mix(in srgb, var(--accent) 45%, transparent); }
  .side button:focus-visible { outline-offset: 8px; }
  line { stroke-width: 2; stroke: currentColor; }
  text { font: 700 11px var(--display); text-anchor: middle; dominant-baseline: central; fill: currentColor; }
  .axis0 { color: var(--bad); }
  .axis1 { color: var(--good); }
  .axis2 { color: light-dark(#2a5fd0, #7fb0ff); }
  @media (max-width: 560px) { .viewcube { right: 2px; top: 54px; scale: 0.7; transform-origin: top right; } }
</style>
