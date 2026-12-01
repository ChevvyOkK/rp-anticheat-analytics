import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BatchBuffer } from '../src/batcher.js';

describe('BatchBuffer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = (maxSize = 3) => {
    const flushed: number[][] = [];
    const failed: number[][] = [];
    const buffer = new BatchBuffer<number>({
      maxSize,
      intervalMs: 1000,
      flush: async (items) => {
        if (items.includes(-1)) throw new Error('boom');
        flushed.push(items);
      },
      onError: (items) => {
        failed.push(items);
      },
    });
    return { buffer, flushed, failed };
  };

  it('flushes when the batch is full', async () => {
    const { buffer, flushed } = make();
    [1, 2, 3, 4].forEach((n) => buffer.add(n));
    await buffer.flushNow();
    expect(flushed).toEqual([[1, 2, 3], [4]]);
  });

  it('flushes a partial batch after the interval', async () => {
    const { buffer, flushed } = make();
    buffer.add(1);
    buffer.add(2);
    expect(flushed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(flushed).toEqual([[1, 2]]);
    expect(buffer.pending).toBe(0);
  });

  it('reports a failed batch to onError and keeps going', async () => {
    const { buffer, flushed, failed } = make(2);
    buffer.add(-1);
    buffer.add(2);
    buffer.add(3);
    await buffer.flushNow();
    expect(failed).toEqual([[-1, 2]]);
    expect(flushed).toEqual([[3]]);
  });

  it('does nothing when empty', async () => {
    const { buffer, flushed } = make();
    await buffer.flushNow();
    expect(flushed).toEqual([]);
  });
});
