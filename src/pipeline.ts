import { randomUUID } from 'node:crypto';
import { BatchBuffer } from './batcher.js';
import { createAlert, parseGameEvent, type AlertMessage, type GameEvent } from './contract.js';
import type { AnomalyDetector, Flag } from './rules/detector.js';
import type { EventSink, StoredFlag } from './store.js';

export interface Delivery {
  content: Buffer;
  ack(): void;
  nack(requeue: boolean): void;
}

export interface AlertPublisher {
  publish(alert: AlertMessage): Promise<void>;
}

export interface Logger {
  info(message: string): void;
  error(message: string): void;
}

export interface PipelineStats {
  received: number;
  invalid: number;
  flagged: number;
  stored: number;
  failedBatches: number;
}

interface Item {
  delivery: Delivery;
  event: GameEvent;
  flags: StoredFlag[];
}

const MAX_NAME_LENGTH = 64;

export function toAlert(flag: StoredFlag): AlertMessage {
  return createAlert(flag.id, flag.at, {
    alertType: flag.rule,
    playerName: flag.playerName.slice(0, MAX_NAME_LENGTH),
    characterId: flag.characterId,
    details: { ...flag.details, source: 'anticheat-analytics' },
  });
}

/**
 * message -> validate -> detect -> batch -> ClickHouse -> alerts -> ack.
 * A message is acknowledged only after its batch is stored and its alerts are confirmed by the
 * broker, so a crash or a failed flush redelivers it instead of losing it.
 */
export class Pipeline {
  readonly stats: PipelineStats = {
    received: 0,
    invalid: 0,
    flagged: 0,
    stored: 0,
    failedBatches: 0,
  };
  private readonly buffer: BatchBuffer<Item>;

  constructor(
    private readonly detector: AnomalyDetector,
    private readonly sink: EventSink,
    private readonly alerts: AlertPublisher,
    private readonly log: Logger,
    options: { batchSize: number; batchIntervalMs: number },
  ) {
    this.buffer = new BatchBuffer<Item>({
      maxSize: options.batchSize,
      intervalMs: options.batchIntervalMs,
      flush: (items) => this.flush(items),
      onError: (items, error) => {
        this.stats.failedBatches++;
        this.log.error(`batch of ${items.length} failed, requeueing: ${String(error)}`);
        for (const item of items) item.delivery.nack(true);
      },
    });
  }

  handle(delivery: Delivery): void {
    this.stats.received++;
    const event = this.parse(delivery.content);
    if (!event) {
      this.stats.invalid++;
      // A malformed message never becomes valid: requeueing would loop forever, so it goes to dead-letters.
      delivery.nack(false);
      return;
    }
    const flags = this.detector.evaluate(event).map(withId);
    this.stats.flagged += flags.length;
    this.buffer.add({ delivery, event, flags });
  }

  /** Flushes what is buffered; call before closing the connection. */
  drain(): Promise<void> {
    return this.buffer.flushNow();
  }

  private parse(content: Buffer): GameEvent | undefined {
    try {
      return parseGameEvent(JSON.parse(content.toString('utf8')));
    } catch {
      return undefined;
    }
  }

  private async flush(items: Item[]): Promise<void> {
    const flags = items.flatMap((i) => i.flags);
    await this.sink.insertEvents(items.map((i) => i.event));
    await this.sink.insertFlags(flags);
    await Promise.all(flags.map((f) => this.alerts.publish(toAlert(f))));
    for (const item of items) item.delivery.ack();
    this.stats.stored += items.length;
  }
}

const withId = (flag: Flag): StoredFlag => ({ ...flag, id: randomUUID() });
