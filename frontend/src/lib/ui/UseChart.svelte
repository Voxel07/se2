<script lang="ts" module>
  /** One use of what a bar shows. */
  export interface Part { name: string; value: number; color: 'thrust' | 'ice' | 'other' }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Resource } from '../calc.ts'
  import { rate } from '../format.ts'

  interface Row { name: string; value: number; bad?: boolean; parts?: Part[] }
  let { title, resource, rows, figures = [], available, children }: {
    title: string
    resource: Resource
    /** What is used. All rows have the same parts, or none. */
    rows: Row[]
    /** Shown above the bars. For amounts, which cannot share the scale of the bars. */
    figures?: { name: string; value: string }[]
    /** What there is to use. Gets the first bar, and a line through the others. */
    available?: { name: string; value: number }
    /** Goes below the numbers. */
    children?: Snippet
  } = $props()

  const top = $derived(Math.max(available?.value ?? 0, ...rows.map((r) => r.value)))
  const share = (n: number) => (top > 0 ? (n / top) * 100 : 0)
  const parts = $derived(rows[0]?.parts ?? [])
</script>

<section class="panel stack" aria-label={title}>
  <h2>{title}</h2>
  {#if figures.length}
    <div class="held">
      {#each figures as x (x.name)}<p><span class="soft small">{x.name}</span><span class="n big">{x.value}</span></p>{/each}
    </div>
  {/if}
  <dl>
    {#if available}
      <dt class="small soft">{available.name}</dt>
      <dd><div class="track"><div class="fill in" style:width="{share(available.value)}%"></div></div>
        <span class="n">{rate(resource, available.value)}</span></dd>
    {/if}
    {#each rows as r (r.name)}
      <dt class="small soft">{r.name}</dt>
      <dd>
        <div class="track">
          <div class="fill" style:width="{share(r.value)}%">
            {#each (r.parts ?? [{ name: r.name, value: r.value, color: 'thrust' as const }]).filter((p) => p.value > 0) as p (p.name)}
              <div class={p.color} style:flex-grow={p.value} title="{p.name}: {rate(resource, p.value)}"></div>
            {/each}
          </div>
          {#if available && available.value > 0}<div class="mark" style:left="{share(available.value)}%"></div>{/if}
        </div>
        <span class={['n', r.bad && 'bad']}>{rate(resource, r.value)}</span>
      </dd>
    {/each}
  </dl>
  <!-- Explains the colours, and has the numbers for those who cannot tell them apart. -->
  {#if parts.length}
    <table class="small">
      <thead><tr><th>Used by</th>{#each rows as r (r.name)}<th class="r">{r.name}</th>{/each}</tr></thead>
      <tbody>
        {#each parts as p, i (p.name)}
          <tr><th><span class="key {p.color}"></span>{p.name}</th>{#each rows as r (r.name)}<td class="r n">{rate(resource, r.parts![i].value)}</td>{/each}</tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {@render children?.()}
</section>

<style>
  /* Checked against each other for colour blindness on the panel colours. */
  section { --in: light-dark(#257de0, #338ced); --thrust: light-dark(#f47230, #e76624); --ice: light-dark(#00b894, #00a888); --other: light-dark(#c2408f, #b83c94); }
  .in { background: var(--in); }
  .thrust { background: var(--thrust); }
  .ice { background: var(--ice); }
  .other { background: var(--other); }
  .held { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 14px; }
  p { display: grid; }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 14px; margin: 0; align-items: center; }
  dd { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) 80px; gap: 10px; align-items: center; }
  dd .n { font-size: 0.9375rem; }
  .big { font-size: 1.4rem; line-height: 1.3; }
  .track { position: relative; height: 30px; border-left: 1px solid var(--line); }
  .fill { position: absolute; top: 7px; height: 16px; border-radius: 0 4px 4px 0; display: flex; gap: 2px; overflow: hidden; }
  /* However small, a part can still be seen. */
  .fill > * { flex-basis: 0; min-width: 2px; }
  .mark { position: absolute; top: 0; height: 100%; border-left: 1.5px dashed var(--soft); }
  th, td { padding: 6px 5px; }
  thead th, tbody th { font-size: inherit; }
  tbody th { font-weight: 400; color: var(--ink); }
  thead th:first-child { padding-left: 0; }
  th:last-child, td:last-child { padding-right: 0; }
  tbody tr:last-child > * { border-bottom: 0; }
  /* A name on two lines stays beside its colour. */
  tbody th { padding-left: 17px; }
  .key { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin: 0 7px 0 -17px; }
  @media (prefers-reduced-motion: no-preference) { .fill, .mark { transition: width 0.25s ease, left 0.25s ease; } }
</style>
