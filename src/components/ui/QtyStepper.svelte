<script>
  /**
   * Input angka kuantitas ramah ibu jari dengan tombol stepper -/+ (AGENTS.md).
   */
  let {
    value = $bindable(0),
    min = 0,
    max = 999,
    step = 1,
    unitLabel = '',
    disabled = false,
    ariaLabel = 'Kuantitas',
    onchange
  } = $props();

  function clamp(val) {
    const parsed = parseInt(val, 10);
    if (!Number.isFinite(parsed)) return min;
    return Math.min(max, Math.max(min, parsed));
  }

  function decrement() {
    if (disabled) return;
    value = clamp(Number(value) - step);
    onchange?.(value);
  }

  function increment() {
    if (disabled) return;
    value = clamp(Number(value) + step);
    onchange?.(value);
  }

  function handleInput(e) {
    value = clamp(e.currentTarget.value);
    onchange?.(value);
  }
</script>

<div class="flex items-center gap-1.5">
  <button
    type="button"
    class="stepper-btn"
    aria-label="Kurangi {ariaLabel}"
    disabled={disabled || Number(value) <= min}
    onclick={decrement}
  >
    −
  </button>
  <input
    type="number"
    inputmode="numeric"
    {min}
    {max}
    {disabled}
    aria-label={ariaLabel}
    value={value}
    oninput={handleInput}
    class="input-field w-16 py-2 sm:py-1.5 px-2 text-center font-mono text-base sm:text-sm {disabled
      ? 'bg-slate-100 text-slate-400'
      : ''}"
  />
  <button
    type="button"
    class="stepper-btn"
    aria-label="Tambah {ariaLabel}"
    disabled={disabled || Number(value) >= max}
    onclick={increment}
  >
    +
  </button>
  {#if unitLabel}
    <span class="text-xs text-slate-500 min-w-[3rem] truncate" title={unitLabel}>
      {unitLabel}
    </span>
  {/if}
</div>
