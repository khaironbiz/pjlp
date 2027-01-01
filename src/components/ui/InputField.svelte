<script>
  /**
   * Input form mobile-first memakai .input-field (text-base sm:text-sm agar iOS Safari tidak auto-zoom).
   */
  let {
    id = '',
    label = '',
    type = 'text',
    value = $bindable(''),
    placeholder = '',
    required = false,
    disabled = false,
    readonly = false,
    inputmode = undefined,
    autocomplete = undefined,
    min = undefined,
    max = undefined,
    minlength = undefined,
    helperText = '',
    errorText = '',
    class: className = '',
    inputClass = '',
    oninput,
    onchange,
    ...rest
  } = $props();
</script>

<div class={className}>
  {#if label}
    <label for={id || undefined} class="label-field">
      {label}
      {#if required}
        <span class="text-rose-600">*</span>
      {/if}
    </label>
  {/if}
  <input
    {id}
    {type}
    bind:value
    {placeholder}
    {required}
    {disabled}
    {readonly}
    {inputmode}
    {autocomplete}
    {min}
    {max}
    {minlength}
    class="input-field {errorText ? 'border-rose-400 focus:ring-rose-500' : ''} {inputClass}"
    {oninput}
    {onchange}
    {...rest}
  />
  {#if errorText}
    <p class="text-[11px] text-rose-600 mt-1">{errorText}</p>
  {:else if helperText}
    <p class="text-[11px] text-slate-500 mt-1">{helperText}</p>
  {/if}
</div>
