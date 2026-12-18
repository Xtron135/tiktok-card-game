<script lang="ts">
  /** Raw JSON editor for anything the forms don't cover. Applies only when the text is valid JSON. */
  let { value, onchange, rows = 8, label = 'Edit as JSON (advanced)' }: { value: unknown; onchange: (v: any) => void; rows?: number; label?: string } = $props();
  let open = $state(false);
  let text = $state('');
  let err = $state('');
  function show() { text = JSON.stringify(value, null, 2); err = ''; open = !open; }
  function apply() { try { onchange(JSON.parse(text)); err = ''; open = false; } catch (e) { err = (e as Error).message; } }
</script>

<div class="json">
  <button class="link" onclick={show}>{open ? 'Close JSON' : label}</button>
  {#if open}
    <textarea {rows} bind:value={text} spellcheck="false"></textarea>
    <div class="row"><button onclick={apply}>Apply</button>{#if err}<span class="err">{err}</span>{/if}</div>
  {/if}
</div>

<style>
  .json { margin-top: 6px; } .link { background: none; border: none; color: #9fc0f0; padding: 0; font-size: 13px; cursor: pointer; }
  textarea { width: 100%; font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: #0d0f14; color: #d8dce6; border: 1px solid #3a4256; border-radius: 6px; margin-top: 4px; }
  .row { display: flex; gap: 8px; align-items: center; } .err { color: #f0a090; font-size: 12px; }
</style>
