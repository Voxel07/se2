<script lang="ts">
  import { flip } from 'svelte/animate'
  import { fly } from 'svelte/transition'
  import { app, closeToast } from '../state.svelte.ts'

  /** An alert that stays for as long as it is given. */
  let { lasting }: { lasting?: string } = $props()
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const list = $derived([...(lasting ? [{ id: 0, text: lasting, bad: true, undo: undefined }] : []), ...app.toasts])

  // A popover is drawn above an open dialog, if it is shown after it.
  let box: HTMLElement
  $effect(() => {
    if (!list.length) return
    if (box.matches(':popover-open')) box.hidePopover()
    box.showPopover()
  })
</script>

<div class="toasts" popover="manual" bind:this={box}>
  {#each list as t (t.id)}
    <div class={['toast', t.bad && 'error']} role={t.bad ? 'alert' : 'status'} transition:fly={{ x: 32, duration: calm ? 0 : 200 }} animate:flip={{ duration: calm ? 0 : 200 }}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />{#if t.bad}<path d="M12 7.5v5M12 16v.1" />{:else}<path d="m8 12.3 2.8 2.7L16 9.5" />{/if}
      </svg>
      <span>{t.text}</span>
      {#if t.undo}<button type="button" class="plain undo" onclick={() => { t.undo!(); closeToast(t.id) }}>Undo</button>{/if}
      {#if t.id}<button type="button" class="plain" aria-label="Close message" onclick={() => closeToast(t.id)}>✕</button>{/if}
    </div>
  {/each}
</div>

<style>
  /* Below the header, so that its buttons stay free. */
  .toasts {
    position: fixed; inset: 70px 16px auto auto; margin: 0; padding: 0; border: 0; background: none; overflow: visible;
    width: max-content; max-width: min(420px, calc(100vw - 32px)); pointer-events: none;
  }
  .toasts:popover-open { display: grid; gap: 8px; justify-items: end; }
  /* Looks like a filled alert in Material UI. */
  .toast {
    display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 6px 8px 6px 16px; border-radius: 4px; pointer-events: auto;
    background: #2e7d32; color: #fff; font-size: 0.875rem; font-weight: 500; overflow-wrap: anywhere;
    box-shadow: 0 3px 5px -1px #0003, 0 6px 10px #00000024, 0 1px 18px #0000001f;
  }
  .toast.error { background: #d32f2f; }
  .toast svg { flex: none; }
  button { min-height: 32px; padding: 4px 8px; color: inherit; }
  .undo { font-weight: 700; text-decoration: underline; }
  button:hover:not(:disabled) { border-color: transparent; background: #ffffff26; }
  button:focus-visible { outline-color: #fff; }
</style>
