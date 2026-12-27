<script lang="ts">
  import IconButton from './IconButton.svelte'

  /** The keys of the editor, in a window at the bottom of the view. onclose runs when it is closed. */
  let { onclose }: { onclose: () => void } = $props()

  // The keys are those of Autodesk Fusion, as far as it has one for the same thing.
  const KEYS: [string, string][] = [
    ['S', 'Search a block, Enter takes the first'], ['Ctrl+K', 'Leave the search, so that keys work on the ship'], ['M', 'Select and move'], ['Shift+click', 'Select more'], ['Shift+drag, 1', 'Draw a window around blocks'], ['A', 'Paint'], ['Del', 'Remove'],
    ['Arrows', 'Move the block'], ['Page up, down', 'Move it up or down'],
    ['R, T, F', 'Turn, tilt, roll, with Shift the other way'], ['J', 'Turn it to connect conveyors, again for the next way'], ['Drag a corner', 'Turn the block'], ['Drag', 'Place a line of blocks'], ['Ctrl+drag', 'Place an area of blocks'], ['Enter', 'Place'], ['Esc', 'Stop'],
    ['Ctrl+C, X, V', 'Copy, cut, paste'], ['Ctrl+Z, Y', 'Undo, redo'], ['Ctrl+S', 'Save'],
    ['C', 'Section view: cut the ship open, or close it'], [', and .', 'Move the section'], ['Middle button', 'Move the view'], ['Shift+middle', 'Turn the view'], ['Drag beside the ship', 'Turn the view'], ['Two fingers', 'Move and zoom'], ['Wheel', 'Zoom'], ['Shift+arrows', 'Turn the view'], ['F6', 'See all'],
  ]
</script>

<section class="small" aria-label="Keys">
  <header>
    <h2>Keys</h2>
    <IconButton icon="close" label="Close" class="plain" onclick={onclose} />
  </header>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" tabindex="0" role="group" aria-label="Keys and what they do">
    <!-- Not the one that scrolls: columns without room for their height go on to the side. -->
    <dl>{#each KEYS as [key, what] (key)}<div><dt>{key}</dt><dd class="soft">{what}</dd></div>{/each}</dl>
  </div>
</section>

<style>
  section { display: grid; grid-template-rows: auto minmax(0, 1fr); min-height: 0; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); pointer-events: auto; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 0 14px; }
  h2 { font-size: 1rem; }
  .scroll { overflow-y: auto; padding: 2px 14px 12px; }
  dl { columns: 230px; column-gap: 18px; margin: 0; }
  dl div { display: grid; grid-template-columns: 7.5em 1fr; gap: 8px; padding: 2px 0; break-inside: avoid; }
  dt { font-weight: 600; }
  dd { margin: 0; }
</style>
