// Envelope and queue names are the ones of ragemp-rp-server (src/server/modules/bridge/bridge.messages.ts):
// { id, type, at, payload }. Flags go out as the existing `alert.raised` message, so the Discord
// bridge can show them without any change on its side. The game-event types below are new:
// the bridge contract has no telemetry in it, so this service defines its own queue for them.

export const QUEUES = {
  events: 'anticheat.events',
  toBridge: 'bridge.inbox',
} as const;

export const DEAD_LETTER_EXCHANGE = 'dead-letters';

export interface Envelope<Type extends string, Payload> {
  id: string;
  type: Type;
  at: string;
  payload: Payload;
}

interface PlayerRef {
  characterId: number;
  playerName: string;
}

export type MoveEvent = Envelope<'player.move', PlayerRef & { x: number; y: number; z: number }>;
export type MoneyEvent = Envelope<'player.money', PlayerRef & { delta: number; balance: number }>;
export type ActionEvent = Envelope<'player.action', PlayerRef & { action: string }>;
export type GameEvent = MoveEvent | MoneyEvent | ActionEvent;

export type AlertMessage = Envelope<
  'alert.raised',
  {
    alertType: string;
    playerName: string;
    characterId: number | null;
    details: Record<string, unknown>;
  }
>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_NAME_LENGTH = 64;
const MAX_ACTION_LENGTH = 32;
// World coordinates and balances far outside any real value are corrupted data, not cheating.
const MAX_COORD = 100_000;
const MAX_MONEY = 1_000_000_000_000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isCoord = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
const isStr = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= max;

function payloadOf(type: string, p: Record<string, unknown>): GameEvent['payload'] | undefined {
  if (!isInt(p.characterId, 1, Number.MAX_SAFE_INTEGER) || !isStr(p.playerName, MAX_NAME_LENGTH)) {
    return undefined;
  }
  const ref = { characterId: p.characterId, playerName: p.playerName };
  switch (type) {
    case 'player.move':
      return isCoord(p.x) && isCoord(p.y) && isCoord(p.z)
        ? { ...ref, x: p.x, y: p.y, z: p.z }
        : undefined;
    case 'player.money':
      return isInt(p.delta, -MAX_MONEY, MAX_MONEY) && isInt(p.balance, -MAX_MONEY, MAX_MONEY)
        ? { ...ref, delta: p.delta, balance: p.balance }
        : undefined;
    case 'player.action':
      return isStr(p.action, MAX_ACTION_LENGTH) ? { ...ref, action: p.action } : undefined;
    default:
      return undefined;
  }
}

/** Returns undefined for anything that is not a well-formed game event; the input came over the network. */
export function parseGameEvent(value: unknown): GameEvent | undefined {
  if (!isObject(value) || !isObject(value.payload)) return undefined;
  const { id, type, at } = value;
  if (typeof id !== 'string' || !UUID.test(id) || typeof type !== 'string') return undefined;
  if (typeof at !== 'string' || !ISO_DATE.test(at) || Number.isNaN(Date.parse(at)))
    return undefined;
  const payload = payloadOf(type, value.payload);
  return payload && ({ id, type, at, payload } as GameEvent);
}

export function createAlert(id: string, at: Date, alert: AlertMessage['payload']): AlertMessage {
  return { id, type: 'alert.raised', at: at.toISOString(), payload: alert };
}
