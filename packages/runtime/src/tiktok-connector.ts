/**
 * Real LiveDriver backed by tiktok-live-connector (unofficial, Euler Stream signing). Thin on purpose: all
 * retry/room-following logic lives in tiktok.ts and is unit-tested with a fake driver. Loaded lazily so tests
 * and the simulator never import the library.
 */
import { LiveError, classify, type DriverFactory, type LiveDriver, type LiveLink, type LiveLinkHandlers, type RoomProbe } from './tiktok.ts';

type Lib = typeof import('tiktok-live-connector');
let lib: Promise<Lib> | null = null;
const load = (): Promise<Lib> => (lib ??= import('tiktok-live-connector'));

/** Keep only the fields the normalizer reads (no BigInt, no huge protobuf objects in memory/journal). */
export function trimGift(d: any): Record<string, unknown> {
  const s = (v: unknown) => (v === undefined || v === null ? undefined : String(v));
  const img = d?.gift?.image ?? d?.giftDetails?.giftImage;
  const urls = img?.urlList ?? img?.url_list ?? img?.mUrls;
  const avatar = d?.user?.profilePicture?.urls ?? d?.user?.avatarThumb?.urlList ?? d?.user?.profilePicture?.mUrls;
  return {
    common: { msgId: s(d?.common?.msgId ?? d?.msgId), createTime: s(d?.common?.createTime ?? d?.createTime) },
    giftId: s(d?.giftId), repeatCount: Number(d?.repeatCount ?? 1), repeatEnd: d?.repeatEnd ? 1 : 0, groupId: s(d?.groupId),
    gift: d?.gift && { id: s(d.gift.id), name: d.gift.name, type: Number(d.gift.type ?? 0), diamondCount: Number(d.gift.diamondCount ?? 0), ...(Array.isArray(urls) && urls[0] ? { image: { urlList: [String(urls[0])] } } : {}) },
    extendedGiftInfo: d?.extendedGiftInfo && { id: s(d.extendedGiftInfo.id), name: d.extendedGiftInfo.name, diamond_count: Number(d.extendedGiftInfo.diamond_count ?? 0), type: Number(d.extendedGiftInfo.type ?? 0) },
    user: d?.user && {
      userId: s(d.user.userId ?? d.user.id), uniqueId: s(d.user.uniqueId ?? d.user.displayId), nickname: s(d.user.nickname),
      ...(Array.isArray(avatar) && avatar[0] ? { avatarThumb: { urlList: [String(avatar[0])] } } : {}),
    },
  };
}

function wrap(e: unknown, L: Lib | null): LiveError {
  if (e instanceof LiveError) return e;
  const m = e instanceof Error ? e.message : String(e);
  if (L && e instanceof L.UserOfflineError) return new LiveError('OFFLINE', m);
  if (L && e instanceof L.SignatureRateLimitError) return new LiveError('RATE_LIMIT', m);
  return new LiveError(classify(m), m);
}

export const tiktokDriverFactory: DriverFactory = (username, apiKey) => {
  const driver: LiveDriver = {
    async probeRoom(): Promise<RoomProbe> {
      let L: Lib | null = null;
      try {
        L = await load();
        const p: any = new L.TikTokLiveConnection(username, { apiKey } as any);
        const roomId = String(await p.fetchRoomId());
        if (!roomId || roomId === 'undefined' || roomId === '0') throw new LiveError('OFFLINE', 'No LIVE room');
        let status: number | undefined;
        try { const info = await p.fetchRoomInfo(roomId); const st = info?.data?.status ?? info?.status; status = typeof st === 'number' ? st : undefined; } catch { /* unknown */ }
        return { roomId, status };
      } catch (e) { throw wrap(e, L); }
    },
    async open(roomId: string, h: LiveLinkHandlers): Promise<LiveLink> {
      const L = await load();
      const conn: any = new L.TikTokLiveConnection(username, { apiKey, enableExtendedGiftInfo: true, processInitialData: false } as any);
      conn.on(L.WebcastEvent.GIFT, (d: any) => h.gift(trimGift(d)));
      conn.on(L.WebcastEvent.ROOM_USER, (d: any) => { const n = Number(d?.viewerCount); if (Number.isFinite(n)) h.viewers(n); });
      conn.on(L.WebcastEvent.STREAM_END, () => h.ended());
      conn.on(L.ControlEvent.DISCONNECTED, (d: any) => h.disconnected(String(d?.reason ?? d?.code ?? '')));
      conn.on(L.ControlEvent.ERROR, () => { /* surfaced via connect() or DISCONNECTED */ });
      try { await conn.connect(roomId); } catch (e) { conn.disconnect?.().catch?.(() => {}); throw wrap(e, L); }
      return { close: async () => { await conn.disconnect(); } };
    },
  };
  return driver;
};
