<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  const t = $derived(c.tiktok);
  let username = $state('');
  let key = $state('');
  let removeKey = $state(false);
  const on = $derived(!!t && t.state !== 'off');
  const pill: Record<string, string> = { off: 'Off', waiting: 'Waiting for LIVE', connecting: 'Connecting', connected: 'Connected', retrying: 'Retrying' };

  async function connect() {
    const args: Record<string, unknown> = { remember: true };
    if (username.trim()) args.username = username.trim();
    if (removeKey) args.eulerKey = '';
    else if (key.trim()) args.eulerKey = key.trim();
    if (await cmd('tiktok.connect', args, 'Connecting to TikTok...')) { key = ''; removeKey = false; }
  }
</script>

<section class="card">
  <h2>TikTok LIVE <span class="pill {t?.state ?? 'off'}">{pill[t?.state ?? 'off'] ?? t?.state}</span></h2>
  {#if t && !t.available}
    <p class="muted">{t.message}</p>
  {:else}
    <div class="grid">
      <label>TikTok username<input placeholder={t?.savedUsername ? `@${t.savedUsername} (saved)` : '@yourname'} bind:value={username} disabled={on} /></label>
      <label>Euler Stream API key <small class="muted">(optional)</small>
        <input type="password" autocomplete="off" placeholder={t?.savedKey ? 'saved (leave empty to keep)' : 'free tier: leave empty'} bind:value={key} disabled={on || removeKey} />
      </label>
    </div>
    {#if t?.savedKey && !on}<label class="chk"><input type="checkbox" bind:checked={removeKey} /> Remove saved key</label>{/if}
    <div class="row">
      {#if !on}<button class="primary" onclick={connect} disabled={!username.trim() && !t?.savedUsername}>Connect</button>
      {:else}<button class="danger" onclick={() => cmd('tiktok.disconnect')}>Disconnect</button>{/if}
      <span class="msg">{t?.message ?? ''}</span>
    </div>
    {#if on}
      <div class="stats">
        <span>@{t?.username}</span>{#if t?.roomId}<span>Room {t.roomId}</span>{/if}
        {#if t?.viewers !== null && t?.viewers !== undefined}<span>👀 {t.viewers}</span>{/if}
        <span>🎁 {t?.gifts ?? 0} gifts · {t?.coins ?? 0} coins</span>
      </div>
    {/if}
    <p class="muted note">Read-only: no TikTok login or password is needed. The key is encrypted for your Windows account and stays in userdata/ on this PC.</p>
  {/if}
</section>

<style>
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  .chk { flex-direction: row; align-items: center; margin-top: 6px; }
  .row { display: flex; align-items: center; gap: 12px; margin-top: 10px; } .msg { font-size: 13px; color: #c9cfdd; }
  .stats { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 8px; font-size: 14px; }
  .note { font-size: 12px; margin: 8px 0 0; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 6px; background: #343c55; vertical-align: middle; margin-left: 6px; }
  .pill.connected { background: #24502c; } .pill.waiting, .pill.connecting { background: #5a4a12; } .pill.retrying { background: #6f2f2f; }
</style>
