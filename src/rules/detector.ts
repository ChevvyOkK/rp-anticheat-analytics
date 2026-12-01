import type { GameEvent } from '../contract.js';

export type RuleName = 'speed' | 'teleport' | 'money_spike' | 'event_rate';

export interface Flag {
  rule: RuleName;
  characterId: number;
  playerName: string;
  /** Event time (from the message), not wall clock: replays and late batches must flag the same way. */
  at: Date;
  details: Record<string, number>;
}

export interface RuleConfig {
  /** Metres per second. Fast cars stay well below the default; a speed hack does not. */
  maxSpeed: number;
  /** Shorter gaps give noisy speeds (a few centimetres over a few ms). */
  minMoveIntervalMs: number;
  /** A jump this long within teleportMaxGapMs is a teleport; after a longer gap it may be a respawn. */
  teleportDistance: number;
  teleportMaxGapMs: number;
  moneyWindowMs: number;
  moneyGainLimit: number;
  rateWindowMs: number;
  rateLimit: number;
  /** One flag per player and rule per cooldown: a cheat that lasts a minute is one case, not 600. */
  cooldownMs: number;
}

export const DEFAULT_RULES: RuleConfig = {
  maxSpeed: 90,
  minMoveIntervalMs: 200,
  teleportDistance: 300,
  teleportMaxGapMs: 5_000,
  moneyWindowMs: 60_000,
  moneyGainLimit: 100_000,
  rateWindowMs: 10_000,
  rateLimit: 100,
  cooldownMs: 60_000,
};

interface PlayerState {
  lastMove?: { t: number; x: number; y: number; z: number };
  gains: { t: number; amount: number }[];
  gainSum: number;
  eventTimes: number[];
  cooldownUntil: Partial<Record<RuleName, number>>;
  lastSeen: number;
}

type Raise = (rule: RuleName, details: Record<string, number>) => void;

const SWEEP_EVERY = 5_000;
const round = (n: number): number => Math.round(n * 10) / 10;

/** Stateful, but pure with respect to time: everything is driven by `at` of the events. */
export class AnomalyDetector {
  private readonly players = new Map<number, PlayerState>();
  private sinceSweep = 0;

  constructor(private readonly rules: RuleConfig = DEFAULT_RULES) {}

  evaluate(event: GameEvent): Flag[] {
    const t = Date.parse(event.at);
    const { characterId, playerName } = event.payload;
    const state = this.stateOf(characterId);
    state.lastSeen = Math.max(state.lastSeen, t);

    const flags: Flag[] = [];
    const raise: Raise = (rule, details) => {
      if (t < (state.cooldownUntil[rule] ?? 0)) return;
      state.cooldownUntil[rule] = t + this.rules.cooldownMs;
      flags.push({ rule, characterId, playerName, at: new Date(t), details });
    };

    this.checkRate(state, t, raise);
    if (event.type === 'player.move') this.checkMove(state, t, event.payload, raise);
    if (event.type === 'player.money') this.checkMoney(state, t, event.payload.delta, raise);

    if (++this.sinceSweep >= SWEEP_EVERY) this.sweep(t);
    return flags;
  }

  /** Number of players currently tracked; exposed for tests and metrics. */
  get trackedPlayers(): number {
    return this.players.size;
  }

  private stateOf(characterId: number): PlayerState {
    let state = this.players.get(characterId);
    if (!state) {
      state = { gains: [], gainSum: 0, eventTimes: [], cooldownUntil: {}, lastSeen: 0 };
      this.players.set(characterId, state);
    }
    return state;
  }

  private checkRate(state: PlayerState, t: number, raise: Raise): void {
    const { eventTimes } = state;
    eventTimes.push(t);
    const from = t - this.rules.rateWindowMs;
    let drop = 0;
    while (drop < eventTimes.length && eventTimes[drop]! < from) drop++;
    if (drop > 0) eventTimes.splice(0, drop);
    if (eventTimes.length > this.rules.rateLimit) {
      raise('event_rate', { count: eventTimes.length, windowMs: this.rules.rateWindowMs });
    }
  }

  private checkMove(
    state: PlayerState,
    t: number,
    p: { x: number; y: number; z: number },
    raise: Raise,
  ): void {
    const prev = state.lastMove;
    // A late (out-of-order) sample would produce a negative interval; keep the newer position.
    if (prev && t < prev.t) return;
    state.lastMove = { t, x: p.x, y: p.y, z: p.z };
    if (!prev) return;

    const gapMs = t - prev.t;
    if (gapMs < this.rules.minMoveIntervalMs) return;
    const distance = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);

    if (distance >= this.rules.teleportDistance && gapMs <= this.rules.teleportMaxGapMs) {
      raise('teleport', { distance: round(distance), gapMs });
      return;
    }
    const speed = distance / (gapMs / 1000);
    if (speed > this.rules.maxSpeed) {
      raise('speed', { speed: round(speed), distance: round(distance), gapMs });
    }
  }

  private checkMoney(state: PlayerState, t: number, delta: number, raise: Raise): void {
    if (delta <= 0) return; // spending is not an exploit; duplicated money is
    state.gains.push({ t, amount: delta });
    state.gainSum += delta;
    const from = t - this.rules.moneyWindowMs;
    while (state.gains.length > 0 && state.gains[0]!.t < from) {
      state.gainSum -= state.gains.shift()!.amount;
    }
    if (state.gainSum > this.rules.moneyGainLimit) {
      raise('money_spike', { gained: state.gainSum, windowMs: this.rules.moneyWindowMs });
    }
  }

  /** Drops players silent for longer than every window, so a long-running service does not grow forever. */
  private sweep(now: number): void {
    this.sinceSweep = 0;
    const idle = Math.max(
      this.rules.moneyWindowMs,
      this.rules.rateWindowMs,
      this.rules.cooldownMs,
      this.rules.teleportMaxGapMs,
    );
    for (const [id, state] of this.players) {
      if (now - state.lastSeen > idle) this.players.delete(id);
    }
  }
}
