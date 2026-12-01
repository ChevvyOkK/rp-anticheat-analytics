import { randomUUID } from 'node:crypto';
import amqp from 'amqplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectBroker,
  QueueAlertPublisher,
  startConsuming,
  type Broker,
} from '../../src/broker.js';
import { loadConfig } from '../../src/config.js';
import { QUEUES, type AlertMessage } from '../../src/contract.js';
import { generateEvents } from '../../src/generator.js';
import { Pipeline } from '../../src/pipeline.js';
import { AnomalyDetector } from '../../src/rules/detector.js';
import { ClickHouseStore } from '../../src/store.js';

// Runs against real services: in CI they are GitHub Actions service containers.
// Locally the suite is skipped unless CLICKHOUSE_URL and AMQP_URL point at running instances.
const enabled = Boolean(process.env.CLICKHOUSE_URL && process.env.AMQP_URL);

describe.skipIf(!enabled)('ClickHouse + RabbitMQ pipeline', () => {
  const config = {
    ...loadConfig(),
    clickhouseDatabase: `test_${randomUUID().replaceAll('-', '')}`,
    batchSize: 200,
  };
  let store: ClickHouseStore;
  let broker: Broker;
  let pipeline: Pipeline;
  let consumerTag: string;

  beforeAll(async () => {
    store = await ClickHouseStore.open(config);
    broker = await connectBroker(config.amqpUrl, config.batchSize * 2);
    await broker.consumeChannel.purgeQueue(QUEUES.events);
    await broker.consumeChannel.purgeQueue(QUEUES.toBridge);

    pipeline = new Pipeline(
      new AnomalyDetector(),
      store,
      new QueueAlertPublisher(broker.publishChannel),
      { info: () => {}, error: (m) => console.error(m) },
      { batchSize: config.batchSize, batchIntervalMs: 200 },
    );
    consumerTag = await startConsuming(broker, (d) => pipeline.handle(d));
  });

  afterAll(async () => {
    await broker.consumeChannel.cancel(consumerTag);
    await broker.connection.close();
    await store.close();
  });

  const waitFor = async (check: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  it('stores every event, flags the scripted cheaters and publishes alerts to bridge.inbox', async () => {
    const { events, expected } = generateEvents({
      players: 40,
      durationSec: 90,
      startMs: Date.now() - 90_000,
      seed: 11,
      cheaters: 8,
    });
    for (const event of events) {
      broker.publishChannel.sendToQueue(QUEUES.events, Buffer.from(JSON.stringify(event)), {
        persistent: true,
      });
    }
    // One invalid message: it must go to dead-letters and not block the rest.
    broker.publishChannel.sendToQueue(QUEUES.events, Buffer.from('{broken'));
    await broker.publishChannel.waitForConfirms();

    await waitFor(() => pipeline.stats.stored === events.length, 'all events to be stored');
    expect(pipeline.stats.invalid).toBe(1);

    expect(await store.countEvents()).toBe(events.length);

    const suspicious = await store.topSuspicious(24, 100);
    expect(new Set(suspicious.map((s) => s.characterId))).toEqual(new Set(expected.keys()));
    for (const row of suspicious) expect(row.rules).toContain(expected.get(row.characterId));

    const connection = await amqp.connect(config.amqpUrl);
    const channel = await connection.createChannel();
    const alerts: AlertMessage[] = [];
    await waitFor(async () => {
      let message = await channel.get(QUEUES.toBridge, { noAck: true });
      while (message) {
        alerts.push(JSON.parse(message.content.toString()) as AlertMessage);
        message = await channel.get(QUEUES.toBridge, { noAck: true });
      }
      return alerts.length >= expected.size;
    }, 'alerts on bridge.inbox');
    expect(alerts.every((a) => a.type === 'alert.raised')).toBe(true);
    expect(new Set(alerts.map((a) => a.payload.characterId))).toEqual(new Set(expected.keys()));
    await connection.close();
  });

  it('serves a player card and per-minute counts from real data', async () => {
    const [top] = await store.topSuspicious(24, 1);
    const card = await store.playerCard(top!.characterId);
    expect(card.summary?.playerName).toBe(top!.playerName);
    expect(card.flags.length).toBeGreaterThan(0);
    expect(card.track.length).toBeGreaterThan(10);

    const perMinute = await store.eventsPerMinute(60);
    expect(perMinute.length).toBeGreaterThan(0);
    expect(perMinute.some((row) => row.type === 'player.move')).toBe(true);
  });

  it('returns no summary for an unknown character', async () => {
    expect((await store.playerCard(4_000_000)).summary).toBeNull();
  });
});
