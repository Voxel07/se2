<script lang="ts">
  import type { LoadLimit, Weight } from '../calc.ts'
  import { mass } from '../format.ts'
  let { w, limit }: { w: Weight; limit: LoadLimit | undefined } = $props()

  const top = $derived(Math.max(w.full, limit?.hoverMass ?? 0, 1) * 1.06)
  const at = (kg: number) => `${(kg / top) * 100}%`
</script>

<figure>
  <div class="meter" role="img" aria-label="Empty {mass(w.empty)}, now {mass(w.loaded)}, full {mass(w.full)}{limit ? `, lift limit ${mass(limit.hoverMass)}` : ''}">
    <div class="ship" style:width={at(w.empty)}></div>
    <div class="load" style:left={at(w.empty)} style:width={at(w.loaded - w.empty)}></div>
    <div class="space" style:left={at(w.loaded)} style:width={at(w.full - w.loaded)}></div>
    {#if limit && limit.hoverMass > 0}
      <div class="limit safe" style:left={at(limit.safeMass)}></div>
      <div class="limit" style:left={at(limit.hoverMass)}></div>
    {/if}
  </div>
  <figcaption>
    <span><i class="ship"></i>Empty ship <b class="n">{mass(w.empty)}</b></span>
    <span><i class="load"></i>Cargo now <b class="n">{mass(w.loaded - w.empty)}</b></span>
    {#if w.full > w.loaded}<span><i class="space"></i>Free cargo space <b class="n">{mass(w.full - w.loaded)}</b></span>{/if}
    {#if limit}
      <span><i class="line safe"></i>Limit with reserve <b class="n">{mass(limit.safeMass)}</b></span>
      <span><i class="line"></i>Absolute limit <b class="n">{mass(limit.hoverMass)}</b></span>
    {/if}
  </figcaption>
</figure>

<style>
  figure { margin: 0; display: grid; gap: 12px; }
  .meter { position: relative; height: 56px; border-radius: 8px; background: var(--raised); overflow: hidden; }
  .meter > * { position: absolute; top: 0; bottom: 0; }
  .ship { background: var(--soft); }
  .load { background: var(--accent); }
  .space { background: repeating-linear-gradient(135deg, var(--accent) 0 2px, transparent 2px 9px); }
  .limit { width: 4px; margin-left: -2px; background: var(--bad); box-shadow: 0 0 0 1px var(--panel); }
  .limit.safe, .line.safe { background: var(--warn); }
  figcaption { display: flex; flex-wrap: wrap; gap: 6px 20px; font-size: 0.875rem; color: var(--soft); }
  figcaption span { display: inline-flex; align-items: center; gap: 7px; }
  figcaption b { color: var(--ink); }
  i { width: 14px; height: 14px; border-radius: 3px; flex: none; }
  i.line { width: 4px; background: var(--bad); }
</style>
