import { describe, expect, it } from 'vitest';
import { createAlert, parseGameEvent } from '../src/contract.js';
import { money, move } from './helpers.js';

const ref = { characterId: 1, playerName: 'A' };

describe('parseGameEvent', () => {
  it('accepts well-formed events', () => {
    expect(parseGameEvent(move(0, 1, 2, 3))).toBeDefined();
    expect(parseGameEvent(money(0, 50))).toBeDefined();
  });

  it('survives a JSON round trip', () => {
    const event = move(0, 1.5, -2, 3);
    expect(parseGameEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it.each([
    ['null', null],
    ['array', []],
    ['unknown type', { ...move(0, 0), type: 'player.fly' }],
    ['bad id', { ...move(0, 0), id: 'nope' }],
    ['bad date', { ...move(0, 0), at: 'yesterday' }],
    ['missing payload', { ...move(0, 0), payload: undefined }],
    ['NaN coordinate', { ...move(0, 0), payload: { ...ref, x: NaN, y: 0, z: 0 } }],
    ['huge coordinate', move(0, 1e9)],
    ['fractional money', { ...money(0, 1), payload: { ...ref, delta: 1.5, balance: 2 } }],
    ['zero character', { ...move(0, 0), payload: { ...ref, characterId: 0, x: 0, y: 0, z: 0 } }],
    [
      'long name',
      { ...move(0, 0), payload: { ...ref, playerName: 'A'.repeat(65), x: 0, y: 0, z: 0 } },
    ],
  ])('rejects %s', (_, value) => {
    expect(parseGameEvent(value)).toBeUndefined();
  });
});

describe('createAlert', () => {
  it('builds the envelope the Discord bridge already understands', () => {
    const alert = createAlert('id', new Date('2026-01-01T00:00:00Z'), {
      alertType: 'speed',
      playerName: 'A',
      characterId: 1,
      details: {},
    });
    expect(alert).toEqual({
      id: 'id',
      type: 'alert.raised',
      at: '2026-01-01T00:00:00.000Z',
      payload: { alertType: 'speed', playerName: 'A', characterId: 1, details: {} },
    });
  });
});
