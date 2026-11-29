// Zoo visits (docs/ZOO_VISITS.md): a player's "Let friends visit my zoo" switch (default off), the
// list of zoos they may visit (family on this account + Versus opponents who share), opening one
// read-only, and the latest copy of a Versus match zoo for the opponent to look at.
import type { Avatar, SaveMeta, VisitZooDto } from '../../shared/api-types';
import type { AuthManagerImpl } from './auth';
import type { CloudApi } from './cloudApi';
import { base64ToBytes, gunzipToString, gzipString, bytesToBase64, sha256HexSync } from './codec';
import { FriendlyErr, friendly, MSG } from './friendly';
import { asFailure } from './http';

export const VISIT_MSG = {
  signin: 'Sign in to visit friends.',
  offline: 'You need the internet to visit a zoo. Ask a grown-up to connect to Wi-Fi.',
  gone: "That zoo isn't shared any more.",
  notYet: "Their zoo isn't online yet. Try again later!",
} as const;

/** A visited zoo, ready to load: the save JSON plus who it belongs to. */
export interface VisitedZoo {
  name: string;
  avatar: Avatar;
  meta: SaveMeta | null;
  savedAt: number;
  json: string;
}

export interface VisitsDeps {
  enabled: boolean;
  api: CloudApi;
  auth: AuthManagerImpl;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
}

const shareKey = (pid: string) => `wh2:p:${pid}:share`;

export class VisitsApiImpl {
  constructor(private readonly d: VisitsDeps) {}

  get available(): boolean {
    return this.d.enabled && this.d.auth.signedIn;
  }

  private ready(): void {
    if (!this.d.enabled) throw new FriendlyErr(MSG.disabled, 'disabled');
    if (!this.d.auth.signedIn) throw new FriendlyErr(VISIT_MSG.signin, 'unauthorized');
  }

  private async call<T>(fn: () => Promise<T>, notFound: string = VISIT_MSG.gone): Promise<T> {
    this.ready();
    try {
      return await fn();
    } catch (e) {
      const f = asFailure(e);
      if (f.status === 401) this.d.auth.markNeedsSignin();
      throw friendly(f, { network: VISIT_MSG.offline, timeout: VISIT_MSG.offline, not_found: notFound });
    }
  }

  /** The last known switch for this player (no network; off when never fetched). */
  sharingCached(pid: string): boolean {
    try {
      return this.d.storage.getItem(shareKey(pid)) === '1';
    } catch {
      return false;
    }
  }

  private remember(pid: string, on: boolean): boolean {
    try {
      this.d.storage.setItem(shareKey(pid), on ? '1' : '0');
    } catch {
      /* the server knows */
    }
    return on;
  }

  async getSharing(pid: string): Promise<boolean> {
    return this.remember(pid, (await this.call(() => this.d.api.getSharing(pid))).sharing);
  }

  async setSharing(pid: string, on: boolean): Promise<boolean> {
    return this.remember(pid, (await this.call(() => this.d.api.setSharing(pid, on))).sharing);
  }

  async list(pid: string): Promise<VisitZooDto[]> {
    return (await this.call(() => this.d.api.listZoos(pid))).zoos;
  }

  async open(pid: string, shareId: string): Promise<VisitedZoo> {
    const r = await this.call(() => this.d.api.openZoo(pid, shareId), VISIT_MSG.notYet);
    return { name: r.name, avatar: r.avatar, meta: r.meta, savedAt: r.savedAt, json: gunzipToString(base64ToBytes(r.data)) };
  }

  /** My opponent's match zoo (only while they share). */
  async openMatch(matchId: string, pid: string): Promise<VisitedZoo> {
    const r = await this.call(() => this.d.api.getMatchZoo(matchId, pid), VISIT_MSG.notYet);
    return { name: r.name, avatar: r.avatar, meta: r.meta, savedAt: r.savedAt, json: gunzipToString(base64ToBytes(r.data)) };
  }

  /**
   * Upload the latest copy of my match zoo when I share (fire and forget; failures are ignored, the next
   * copy follows a few match hours later). Resolves true when the server kept it.
   */
  async uploadMatchZoo(matchId: string, pid: string, json: string): Promise<boolean> {
    if (!this.available || !this.sharingCached(pid)) return false;
    const gz = gzipString(json);
    try {
      const r = await this.d.api.putMatchZoo(matchId, { profileId: pid, encoding: 'gzip+base64', data: bytesToBase64(gz), sha256: sha256HexSync(gz) });
      return r.stored;
    } catch (e) {
      const f = asFailure(e);
      if (f.status === 401) this.d.auth.markNeedsSignin();
      return false;
    }
  }
}
