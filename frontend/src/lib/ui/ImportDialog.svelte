<script lang="ts">
  import { api } from '../api.ts'
  import { assigned } from '../calc.ts'
  import { num } from '../format.ts'
  import { app, attempt } from '../state.svelte.ts'
  import type { BlueprintResult, PlanBlock } from '../types.ts'
  import Dialog from './Dialog.svelte'

  let { onclose, onimport, action }: { onclose: () => void; onimport: (name: string, blocks: PlanBlock[]) => void; action: string } = $props()

  interface Found { name: string; file: File; pcu?: number }
  let found = $state.raw<Found[]>([])
  let looked = $state(false)
  let busy = $state(false)
  let result = $state.raw<{ name: string; blocks: PlanBlock[]; unmatched: BlueprintResult['blocks']; unknown: number; total: number }>()

  const isGrid = (n: string) => /\.(vrb|json)$/i.test(n) && !/^snapshot/i.test(n)

  /** Finds the blueprints in a chosen folder: one per subfolder with a grid file. */
  async function scan(files: File[]) {
    const dirs = Map.groupBy(files, (f) => f.webkitRelativePath.split('/').slice(0, -1).join('/'))
    const list: Found[] = []
    for (const [dir, inside] of dirs) {
      const grid = inside.filter((f) => isGrid(f.name)).sort((a, b) => Number(/^grid/i.test(b.name)) - Number(/^grid/i.test(a.name)) || b.size - a.size)[0]
      if (!grid) continue
      const item: Found = { name: dir.split('/').at(-1) || grid.name, file: grid }
      try {
        const meta = JSON.parse(await (inside.find((f) => f.name === '.container-info')?.text() ?? 'null'))?.$Value?.Meta
        const title = meta?.UserInfo?.DisplayName?.RawText || meta?.BaseMetadata?.Title
        if (typeof title === 'string' && title) item.name = title
        if (typeof meta?.PCU === 'number') item.pcu = meta.PCU
      } catch { /* The name of the folder will do. */ }
      list.push(item)
    }
    found = list.sort((a, b) => a.name.localeCompare(b.name))
    looked = true
    if (found.length === 1) await read(found[0].file, found[0].name)
  }

  async function read(file: File, name?: string) {
    busy = true
    const r = await attempt(() => api.readBlueprint(file))
    busy = false
    if (!r) return
    const byName = new Map(app.entries.filter((e) => e.kind === 'block').map((e) => [e.name.toLowerCase(), e]))
    const blocks: PlanBlock[] = []
    const unmatched: BlueprintResult['blocks'] = []
    for (const b of r.blocks) {
      const e = byName.get(b.name.toLowerCase())
      if (e) blocks.push({ slug: e.slug, count: b.count, ...(e.data.thruster ? { dirs: b.dirs ?? {} } : {}) })
      else {
        // Kept in the build under the name the wiki would use, and counted once the data has it.
        blocks.push({ slug: b.name.replace(/[ /]/g, '_'), count: b.count })
        unmatched.push(b)
      }
    }
    result = { name: name ?? r.name, blocks, unmatched, unknown: r.unknown, total: r.total }
  }
  const loose = $derived(result?.blocks.reduce((n, b) => n + (b.dirs ? b.count - assigned(b) : 0), 0) ?? 0)
  const thrusters = $derived(result?.blocks.reduce((n, b) => n + (b.dirs ? b.count : 0), 0) ?? 0)
  const pick = (e: Event) => [...((e.currentTarget as HTMLInputElement).files ?? [])]
  const matched = $derived(result ? result.blocks.reduce((n, b) => n + b.count, 0) - result.unmatched.reduce((n, b) => n + b.count, 0) : 0)
</script>

<Dialog title="Import a blueprint" {onclose}>
  <div class="stack">
    {#if result}
      <p><b>{result.name}</b>: {num(matched)} of {num(result.total)} blocks recognised.</p>
      {#if result.unmatched.length}
        <div class="note stack small">
          <p class="warn">The wiki has no page for these blocks yet, so they add no weight or parts. They stay in the build and count as soon as {app.me.admin ? 'you add them on the Data page under the same name' : 'an administrator accepts them. You can suggest them on the Data page under the same name'}.</p>
          <ul>{#each result.unmatched as b (b.name)}<li>{num(b.count)} × {b.name}</li>{/each}</ul>
        </div>
      {/if}
      {#if result.unknown}<p class="warn small">{num(result.unknown)} blocks are unknown to the planner, for example from mods or a newer game version.</p>{/if}
      {#if loose}
        <p class="warn small">{num(loose)} of {num(thrusters)} thrusters come in without a direction{loose === thrusters ? ', because the ship has no cockpit to tell which way is forward' : ''}. Set it on the Build tab so they count as lift.</p>
      {:else if thrusters}
        <p class="soft small">All {num(thrusters)} thrusters come in with their direction, as seen from the cockpit.</p>
      {/if}
      <div class="row">
        <button type="button" class="primary" disabled={!result.blocks.length} onclick={() => onimport(result!.name, result!.blocks)}>{action}</button>
        <button type="button" onclick={() => (result = undefined)}>Choose another</button>
      </div>
    {:else}
      <p>Choose the folder that holds your blueprints. The files stay on your computer until you pick one to read.</p>
      <dl class="small">
        <dt>Your own blueprints</dt><dd><code>%AppData%\SpaceEngineers2\AppData\Blueprints</code></dd>
        <dt>From the Steam Workshop</dt><dd>Subscribe to the blueprint and let Steam download it. It is then in your Steam library under <code>steamapps\workshop\content\1133870</code>.</dd>
      </dl>
      <div class="row">
        <label class="button">Choose folder<input class="sr" type="file" webkitdirectory onchange={(e) => scan(pick(e))} /></label>
        <label class="button">Choose file<input class="sr" type="file" accept=".vrb,.json,.zip" onchange={(e) => { const [f] = pick(e); if (f) read(f) }} /></label>
      </div>
      {#if busy}<p class="soft" role="status">Reading the blueprint…</p>
      {:else if found.length}
        <ul class="list">
          {#each found as f (f.file.webkitRelativePath)}
            <li><button type="button" class="plain" onclick={() => read(f.file, f.name)}><span>{f.name}</span>{#if f.pcu}<span class="soft small">{num(f.pcu)} PCU</span>{/if}</button></li>
          {/each}
        </ul>
      {:else if looked}<p class="warn">No blueprints in this folder.</p>{/if}
    {/if}
  </div>
</Dialog>

<style>
  dl { margin: 0; display: grid; gap: 2px; }
  dt { font-weight: 600; }
  dd { margin: 0 0 8px; }
  code { overflow-wrap: anywhere; background: var(--raised); padding: 1px 5px; border-radius: 4px; }
  .button:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .list { max-height: 40vh; overflow-y: auto; border-top: 1px solid var(--line); }
  .list button { width: 100%; justify-content: space-between; text-align: left; }
</style>
