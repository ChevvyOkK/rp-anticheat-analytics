import amqp, { type Channel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import { DEAD_LETTER_EXCHANGE, QUEUES, type AlertMessage } from './contract.js';
import type { AlertPublisher, Delivery } from './pipeline.js';

type Connection = Awaited<ReturnType<typeof amqp.connect>>;

export interface Broker {
  connection: Connection;
  consumeChannel: Channel;
  publishChannel: ConfirmChannel;
}

const DEAD_LETTER_QUEUE = 'dead-letters';

// Same arguments as the game server declares for bridge.inbox: RabbitMQ refuses to re-declare a
// queue with different ones (PRECONDITION_FAILED), and whoever starts first creates it.
const QUEUE_OPTIONS = { durable: true, deadLetterExchange: DEAD_LETTER_EXCHANGE };

export async function connectBroker(url: string, prefetch: number): Promise<Broker> {
  const connection = await amqp.connect(url);
  const consumeChannel = await connection.createChannel();
  const publishChannel = await connection.createConfirmChannel();

  await consumeChannel.assertExchange(DEAD_LETTER_EXCHANGE, 'fanout', { durable: true });
  await consumeChannel.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
  await consumeChannel.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, '');
  for (const queue of Object.values(QUEUES)) await consumeChannel.assertQueue(queue, QUEUE_OPTIONS);
  await consumeChannel.prefetch(prefetch);
  return { connection, consumeChannel, publishChannel };
}

export function toDelivery(channel: Channel, message: ConsumeMessage): Delivery {
  return {
    content: message.content,
    ack: () => channel.ack(message),
    nack: (requeue) => channel.nack(message, false, requeue),
  };
}

export async function startConsuming(
  broker: Broker,
  onDelivery: (delivery: Delivery) => void,
): Promise<string> {
  const { consumerTag } = await broker.consumeChannel.consume(QUEUES.events, (message) => {
    if (message) onDelivery(toDelivery(broker.consumeChannel, message));
  });
  return consumerTag;
}

/** Resolves when the broker has confirmed the message, so a returned promise means "stored by RabbitMQ". */
export class QueueAlertPublisher implements AlertPublisher {
  constructor(private readonly channel: ConfirmChannel) {}

  publish(alert: AlertMessage): Promise<void> {
    return new Promise((resolve, reject) => {
      this.channel.sendToQueue(
        QUEUES.toBridge,
        Buffer.from(JSON.stringify(alert)),
        { persistent: true, contentType: 'application/json' },
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }
}
