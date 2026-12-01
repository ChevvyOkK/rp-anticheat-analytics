import { fileURLToPath } from 'node:url';
import { buildApi } from './api.js';
import { connectBroker, QueueAlertPublisher, startConsuming } from './broker.js';
import { loadConfig } from './config.js';
import { Pipeline } from './pipeline.js';
import { AnomalyDetector } from './rules/detector.js';
import { ClickHouseStore } from './store.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const store = await ClickHouseStore.open(config);
  const broker = await connectBroker(config.amqpUrl, config.batchSize * 2);

  // The API reports the pipeline's stats and the pipeline logs through the API's logger; the getter is only called after both exist.
  const dashboardDir = fileURLToPath(new URL('../dashboard/dist', import.meta.url));
  const app = buildApi(store, () => pipeline.stats, dashboardDir);
  const pipeline = new Pipeline(
    new AnomalyDetector(),
    store,
    new QueueAlertPublisher(broker.publishChannel),
    app.log,
    { batchSize: config.batchSize, batchIntervalMs: config.batchIntervalMs },
  );
  const consumerTag = await startConsuming(broker, (d) => pipeline.handle(d));
  await app.listen({ port: config.httpPort, host: '0.0.0.0' });

  // Detector state lives in memory, so a lost broker connection is not recoverable in place:
  // exit and let the supervisor (compose, systemd) restart a clean process.
  broker.connection.on('close', () => {
    app.log.error('RabbitMQ connection closed, exiting');
    process.exit(1);
  });

  const shutdown = async (): Promise<void> => {
    await broker.consumeChannel.cancel(consumerTag);
    await pipeline.drain();
    await app.close();
    await broker.connection.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
