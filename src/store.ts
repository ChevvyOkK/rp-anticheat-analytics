import { createClient, type ClickHouseClient } from '@clickhouse/client';
import type { Config } from './config.js';
import type { GameEvent } from './contract.js';
import type { Flag } from './rules/detector.js';

export interface StoredFlag extends Flag {
  /** Also the id of the alert message, so a redelivered batch writes and publishes the same flag again. */
  id: string;
}

export interface SuspiciousRow {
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
  } | null;
  flags: { ts: number; rule: string; details: unknown }[];
  track: { ts: number; x: number; y: number }[];
  balance: { ts: number; balance: number }[];
}

/** What the pipeline and the HTTP API need from the database; tests replace it with a fake. */
export interface EventSink {
  insertEvents(events: GameEvent[]): Promise<void>;
  insertFlags(flags: StoredFlag[]): Promise<void>;
}

export interface Analytics {
  topSuspicious(hours: number, limit: number): Promise<SuspiciousRow[]>;
  eventsPerMinute(minutes: number): Promise<MinuteRow[]>;
  playerCard(characterId: number): Promise<PlayerCard>;
}

// ReplacingMergeTree keyed by the message id: at-least-once delivery can repeat a batch, and the
// duplicates collapse on merge. Queries that must be exact use FINAL or uniqExact; the dashboard's
// aggregates tolerate a brief overcount.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
    id UUID,
    event_time DateTime64(3, 'UTC'),
    type LowCardinality(String),
    character_id UInt32,
    player_name String,
    x Float32,
    y Float32,
    z Float32,
    money_delta Int64,
    balance Int64,
    action LowCardinality(String)
  ) ENGINE = ReplacingMergeTree
  PARTITION BY toYYYYMM(event_time)
  ORDER BY (character_id, event_time, id)`,
  `CREATE TABLE IF NOT EXISTS flags (
    id UUID,
    flagged_at DateTime64(3, 'UTC'),
    rule LowCardinality(String),
    character_id UInt32,
    player_name String,
    details String
  ) ENGINE = ReplacingMergeTree
  ORDER BY (character_id, flagged_at, id)`,
];

function toEventRow(event: GameEvent): Record<string, unknown> {
  const { payload } = event;
  return {
    id: event.id,
    event_time: event.at,
    type: event.type,
    character_id: payload.characterId,
    player_name: payload.playerName,
    x: 'x' in payload ? payload.x : 0,
    y: 'y' in payload ? payload.y : 0,
    z: 'z' in payload ? payload.z : 0,
    money_delta: 'delta' in payload ? payload.delta : 0,
    balance: 'balance' in payload ? payload.balance : 0,
    action: 'action' in payload ? payload.action : '',
  };
}

export class ClickHouseStore implements EventSink, Analytics {
  private constructor(private readonly client: ClickHouseClient) {}

  /** Creates the database and tables when missing, so a fresh ClickHouse needs no manual setup. */
  static async open(config: Config): Promise<ClickHouseStore> {
    const credentials = {
      url: config.clickhouseUrl,
      username: config.clickhouseUser,
      password: config.clickhousePassword,
    };
    const admin = createClient(credentials);
    await admin.command({
      query: `CREATE DATABASE IF NOT EXISTS ${identifier(config.clickhouseDatabase)}`,
    });
    await admin.close();

    const client = createClient({
      ...credentials,
      database: config.clickhouseDatabase,
      // best_effort parses the ISO 8601 timestamps of the messages as they are.
      clickhouse_settings: {
        output_format_json_quote_64bit_integers: 0,
        date_time_input_format: 'best_effort',
      },
    });
    for (const query of SCHEMA) await client.command({ query });
    return new ClickHouseStore(client);
  }

  async insertEvents(events: GameEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.client.insert({
      table: 'events',
      values: events.map(toEventRow),
      format: 'JSONEachRow',
    });
  }

  async insertFlags(flags: StoredFlag[]): Promise<void> {
    if (flags.length === 0) return;
    await this.client.insert({
      table: 'flags',
      format: 'JSONEachRow',
      values: flags.map((f) => ({
        id: f.id,
        flagged_at: f.at.toISOString(),
        rule: f.rule,
        character_id: f.characterId,
        player_name: f.playerName,
        details: JSON.stringify(f.details),
      })),
    });
  }

  async topSuspicious(hours: number, limit: number): Promise<SuspiciousRow[]> {
    const rows = await this.query<{
      character_id: number;
      name: string;
      flag_count: number;
      rules: string[];
      last_flag: number;
    }>(
      `SELECT character_id, any(player_name) AS name, uniqExact(id) AS flag_count,
              groupUniqArray(rule) AS rules, toUnixTimestamp(max(flagged_at)) * 1000 AS last_flag
       FROM flags
       WHERE flagged_at >= now() - INTERVAL {hours:UInt32} HOUR
       GROUP BY character_id
       ORDER BY flag_count DESC, last_flag DESC
       LIMIT {limit:UInt32}`,
      { hours, limit },
    );
    return rows.map((r) => ({
      characterId: r.character_id,
      playerName: r.name,
      flags: Number(r.flag_count),
      rules: r.rules,
      lastFlag: Number(r.last_flag),
    }));
  }

  async eventsPerMinute(minutes: number): Promise<MinuteRow[]> {
    const rows = await this.query<{ ts: number; type: string; count: number }>(
      `SELECT toUnixTimestamp(toStartOfMinute(event_time)) * 1000 AS ts, type, count() AS count
       FROM events
       WHERE event_time >= now() - INTERVAL {minutes:UInt32} MINUTE
       GROUP BY ts, type
       ORDER BY ts`,
      { minutes },
    );
    return rows.map((r) => ({ ts: Number(r.ts), type: r.type, count: Number(r.count) }));
  }

  async playerCard(characterId: number): Promise<PlayerCard> {
    const params = { id: characterId };
    const [summary, flags, track, balance] = await Promise.all([
      this.query<{ name: string; n_events: number; first_seen: number; last_seen: number }>(
        `SELECT any(player_name) AS name, uniqExact(id) AS n_events,
                toUnixTimestamp(min(event_time)) * 1000 AS first_seen,
                toUnixTimestamp(max(event_time)) * 1000 AS last_seen
         FROM events WHERE character_id = {id:UInt32} HAVING n_events > 0`,
        params,
      ),
      this.query<{ ts: number; rule: string; details: string }>(
        `SELECT toUnixTimestamp(flagged_at) * 1000 AS ts, rule, details
         FROM flags WHERE character_id = {id:UInt32} ORDER BY flagged_at DESC LIMIT 50`,
        params,
      ),
      this.query<{ ts: number; x: number; y: number }>(
        `SELECT toUnixTimestamp64Milli(event_time) AS ts, x, y
         FROM events WHERE character_id = {id:UInt32} AND type = 'player.move'
         ORDER BY event_time DESC LIMIT 300`,
        params,
      ),
      this.query<{ ts: number; balance: number }>(
        `SELECT toUnixTimestamp64Milli(event_time) AS ts, balance
         FROM events WHERE character_id = {id:UInt32} AND type = 'player.money'
         ORDER BY event_time DESC LIMIT 300`,
        params,
      ),
    ]);

    const first = summary[0];
    return {
      summary: first
        ? {
            characterId,
            playerName: first.name,
            events: Number(first.n_events),
            firstSeen: Number(first.first_seen),
            lastSeen: Number(first.last_seen),
          }
        : null,
      flags: flags.map((f) => ({
        ts: Number(f.ts),
        rule: f.rule,
        details: JSON.parse(f.details) as unknown,
      })),
      track: track.reverse().map((p) => ({ ts: Number(p.ts), x: p.x, y: p.y })),
      balance: balance.reverse().map((b) => ({ ts: Number(b.ts), balance: Number(b.balance) })),
    };
  }

  /** Exact number of distinct events, duplicates from redelivered batches collapsed. */
  async countEvents(): Promise<number> {
    const rows = await this.query<{ n: number }>('SELECT uniqExact(id) AS n FROM events', {});
    return Number(rows[0]?.n ?? 0);
  }

  /** Shutdown hook, also used by tests. */
  async close(): Promise<void> {
    await this.client.close();
  }

  private async query<Row>(query: string, params: Record<string, unknown>): Promise<Row[]> {
    const result = await this.client.query({ query, query_params: params, format: 'JSONEachRow' });
    return result.json<Row>();
  }
}

// The database name comes from our own config, but it is still spliced into SQL.
function identifier(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new Error(`Invalid ClickHouse database name: ${name}`);
  return name;
}
