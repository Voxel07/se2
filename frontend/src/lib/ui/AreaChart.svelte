<script lang="ts" module>
  export interface Series {
    label: string
    color: string
    values: number[]
  }
</script>

<script lang="ts">
  /** `hover` is shared, so that all charts mark the same moment. */
  let { title, note, times, stepMinutes, series, format, hover = $bindable() }: {
    title: string
    note: string
    times: number[]
    stepMinutes: number
    series: Series[]
    format: (n: number) => string
    hover: number | undefined
  } = $props()

  const HEIGHT = 200
  const TOP = 8
  const BOTTOM = 24
  const LEFT = 58
  const HOUR = 3_600_000

  let width = $state(0)
  let here = $state(false)

  /** The next step of 1, 2 or 5 times a power of ten that needs at most four lines. */
  function niceStep(max: number) {
    const raw = Math.max(max, 1) / 4
    const p = 10 ** Math.floor(Math.log10(raw))
    return Math.max(1, [1, 2, 5, 10].find((m) => m * p >= raw)! * p)
  }
  const step = $derived(niceStep(Math.max(...series.flatMap((s) => s.values))))
  const top = $derived(Math.max(1, Math.ceil(Math.max(...series.flatMap((s) => s.values)) / step)) * step)
  const lines = $derived(Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step))

  const last = $derived(times.length - 1)
  const x = (i: number) => LEFT + (i / last) * Math.max(0, width - LEFT - 8)
  const y = (v: number) => TOP + (1 - v / top) * (HEIGHT - TOP - BOTTOM)
  const line = (v: number[]) => v.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(n).toFixed(1)}`).join('')

  const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
  const span = $derived(times[last] - times[0])
  const ticks = $derived.by(() => {
    const room = Math.max(2, Math.floor((width - LEFT) / 75))
    const gap = [HOUR / 6, HOUR / 4, HOUR / 2, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, 48 * HOUR, 120 * HOUR, 240 * HOUR].find((g) => span / g <= room) ?? span
    const out: { at: number; text: string }[] = []
    // Counted from local midnight, so that the labels are round.
    for (let t = new Date(times[0]).setHours(0, 0, 0, 0); t <= times[last]; t += gap) {
      const at = (t - times[0]) / (times[1] - times[0])
      if (at >= 0 && x(at) < width - 20) out.push({ at, text: gap >= 24 * HOUR ? day.format(t) : clock.format(t) })
    }
    return out
  })
  const moment = (i: number) => {
    const end = times[i] + stepMinutes * 60_000
    const from = span > 24 * HOUR ? `${day.format(times[i])}, ${clock.format(times[i])}` : clock.format(times[i])
    return stepMinutes > 1 ? `${from} – ${clock.format(end)}` : from
  }

  function point(e: PointerEvent) {
    const box = (e.currentTarget as Element).getBoundingClientRect()
    const i = Math.round(((e.clientX - box.left - LEFT) / (width - LEFT - 8)) * last)
    hover = Math.min(last, Math.max(0, i))
    here = true
  }
  function leave() {
    hover = undefined
    here = false
  }
  function key(e: KeyboardEvent) {
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key]
    if (move === undefined) return
    e.preventDefault()
    hover = Math.min(last, Math.max(0, (hover ?? last) + move))
    here = true
  }
</script>

<section class="card">
  <header>
    <div>
      <h2>{title}</h2>
      <p>{note}</p>
    </div>
    {#if series.length > 1}
      <ul>{#each series as s (s.label)}<li><i style:background={s.color}></i>{s.label}</li>{/each}</ul>
    {/if}
  </header>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="plot" bind:clientWidth={width} role="group" tabindex="0" aria-label="{title}. Use the arrow keys to read values."
    onpointermove={point} onpointerdown={point} onpointerleave={leave} onkeydown={key} onblur={leave}>
    {#if width}
      <svg {width} height={HEIGHT} aria-hidden="true">
        {#each lines as v (v)}
          <line class="grid" x1={LEFT} x2={width - 8} y1={y(v)} y2={y(v)} />
          <text x={LEFT - 8} y={y(v)} dy="0.32em" text-anchor="end">{format(v)}</text>
        {/each}
        {#each ticks as t (t.at)}<text x={x(t.at)} y={HEIGHT - 6} text-anchor="middle">{t.text}</text>{/each}
        {#each series as s (s.label)}
          <path d="{line(s.values)}L{x(last)},{y(0)}L{x(0)},{y(0)}Z" fill={s.color} opacity={series.length > 1 ? 0.12 : 0.3} />
          <path d={line(s.values)} fill="none" stroke={s.color} stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" />
        {/each}
        {#if hover !== undefined}
          <line class="cross" x1={x(hover)} x2={x(hover)} y1={TOP} y2={y(0)} />
          {#each series as s (s.label)}<circle cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.color} />{/each}
        {/if}
      </svg>
    {/if}
    {#if here && hover !== undefined}
      <div class={['tip', x(hover) > width / 2 && 'flip']} role="status" style:left="{x(hover)}px">
        <b>{moment(hover)}</b>
        {#each series as s (s.label)}<span><i style:background={s.color}></i><span>{s.label}</span><strong>{format(s.values[hover])}</strong></span>{/each}
      </div>
    {/if}
  </div>
</section>

<style>
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 16px; padding: 18px 20px 12px; }
  h2 { font-size: 1.15rem; }
  p, li { font-size: 0.875rem; color: var(--soft); }
  ul { display: flex; flex-wrap: wrap; gap: 2px 14px; align-content: start; }
  li { display: flex; align-items: center; gap: 6px; }
  i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
  .plot { position: relative; margin: 0 12px 12px 8px; height: 200px; border-radius: 6px; touch-action: pan-y; }
  svg { display: block; position: absolute; }
  text { font-size: 12px; fill: var(--soft); font-variant-numeric: tabular-nums; }
  .grid { stroke: var(--line); }
  .cross { stroke: var(--soft); opacity: 0.6; }
  circle { stroke: var(--panel); stroke-width: 2; }
  .tip {
    position: absolute; top: 4px; margin-left: 12px; z-index: 2; pointer-events: none; display: grid; gap: 4px; min-width: 130px; width: max-content;
    padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); font-size: 0.8125rem; box-shadow: 0 8px 20px #0003;
  }
  .tip.flip { transform: translateX(-100%); margin-left: -12px; }
  .tip b { font-weight: 550; }
  .tip > span { display: flex; align-items: center; gap: 8px; color: var(--soft); }
  .tip i { width: 3px; height: 14px; border-radius: 2px; }
  .tip strong { margin-left: auto; padding-left: 12px; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
</style>
