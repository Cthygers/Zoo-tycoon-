// Zoo visits: pure helpers (no DOM) for the list screen and the in-game banner, tested in tests/visits-model.test.ts.
import type { SaveMeta, VisitZooDto } from '../../../shared/api-types';

/** "Day 12 · 18 animals · ★ 74" for a zoo card ("Not online yet" without a cloud zoo). */
export function zooLine(meta: SaveMeta | null): string {
  if (!meta) return 'Not online yet';
  const animals = `${meta.animals} animal${meta.animals === 1 ? '' : 's'}`;
  return `Day ${meta.day} · ${animals} · ★ ${Math.round(meta.rating)}`;
}

/** "Mia's zoo" (names ending in s get only an apostrophe: "James' zoo"). */
export function zooTitle(name: string): string {
  const n = name.trim() || 'Player';
  return /s$/i.test(n) ? `${n}' zoo` : `${n}'s zoo`;
}

/** Family first, then Versus friends; within each, the zoo played most recently first; zoos not online last. */
export function sortZoos(zoos: readonly VisitZooDto[]): VisitZooDto[] {
  const rank = (z: VisitZooDto) => (z.via === 'family' ? 0 : 1);
  return [...zoos].sort((a, b) => rank(a) - rank(b) || Number(b.savedAt !== null) - Number(a.savedAt !== null) || (b.savedAt ?? 0) - (a.savedAt ?? 0) || a.name.localeCompare(b.name));
}

/** Who can see my zoo when the switch is on (the words under the switch). */
export const SHARE_HELP = 'Family on this account and friends you play Versus with can look around your zoo. They can\'t change anything.';
export const SHARE_LABEL = 'Let friends visit my zoo';
export const EMPTY_TEXT = 'No zoos to visit yet. When family or a Versus friend lets friends visit, their zoo shows up here.';
