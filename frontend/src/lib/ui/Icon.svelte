<script lang="ts">
  import type { Entry } from '../types.ts'
  let { entry, name = entry?.name ?? '?', size = 36 }: { entry: Entry | undefined; name?: string; size?: number } = $props()
  let failed = $state(false)
</script>

<span class="icon" style:width="{size}px" style:height="{size}px" aria-hidden="true">
  {#if entry?.hasIcon && !failed}
    <img src="/api/icons/{encodeURIComponent(entry.slug)}" alt="" loading="lazy" width={size} height={size} onerror={() => (failed = true)} />
  {:else}
    {name.slice(0, 1)}
  {/if}
</span>

<style>
  .icon { flex: none; display: grid; place-items: center; border-radius: 6px; background: var(--raised); color: var(--soft); font-family: var(--display); overflow: hidden; }
  img { width: 100%; height: 100%; object-fit: contain; }
</style>
