import { describe, expect, it, vi } from 'vitest';
import { memoizePromise } from './memoize-promise';

describe('memoizePromise', () => {
  it('runs the load once and shares the result', async () => {
    const load = vi.fn(async () => 'key');
    const get = memoizePromise(load);
    await expect(Promise.all([get(), get()])).resolves.toEqual(['key', 'key']);
    await expect(get()).resolves.toBe('key');
    expect(load).toHaveBeenCalledOnce();
  });

  it('shares one attempt between concurrent callers', async () => {
    const load = vi.fn(async () => 'key');
    const get = memoizePromise(load);
    expect(get()).toBe(get());
    await get();
    expect(load).toHaveBeenCalledOnce();
  });

  it('tries again after a failure instead of caching the rejection', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('keystore busy')).mockResolvedValue('key');
    const get = memoizePromise(load);
    await expect(get()).rejects.toThrow('keystore busy');
    await expect(get()).resolves.toBe('key');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
