import { describe, expect, it, vi } from 'vitest';
import { Outbox } from '../src/lib/outbox';

const memStore = () => {
  let v: string | null = null;
  return { get: async () => v, set: async (x: string) => void (v = x) };
};

describe('Outbox', () => {
  it('keeps events that fail and sends them in order later', async () => {
    let online = false;
    const sent: unknown[] = [];
    const send = vi.fn(async (b: Record<string, unknown>) => {
      if (!online) throw new Error('offline');
      sent.push(b.n);
    });
    const box = new Outbox(send, memStore());
    await box.post({ n: 1 });
    await box.post({ n: 2 });
    expect(await box.size()).toBe(2);
    expect(await box.flush()).toBe(0);
    online = true;
    expect(await box.flush()).toBe(2);
    expect(sent).toEqual([1, 2]);
    await box.post({ n: 3 });
    expect(sent).toEqual([1, 2, 3]);
    expect(await box.size()).toBe(0);
  });

  it('survives a restart', async () => {
    const store = memStore();
    await new Outbox(vi.fn().mockRejectedValue(new Error('x')), store).post({ n: 1 });
    const send = vi.fn().mockResolvedValue(undefined);
    expect(await new Outbox(send, store).flush()).toBe(1);
    expect(send.mock.calls[0][0]).toMatchObject({ n: 1 });
  });
});
