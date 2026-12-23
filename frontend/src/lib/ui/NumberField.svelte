<script lang="ts">
  let { label, value, onchange, min = 0, max = 1e15, step = 'any', unit = '' }: {
    label: string
    value: number
    onchange: (n: number) => void
    min?: number
    max?: number
    step?: number | 'any'
    unit?: string
  } = $props()
</script>

<label class="field">
  <span>{label}{unit ? ` (${unit})` : ''}</span>
  <input
    type="number" {min} {max} {step} {value}
    onchange={(e) => {
      const n = e.currentTarget.valueAsNumber
      // An empty field gets its old value back.
      if (Number.isFinite(n)) onchange(Math.min(max, Math.max(min, n)))
      e.currentTarget.value = String(value)
    }}
  />
</label>
