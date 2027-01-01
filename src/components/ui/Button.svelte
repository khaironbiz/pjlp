<script>
  /**
   * Tombol mobile-first dengan target sentuh nyaman (AGENTS.md).
   */
  let {
    variant = 'primary', // 'primary' | 'secondary' | 'danger' | 'success'
    type = 'button',
    size = 'md', // 'sm' | 'md' | 'lg'
    fullWidthMobile = false,
    disabled = false,
    class: className = '',
    onclick,
    children,
    ...rest
  } = $props();

  const variantClasses = {
    primary: 'btn-primary',
    secondary: 'btn-secondary',
    danger: 'btn-danger',
    success: 'btn-success'
  };

  const sizeClasses = {
    sm: 'py-2 sm:py-1.5 px-3 text-xs',
    md: 'py-2.5 sm:py-2 px-4 text-xs sm:text-sm',
    lg: 'py-3 sm:py-2.5 px-5 text-sm'
  };

  let computedClass = $derived(
    [
      variantClasses[variant] || variantClasses.primary,
      sizeClasses[size] || sizeClasses.md,
      'touch-manipulation font-semibold',
      fullWidthMobile ? 'w-full sm:w-auto' : '',
      className
    ]
      .filter(Boolean)
      .join(' ')
  );
</script>

<button {type} {disabled} class={computedClass} {onclick} {...rest}>
  {@render children?.()}
</button>
