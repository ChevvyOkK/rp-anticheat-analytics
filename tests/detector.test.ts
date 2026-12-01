import { describe, expect, it } from 'vitest';
import { AnomalyDetector, DEFAULT_RULES, type Flag } from '../src/rules/detector.js';
import type { GameEvent } from '../src/contract.js';
import { action, money, move } from './helpers.js';

const run = (events: GameEvent[], rules = DEFAULT_RULES): Flag[] => {
  const detector = new AnomalyDetector(rules);
  return events.flatMap((e) => detector.evaluate(e));
};

describe('speed rule', () => {
  it('does not flag a sprinting player', () => {
    expect(run([move(0, 0), move(1000, 8), move(2000, 16)])).toEqual([]);
  });

  it('flags movement above the limit', () => {
    const flags = run([move(0, 0), move(1000, 150)]);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ rule: 'speed', characterId: 1, details: { speed: 150 } });
  });

  it('uses all three axes', () => {
    const flags = run([move(0, 0, 0, 0), move(1000, 60, 60, 60)]);
    expect(flags.map((f) => f.rule)).toEqual(['speed']);
  });

  it('ignores samples closer together than the minimum interval', () => {
    expect(run([move(0, 0), move(50, 30)])).toEqual([]);
  });

  it('ignores out-of-order samples and keeps the newer position', () => {
    expect(run([move(1000, 0), move(500, 500), move(2000, 10)])).toEqual([]);
  });

  it('tracks players independently', () => {
    expect(run([move(0, 0, 0, 0, 1), move(0, 1000, 0, 0, 2), move(1000, 5, 0, 0, 1)])).toEqual([]);
  });
});

describe('teleport rule', () => {
  it('flags a long jump in a short time as teleport, not as speed', () => {
    const flags = run([move(0, 0), move(1000, 800)]);
    expect(flags.map((f) => f.rule)).toEqual(['teleport']);
    expect(flags[0]!.details.distance).toBe(800);
  });

  it('treats a long jump after a gap above the teleport window as a speed question only', () => {
    // 6 s gap: 600 m / 6 s = 100 m/s is above the speed limit
    expect(run([move(0, 0), move(6000, 600)]).map((f) => f.rule)).toEqual(['speed']);
  });

  it('does not flag a long jump after a very long gap (respawn, loading screen)', () => {
    expect(run([move(0, 0), move(120_000, 900)])).toEqual([]);
  });
});

describe('money spike rule', () => {
  it('sums gains inside the window', () => {
    const flags = run([money(0, 60_000), money(10_000, 60_000)]);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ rule: 'money_spike', details: { gained: 120_000 } });
  });

  it('forgets gains older than the window', () => {
    expect(run([money(0, 60_000), money(61_000, 60_000)])).toEqual([]);
  });

  it('does not count spending', () => {
    expect(run([money(0, -500_000), money(1000, -500_000)])).toEqual([]);
  });

  it('flags a single huge payout', () => {
    expect(run([money(0, 250_000)]).map((f) => f.rule)).toEqual(['money_spike']);
  });
});

describe('event rate rule', () => {
  const burst = (count: number, spacingMs: number) =>
    Array.from({ length: count }, (_, i) => action(i * spacingMs));

  it('flags more events than the limit inside the window', () => {
    const flags = run(burst(101, 50));
    expect(flags.map((f) => f.rule)).toEqual(['event_rate']);
    expect(flags[0]!.details.count).toBe(101);
  });

  it('accepts exactly the limit', () => {
    expect(run(burst(100, 50))).toEqual([]);
  });

  it('accepts the same count spread over a longer time', () => {
    expect(run(burst(101, 500))).toEqual([]);
  });
});

describe('cooldown', () => {
  it('raises one flag per rule inside the cooldown and again after it', () => {
    const events = [move(0, 0), move(1000, 150), move(2000, 300), move(3000, 450)];
    expect(run(events)).toHaveLength(1);

    const later = [...events, move(70_000, 0), move(71_000, 150)];
    expect(run(later)).toHaveLength(2);
  });

  it('keeps cooldowns separate per rule', () => {
    const flags = run([move(0, 0), move(1000, 150), money(1500, 200_000)]);
    expect(flags.map((f) => f.rule)).toEqual(['speed', 'money_spike']);
  });
});

describe('state cleanup', () => {
  it('drops idle players during a sweep', () => {
    const detector = new AnomalyDetector({ ...DEFAULT_RULES });
    detector.evaluate(move(0, 0, 0, 0, 99));
    for (let i = 0; i < 5000; i++) detector.evaluate(action(10 * 60_000 + i, 'noop', 1));
    expect(detector.trackedPlayers).toBe(1);
  });
});
