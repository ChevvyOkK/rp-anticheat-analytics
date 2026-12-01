import type { GameEvent } from '../src/contract.js';

let counter = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
export const T0 = Date.parse('2026-01-01T12:00:00.000Z');

const base = (ms: number) => ({ id: uuid(), at: new Date(T0 + ms).toISOString() });
const ref = (characterId: number) => ({ characterId, playerName: `Player_${characterId}` });

export const move = (ms: number, x: number, y = 0, z = 0, characterId = 1): GameEvent => ({
  ...base(ms),
  type: 'player.move',
  payload: { ...ref(characterId), x, y, z },
});

export const money = (ms: number, delta: number, characterId = 1): GameEvent => ({
  ...base(ms),
  type: 'player.money',
  payload: { ...ref(characterId), delta, balance: 1000 + delta },
});

export const action = (ms: number, name = 'shop.buy', characterId = 1): GameEvent => ({
  ...base(ms),
  type: 'player.action',
  payload: { ...ref(characterId), action: name },
});
