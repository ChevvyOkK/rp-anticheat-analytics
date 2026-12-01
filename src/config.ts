export interface Config {
  amqpUrl: string;
  clickhouseUrl: string;
  clickhouseUser: string;
  clickhousePassword: string;
  clickhouseDatabase: string;
  httpPort: number;
  batchSize: number;
  batchIntervalMs: number;
}

const int = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    amqpUrl: env.AMQP_URL ?? 'amqp://guest:guest@localhost:5672',
    clickhouseUrl: env.CLICKHOUSE_URL ?? 'http://localhost:8123',
    clickhouseUser: env.CLICKHOUSE_USER ?? 'default',
    clickhousePassword: env.CLICKHOUSE_PASSWORD ?? '',
    clickhouseDatabase: env.CLICKHOUSE_DB ?? 'anticheat',
    httpPort: int(env.HTTP_PORT, 3000),
    batchSize: int(env.BATCH_SIZE, 500),
    batchIntervalMs: int(env.BATCH_INTERVAL_MS, 1000),
  };
}
