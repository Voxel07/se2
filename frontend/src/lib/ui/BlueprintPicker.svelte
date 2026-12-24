<script lang="ts">
  import { num } from '../format.ts'
  import Loader from './Loader.svelte'

  let { onpick, busy }: { onpick: (file: File, name?: string, info?: File) => void; busy: boolean } = $props()

  interface Found { name: string; file: File; info?: File; pcu?: number }
  let found = $state.raw<Found[]>([])
  let looked = $state(false)

  const isGrid = (n: string) => /\.(vrb|json)$/i.test(n) && !/^snapshot/i.test(n)

  /** Finds the blueprints in a chosen folder: one per subfolder with a grid file. */
  async function scan(files: File[]) {
    const dirs = Map.groupBy(files, (f) => f.webkitRelativePath.split('/').slice(0, -1).join('/'))
    const list: Found[] = []
    for (const [dir, inside] of dirs) {
      const grid = inside.filter((f) => isGrid(f.name)).sort((a, b) => Number(/^grid/i.test(b.name)) - Number(/^grid/i.test(a.name)) || b.size - a.size)[0]
      if (!grid) continue
      const item: Found = { name: dir.split('/').at(-1) || grid.name, file: grid, info: inside.find((f) => f.name === '.container-info') }
      try {
        const meta = JSON.parse(await (item.info?.text() ?? 'null'))?.$Value?.Meta
        const title = meta?.UserInfo?.DisplayName?.RawText || meta?.BaseMetadata?.Title
        if (typeof title === 'string' && title) item.name = title
        if (typeof meta?.PCU === 'number') item.pcu = meta.PCU
      } catch { /* The name of the folder will do. */ }
      list.push(item)
    }
    found = list.sort((a, b) => a.name.localeCompare(b.name))
    looked = true
    if (found.length === 1) onpick(found[0].file, found[0].name, found[0].info)
  }
  const pick = (e: Event) => [...((e.currentTarget as HTMLInputElement).files ?? [])]
</script>

<p>Choose the folder that holds your blueprints. The files stay on your computer until you pick one to read.</p>
<dl class="small">
  <dt>Your own blueprints</dt><dd><code>%AppData%\SpaceEngineers2\AppData\Blueprints</code></dd>
  <dt>From the Steam Workshop</dt><dd>Subscribe to the blueprint and let Steam download it. It is then in your Steam library under <code>steamapps\workshop\content\1133870</code>.</dd>
</dl>
<div class="row">
  <label class="button">Choose folder<input class="sr" type="file" webkitdirectory onchange={(e) => scan(pick(e))} /></label>
  <label class="button">Choose file<input class="sr" type="file" accept=".vrb,.json,.zip" onchange={(e) => { const [f] = pick(e); if (f) onpick(f) }} /></label>
</div>
{#if busy}<Loader text="Reading the blueprint…" />
{:else if found.length}
  <ul class="list">
    {#each found as f (f.file.webkitRelativePath)}
      <li><button type="button" class="plain" onclick={() => onpick(f.file, f.name, f.info)}><span>{f.name}</span>{#if f.pcu}<span class="soft small">{num(f.pcu)} PCU</span>{/if}</button></li>
    {/each}
  </ul>
{:else if looked}<p class="warn">No blueprints in this folder.</p>{/if}

<style>
  dl { margin: 0; display: grid; gap: 2px; }
  dt { font-weight: 600; }
  dd { margin: 0 0 8px; }
  code { overflow-wrap: anywhere; background: var(--raised); padding: 1px 5px; border-radius: 4px; }
  .button:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .list { max-height: 40vh; overflow-y: auto; border-top: 1px solid var(--line); }
  .list button { width: 100%; justify-content: space-between; text-align: left; }
</style>
