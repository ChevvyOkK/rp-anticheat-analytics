import { describe, expect, it } from 'vitest';
import { parseGameEvent } from '../src/contract.js';
import { generateEvents } from '../src/generator.js';
import { AnomalyDetector } from '../src/rules/detector.js';
import { T0 } from './helpers.js';

const options = { players: 60, durationSec: 120, startMs: T0, seed: 7, cheaters: 8 };

describe('generateEvents', () => {
  it('is deterministic for a seed', () => {
    expect(generateEvents(options).events).toEqual(generateEvents(options).events);
    expect(generateEvents({ ...options, seed: 8 }).events).not.toEqual(
      generateEvents(options).events,
    );
  });

  it('produces only valid, time-ordered events with unique ids', () => {
    const { events } = generateEvents(options);
    expect(events.every((e) => parseGameEvent(e) !== undefined)).toBe(true);
    const times = events.map((e) => Date.parse(e.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  // The generator is the ground truth for the rules: every scripted cheater must be caught
  // with the scripted rule, and nobody else may be flagged.
  it('is flagged exactly for the scripted cheaters by the default rules', () => {
    const { events, expected } = generateEvents(options);
    const detector = new AnomalyDetector();
    const flags = events.flatMap((e) => detector.evaluate(e));

    const flaggedPlayers = new Set(flags.map((f) => f.characterId));
    expect(flaggedPlayers).toEqual(new Set(expected.keys()));
    for (const [characterId, rule] of expected) {
      expect(flags.filter((f) => f.characterId === characterId).map((f) => f.rule)).toContain(rule);
    }
  });

  it('holds for other seeds too', () => {
    for (const seed of [1, 2, 3, 42]) {
      const { events, expected } = generateEvents({ ...options, seed });
      const detector = new AnomalyDetector();
      const flagged = new Set(
        events.flatMap((e) => detector.evaluate(e)).map((f) => f.characterId),
      );
      expect(flagged).toEqual(new Set(expected.keys()));
    }
  });
});
