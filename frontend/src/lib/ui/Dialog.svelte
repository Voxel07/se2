<script lang="ts">
  import type { Snippet } from 'svelte'
  let { title, onclose, children, wide = false }: { title: string; onclose: () => void; children: Snippet; wide?: boolean } = $props()
  const open = (el: HTMLDialogElement) => el.showModal()
</script>

<dialog {@attach open} class={{ wide }} {onclose} aria-labelledby="dialog-title">
  <header class="row spread">
    <h2 id="dialog-title">{title}</h2>
    <button type="button" class="plain" onclick={onclose} aria-label="Close">✕</button>
  </header>
  {@render children()}
</dialog>

<style>
  dialog { width: min(560px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); overflow-y: auto; border: 1px solid var(--line); border-radius: 14px; background: var(--panel); color: var(--ink); padding: 0 20px 20px; }
  dialog.wide { width: min(860px, calc(100vw - 24px)); }
  dialog::backdrop { background: rgb(4 14 18 / 0.6); }
  header { position: sticky; top: 0; z-index: 1; background: var(--panel); padding: 14px 0; flex-wrap: nowrap; }
</style>
