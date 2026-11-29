import { describe, expect, it } from 'vitest';
import type { VisitZooDto } from '../shared/api-types';
import { sortZoos, zooLine, zooTitle } from '../src/ui/visits/model';

const z = (name: string, via: VisitZooDto['via'], savedAt: number | null): VisitZooDto => ({
  shareId: `s-${name}`, name, avatar: { animal: 'lion', color: 0 }, via,
  meta: savedAt === null ? null : { day: 4, minute: 600, money: 1, rating: 73.6, animals: 1, species: 1, visitors: 1, playSeconds: 1 }, savedAt,
});

describe('zoo visit helpers', () => {
  it('titles and lines', () => {
    expect(zooTitle('Mia')).toBe("Mia's zoo");
    expect(zooTitle('James')).toBe("James' zoo");
    expect(zooTitle('  ')).toBe("Player's zoo");
    expect(zooLine(null)).toBe('Not online yet');
    expect(zooLine(z('a', 'family', 1).meta)).toBe('Day 4 · 1 animal · ★ 74');
  });
  it('sorts family first, newest first, offline last', () => {
    const out = sortZoos([z('Ben', 'versus', 5), z('Off', 'family', null), z('Lea', 'family', 2), z('Ann', 'family', 9)]);
    expect(out.map((x) => x.name)).toEqual(['Ann', 'Lea', 'Off', 'Ben']);
  });
});
