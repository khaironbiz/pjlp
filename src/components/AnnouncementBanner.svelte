<script>
  import { appState } from '../stores/app.svelte.js';

  let styleClass = $derived.by(() => {
    const lvl = appState.announcement?.level || 'info';
    if (lvl === 'danger') return 'bg-rose-600 text-white';
    if (lvl === 'warning') return 'bg-amber-400 text-slate-900';
    return 'bg-sky-600 text-white';
  });
</script>

{#if appState.announcement?.active && appState.announcement?.message}
  <div class="{styleClass} no-print px-3 sm:px-6 py-2 text-xs sm:text-sm font-medium">
    <div class="max-w-7xl mx-auto flex items-center gap-2">
      <span class="font-bold uppercase tracking-wide text-[10px] px-1.5 py-0.5 rounded bg-black/15 shrink-0">
        Pengumuman
      </span>
      <span class="leading-snug">{appState.announcement.message}</span>
    </div>
  </div>
{/if}
