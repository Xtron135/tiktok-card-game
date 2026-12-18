<script lang="ts">
  import { amountToText, textToAmount } from './schema.ts';
  let { value, onchange, hint = '' }: { value: unknown; onchange: (v: unknown) => void; hint?: string } = $props();
  const isFormula = $derived(!!value && typeof value === 'object' && 'formula' in (value as object));
  const f = $derived(value as { formula: string; min?: number; max?: number });
  function setLimit(k: 'min' | 'max', t: string) {
    const v = { ...f } as Record<string, unknown>;
    if (t.trim() === '') delete v[k]; else v[k] = Number(t);
    onchange(v);
  }
</script>

<span class="amt">
  <input class="v" value={amountToText(value)} title={hint || 'A number, or a formula such as coins, qty, coins * 2'} onchange={(e) => onchange(textToAmount(e.currentTarget.value, value))} />
  {#if isFormula}
    <input class="lim" placeholder="min" value={f.min ?? ''} onchange={(e) => setLimit('min', e.currentTarget.value)} />
    <input class="lim" placeholder="max" value={f.max ?? ''} onchange={(e) => setLimit('max', e.currentTarget.value)} />
  {/if}
</span>

<style>
  .amt { display: inline-flex; gap: 4px; } .v { width: 110px; } .lim { width: 56px; }
</style>
