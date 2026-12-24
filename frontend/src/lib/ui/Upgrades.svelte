<script lang="ts">
  import { applyUpgrade, type Outcome, type Upgrade } from '../calc.ts'
  import { amount, duration, mass, num } from '../format.ts'
  import type { PlanBlock, PlanData } from '../types.ts'
  import Icon from './Icon.svelte'

  let { title, data, list, readonly, onapply }: {
    title: string
    data: PlanData
    list: Upgrade[]
    readonly: boolean
    onapply: (blocks: PlanBlock[], text: string) => void
  } = $props()

  const NAMES: Record<string, string> = { Electricity: 'Batteries', Hydrogen: 'Hydrogen tanks' }
  const isStorage = (u: Upgrade) => !u.picks[0].entry.data.thruster
  const name = (u: Upgrade) => (isStorage(u) ? NAMES[u.group] : `${u.group} thrusters`)
  function goal(u: Upgrade): string {
    if (u.goal === 'lighter') return isStorage(u) ? 'Less weight, holds at least as much' : 'Less weight, at least the same thrust'
    return isStorage(u) ? 'Holds more, no heavier' : 'More thrust, no heavier'
  }

  interface Row { name: string; now: string; then: string; better: boolean }
  /** What changes. Values that look the same are left out. */
  function rows(u: Upgrade): Row[] {
    const row = (name: string, key: keyof Outcome, show: (n: number) => string, more: boolean): Row[] => {
      const [a, b] = [u.now[key], u.then[key]]
      if (a === undefined || b === undefined || show(a) === show(b)) return []
      return [{ name, now: show(a), then: show(b), better: more ? b > a : b < a }]
    }
    return [
      ...row('Blocks', 'count', num, false),
      ...row('Their weight', 'mass', mass, false),
      ...row('Empty weight', 'empty', mass, false),
      ...(isStorage(u) ? row('Stored', 'strength', (n) => amount(u.group, n), true) : row('Max lift', 'lift', mass, true)),
      ...row('Hover time', 'hover', duration, true),
      ...row('Flight time', 'flight', duration, true),
      ...row('Recharge at a base', 'recharge', duration, false),
    ]
  }
  const blocks = (l: { entry: { name: string }; count: number }[]) => new Intl.ListFormat('en').format(l.map((r) => `${num(r.count)} × ${r.entry.name}`))
</script>

{#if list.length}
  <section class="stack" aria-label={title}>
    <div><h2>{title}</h2>
      <p class="soft small">Other sizes would do better here. Check that there is room for them.</p></div>
    <div class="cards">
      {#each list as u (u.group + u.goal)}
        <article class="panel stack">
          <div><h3>{name(u)}</h3><p class="good small">{goal(u)}</p></div>
          <ul class="stack">
            {#each u.picks as k (k.entry.slug)}
              <li class="pick"><Icon entry={k.entry} />
                <span class="grow"><b class="n">{num(k.count)} ×</b> {k.entry.name}
                  {#if Object.keys(k.dirs).some((d) => d !== 'up')}<span class="soft small dirs">{Object.entries(k.dirs).map(([d, n]) => `${n} ${d}`).join(', ')}</span>{/if}
                </span></li>
            {/each}
          </ul>
          <p class="soft small">Instead of {blocks(u.removed)}.</p>
          <table class="small">
            <thead><tr><td></td><th class="r">Now</th><th class="r">Then</th></tr></thead>
            <tbody>
              {#each rows(u) as r (r.name)}
                <tr><th>{r.name}</th><td class="r n">{r.now}</td><td class={['r n', r.better ? 'good' : 'warn']}>{r.then}</td></tr>
              {/each}
            </tbody>
          </table>
          {#if !readonly}<button type="button" onclick={() => onapply(applyUpgrade($state.snapshot(data.blocks) as PlanBlock[], u), `${name(u)} switched.`)}>Switch to these</button>{/if}
        </article>
      {/each}
    </div>
  </section>
{/if}

<style>
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); gap: 16px; }
  .pick { display: flex; gap: 10px; align-items: center; }
  .dirs { display: block; }
  th, td { padding: 6px 5px; }
  tbody th { font-size: inherit; font-weight: 400; padding-left: 0; }
  :is(th, td):last-child { padding-right: 0; }
  tbody tr:last-child > * { border-bottom: 0; }
  button { justify-self: start; align-self: end; }
</style>
