<script lang="ts">
  let { value, onchange, label, max = 100000, disabled = false, compact = false }: {
    value: number
    onchange: (n: number) => void
    label: string
    max?: number
    disabled?: boolean
    /** Narrower, for lists with little room. */
    compact?: boolean
  } = $props()
  const set = (n: number) => onchange(Math.min(max, Math.max(0, Math.round(n) || 0)))
</script>

<span class={['stepper', { compact }]}>
  <button type="button" onclick={() => set(value - 1)} disabled={disabled || value <= 0} aria-label="{label}: one less">−</button>
  <input
    type="number" min="0" {max} {value} {disabled} aria-label={label}
    onchange={(e) => {
      set(e.currentTarget.valueAsNumber)
      e.currentTarget.value = String(value)
    }}
  />
  <button type="button" onclick={() => set(value + 1)} disabled={disabled || value >= max} aria-label="{label}: one more">+</button>
</span>

<style>
  .stepper { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--raised); flex: none; }
  .stepper button { min-height: 38px; width: 36px; padding: 0; border: 0; border-radius: 0; background: none; font-size: 1.1rem; }
  .stepper button:hover:not(:disabled) { background: var(--tint); }
  .stepper input { width: 64px !important; min-height: 38px !important; border: 0 !important; border-radius: 0 !important; background: none !important; text-align: center; padding: 0 !important; appearance: textfield; }
  .compact button { width: 32px; }
  .compact input { width: 46px !important; }
  .stepper input::-webkit-inner-spin-button { display: none; }
  .stepper :focus-visible { outline-offset: -2px; }
</style>
