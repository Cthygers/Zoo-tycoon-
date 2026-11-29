// Zoo visits (docs/ZOO_VISITS.md) and device sign-in (no Google), through createCloud() + FakeCloud.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSave, sha256OfB64Sync } from '../src/net/codec';
import { FakeCloud } from '../src/net/fakeCloud';
import { VISIT_MSG } from '../src/net/visits';
import { bootPhone, makePhone, meta, zooJson, type Phone } from '../src/net/testkit';

const T0 = Date.UTC(2026, 10, 28, 9);
let fake: FakeCloud;
let phones: Phone[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  fake = new FakeCloud({ testLength: true });
  phones = [];
});
afterEach(() => {
  for (const p of phones) p.cloud.dispose();
  vi.useRealTimers();
});
const track = (p: Phone) => (phones.push(p), p);

async function pushZoo(p: Phone, pid: string, tag: string): Promise<void> {
  const data = encodeSave(zooJson(tag));
  await p.client().putSave(pid, { base: null, pushId: `00000000-0000-4000-8000-${tag.padStart(12, '0').slice(-12)}`, saveVersion: 1, meta: meta(100), clientSavedAt: T0, encoding: 'gzip+base64', data, sha256: sha256OfB64Sync(data) });
}

describe('device sign-in', () => {
  it('without Google, makes an account from a kept secret and signs the same account in again', async () => {
    const p = track(makePhone(fake, { name: 'Kid Tablet', deviceSignIn: true }));
    p.google = fake.google('x', { available: false });
    await p.cloud.init();
    expect(await p.cloud.auth.signIn()).toEqual({ kind: 'ok', isNew: true });
    const secret = p.storage.getItem('wh2:device-secret');
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.parse(p.storage.getItem('wh2:auth')!)).toMatchObject({ via: 'device', email: null });
    expect(p.cloud.auth.isDeviceAccount).toBe(true);
    const acc = p.cloud.auth.accountId;
    expect(await p.cloud.auth.signOut({ force: true })).toBe('ok');
    expect(await p.cloud.auth.signIn()).toEqual({ kind: 'ok', isNew: false });
    expect(p.cloud.auth.accountId).toBe(acc);
    expect(p.storage.getItem('wh2:device-secret')).toBe(secret);
  });

  it('without the build flag, no Google stays "add a Google account"', async () => {
    const p = track(makePhone(fake, { name: 'Kid Tablet' }));
    p.google = fake.google('x', { available: false });
    await p.cloud.init();
    expect(await p.cloud.auth.signIn()).toMatchObject({ kind: 'error', reason: 'no_google' });
  });

  it('prefers Google when it is available', async () => {
    const p = track(makePhone(fake, { name: 'Pixel', deviceSignIn: true }));
    await p.cloud.init();
    await p.cloud.auth.signIn();
    expect(p.cloud.auth.isDeviceAccount).toBe(false);
    expect(p.storage.getItem('wh2:device-secret')).toBeNull();
  });

  it('deletes a device account with its secret and starts fresh next time', async () => {
    const p = track(makePhone(fake, { name: 'Kid Tablet', deviceSignIn: true }));
    p.google = fake.google('x', { available: false });
    await p.cloud.init();
    await p.cloud.auth.signIn();
    expect(await p.cloud.auth.deleteAccount()).toBe('ok');
    expect(fake.state.accounts).toHaveLength(0);
    expect(p.storage.getItem('wh2:device-secret')).toBeNull();
    expect(await p.cloud.auth.signIn()).toEqual({ kind: 'ok', isNew: true });
  });
});

describe('zoo visits', () => {
  it('family: off by default; on → listed and opens read-only JSON; off → gone', async () => {
    const p = track(await bootPhone(fake, { name: 'Pixel' }));
    const mia = (await p.cloud.profiles.create('Mia', { animal: 'lion', color: 1 })).id;
    const lea = (await p.cloud.profiles.create('Lea', { animal: 'zebra', color: 2 })).id;
    await pushZoo(p, lea, 'lea-zoo');
    const v = p.cloud.visits;
    expect(v.sharingCached(lea)).toBe(false);
    expect(await v.getSharing(lea)).toBe(false);
    expect(await v.list(mia)).toEqual([]);
    expect(await v.setSharing(lea, true)).toBe(true);
    expect(v.sharingCached(lea)).toBe(true);
    const zoos = await v.list(mia);
    expect(zoos).toHaveLength(1);
    expect(zoos[0]).toMatchObject({ name: 'Lea', via: 'family' });
    const z = await v.open(mia, zoos[0]!.shareId);
    expect(JSON.parse(z.json).tag).toBe('lea-zoo');
    expect(z.name).toBe('Lea');
    await v.setSharing(lea, false);
    expect(await v.list(mia)).toEqual([]);
    await expect(v.open(mia, zoos[0]!.shareId)).rejects.toMatchObject({ message: VISIT_MSG.notYet });
  });

  it('Versus: opponents see each other (and the match zoo) only while they share', async () => {
    const a = track(await bootPhone(fake, { name: 'A phone', sub: 'parent-a' }));
    const b = track(await bootPhone(fake, { name: 'B phone', sub: 'parent-b' }));
    const mia = (await a.cloud.profiles.create('Mia', { animal: 'lion', color: 1 })).id;
    const ben = (await b.cloud.profiles.create('Ben', { animal: 'hippo', color: 4 })).id;
    await pushZoo(b, ben, 'ben-zoo');
    await b.cloud.visits.setSharing(ben, true);
    expect(await a.cloud.visits.list(mia)).toEqual([]);
    const m = await a.cloud.versus.create({ profileId: mia, lengthMin: 4, rulesVersion: 1 });
    await b.cloud.versus.join(m.id, { profileId: ben, code: m.code!, rulesVersion: 1 });
    const zoos = await a.cloud.visits.list(mia);
    expect(zoos.map((z) => [z.name, z.via])).toEqual([['Ben', 'versus']]);
    // the match zoo
    await expect(a.cloud.visits.openMatch(m.id, mia)).rejects.toMatchObject({ message: VISIT_MSG.notYet });
    expect(await b.cloud.visits.uploadMatchZoo(m.id, ben, zooJson('ben-match'))).toBe(true);
    expect(JSON.parse((await a.cloud.visits.openMatch(m.id, mia)).json).tag).toBe('ben-match');
    // Mia doesn't share: her upload is not kept, and nothing is even sent
    expect(await a.cloud.visits.uploadMatchZoo(m.id, mia, zooJson('mia-match'))).toBe(false);
    expect(fake.calls.filter((c) => c.op === 'putMatchZoo').length).toBe(1);
  });

  it('signed out: kid words, no network', async () => {
    const p = track(makePhone(fake, { name: 'Pixel' }));
    await p.cloud.init();
    expect(p.cloud.visits.available).toBe(false);
    await expect(p.cloud.visits.list('x')).rejects.toMatchObject({ message: VISIT_MSG.signin });
    expect(await p.cloud.visits.uploadMatchZoo('m', 'x', '{}')).toBe(false);
  });
});
