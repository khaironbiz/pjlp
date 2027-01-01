<script>
  let {
    variant = 'slate', // 'green' | 'yellow' | 'red' | 'slate' | 'sky'
    class: className = '',
    children
  } = $props();

  const variantClasses = {
    green: 'badge-green',
    yellow: 'badge-yellow',
    red: 'badge-red',
    slate: 'badge-slate',
    sky: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
  };
</script>

<span class="{variantClasses[variant] || variantClasses.slate} {className}">
  {@render children?.()}
</span>
