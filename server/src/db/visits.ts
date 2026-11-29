// db/visits.ts — opt-in zoo visits (docs/ZOO_VISITS.md). A player who switches sharing on can be
// visited by (1) the other players on the same account and (2) players they met in a Versus match
// (active or finished). Nobody else can list or open their zoo: there is no public directory, and a
// zoo is addressed by a random share handle (renewed each time sharing is switched on), never by a
// profile or account id.
import type { VisitZooDto } from '../../../shared/api-types.js';
import { checkName } from '../../../shared/names.js';
import { randomId } from '../ids.js';
import { parseAvatar, type ProfileRow } from './profiles.js';
import { getSave, headRow, parseMeta } from './saves.js';
import type { DB } from './sqlite.js';

interface ShareRow extends ProfileRow {
  share_zoo: number;
  share_id: string | null;
}

export function sharingOf(db: DB, pid: string): boolean {
  const r = db.get<{ share_zoo: number; share_id: string | null }>('SELECT share_zoo, share_id FROM profiles WHERE id = ?', pid);
  return !!r && r.share_zoo === 1 && r.share_id !== null;
}

/** Switch sharing on (a new handle when it was off) or off (handle and shared match zoos dropped). */
export function setSharing(db: DB, pid: string, on: boolean, now: number): void {
  if (on) {
    if (sharingOf(db, pid)) return;
    db.run('UPDATE profiles SET share_zoo = 1, share_id = ?, updated_at = ? WHERE id = ?', randomId(), now, pid);
  } else {
    db.run('UPDATE profiles SET share_zoo = 0, share_id = NULL, updated_at = ? WHERE id = ?', now, pid);
    db.run('UPDATE match_seats SET peek_save = NULL, peek_at = NULL WHERE profile_id = ?', pid);
  }
}

function displayName(p: ProfileRow): string {
  const r = checkName(p.name);
  return r.ok ? r.name : 'Player';
}

const SHARED = 'p.deleted_at IS NULL AND p.share_zoo = 1 AND p.share_id IS NOT NULL';

/** Every zoo `viewer` may visit, family first, then Versus opponents (newest zoo first within each). */
export function visibleZoos(db: DB, viewer: ProfileRow): { row: ShareRow; via: VisitZooDto['via'] }[] {
  const family = db.all<ShareRow>(`SELECT p.* FROM profiles p WHERE p.account_id = ? AND p.id <> ? AND ${SHARED} ORDER BY p.created_at, p.rowid`, viewer.account_id, viewer.id);
  const versus = db.all<ShareRow>(
    `SELECT DISTINCT p.* FROM match_seats me
       JOIN match_seats them ON them.match_id = me.match_id AND them.seat <> me.seat
       JOIN matches m ON m.id = me.match_id
       JOIN profiles p ON p.id = them.profile_id
     WHERE me.profile_id = ? AND m.status IN ('active', 'finished') AND p.account_id <> ? AND ${SHARED}
     ORDER BY p.created_at, p.rowid`,
    viewer.id,
    viewer.account_id,
  );
  return [...family.map((row) => ({ row, via: 'family' as const })), ...versus.map((row) => ({ row, via: 'versus' as const }))];
}

export function visitDto(db: DB, r: ShareRow, via: VisitZooDto['via']): VisitZooDto {
  const head = headRow(db, getSave(db, r.id));
  return {
    shareId: r.share_id!,
    name: displayName(r),
    avatar: parseAvatar(r.avatar),
    via,
    meta: head ? parseMeta(head.meta) : null,
    savedAt: head ? head.created_at : null,
  };
}

/** The shared profile behind `shareId` if `viewer` may visit it, else undefined. */
export function visitable(db: DB, viewer: ProfileRow, shareId: string): { row: ShareRow; via: VisitZooDto['via'] } | undefined {
  return visibleZoos(db, viewer).find((z) => z.row.share_id === shareId);
}

export { displayName as visitName };
