<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements'
  import { ICONS } from '../icons.ts'

  /** keys is the shortcut. more explains what the label alone does not say. */
  let { icon, label, keys, more, ...rest }: { icon: keyof typeof ICONS; label: string; keys?: string; more?: string } & HTMLButtonAttributes = $props()

  const id = $props.id()
  let button = $state<HTMLElement>()
  let tip = $state<HTMLElement>()
  let shown = $state(false)
  let place = $state({ x: 0, y: 0 })
  $effect(() => {
    if (!shown || !tip || !button) return
    // Below the middle of the button, but always inside the window.
    const b = button.getBoundingClientRect(), t = tip.getBoundingClientRect(), space = 6
    const below = b.bottom + space + t.height <= innerHeight
    place = { x: Math.max(space, Math.min(document.documentElement.clientWidth - t.width - space, b.left + (b.width - t.width) / 2)), y: below ? b.bottom + space : b.top - space - t.height }
  })
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') shown = false }} onscroll={() => (shown = false)} />

<!-- Around the button, because one that is switched off gets no events itself. -->
<span bind:this={button} role="presentation" onpointerenter={(e) => (shown = e.pointerType === 'mouse')} onpointerleave={() => (shown = false)} onpointerdown={() => (shown = false)}
  onfocusin={(e) => (shown = (e.target as Element).matches(':focus-visible'))} onfocusout={() => (shown = false)}>
  <button type="button" aria-label={label} aria-keyshortcuts={keys?.replace('Ctrl', 'Control')} aria-describedby={more ? id : undefined} {...rest}>
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={ICONS[icon]} /></svg>
  </button>
  {#if more}<span {id} hidden>{more}</span>{/if}
  {#if shown}
    <span bind:this={tip} class="tip" aria-hidden="true" style:left="{place.x}px" style:top="{place.y}px">
      <span>{label}{#if keys}<kbd>{keys}</kbd>{/if}</span>
      {#if more}<span class="more">{more}</span>{/if}
    </span>
  {/if}
</span>

<style>
  span { display: inline-flex; }
  span[hidden] { display: none; }
  button { width: 40px; height: 40px; padding: 0; flex: none; }
  svg { fill: currentColor; }
  .tip {
    position: fixed; z-index: 30; display: grid; gap: 2px; width: max-content; max-width: min(260px, calc(100vw - 12px)); padding: 6px 10px; border-radius: 6px;
    background: var(--ink); color: var(--bg); font-size: 0.8125rem; font-weight: 550; line-height: 1.35; pointer-events: none; animation: tip 0.12s 0.25s backwards;
  }
  .tip > span { align-items: center; gap: 8px; }
  .more { font-weight: 400; }
  kbd { padding: 0 5px; border: 1px solid; border-radius: 4px; font: inherit; font-size: 0.75rem; opacity: 0.75; }
  @keyframes tip { from { opacity: 0; } }
</style>
