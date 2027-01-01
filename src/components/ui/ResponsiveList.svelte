<script>
  /**
   * Daftar data responsif (AGENTS.md):
   * - Mobile (< md): card list vertikal (`md:hidden`)
   * - Desktop (>= md): tabel (`hidden md:block`)
   */
  import EmptyState from './EmptyState.svelte';

  let {
    items = [],
    emptyTitle = 'Belum ada data',
    emptyDescription = '',
    mobileCard,
    desktopTable
  } = $props();
</script>

{#if !items || items.length === 0}
  <EmptyState title={emptyTitle} description={emptyDescription} />
{:else}
  <div class="md:hidden space-y-2.5">
    {#each items as item, index (item?.id ?? item?.uid ?? item?.reportId ?? index)}
      {@render mobileCard?.(item, index)}
    {/each}
  </div>

  <div class="hidden md:block card overflow-hidden">
    <div class="overflow-x-auto">
      {@render desktopTable?.(items)}
    </div>
  </div>
{/if}
