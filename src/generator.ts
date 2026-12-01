import type { GameEvent } from './contract.js';
import type { RuleName } from './rules/detector.js';

export interface GeneratorOptions {
  players: number;
  durationSec: number;
  /** Epoch milliseconds of the first event. */
  startMs: number;
  seed: number;
  /** How many of the players misbehave; each gets one scripted violation, rotating through the rules. */
  cheaters: number;
}

export interface GeneratedData {
  events: GameEvent[];
  /** Which rule each cheater is scripted to trip; the ground truth for tests and demos. */
  expected: Map<number, RuleName>;
}

// mulberry32: tiny seeded PRNG, so a demo or a test run can be repeated exactly.
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHEATS: RuleName[] = ['speed', 'teleport', 'money_spike', 'event_rate'];
const FIRST_CHARACTER_ID = 1000;
// Walking, running and driving; all far below the default speed limit.
const NORMAL_SPEEDS = [1.5, 5, 9, 25, 40];

export function generateEvents(options: GeneratorOptions): GeneratedData {
  const random = seededRandom(options.seed);
  const events: GameEvent[] = [];
  const expected = new Map<number, RuleName>();
  let counter = 0;

  const id = (): string => {
    // Not a real v4 UUID generator, but a well-formed one that is unique within a run and a seed.
    const n = (++counter).toString(16).padStart(12, '0');
    const r = Math.floor(random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0');
    return `${r}-0000-4000-8000-${n}`;
  };
  const at = (offsetMs: number): string => new Date(options.startMs + offsetMs).toISOString();

  for (let i = 0; i < options.players; i++) {
    const characterId = FIRST_CHARACTER_ID + i;
    const playerName = `Player_${characterId}`;
    const ref = { characterId, playerName };
    const cheat = i < options.cheaters ? CHEATS[i % CHEATS.length]! : undefined;
    if (cheat) expected.set(characterId, cheat);

    // Cheaters start misbehaving in the middle of the run, after some normal play.
    const cheatFromSec = Math.floor(options.durationSec / 2);
    let x = random() * 2000 - 1000;
    let y = random() * 2000 - 1000;
    let balance = 5000;
    let speed = NORMAL_SPEEDS[Math.floor(random() * NORMAL_SPEEDS.length)]!;
    const jitter = Math.floor(random() * 1000);

    for (let sec = 0; sec < options.durationSec; sec++) {
      const t = sec * 1000 + jitter;
      const cheating = cheat !== undefined && sec >= cheatFromSec && sec < cheatFromSec + 20;

      if (sec % 20 === 0) speed = NORMAL_SPEEDS[Math.floor(random() * NORMAL_SPEEDS.length)]!;
      const heading = random() * Math.PI * 2;
      const step = cheating && cheat === 'speed' ? 150 : speed;
      x += Math.cos(heading) * step;
      y += Math.sin(heading) * step;
      if (cheating && cheat === 'teleport' && sec === cheatFromSec) x += 2000;

      events.push({ id: id(), at: at(t), type: 'player.move', payload: { ...ref, x, y, z: 30 } });

      if (cheating && cheat === 'money_spike' && sec === cheatFromSec) {
        balance += 250_000;
        events.push({
          id: id(),
          at: at(t + 10),
          type: 'player.money',
          payload: { ...ref, delta: 250_000, balance },
        });
      } else if (random() < 0.03) {
        const delta = Math.floor(random() * 4000) + 100;
        balance += delta;
        events.push({
          id: id(),
          at: at(t + 10),
          type: 'player.money',
          payload: { ...ref, delta, balance },
        });
      }

      if (cheating && cheat === 'event_rate') {
        for (let k = 0; k < 40; k++) {
          events.push({
            id: id(),
            at: at(t + 20 + k * 10),
            type: 'player.action',
            payload: { ...ref, action: 'shop.buy' },
          });
        }
      } else if (random() < 0.05) {
        events.push({
          id: id(),
          at: at(t + 20),
          type: 'player.action',
          payload: { ...ref, action: 'inventory.use' },
        });
      }
    }
  }

  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { events, expected };
}
