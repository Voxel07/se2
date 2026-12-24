<script lang="ts">
  import { api } from '../api.ts'
  import type { Editor, Tool } from '../editor.svelte.ts'
  import { num, splitSize } from '../format.ts'
  import { app, attempt } from '../state.svelte.ts'
  import type { Entry } from '../types.ts'
  import Icon from './Icon.svelte'

  let { editor }: { editor: Editor } = $props()

  // The keys are those of Autodesk Fusion, as far as it has one for the same thing.
  const TOOLS: [Tool, string, string][] = [['place', 'Place', 'S'], ['select', 'Select', 'M'], ['paint', 'Paint', 'A'], ['remove', 'Remove', 'Del']]
  const KEYS: [string, string][] = [
    ['S', 'Search a block, Enter takes the first'], ['Ctrl+K', 'Leave the search, so that keys work on the ship'], ['M', 'Select and move'], ['Shift+click', 'Select more'], ['Shift+drag, 1', 'Draw a window around blocks'], ['A', 'Paint'], ['Del', 'Remove'],
    ['Arrows', 'Move the block'], ['Page up, down', 'Move it up or down'],
    ['R, T, F', 'Turn, tilt, roll, with Shift the other way'], ['J', 'Turn it to connect conveyors, again for the next way'], ['Drag a corner', 'Turn the block'], ['Drag', 'Place a line of blocks'], ['Enter', 'Place'], ['Esc', 'Stop'],
    ['Ctrl+C, X, V', 'Copy, cut, paste'], ['Ctrl+Z, Y', 'Undo, redo'], ['Ctrl+S', 'Save'],
    ['C', 'Section view: cut the ship open, or close it'], [', and .', 'Move the section'], ['Middle button', 'Move the view'], ['Shift+middle', 'Turn the view'], ['Drag beside the ship', 'Turn the view'], ['Two fingers', 'Move and zoom'], ['Wheel', 'Zoom'], ['Shift+arrows', 'Turn the view'], ['F6', 'See all'],
  ]
  const COMMON = ['#e6e9ea', '#8c9499', '#3a4247', '#14181a', '#c4342b', '#e07b1f', '#e3b719', '#3f8f46', '#1f7f95', '#2a4f9e']

  const names = $derived(editor.names)
  let search = $state<HTMLInputElement>()
  let query = $state('')
  let category = $state('')
  let shown = $state(60)
  let later = $state.raw<string[]>([])
  attempt(api.placeable).then((b) => {
    editor.names = b?.names ?? []
    later = b?.later ?? []
  })
  let searched = 0
  $effect(() => {
    // Once for each time. The field also comes back with the tool, and must not take the keys then.
    if (!search || editor.searches === searched) return
    searched = editor.searches
    search.select()
  })
  function enter(e: KeyboardEvent) {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    if (e.key === 'Enter' && found[0]) editor.pick(found[0].name)
    editor.toShip()
  }

  interface Item { name: string; entry?: Entry }
  const items = $derived.by(() => {
    const entries = new Map(app.entries.filter((e) => e.kind === 'block').map((e) => [e.name, e]))
    return names.map((name): Item => ({ name, entry: entries.get(name) })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  })
  const categories = $derived([...new Set(items.flatMap((i) => i.entry?.category || []))].sort())
  const found = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const text = (i: Item) => ` ${i.name} ${i.entry?.category ?? ''} `.toLowerCase()
    const hits = items.filter((i) => (!category || i.entry?.category === category) && words.every((w) => text(i).includes(w)))
    // What has the words next to each other comes first, then what has them as whole
    // words. Many names of armor only differ by a word in between.
    const fit = (i: Item) => (text(i).includes(` ${words.join(' ')} `) ? 0 : words.every((w) => text(i).includes(` ${w} `)) ? 1 : 2)
    return hits.sort((a, b) => fit(a) - fit(b))
  })
  $effect(() => {
    void [query, category]
    shown = 60
  })

  const colors = $derived([...new Set([...COMMON, ...editor.colors])].slice(0, 28))
  const block = $derived(editor.block)
  const many = $derived(editor.selection.length)
  const painted = $derived(block && block[5] >= 0 ? editor.ship.colors[block[5]] : undefined)
</script>

{#snippet turning()}
  <div class="row keys">
    <button type="button" onclick={() => editor.rotate('turn')} title="R">Turn</button>
    <button type="button" onclick={() => editor.rotate('tilt')} title="T">Tilt</button>
    <button type="button" onclick={() => editor.rotate('roll')} title="F">Roll</button>
    <button type="button" onclick={() => editor.connect()} title="J">Connect</button>
  </div>
{/snippet}
{#snippet painting()}
  <div class="row swatches" role="group" aria-label="Colour">
    {#each colors as c (c)}
      <button type="button" class="swatch" style:background={c} aria-pressed={c === editor.color} aria-label="Colour {c}" onclick={() => (editor.color = c)}></button>
    {/each}
    <label class="own">Other<input type="color" bind:value={editor.color} /></label>
  </div>
{/snippet}

<section class="panel stack" aria-label="Editor">
  <div class="row keys" role="group" aria-label="Tool">
    {#each TOOLS as [tool, label, key] (tool)}
      <button type="button" aria-pressed={editor.tool === tool} title={key} onclick={() => editor.use(tool)}>{label}</button>
    {/each}
  </div>

  {#if editor.tool === 'select'}
    <button type="button" aria-pressed={editor.framing} title="1" onclick={() => (editor.framing = !editor.framing)}>Draw a window</button>
    {#if many}
      <h2>{block ? editor.nameOf(block) : `${num(many)} blocks`}</h2>
      <p class="small soft">Drag {block ? 'it' : 'them'} to move. {block ? 'It snaps' : 'They snap'} to places that hold. Drag a corner to turn {block ? 'it' : 'them'}.</p>
      {@render turning()}
      <!-- In the places that their keys have. -->
      <div class="moves">
        <button type="button" onclick={() => editor.move('up', true)} title="Page down">Down</button>
        <button type="button" onclick={() => editor.move('away')} title="Arrow up">Away</button>
        <button type="button" onclick={() => editor.move('up')} title="Page up">Up</button>
        <button type="button" onclick={() => editor.move('right', true)} title="Arrow left">Left</button>
        <button type="button" onclick={() => editor.move('away', true)} title="Arrow down">Closer</button>
        <button type="button" onclick={() => editor.move('right')} title="Arrow right">Right</button>
      </div>
      <label class="check small"><input type="checkbox" bind:checked={editor.fine} />Steps of 0.25 m, no snapping</label>
      {@render painting()}
      <div class="row keys">
        <button type="button" disabled={painted === editor.color} onclick={() => editor.paint()}>Paint</button>
        {#if block && names.includes(editor.nameOf(block))}<button type="button" onclick={() => editor.more()}>Place more</button>{/if}
        <button type="button" class="danger" onclick={() => editor.remove()}>Remove</button>
      </div>
    {:else}<p class="soft">Click a block to move, turn, paint or remove it. Shift and click adds more. A window takes the blocks that are all inside it, or, drawn to the left, those it touches.</p>{/if}
  {:else if editor.tool === 'paint'}
    <p class="soft">Choose a colour, then click blocks to paint them.</p>
    {@render painting()}
  {:else if editor.tool === 'remove'}
    <p class="soft">Click blocks to remove them. Undo brings them back.</p>
  {:else}
    <input type="search" placeholder="Search, for example slope 2.5" bind:value={query} bind:this={search} onkeydown={enter} title="S" aria-label="Search blocks" />
    {#if categories.length > 1}
      <select bind:value={category} aria-label="Category">
        <option value="">All categories</option>
        {#each categories as c (c)}<option>{c}</option>{/each}
      </select>
    {/if}
    <ul class="found" aria-label="Blocks to place">
      {#each found.slice(0, shown) as i (i.name)}
        {const label = $derived(splitSize(i.name, i.entry?.data.sizeM))}
        <li>
          <button type="button" class="plain pick" aria-pressed={i.name === editor.name} onclick={() => { editor.pick(i.name); editor.toShip() }}>
            <Icon entry={i.entry} name={i.name} size={32} />
            <span class="grow name"><span>{label.name}</span><span class="soft small">{label.size}{#if later.includes(i.name)}, only in the Playtest{/if}</span></span>
          </button>
        </li>
      {:else}
        {#if names.length}<li class="soft small">Nothing matches.</li>{/if}
      {/each}
    </ul>
    {#if found.length > shown}<button type="button" onclick={() => (shown += 120)}>Show more of {num(found.length)}</button>{/if}
    {@render turning()}
    <p class="small soft">Drag on the ship to place a line. Drag a corner of the last block to turn it.</p>
    <label class="check small"><input type="checkbox" bind:checked={editor.guess} disabled={editor.fine} />Turn blocks by themselves to connect</label>
    <label class="check small"><input type="checkbox" bind:checked={editor.fine} />Steps of 0.25 m, no snapping</label>
    {@render painting()}
  {/if}

  <details class="small">
    <summary>Keys</summary>
    <dl>{#each KEYS as [key, what] (key)}<dt>{key}</dt><dd class="soft">{what}</dd>{/each}</dl>
  </details>
</section>

<style>
  .keys { gap: 6px; }
  .keys button { flex: 1 1 auto; padding: 6px 8px; }
  .moves { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .moves button { padding: 6px 8px; }
  h2 { overflow-wrap: anywhere; }
  .swatches { gap: 6px; }
  .swatch { width: 30px; min-height: 30px; padding: 0; border-radius: 50%; }
  .swatch[aria-pressed='true'] { outline: 2px solid var(--accent); outline-offset: 2px; }
  .own { display: flex; align-items: center; gap: 6px; font-size: 0.875rem; color: var(--soft); }
  .own input { min-height: 30px; width: 40px; padding: 2px; }
  /* As much as leaves room for the rest of the panel, which comes after it. */
  .found { max-height: max(180px, calc(100dvh - 640px)); overflow-y: auto; margin: 0 -8px; }
  .pick { width: 100%; justify-content: flex-start; text-align: left; padding: 4px 8px; font-weight: 450; }
  .pick:focus-visible { outline-offset: -2px; }
  .name { display: grid; line-height: 1.3; }
  summary { cursor: pointer; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 6px 0 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
</style>
