export interface Suspicious {
  characterId: number;
  playerName: string;
  flags: number;
  rules: string[];
  lastFlag: number;
}

export interface MinuteRow {
  ts: number;
  type: string;
  count: number;
}

export interface PlayerCard {
  summary: {
    characterId: number;
    playerName: string;
    events: number;
    firstSeen: number;
    lastSeen: number;
  };
  flags: { ts: number; rule: string; details: Record<string, number> }[];
  track: { ts: number; x: number; y: number }[];
  balance: { ts: number; balance: number }[];
}

// Relative paths: the page and the API are served by the same service, possibly under a prefix.
async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  suspicious: (hours: number) => get<Suspicious[]>(`api/suspicious?hours=${hours}&limit=20`),
  perMinute: (minutes: number) => get<MinuteRow[]>(`api/events-per-minute?minutes=${minutes}`),
  player: (id: number) => get<PlayerCard>(`api/players/${id}`),
};
