<script>
  let {
    title = 'Belum ada data',
    description = '',
    action
  } = $props();
</script>

<div class="card p-6 sm:p-8 text-center space-y-2 bg-slate-50/70 border-dashed">
  <div class="text-sm font-semibold text-slate-700">{title}</div>
  {#if description}
    <p class="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">{description}</p>
  {/if}
  {#if action}
    <div class="pt-2">
      {@render action()}
    </div>
  {/if}
</div>
