import { parseArgs } from 'node:util';
import { connectBroker } from '../broker.js';
import { loadConfig } from '../config.js';
import { QUEUES } from '../contract.js';
import { generateEvents } from '../generator.js';

// Publishes a synthetic history of the last --duration seconds to the events queue.
// With --stdout it prints NDJSON instead, which is handy for looking at the data.
const { values } = parseArgs({
  options: {
    players: { type: 'string', default: '200' },
    duration: { type: 'string', default: '300' },
    cheaters: { type: 'string', default: '8' },
    seed: { type: 'string', default: '1' },
    stdout: { type: 'boolean', default: false },
  },
});

const durationSec = Number(values.duration);
const { events, expected } = generateEvents({
  players: Number(values.players),
  durationSec,
  startMs: Date.now() - durationSec * 1000,
  seed: Number(values.seed),
  cheaters: Number(values.cheaters),
});

if (values.stdout) {
  for (const event of events) console.log(JSON.stringify(event));
  process.exit(0);
}

const broker = await connectBroker(loadConfig().amqpUrl, 1);
for (const event of events) {
  broker.publishChannel.sendToQueue(QUEUES.events, Buffer.from(JSON.stringify(event)), {
    persistent: true,
  });
}
await broker.publishChannel.waitForConfirms();
await broker.connection.close();

console.log(`published ${events.length} events for ${values.players} players`);
for (const [characterId, rule] of expected)
  console.log(`  scripted ${rule}: character ${characterId}`);
