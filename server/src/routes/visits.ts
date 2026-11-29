// routes/visits.ts — opt-in zoo visits (docs/ZOO_VISITS.md):
//   GET/PUT /v1/profiles/:pid/sharing        my switch (default off)
//   GET     /v1/profiles/:pid/zoos           zoos I may visit (family + Versus opponents who share)
//   GET     /v1/profiles/:pid/zoos/:shareId  one of them, read-only (their newest cloud save)
//   PUT     /v1/versus/matches/:id/zoo       the latest copy of my match zoo (kept only while I share)
//   GET     /v1/versus/matches/:id/zoo       my opponent's match zoo (only while they share)
// Responses carry names and avatars only: never profile/account ids, e-mails or device names.
import type { FastifyInstance } from 'fastify';
import type { MatchZooPutResponse, SharingResponse, VisitListResponse, VisitZooResponse } from '../../../shared/api-types.js';
import { FINAL_SAVE_MAX_GZ_BYTES, SAVE_MAX_RAW_BYTES } from '../../../shared/limits.js';
import { authOf, type Limiter } from '../auth/plugin.js';
import type { Ctx } from '../context.js';
import { parseAvatar, type ProfileRow } from '../db/profiles.js';
import { getSave, headBlob, headRow, parseMeta } from '../db/saves.js';
import { finalizeMatch, getMatch, getSeats, viewerSeat } from '../db/versus.js';
import { setSharing, sharingOf, visibleZoos, visitDto, visitable } from '../db/visits.js';
import { ApiError, notFound } from '../errors.js';
import { decodeSave } from '../gzip.js';
import { securityEvent } from '../log.js';
import { MatchZooSchema, ProfileQuery, SharingSchema, parse, pathId } from '../validate.js';
import { assertNotFull, ownProfile, send } from './common.js';
import type { FastifyRequest } from 'fastify';

export interface VisitLimiters {
  /** Sharing switches per account. */
  sharing: Limiter;
  /** Zoo downloads per account (they are up to 1 MiB each). */
  open: Limiter;
  /** Match zoo uploads per match seat. */
  matchZoo: Limiter;
}

/** Only a finished match's zoo older than this is no longer accepted (the last copy right after the end). */
const LATE_UPLOAD_MS = 15 * 60_000;

export function registerVisits(app: FastifyInstance, ctx: Ctx, lim: VisitLimiters): void {
  const { db, clock } = ctx;
  const active = (req: FastifyRequest, pid: unknown): ProfileRow => ownProfile(ctx, req, pid, { activeOnly: true });

  app.get('/v1/profiles/:pid/sharing', { config: { auth: true } }, async (req, reply) => {
    const p = active(req, (req.params as { pid?: string }).pid);
    return send<Omit<SharingResponse, 'serverTime'>>(ctx, reply, 200, { sharing: sharingOf(db, p.id) });
  });

  app.put('/v1/profiles/:pid/sharing', { config: { auth: true }, preHandler: [lim.sharing] }, async (req, reply) => {
    const body = parse(SharingSchema, req.body);
    const sharing = db.tx(() => {
      const p = active(req, (req.params as { pid?: string }).pid);
      setSharing(db, p.id, body.sharing, clock.now());
      return sharingOf(db, p.id);
    });
    return send<Omit<SharingResponse, 'serverTime'>>(ctx, reply, 200, { sharing });
  });

  app.get('/v1/profiles/:pid/zoos', { config: { auth: true } }, async (req, reply) => {
    const p = active(req, (req.params as { pid?: string }).pid);
    const zoos = visibleZoos(db, p).map((z) => visitDto(db, z.row, z.via));
    return send<Omit<VisitListResponse, 'serverTime'>>(ctx, reply, 200, { zoos });
  });

  app.get('/v1/profiles/:pid/zoos/:shareId', { config: { auth: true }, preHandler: [lim.open] }, async (req, reply) => {
    const params = req.params as { pid?: string; shareId?: string };
    const p = active(req, params.pid);
    const shareId = pathId(params.shareId);
    const z = visitable(db, p, shareId);
    if (!z) {
      securityEvent(req.log, 'idor_denied', { accountId: authOf(req).accountId });
      throw notFound();
    }
    const save = getSave(db, z.row.id);
    const row = headRow(db, save);
    const blob = save && row ? headBlob(db, save) : null;
    if (!save || !row || !blob) throw new ApiError('not_found', 404, 'This zoo is not online yet.');
    const dto = visitDto(db, z.row, z.via);
    const res: Omit<VisitZooResponse, 'serverTime'> = {
      name: dto.name, avatar: dto.avatar, meta: parseMeta(row.meta), savedAt: row.created_at, encoding: 'gzip+base64', data: Buffer.from(blob).toString('base64'),
    };
    return send(ctx, reply, 200, res);
  });

  /** The caller's seat in a match (404 when they have none, like every versus route). */
  const seatsFor = (req: FastifyRequest, rawId: unknown, pid: string) => {
    const id = pathId(rawId);
    const m0 = getMatch(db, id);
    if (!m0) throw notFound();
    const seats0 = getSeats(db, id);
    const mine = viewerSeat(m0, seats0, pid);
    if (mine === null) {
      securityEvent(req.log, 'idor_denied', { accountId: req.auth?.accountId });
      throw notFound();
    }
    const m = finalizeMatch(db, m0, clock.now());
    return { m, seats: m === m0 ? seats0 : getSeats(db, id), mine };
  };

  app.put('/v1/versus/matches/:id/zoo', { config: { auth: true }, bodyLimit: 819_200, preHandler: [lim.matchZoo] }, async (req, reply) => {
    const auth = authOf(req);
    const body = parse(MatchZooSchema, req.body);
    const dec = decodeSave(body.data, body.sha256, {
      maxGz: FINAL_SAVE_MAX_GZ_BYTES,
      maxRaw: SAVE_MAX_RAW_BYTES,
      onZipBomb: () => securityEvent(req.log, 'zip_bomb', { accountId: auth.accountId }),
    });
    const stored = db.tx(() => {
      const now = clock.now();
      const p = active(req, body.profileId);
      const { m, seats, mine } = seatsFor(req, (req.params as { id?: string }).id, p.id);
      const me = seats.find((s) => s.seat === mine && s.profile_id === p.id);
      if (!me) throw notFound();
      const open = m.status === 'active' || (m.status === 'finished' && m.finished_at !== null && now - m.finished_at <= LATE_UPLOAD_MS);
      if (!open) throw new ApiError('match_state', 409, 'This match has ended.');
      if (!sharingOf(db, p.id)) return false; // not sharing: nothing is kept
      assertNotFull(ctx, req);
      db.run('UPDATE match_seats SET peek_save = ?, peek_at = ? WHERE match_id = ? AND seat = ?', dec.gz, now, m.id, me.seat);
      return true;
    });
    return send<Omit<MatchZooPutResponse, 'serverTime'>>(ctx, reply, 200, { stored });
  });

  app.get('/v1/versus/matches/:id/zoo', { config: { auth: true }, preHandler: [lim.open] }, async (req, reply) => {
    const q = parse(ProfileQuery, req.query ?? {});
    const out = db.tx(() => {
      const p = active(req, q.profileId);
      const { m, seats, mine } = seatsFor(req, (req.params as { id?: string }).id, p.id);
      const them = seats.find((s) => s.seat !== mine);
      if (!them || !them.profile_id || !sharingOf(db, them.profile_id)) return null;
      const r = db.get<{ peek_save: Uint8Array | null; peek_at: number | null }>('SELECT peek_save, peek_at FROM match_seats WHERE match_id = ? AND seat = ?', m.id, them.seat);
      if (!r?.peek_save || r.peek_at === null) return null;
      return { name: them.name, avatar: parseAvatar(them.avatar), blob: r.peek_save, at: r.peek_at };
    });
    if (!out) throw new ApiError('not_found', 404, "Their zoo isn't shared yet.");
    const res: Omit<VisitZooResponse, 'serverTime'> = {
      name: out.name, avatar: out.avatar, meta: null, savedAt: out.at, encoding: 'gzip+base64', data: Buffer.from(out.blob).toString('base64'),
    };
    return send(ctx, reply, 200, res);
  });
}
