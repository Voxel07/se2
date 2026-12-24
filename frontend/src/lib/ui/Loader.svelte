<script lang="ts">
  import { num } from '../format.ts'

  /** What is being waited for, and how far it is if that is known. */
  let { text, done = 0, of = 0 }: { text: string; done?: number; of?: number } = $props()
</script>

<div class="loader">
  <span class="ring" aria-hidden="true"></span>
  <!-- Only the text is read out, not every step. -->
  <span role="status">{text}</span>
  {#if of}
    <progress max={of} value={done} aria-label={text}></progress>
    <span class="soft small n" aria-hidden="true">{num(done)} of {num(of)}</span>
  {/if}
</div>

<style>
  .loader { display: grid; justify-items: center; gap: 8px; padding: 18px 24px; text-align: center; }
  .ring { width: 38px; height: 38px; border: 3px solid var(--line); border-top-color: var(--accent); border-radius: 50%; }
  progress { width: 180px; height: 6px; border: 0; border-radius: 3px; overflow: hidden; background: var(--line); }
  progress::-webkit-progress-bar { background: var(--line); }
  progress::-webkit-progress-value { background: var(--accent); }
  progress::-moz-progress-bar { background: var(--accent); }
  @keyframes turn { to { transform: rotate(1turn); } }
  @keyframes pulse { 50% { opacity: 0.35; } }
  .ring { animation: turn 0.9s linear infinite; }
  @media (prefers-reduced-motion: reduce) { .ring { animation: pulse 2s ease-in-out infinite; } }
</style>
