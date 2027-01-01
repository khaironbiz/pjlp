<script>
  /**
   * Navigasi tab/filter horizontal mobile-first (overflow-x-auto flex-nowrap sm:flex-wrap).
   * items: Array<{ id: string, label: string, count?: number, badge?: number }>
   */
  let {
    items = [],
    activeId = $bindable(''),
    variant = 'button', // 'button' | 'pill'
    ariaLabel = 'Navigasi Tab',
    onselect
  } = $props();

  function handleSelect(id) {
    activeId = id;
    onselect?.(id);
  }
</script>

<div
  class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1"
  role="tablist"
  aria-label={ariaLabel}
>
  {#each items as item (item.id)}
    {@const isActive = item.id === activeId}
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onclick={() => handleSelect(item.id)}
      class="whitespace-nowrap shrink-0 touch-manipulation text-xs font-semibold transition-colors {variant === 'pill'
        ? `px-3 py-2 sm:py-1.5 rounded-full ${isActive ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`
        : `px-3.5 py-2.5 sm:py-1.5 rounded-lg ${isActive ? 'btn-primary' : 'btn-secondary'}`}"
    >
      {item.label}
      {#if item.count !== undefined}
        <span class="ml-1 opacity-80">({item.count})</span>
      {/if}
      {#if item.badge > 0}
        <span class="ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white px-1.5 text-[10px] font-bold">
          {item.badge}
        </span>
      {/if}
    </button>
  {/each}
</div>
