<script>
  import { appState, dismissToast } from '../stores/app.svelte.js';

  function getToastColor(type) {
    if (type === 'error') return 'bg-rose-700 text-white';
    if (type === 'warning') return 'bg-amber-600 text-white';
    return 'bg-teal-700 text-white';
  }
</script>

{#if appState.toasts.length > 0}
  <div id="toast-root" class="fixed top-4 right-4 z-50 space-y-2 max-w-sm no-print">
    {#each appState.toasts as toast (toast.id)}
      <button
        type="button"
        onclick={() => dismissToast(toast.id)}
        class="{getToastColor(toast.type)} block w-full text-left rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg transition-opacity cursor-pointer"
      >
        {toast.message}
      </button>
    {/each}
  </div>
{/if}
