import { describe, expect, it } from 'vitest';
import type { AlertMessage, GameEvent } from '../src/contract.js';
import { Pipeline, toAlert, type AlertPublisher, type Delivery } from '../src/pipeline.js';
import { AnomalyDetector } from '../src/rules/detector.js';
import type { EventSink, StoredFlag } from '../src/store.js';
import { money, move } from './helpers.js';

class FakeDelivery implements Delivery {
  acked = false;
  nacked: boolean | undefined;
  constructor(readonly content: Buffer) {}
  ack(): void {
    this.acked = true;
  }
  nack(requeue: boolean): void {
    this.nacked = requeue;
  }
}

const delivery = (value: unknown): FakeDelivery =>
  new FakeDelivery(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));

function setup(overrides: { sink?: Partial<EventSink>; alerts?: AlertPublisher } = {}) {
  const stored: GameEvent[] = [];
  const storedFlags: StoredFlag[] = [];
  const published: AlertMessage[] = [];
  const sink: EventSink = {
    insertEvents: async (events) => void stored.push(...events),
    insertFlags: async (flags) => void storedFlags.push(...flags),
    ...overrides.sink,
  };
  const alerts: AlertPublisher = overrides.alerts ?? {
    publish: async (a) => void published.push(a),
  };
  const errors: string[] = [];
  const pipeline = new Pipeline(
    new AnomalyDetector(),
    sink,
    alerts,
    { info: () => {}, error: (m) => errors.push(m) },
    {
      batchSize: 100,
      batchIntervalMs: 60_000,
    },
  );
  return { pipeline, stored, storedFlags, published, errors };
}

describe('Pipeline', () => {
  it('stores a batch, publishes alerts and only then acknowledges', async () => {
    const { pipeline, stored, storedFlags, published } = setup();
    const messages = [move(0, 0), move(1000, 150), money(1100, 5)].map(delivery);
    messages.forEach((m) => pipeline.handle(m));
    expect(messages.some((m) => m.acked)).toBe(false);

    await pipeline.drain();
    expect(messages.every((m) => m.acked)).toBe(true);
    expect(stored).toHaveLength(3);
    expect(storedFlags.map((f) => f.rule)).toEqual(['speed']);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      id: storedFlags[0]!.id,
      type: 'alert.raised',
      payload: { alertType: 'speed', characterId: 1, details: { source: 'anticheat-analytics' } },
    });
    expect(pipeline.stats).toMatchObject({ received: 3, invalid: 0, flagged: 1, stored: 3 });
  });

  it('sends malformed messages to dead-letters without requeueing', async () => {
    const { pipeline, stored } = setup();
    const garbage = delivery('{not json');
    const wrongShape = delivery({ type: 'player.fly' });
    pipeline.handle(garbage);
    pipeline.handle(wrongShape);
    await pipeline.drain();
    expect([garbage.nacked, wrongShape.nacked]).toEqual([false, false]);
    expect(stored).toEqual([]);
    expect(pipeline.stats.invalid).toBe(2);
  });

  it('requeues the whole batch when ClickHouse fails', async () => {
    const { pipeline, errors } = setup({
      sink: {
        insertEvents: async () => {
          throw new Error('clickhouse is down');
        },
      },
    });
    const messages = [move(0, 0), move(1000, 5)].map(delivery);
    messages.forEach((m) => pipeline.handle(m));
    await pipeline.drain();
    expect(messages.map((m) => m.nacked)).toEqual([true, true]);
    expect(messages.some((m) => m.acked)).toBe(false);
    expect(pipeline.stats.failedBatches).toBe(1);
    expect(errors[0]).toContain('clickhouse is down');
  });

  it('requeues when the broker does not confirm an alert', async () => {
    const { pipeline } = setup({
      alerts: {
        publish: async () => {
          throw new Error('nack from broker');
        },
      },
    });
    const messages = [move(0, 0), move(1000, 150)].map(delivery);
    messages.forEach((m) => pipeline.handle(m));
    await pipeline.drain();
    expect(messages.map((m) => m.nacked)).toEqual([true, true]);
  });
});

describe('toAlert', () => {
  it('truncates the name to the bridge contract limit', () => {
    const alert = toAlert({
      id: 'x',
      rule: 'teleport',
      characterId: 5,
      playerName: 'N'.repeat(100),
      at: new Date(0),
      details: { distance: 900 },
    });
    expect(alert.payload.playerName).toHaveLength(64);
    expect(alert.payload.details).toEqual({ distance: 900, source: 'anticheat-analytics' });
  });
});
