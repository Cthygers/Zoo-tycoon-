// Live smoke test against a running Wildhaven API (not part of `npm test`):
//   WH_API=https://zoo.167-233-53-67.sslip.io npx vitest run -c scripts/live/vitest.config.ts
// Two "phones" sign in with device accounts, play a coded Versus match, share and visit zoos.
// It creates two throwaway accounts and deletes them again at the end.
import { describe, expect, it } from 'vitest';
import { HttpCloudApi } from '../../src/net/cloudApi';
import { base64ToBytes, encodeSave, gunzipToString, gzipString, bytesToBase64, sha256HexSync, sha256OfB64Sync } from '../../src/net/codec';

const BASE = process.env.WH_API ?? '';
const run = BASE ? describe : describe.skip;

function phone(name: string) {
  let token: string | null = null;
  const api = new HttpCloudApi({ base: BASE, fetch, token: () => token, appVersion: '0.16.0', client: 'android' });
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  const secret = Buffer.from(b).toString('base64url');
  const device = { id: `smoke-${name}-${Date.now()}`, name: `Smoke ${name}`, platform: 'android' as const, appVersion: '0.16.0' };
  return {
    api,
    secret,
    async signIn() {
      const r = await api.signInDevice({ secret, device });
      token = r.session.token;
      return r;
    },
  };
}

run('live API smoke', () => {
  it('device sign-in, Versus, sharing and visits work end to end', async () => {
    expect((await (await fetch(`${BASE}/healthz`)).json()).ok).toBe(true);
    const a = phone('a');
    const b = phone('b');
    try {
      expect((await a.signIn()).isNew).toBe(true);
      expect((await b.signIn()).isNew).toBe(true);
      const mia = (await a.api.createProfile({ name: 'Mia', avatar: { animal: 'lion', color: 1 } })).profile.id;
      const ben = (await b.api.createProfile({ name: 'Ben', avatar: { animal: 'hippo', color: 4 } })).profile.id;
      // Ben's cloud zoo
      const data = encodeSave(JSON.stringify({ version: 1, tag: 'ben-main' }));
      await b.api.putSave(ben, { base: null, pushId: crypto.randomUUID(), saveVersion: 1, meta: { day: 2, minute: 600, money: 1, rating: 50, animals: 3, species: 2, visitors: 4, playSeconds: 200 }, clientSavedAt: Date.now(), encoding: 'gzip+base64', data, sha256: sha256OfB64Sync(data) });
      // a coded match
      const m = (await a.api.createMatch({ profileId: mia, lengthMin: 30, rulesVersion: 1 })).match;
      expect(m.code).toMatch(/^[A-Z2-9]{6}$/);
      const preview = await b.api.previewCode(m.code!, ben);
      expect(preview.challenger.name).toBe('Mia');
      const joined = (await b.api.joinMatch(m.id, { profileId: ben, code: m.code!, rulesVersion: 1 })).match;
      expect(joined.status).toBe('active');
      // sharing + visits
      expect((await a.api.listZoos(mia)).zoos).toEqual([]);
      await b.api.setSharing(ben, true);
      const zoos = (await a.api.listZoos(mia)).zoos;
      expect(zoos.map((z) => z.name)).toEqual(['Ben']);
      const open = await a.api.openZoo(mia, zoos[0]!.shareId);
      expect(JSON.parse(gunzipToString(base64ToBytes(open.data))).tag).toBe('ben-main');
      const gz = gzipString(JSON.stringify({ version: 1, tag: 'ben-match' }));
      expect((await b.api.putMatchZoo(m.id, { profileId: ben, encoding: 'gzip+base64', data: bytesToBase64(gz), sha256: sha256HexSync(gz) })).stored).toBe(true);
      const mz = await a.api.getMatchZoo(m.id, mia);
      expect(JSON.parse(gunzipToString(base64ToBytes(mz.data))).tag).toBe('ben-match');
      await a.api.forfeit(m.id, { profileId: mia });
    } finally {
      await a.api.deleteAccount({ deviceSecret: a.secret }).catch(() => undefined);
      await b.api.deleteAccount({ deviceSecret: b.secret }).catch(() => undefined);
    }
  }, 60_000);
});
