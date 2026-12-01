export interface BatchOptions<T> {
  maxSize: number;
  intervalMs: number;
  flush: (items: T[]) => Promise<void>;
  /** Called with the items of a failed flush so the caller can give the messages back to the broker. */
  onError: (items: T[], error: unknown) => void | Promise<void>;
}

/**
 * Collects items and flushes by size or by age of the oldest item, whichever comes first.
 * Flushes never overlap: the next one waits for the previous, which keeps insert order.
 */
export class BatchBuffer<T> {
  private items: T[] = [];
  private timer: NodeJS.Timeout | undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly options: BatchOptions<T>) {}

  add(item: T): void {
    this.items.push(item);
    if (this.items.length >= this.options.maxSize) {
      void this.flushNow();
    } else if (!this.timer) {
      this.timer = setTimeout(() => void this.flushNow(), this.options.intervalMs);
    }
  }

  /** Resolves when everything added so far has been flushed (or reported to onError). */
  flushNow(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const batch = this.items;
    if (batch.length === 0) return this.chain;
    this.items = [];
    this.chain = this.chain.then(async () => {
      try {
        await this.options.flush(batch);
      } catch (error) {
        await this.options.onError(batch, error);
      }
    });
    return this.chain;
  }

  get pending(): number {
    return this.items.length;
  }
}
