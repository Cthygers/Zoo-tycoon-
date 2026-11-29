// Device sign-in (no Google): POST /v1/auth/device with ALLOW_DEVICE_SIGNIN=1.
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { makeTestApp, testEnv, type TestApp } from './support/testApp.js';

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
});

const secret = () => randomBytes(32).toString('base64url');
const device = (id = 'device-dev-0000001') => ({ id, name: 'Kid Tablet', platform: 'android', appVersion: '0.16.0' });

describe('device sign-in', () => {
  it('is 404 unless ALLOW_DEVICE_SIGNIN=1', async () => {
    t = await makeTestApp();
    const r = await t.call('POST', '/v1/auth/device', { body: { secret: secret(), device: device() } });
    expect(r.status).toBe(404);
  });

  it('makes an account from the secret, signs the same account in again, and can play', async () => {
    t = await makeTestApp({ ALLOW_DEVICE_SIGNIN: '1' });
    const s = secret();
    const r1 = await t.call('POST', '/v1/auth/device', { body: { secret: s, device: device() } });
    expect(r1.status).toBe(200);
    expect(r1.body.isNew).toBe(true);
    expect(r1.body.account.email).toBeNull();
    const r2 = await t.call('POST', '/v1/auth/device', { body: { secret: s, device: device() } });
    expect(r2.body.isNew).toBe(false);
    expect(r2.body.account.id).toBe(r1.body.account.id);
    // a different secret is a different account
    const r3 = await t.call('POST', '/v1/auth/device', { body: { secret: secret(), device: device('device-dev-0000002') } });
    expect(r3.body.account.id).not.toBe(r1.body.account.id);
    // the session works like a Google one
    const p = await t.call('POST', '/v1/profiles', { token: r1.body.session.token, body: { name: 'Mia', avatar: { animal: 'lion', color: 1 } } });
    expect(p.status).toBe(201);
    // the secret is never stored in the clear
    const rows = t.db.all<{ google_sub: string }>('SELECT google_sub FROM accounts');
    for (const row of rows) expect(row.google_sub).not.toContain(s);
  });

  it('refuses short or malformed secrets', async () => {
    t = await makeTestApp({ ALLOW_DEVICE_SIGNIN: '1' });
    for (const bad of ['short', 'x'.repeat(42), 'a'.repeat(50) + '!']) {
      expect((await t.call('POST', '/v1/auth/device', { body: { secret: bad, device: device() } })).status).toBe(422);
    }
  });

  it('deletes a device account with its secret only', async () => {
    t = await makeTestApp({ ALLOW_DEVICE_SIGNIN: '1' });
    const s = secret();
    const r = await t.call('POST', '/v1/auth/device', { body: { secret: s, device: device() } });
    const token = r.body.session.token as string;
    expect((await t.call('DELETE', '/v1/account', { token, body: { deviceSecret: secret() } })).status).toBe(403);
    expect((await t.call('DELETE', '/v1/account', { token, body: { deviceSecret: s } })).status).toBe(204);
    expect(t.db.get<{ n: number }>('SELECT count(*) AS n FROM accounts')!.n).toBe(0);
  });

  it('a Google account cannot be deleted with a device secret', async () => {
    t = await makeTestApp({ ALLOW_DEVICE_SIGNIN: '1' });
    const g = await t.signIn('parent-g');
    expect((await t.call('DELETE', '/v1/account', { token: g.token, body: { deviceSecret: secret() } })).status).toBe(403);
  });

  it('ALLOWED_EMAILS shuts device sign-in (no e-mail to check)', async () => {
    t = await makeTestApp({ ALLOW_DEVICE_SIGNIN: '1', ALLOWED_EMAILS: 'parent@example.com' });
    expect((await t.call('POST', '/v1/auth/device', { body: { secret: secret(), device: device() } })).status).toBe(403);
  });

  it('config: GOOGLE_CLIENT_IDS may be empty only with ALLOW_DEVICE_SIGNIN=1', () => {
    const env = { ...testEnv('/tmp/x'), GOOGLE_CLIENT_IDS: '' };
    expect(() => loadConfig(env)).toThrow(/GOOGLE_CLIENT_IDS/);
    expect(loadConfig({ ...env, ALLOW_DEVICE_SIGNIN: '1' }).allowDeviceSignin).toBe(true);
  });
});
