import { describe, it, expect } from 'vitest';
import { KITS, matchKits, firstChoiceKit, kitsClash, colourDistance, contrast, CLASH_DISTANCE } from '../src/components/match/team-kits';

/** Match kits in the replay: the two teams must never look alike, on the pitch or the page. No DB. */

const PITCH_GREENS = ['#0d2818', '#12341f', '#1a4a2c', '#2f8f5b'];

describe('Match kits', () => {
  it('every kit has a readable number and a visible outline', () => {
    for (const k of KITS) {
      expect(contrast(k.shirt, k.number), k.id).toBeGreaterThanOrEqual(4.5);
      expect(contrast(k.shirt, k.outline), k.id).toBeGreaterThanOrEqual(4.5);
    }
    expect(new Set(KITS.map((k) => k.id)).size).toBe(KITS.length);
  });

  it('has no green kit to vanish on the turf; dark kits are outlined in white', () => {
    for (const k of KITS) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(k.shirt.slice(i, i + 2), 16));
      expect(g > r && g > b && g - Math.max(r, b) > 30, k.id).toBe(false);
      const nearTurf = Math.min(...PITCH_GREENS.map((p) => colourDistance(k.shirt, p))) < 250;
      if (nearTurf) expect(k.outline, k.id).toBe('#ffffff');
    }
  });

  it('picks the kit from a colour in the team name', () => {
    expect(firstChoiceKit('Red Lions').id).toBe('red');
    expect(firstChoiceKit('Blue Harbour').id).toBe('blue');
    expect(firstChoiceKit('Gold City').id).toBe('yellow');
    expect(firstChoiceKit('Sky Rovers').id).toBe('sky');
    // No colour word (or green): the name still picks one, always the same.
    expect(firstChoiceKit('Green Rovers').id).toBe(firstChoiceKit('green rovers ').id);
    expect(firstChoiceKit('Phase 3 United').id).toBe(firstChoiceKit('Phase 3 United').id);
  });

  it('never gives the two teams kits that clash, whatever their names', () => {
    const names = [
      'Red Lions', 'Red Star', 'Scarlet Kings', 'Blue Harbour', 'Navy Seals FC', 'Sky Rovers', 'White Wolves', 'Silver Stars',
      'Gold City', 'Orange Town', 'Black Cats', 'Claret Club', 'Pink Panthers', 'Green Rovers', 'Alpha 1', 'Bravo 1',
    ];
    for (let i = 0; i < 120; i++) names.push(`Team ${i} ${String.fromCharCode(65 + (i % 26))}`);
    let changed = 0;
    for (const h of names) {
      for (const a of names) {
        const kits = matchKits(h, a);
        expect(kitsClash(kits.home, kits.away), `${h} v ${a}`).toBe(false);
        expect(colourDistance(kits.home.shirt, kits.away.shirt)).toBeGreaterThanOrEqual(CLASH_DISTANCE);
        expect(kits.home.id).toBe(firstChoiceKit(h).id); // home always wears its own
        if (kits.away.id !== firstChoiceKit(a).id) changed += 1;
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  it('changes the away kit only on a clash: Red Lions v Red Star, Red Lions v Blue Harbour', () => {
    const clash = matchKits('Red Lions', 'Red Star');
    expect(clash.home.id).toBe('red');
    expect(clash.away.id).not.toBe('red');
    expect(['orange', 'claret', 'pink']).not.toContain(clash.away.id);
    expect(matchKits('Red Lions', 'Blue Harbour')).toEqual({ home: firstChoiceKit('Red Lions'), away: firstChoiceKit('Blue Harbour') });
    expect(matchKits('Red Star', 'Red Lions')).toEqual(matchKits('Red Star', 'Red Lions'));
  });
});
