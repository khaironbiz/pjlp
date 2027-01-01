<script>
  let {
    open = $bindable(false),
    title = '',
    subtitle = '',
    maxWidth = 'max-w-2xl',
    onclose,
    children,
    footer
  } = $props();

  function close() {
    open = false;
    onclose?.();
  }

  function handleBackdropClick(e) {
    if (e.target === e.currentTarget) {
      close();
    }
  }

  function handleKeydown(e) {
    if (open && e.key === 'Escape') {
      close();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    onclick={handleBackdropClick}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Dialog'}
      class="bg-white rounded-2xl shadow-2xl {maxWidth} w-full max-h-[90vh] flex flex-col overflow-hidden"
    >
      <div class="bg-teal-800 text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-sm font-bold truncate">{title}</div>
          {#if subtitle}
            <div class="text-[11px] text-teal-100 truncate">{subtitle}</div>
          {/if}
        </div>
        <button
          type="button"
          onclick={close}
          class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold shrink-0 touch-manipulation"
        >
          Tutup
        </button>
      </div>

      <div class="p-4 sm:p-5 overflow-y-auto space-y-4 text-sm flex-1">
        {@render children?.()}
      </div>

      {#if footer}
        <div class="border-t border-slate-100 px-4 sm:px-5 py-3 bg-slate-50 flex flex-col sm:flex-row sm:justify-end gap-2">
          {@render footer()}
        </div>
      {/if}
    </div>
  </div>
{/if}
