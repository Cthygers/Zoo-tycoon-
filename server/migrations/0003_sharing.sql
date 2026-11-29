-- 0003_sharing.sql: opt-in zoo visits (docs/ZOO_VISITS.md) and the device ("no Google") sign-in.
-- share_zoo: the player lets family on the same account and their Versus opponents visit their zoo
--   (default off). share_id: a random handle for that zoo, renewed every time sharing is switched on,
--   so turning sharing off makes every old handle dead.
ALTER TABLE profiles ADD COLUMN share_zoo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN share_id TEXT;
CREATE UNIQUE INDEX profiles_share_id ON profiles(share_id) WHERE share_id IS NOT NULL;
-- The latest copy of a seat's match zoo while the match runs (only stored when the player shares);
-- cleared at the finish (final_save takes over) and by housekeeping.
ALTER TABLE match_seats ADD COLUMN peek_save BLOB;
ALTER TABLE match_seats ADD COLUMN peek_at INTEGER;
