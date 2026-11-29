// Zoo visits (docs/ZOO_VISITS.md): opt-in sharing, who may list/open a zoo, match zoos, and the
// same "no ids, no e-mails, no device names" deep scan the versus suite runs.
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VisitListResponse, VisitZooResponse } from '../../shared/api-types.js';
import { DAY_MS } from '../src/clock.js';
import { runHousekeeping } from '../src/db/housekeeping.js';
import { deepScan, encodeSave, gz, makeProfile, putBody, sha256hex } from './support/helpers.js';
import { makeTestApp, type SignedIn, type TestApp } from './support/testApp.js';

const V = '/v1/versus/matches';
let t: TestApp;
let A: SignedIn; // Mia and Lea (family)
let B: SignedIn; // Ben (meets Mia in Versus)
let C: SignedIn; // Cat (a stranger)
let mia: string;
let lea: string;
let ben: string;
let cat: string;
const bodies: unknown[] = [];

beforeEach(async () => {
  t = await makeTestApp();
  A = await t.signIn('parent-a', { id: 'device-a-phone-0001', name: 'Mia Phone' }, { email: 'mum@example.com' });
  B = await t.signIn('parent-b', { id: 'device-b-phone-0001', name: 'Ben Phone' }, { email: 'dad@example.com' });
  C = await t.signIn('parent-c', { id: 'device-c-phone-0001', name: 'Cat Phone' }, { email: 'cat@example.com' });
  mia = await makeProfile(t, A.token, 'Mia', 'lion', 1);
  lea = await makeProfile(t, A.token, 'Lea', 'zebra', 2);
  ben = await makeProfile(t, B.token, 'Ben', 'hippo', 4);
  cat = await makeProfile(t, C.token, 'Cat', 'tiger', 3);
  bodies.length = 0;
});

afterEach(async () => {
  try {
    const ids = [mia, lea, ben, cat, A.accountId, B.accountId, C.accountId, 'mum@example.com', 'dad@example.com', 'cat@example.com', A.deviceId, B.deviceId];
    for (const b of bodies) {
      const { keys, strings } = deepScan(b);
      for (const k of ['profileId', 'accountId', 'email', 'deviceId', 'deviceName', 'device']) expect(keys.has(k), `key ${k}`).toBe(false);
      for (const s of strings) for (const id of ids) expect(s.includes(id), `leaks ${id}`).toBe(false);
      for (const s of strings) for (const d of ['Mia Phone', 'Ben Phone', 'Cat Phone']) expect(s).not.toContain(d);
    }
  } finally {
    await t.close();
  }
});

async function call(who: SignedIn, method: string, url: string, body?: unknown, query?: Record<string, string>) {
  const r = await t.call(method, url, { token: who.token, ...(body !== undefined ? { body } : {}), ...(query ? { query } : {}) });
  bodies.push(r.body);
  return r;
}
const share = (who: SignedIn, pid: string, on: boolean) => call(who, 'PUT', `/v1/profiles/${pid}/sharing`, { sharing: on });
const list = async (who: SignedIn, pid: string) => (await call(who, 'GET', `/v1/profiles/${pid}/zoos`)).body as VisitListResponse;
const push = async (who: SignedIn, pid: string, content: Record<string, unknown>) => {
  const r = await t.call('PUT', `/v1/profiles/${pid}/saves/main`, { token: who.token, body: putBody(null, { content }) });
  expect(r.status).toBe(200);
};
async function coded(): Promise<string> {
  const c = await t.call('POST', V, { token: A.token, body: { profileId: mia, lengthMin: 4, rulesVersion: 1 } });
  const j = await t.call('POST', `${V}/${c.body.match.id}/join`, { token: B.token, body: { profileId: ben, code: c.body.match.code, rulesVersion: 1 } });
  expect(j.status).toBe(200);
  return c.body.match.id as string;
}
const zooBody = (content: Record<string, unknown>) => {
  const e = encodeSave(content);
  return { encoding: 'gzip+base64', data: e.data, sha256: e.sha256 };
};
const unzip = (r: VisitZooResponse) => JSON.parse(gunzipSync(Buffer.from(r.data, 'base64')).toString('utf8'));

describe('sharing switch', () => {
  it('is off by default, can be switched on and off, and only by the owner', async () => {
    expect((await call(A, 'GET', `/v1/profiles/${mia}/sharing`)).body.sharing).toBe(false);
    expect((await share(A, mia, true)).body.sharing).toBe(true);
    expect((await call(A, 'GET', `/v1/profiles/${mia}/sharing`)).body.sharing).toBe(true);
    expect((await share(A, mia, false)).body.sharing).toBe(false);
    // someone else's player: 404, never 403
    expect((await share(B, mia, true)).status).toBe(404);
    expect((await call(B, 'GET', `/v1/profiles/${mia}/sharing`)).status).toBe(404);
    expect((await call(A, 'PUT', `/v1/profiles/${mia}/sharing`, { sharing: 'yes' })).status).toBe(422);
  });
});

describe('who can visit', () => {
  it('family on the same account sees a sharing player; nobody sees a player who does not share', async () => {
    await push(A, lea, { version: 1, zoo: 'lea' });
    expect((await list(A, mia)).zoos).toEqual([]);
    await share(A, lea, true);
    const zoos = (await list(A, mia)).zoos;
    expect(zoos).toHaveLength(1);
    expect(zoos[0]).toMatchObject({ name: 'Lea', avatar: { animal: 'zebra', color: 2 }, via: 'family' });
    expect(zoos[0]!.meta).not.toBeNull();
    const open = await call(A, 'GET', `/v1/profiles/${mia}/zoos/${zoos[0]!.shareId}`);
    expect(open.status).toBe(200);
    expect(unzip(open.body)).toMatchObject({ zoo: 'lea' });
    // a player never lists themself
    expect((await list(A, lea)).zoos).toEqual([]);
  });

  it('Versus opponents see each other only while they share; strangers never do', async () => {
    await push(B, ben, { version: 1, zoo: 'ben' });
    await share(B, ben, true);
    expect((await list(A, mia)).zoos).toEqual([]); // no match yet
    await coded();
    const zoos = (await list(A, mia)).zoos;
    expect(zoos.map((z) => [z.name, z.via])).toEqual([['Ben', 'versus']]);
    const id = zoos[0]!.shareId;
    expect(unzip((await call(A, 'GET', `/v1/profiles/${mia}/zoos/${id}`)).body)).toMatchObject({ zoo: 'ben' });
    // Lea (same account as Mia, but never played Ben) does not see him
    expect((await list(A, lea)).zoos).toEqual([]);
    expect((await call(A, 'GET', `/v1/profiles/${lea}/zoos/${id}`)).status).toBe(404);
    // a stranger with the handle gets 404
    expect((await call(C, 'GET', `/v1/profiles/${cat}/zoos/${id}`)).status).toBe(404);
    // switching off kills the handle at once; switching on again makes a new one
    await share(B, ben, false);
    expect((await list(A, mia)).zoos).toEqual([]);
    expect((await call(A, 'GET', `/v1/profiles/${mia}/zoos/${id}`)).status).toBe(404);
    await share(B, ben, true);
    const again = (await list(A, mia)).zoos;
    expect(again).toHaveLength(1);
    expect(again[0]!.shareId).not.toBe(id);
  });

  it('a sharing player without a cloud zoo is listed with meta null and opens as 404', async () => {
    await share(A, lea, true);
    const zoos = (await list(A, mia)).zoos;
    expect(zoos[0]).toMatchObject({ name: 'Lea', meta: null, savedAt: null });
    expect((await call(A, 'GET', `/v1/profiles/${mia}/zoos/${zoos[0]!.shareId}`)).status).toBe(404);
  });

  it('a removed player is no longer visible', async () => {
    await share(A, lea, true);
    await t.call('DELETE', `/v1/profiles/${lea}`, { token: A.token });
    expect((await list(A, mia)).zoos).toEqual([]);
  });

  it('every route needs a session', async () => {
    for (const [m, u] of [['GET', `/v1/profiles/${mia}/zoos`], ['GET', `/v1/profiles/${mia}/sharing`], ['GET', `${V}/x0000000000000000/zoo`]] as const) {
      expect((await t.call(m, u)).status).toBe(401);
    }
  });
});

describe('match zoos', () => {
  it('stored only while the owner shares; the opponent can open it; strangers cannot', async () => {
    const id = await coded();
    // Ben does not share: the upload is accepted but nothing is kept
    const up1 = await call(B, 'PUT', `${V}/${id}/zoo`, { profileId: ben, ...zooBody({ version: 1, match: 'ben-1' }) });
    expect(up1.status).toBe(200);
    expect(up1.body.stored).toBe(false);
    expect((await call(A, 'GET', `${V}/${id}/zoo`, undefined, { profileId: mia })).status).toBe(404);
    await share(B, ben, true);
    const up2 = await call(B, 'PUT', `${V}/${id}/zoo`, { profileId: ben, ...zooBody({ version: 1, match: 'ben-2' }) });
    expect(up2.body.stored).toBe(true);
    const got = await call(A, 'GET', `${V}/${id}/zoo`, undefined, { profileId: mia });
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ name: 'Ben', avatar: { animal: 'hippo', color: 4 } });
    expect(unzip(got.body)).toMatchObject({ match: 'ben-2' });
    // Mia can't upload into Ben's seat, Cat isn't in the match
    expect((await call(C, 'GET', `${V}/${id}/zoo`, undefined, { profileId: cat })).status).toBe(404);
    expect((await call(C, 'PUT', `${V}/${id}/zoo`, { profileId: cat, ...zooBody({ version: 1 }) })).status).toBe(404);
    // Ben switches sharing off: his match zoo is dropped
    await share(B, ben, false);
    expect((await call(A, 'GET', `${V}/${id}/zoo`, undefined, { profileId: mia })).status).toBe(404);
  });

  it('rejects bad uploads (checksum, not a save)', async () => {
    const id = await coded();
    await share(A, mia, true);
    const b = zooBody({ version: 1 });
    expect((await call(A, 'PUT', `${V}/${id}/zoo`, { profileId: mia, ...b, sha256: '0'.repeat(64) })).status).toBe(422);
    const noVersion = gz({ zoo: 'x' });
    expect((await call(A, 'PUT', `${V}/${id}/zoo`, { profileId: mia, encoding: 'gzip+base64', data: noVersion.toString('base64'), sha256: sha256hex(noVersion) })).status).toBe(422);
  });

  it('housekeeping drops match zoos 30 days after the match', async () => {
    const id = await coded();
    await share(A, mia, true);
    await call(A, 'PUT', `${V}/${id}/zoo`, { profileId: mia, ...zooBody({ version: 1 }) });
    await t.call('POST', `${V}/${id}/forfeit`, { token: A.token, body: { profileId: mia } });
    t.clock.advance(31 * DAY_MS);
    runHousekeeping(t.db, t.clock.now());
    const n = t.db.get<{ n: number }>('SELECT count(*) AS n FROM match_seats WHERE peek_save IS NOT NULL')!.n;
    expect(n).toBe(0);
  });
});
