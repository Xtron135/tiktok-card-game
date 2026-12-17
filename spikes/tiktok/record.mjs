// Spike A: connect to a real TikTok LIVE with tiktok-live-connector, show gifts live,
// and record raw + normalized gift events as fixtures for the pipeline tests.
//
// Run: npm run tiktok            (uses .local/tiktok.json from `npm run setup`)
//      npm run tiktok -- --anon  (hash viewer ids/names in the recording, safe to share)
//      npm run tiktok -- --debug (print every message type as it arrives)
//      npm run tiktok -- --force (connect even if the room is not live yet)
//
// Output (text logs of gift events, NOT a video recording): .local/recordings/<timestamp>/{gifts.raw.jsonl, gifts.normalized.jsonl, gift_catalog.json, summary.json}

import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  TikTokLiveConnection, WebcastEvent, ControlEvent,
  UserOfflineError, SignatureRateLimitError,
} from 'tiktok-live-connector';
import { loadConfig, LOCAL_DIR } from './config.mjs';
import { createGiftNormalizer } from './normalize.mjs';
import { onStopKeys } from '../lib/keys.mjs';

const ANON = process.argv.includes('--anon');
const DEBUG = process.argv.includes('--debug');   // print every incoming message type
const FORCE = process.argv.includes('--force');   // connect even if the room does not look live yet
const cfg = await loadConfig();
if (!cfg.username) {
  console.error('No TikTok username configured. Run:  npm run setup');
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(LOCAL_DIR, 'recordings', stamp);
await mkdir(outDir, { recursive: true });
const rawOut = createWriteStream(path.join(outDir, 'gifts.raw.jsonl'), { flags: 'a' });
const normOut = createWriteStream(path.join(outDir, 'gifts.normalized.jsonl'), { flags: 'a' });

const normalizer = createGiftNormalizer();
const stats = {
  username: cfg.username, startedAt: new Date().toISOString(), connects: 0, disconnects: 0,
  rawGiftEvents: 0, emitted: 0, duplicates: 0, zeroDeltas: 0, invalid: 0, totalCoins: 0,
  chats: 0, likes: 0, wsMessages: 0, messageTypes: {}, roomChecks: [], errors: [],
};

const anon = (v) => (ANON && v ? 'anon_' + createHash('sha1').update(String(v)).digest('hex').slice(0, 10) : v);
const safeJson = (o) => JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

function trimRaw(d) {
  return {
    receivedAt: Date.now(),
    common: { msgId: d.common?.msgId, createTime: d.common?.createTime, method: d.common?.method },
    giftId: d.giftId, repeatCount: d.repeatCount, repeatEnd: d.repeatEnd, groupId: d.groupId,
    comboCount: d.comboCount, groupCount: d.groupCount, sendType: d.sendType,
    gift: d.gift && { id: d.gift.id, name: d.gift.name, type: d.gift.type, combo: d.gift.combo, diamondCount: d.gift.diamondCount },
    extendedGiftInfo: d.extendedGiftInfo && { id: d.extendedGiftInfo.id, name: d.extendedGiftInfo.name, diamond_count: d.extendedGiftInfo.diamond_count, type: d.extendedGiftInfo.type },
    user: d.user && { userId: anon(d.user.userId ?? d.user.id), displayId: anon(d.user.displayId), uniqueId: anon(d.user.uniqueId), nickname: anon(d.user.nickname) },
  };
}

let connection = null;   // a fresh instance per attempt = fresh random device fingerprint
let stopping = false;
let backoffMs = 10_000;
let reconnectTimer = null;
let deviceBlockedInARow = 0;
let catalogSaved = false;

function createConnection() {
  const conn = new TikTokLiveConnection(cfg.username, {
    apiKey: cfg.eulerApiKey || undefined,
    enableExtendedGiftInfo: true,
    processInitialData: false, // don't replay old messages as if they were new gifts
  });
  const current = () => conn === connection && !stopping;

  conn.on(WebcastEvent.GIFT, (data) => {
    if (!current()) return;
    stats.rawGiftEvents++;
    const raw = trimRaw(data);
    rawOut.write(safeJson(raw) + '\n');
    const r = normalizer.push(raw);
    if (r.status === 'emit') {
      stats.emitted++;
      stats.totalCoins += r.event.totalCoins;
      normOut.write(safeJson(r.event) + '\n');
      const s = r.event.streak ? ` (streak x${r.event.streak.repeatCount}${r.event.streak.ended ? ', end' : ''})` : '';
      const u = r.event.user;
      const who = (u.nickname || u.uniqueId || u.id) + (u.uniqueId && u.nickname && u.nickname !== u.uniqueId ? ` (@${u.uniqueId})` : '');
      console.log(`🎁 ${who}  +${r.event.quantity} × ${r.event.gift.name}  = ${r.event.totalCoins} coins${s}`);
    } else if (r.status === 'duplicate') stats.duplicates++;
    else if (r.status === 'zeroDelta') stats.zeroDeltas++;
    else { stats.invalid++; console.warn('⚠ invalid gift event:', r.reason); }
  });
  conn.on(ControlEvent.DECODED_DATA, (type) => {
    if (!current()) return;
    stats.wsMessages++;
    stats.messageTypes[type] = (stats.messageTypes[type] || 0) + 1;
    if (DEBUG) console.log(`  · ${type}`);
  });
  conn.on(WebcastEvent.CHAT, () => { if (current()) stats.chats++; });
  conn.on(WebcastEvent.LIKE, () => { if (current()) stats.likes++; });
  conn.on(WebcastEvent.STREAM_END, () => { if (current()) console.log('■ Stream ended by host.'); });
  conn.on(ControlEvent.DISCONNECTED, () => {
    if (!current()) return;
    stats.disconnects++;
    console.log('… disconnected');
    scheduleReconnect();
  });
  conn.on(ControlEvent.ERROR, (err) => {
    if (!current()) return;
    const msg = err?.info || err?.message || String(err);
    stats.errors.push({ at: new Date().toISOString(), msg });
    // the reason is printed once by connect(); keep this quiet unless it's something else
    if (!/Error while connecting/i.test(msg)) console.warn('⚠ connector error:', msg);
  });
  return conn;
}

const LIVE_STATUS = 2; // webcast room status: 2 = live, 4 = ended (other values seen while LIVE Studio is open but not live)
let connectedRoomId = '';

/** Ask TikTok which room the user has right now and its status, without opening a WebSocket. */
async function probeRoom() {
  const p = new TikTokLiveConnection(cfg.username, { apiKey: cfg.eulerApiKey || undefined });
  const roomId = String(await p.fetchRoomId());
  let status;
  try { const info = await p.fetchRoomInfo(roomId); status = info?.data?.status ?? info?.status; } catch { /* unknown */ }
  stats.roomChecks.push({ at: new Date().toISOString(), roomId, status });
  if (stats.roomChecks.length > 200) stats.roomChecks.shift();
  return { roomId, status };
}

async function connect() {
  if (stopping) return;
  // 1) Only open the WebSocket once the room is really live. Connecting to the room LIVE Studio prepares
  //    before "Go Live" gave 0 events in the first real test.
  let room;
  console.log(`→ checking @${cfg.username}'s LIVE room status…`);
  try { room = await probeRoom(); } catch (err) {
    const msg = String(err?.message || err);
    if (err instanceof UserOfflineError || /offline|isn't online/i.test(msg)) {
      console.log(`… @${cfg.username} has no LIVE room yet. Checking again in 15 s…`);
    } else console.log('… could not check room status:', msg.split('\n')[0], '(retry in 15 s)');
    if (!stopping) reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 15_000);
    return;
  }
  if (stopping) return;
  if (room.status !== LIVE_STATUS && room.status !== undefined && !FORCE) {
    const why = room.status === 4 ? 'stream ended' : 'room prepared but NOT live yet';
    console.log(`… room ${room.roomId}: ${why} (status ${room.status}). Press Go Live in TikTok LIVE Studio. Checking again in 10 s…`);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 10_000);
    return;
  }

  if (connection) { const old = connection; connection = null; old.disconnect().catch(() => {}); }
  connection = createConnection();
  console.log(`→ room ${room.roomId} is LIVE (status ${room.status ?? 'unknown'}). Connecting to @${cfg.username} (Euler key: ${cfg.eulerApiKey ? 'yes' : 'free tier'}) …`);
  try {
    const state = await connection.connect(room.roomId);
    connectedRoomId = String(state.roomId);
    if (stopping) return;
    stats.connects++;
    backoffMs = 10_000;
    deviceBlockedInARow = 0;
    console.log(`✓ connected to room ${state.roomId}.`);
    console.log('  Listening for gifts… (press Q or Ctrl+C to stop; a status line appears every 30 s)');
    if (!catalogSaved) {
      try {
        const gifts = await connection.fetchAvailableGifts();
        const list = (Array.isArray(gifts) ? gifts : []).map((g) => ({ id: String(g.id), name: g.name, coinValue: g.diamond_count, type: g.type }));
        await writeFile(path.join(outDir, 'gift_catalog.json'), JSON.stringify(list, null, 2));
        catalogSaved = true;
        console.log(`  gift catalog: ${list.length} gifts saved`);
      } catch (e) { console.warn('  (could not fetch gift catalog:', e?.message || e, ')'); }
    }
  } catch (err) {
    if (stopping) return;
    const msg = String(err?.message || err);
    stats.errors.push({ at: new Date().toISOString(), msg });
    if (err instanceof UserOfflineError) {
      console.log(`✗ @${cfg.username} has no LIVE room open. Open TikTok LIVE Studio / go LIVE. Retrying in 30 s…`);
      backoffMs = 30_000;
    } else if (err instanceof SignatureRateLimitError) {
      console.log('✗ Euler Stream rate limit hit (free tier). Backing off. If this keeps happening, add an API key with "TikTok setup".');
      backoffMs = Math.max(backoffMs, 60_000);
    } else if (/DEVICE_BLOCKED/i.test(msg)) {
      // TikTok refused the randomly generated device fingerprint the connector sends. Harmless: a new one usually works.
      deviceBlockedInARow++;
      stats.deviceBlocked = (stats.deviceBlocked || 0) + 1;
      console.log(`✗ TikTok rejected the device fingerprint (DEVICE_BLOCKED, attempt ${deviceBlockedInARow}). Retrying with a new one…`);
      backoffMs = deviceBlockedInARow <= 3 ? 3_000 : 30_000;
      if (deviceBlockedInARow === 4) console.log('  Still blocked after 3 tries. Waiting longer. If it persists for minutes, try again later or add an Euler API key.');
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, backoffMs);
      return;
    } else {
      console.log('✗ connect failed:', msg);
    }
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer || stopping) return;
  const jitter = Math.round(Math.random() * 2000);
  const wait = backoffMs + jitter;
  console.log(`  reconnect in ${Math.round(wait / 1000)} s`);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, wait);
  backoffMs = Math.min(backoffMs * 2, 5 * 60_000);
}

const sweeper = setInterval(() => normalizer.sweep(), 5000);

// 2) Watchdog: every 30 s show what is arriving, and reconnect if TikTok moved the stream to a new room.
let lastMsgCount = 0;
let quietChecks = 0;
const watchdog = setInterval(async () => {
  if (stopping || !connection?.isConnected) return;
  const n = stats.wsMessages - lastMsgCount; lastMsgCount = stats.wsMessages;
  const top = Object.entries(stats.messageTypes).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, c]) => `${t}:${c}`).join(', ');
  console.log(`  [status] last 30 s: ${n} messages from TikTok | total gifts ${stats.emitted}, chats ${stats.chats}, likes ${stats.likes}${top ? ' | ' + top : ''}`);
  quietChecks = n === 0 ? quietChecks + 1 : 0;
  try {
    const room = await probeRoom();
    if (stopping) return;
    if (room.roomId !== connectedRoomId) {
      console.log(`↻ TikTok room changed (${connectedRoomId} → ${room.roomId}). Reconnecting to the new room…`);
      clearTimeout(reconnectTimer); reconnectTimer = null; connect();
    } else if (room.status === 4) {
      console.log('■ TikTok says this stream has ended.');
    } else if (quietChecks >= 2) {
      console.log('  No messages for 60 s on a live room. Reconnecting in case the feed is stuck…');
      quietChecks = 0; clearTimeout(reconnectTimer); reconnectTimer = null; connect();
    }
  } catch { /* probe failed; try again next round */ }
}, 30_000);

async function stop() {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping…');
  clearInterval(sweeper);
  clearInterval(watchdog);
  clearTimeout(reconnectTimer);
  try { await Promise.race([connection?.disconnect(), new Promise((r) => setTimeout(r, 3000))]); } catch { /* ignore */ }
  stats.stoppedAt = new Date().toISOString();
  await writeFile(path.join(outDir, 'summary.json'), JSON.stringify(stats, null, 2));
  await Promise.all([new Promise((r) => rawOut.end(r)), new Promise((r) => normOut.end(r))]);
  console.log('\n=== summary ===');
  console.log(`raw gift events: ${stats.rawGiftEvents}, emitted: ${stats.emitted}, duplicates: ${stats.duplicates}, streak repeats (0 delta): ${stats.zeroDeltas}`);
  console.log(`total coins: ${stats.totalCoins}, chats: ${stats.chats}, likes: ${stats.likes}, disconnects: ${stats.disconnects}`);
  console.log(`messages from TikTok: ${stats.wsMessages}${stats.wsMessages ? ' (' + Object.entries(stats.messageTypes).map(([t, c]) => `${t}:${c}`).join(', ') + ')' : ''}`);
  console.log(`gift log (text files, not video): ${outDir}`);
  process.exit(0);
}
onStopKeys(stop);

console.log('Press Q (or Ctrl+C) any time to stop and go back to the menu.');
await connect();
