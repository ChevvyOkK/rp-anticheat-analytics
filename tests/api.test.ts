import { describe, expect, it } from 'vitest';
import { buildApi } from '../src/api.js';
import type { Analytics, PlayerCard } from '../src/store.js';

const card: PlayerCard = {
  summary: { characterId: 7, playerName: 'Seven', events: 3, firstSeen: 1, lastSeen: 2 },
  flags: [],
  track: [],
  balance: [],
};

const calls: unknown[][] = [];
const analytics: Analytics = {
  topSuspicious: async (hours, limit) => {
    calls.push([hours, limit]);
    return [];
  },
  eventsPerMinute: async () => [],
  playerCard: async (id) => (id === 7 ? card : { ...card, summary: null }),
};
const stats = () => ({ received: 1, invalid: 0, flagged: 0, stored: 1, failedBatches: 0 });
const app = buildApi(analytics, stats);

describe('HTTP API', () => {
  it('reports pipeline stats on /api/health', async () => {
    const res = await app.inject('/api/health');
    expect(res.json()).toEqual({ status: 'ok', pipeline: stats() });
  });

  it('applies defaults and rejects out-of-range query values', async () => {
    expect((await app.inject('/api/suspicious')).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual([24, 20]);
    expect((await app.inject('/api/suspicious?limit=1000')).statusCode).toBe(400);
    expect((await app.inject('/api/suspicious?hours=abc')).statusCode).toBe(400);
    expect((await app.inject('/api/events-per-minute?minutes=0')).statusCode).toBe(400);
  });

  it('returns a player card, 404 for unknown and 400 for bad ids', async () => {
    expect((await app.inject('/api/players/7')).json().summary.playerName).toBe('Seven');
    expect((await app.inject('/api/players/8')).statusCode).toBe(404);
    expect((await app.inject('/api/players/x')).statusCode).toBe(400);
    expect((await app.inject('/api/players/0')).statusCode).toBe(400);
  });
});
