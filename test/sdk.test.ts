/**
 * The SDK's host kept in memory (ADR 0095): it does what the program's host
 * does with the same calls, so that an extension's own tests say the truth.
 */
import { describe, expect, test } from 'bun:test';
import { testHost } from '../sdk/index.ts';

describe('the test host', () => {
  test('keeps collections: insert, read, update, delete, unique fields', async () => {
    const { host, rows } = testHost({ rows: { notes: [{ id: 'n0', title: 'Old' }] }, unique: { notes: ['title'] } });
    const made = await host.collections.insert('notes', { title: 'New' });
    expect(made).toEqual({ title: 'New', id: 'r1' });
    expect(await host.collections.read('notes', 'r1')).toEqual(made);
    expect(await host.collections.read('notes', 'nope')).toBeNull();
    await expect(host.collections.insert('notes', { title: 'Old' })).rejects.toThrow('title: there is one with this value already');
    await expect(host.collections.update('notes', 'r1', { title: 'Old' })).rejects.toThrow('title: there is one with this value already');
    expect(await host.collections.update('notes', 'r1', { title: 'Newer' })).toEqual({ title: 'Newer', id: 'r1' });
    await host.collections.delete('notes', 'n0');
    expect(rows.notes).toEqual([{ title: 'Newer', id: 'r1' }]);
    expect(await host.collections.list('empty')).toEqual([]);
  });

  test('finds as the program does: equal, the comparisons, order, limit and offset', async () => {
    const list = [1, 5, 3, 9, 7].map((n) => ({ id: `x${n}`, n, tags: n > 4 ? ['big'] : [] }));
    const { host } = testHost({ rows: { xs: list } });
    const ids = async (q: Parameters<typeof host.collections.find>[1]) => (await host.collections.find('xs', q)).rows.map((r) => r.id);
    expect(await ids({ where: { n: 5 } })).toEqual(['x5']);
    expect(await ids({ where: { n: { gt: 3, lte: 7 } }, order: 'n' })).toEqual(['x5', 'x7']);
    expect(await ids({ where: { n: { gte: 7 } }, order: '-n' })).toEqual(['x9', 'x7']);
    expect(await ids({ where: { n: { lt: 3 } } })).toEqual(['x1']);
    expect(await ids({ where: { n: { ne: 1, in: [1, 3, 9] } } })).toEqual(['x3', 'x9']);
    expect(await ids({ where: { tags: { has: 'big' } }, order: 'n', limit: 2, offset: 1 })).toEqual(['x7', 'x9']);
    expect(await ids({ where: { n: { nonsense: 1 } } })).toEqual([]);
    expect((await host.collections.find('xs')).count).toBe(5);
    expect(await ids({ order: 'n' })).toEqual(['x1', 'x3', 'x5', 'x7', 'x9']);
  });

  test('adds and takes numbers, refusing to go below zero', async () => {
    const { host } = testHost();
    expect(await host.collections.add('seats', 's1', { left: 2 }, { name: 'Course' })).toEqual({ name: 'Course', id: 's1', left: 2 });
    expect(await host.collections.add('seats', 's1', { left: 1 })).toMatchObject({ left: 3 });
    expect(await host.collections.take('seats', 's1', { left: 3 })).toMatchObject({ left: 0 });
    await expect(host.collections.take('seats', 's1', { left: 1 })).rejects.toThrow('left: not enough left');
    await expect(host.collections.take('seats', 'none', { left: 1 })).rejects.toThrow('no such row');
  });

  test('queues work, keeps files, and answers calls as the test says', async () => {
    const { host, later, files, calls } = testHost({ reply: (url) => (url.pathname === '/pdf' ? { body: '', base64: 'JVBERg==' } : { status: 201, body: { ok: true } }) });
    expect(await host.later('check', { id: 1 })).toBe('l1');
    expect(later).toEqual([{ action: 'check', input: { id: 1 }, minutes: 0 }]);
    const id = await host.files.put({ order: 'o1', name: 'a.pdf', type: 'application/pdf', data: 'JVBERg==' });
    await host.files.put({ order: 'o1', name: 'b.pdf', type: 'application/pdf', data: '' });
    await host.files.remove(id);
    await host.files.remove('nope');
    expect(files.map((f) => f.name)).toEqual(['b.pdf']);
    expect(await host.fetch('https://api.example.com/x', { method: 'POST', body: '{}', headers: { a: 'b' } })).toEqual({ status: 201, headers: {}, body: '{"ok":true}' });
    expect((await host.fetch('https://api.example.com/pdf', { as: 'base64' })).body).toBe('JVBERg==');
    expect((await host.fetch('https://api.example.com/json', { as: 'base64' })).body).toBe(btoa('{"ok":true}'));
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(['POST /x', 'GET /pdf', 'GET /json']);
    expect(await testHost().host.fetch('https://api.example.com/')).toEqual({ status: 404, headers: {}, body: 'no reply in this test' });
  });

  test('makes an order of several with a coupon, and gives back only one it may (ADR 0148)', async () => {
    const { host, moved, orders } = testHost({ coupons: ['WINTER'], orders: [{ id: 'o1', state: 'paid', refundable: true }, { id: 'o2', state: 'paid' }, { id: 'o3', state: 'paid', refundable: true }] });
    const made = await host.orders.make({ product: 'room', name: 'Ana', email: 'a@example.com', quantity: 3, detail: '24–27 December', coupon: 'WINTER' });
    expect(made).toMatchObject({ id: 'made-4', state: 'waiting', lines: [{ product: 'room', quantity: 3, detail: '24–27 December' }], totals: { coupon: 'WINTER' }, link: '/_/order/made-4' });
    await host.orders.make({ product: 'room', name: 'Ana', email: 'a@example.com' });
    await expect(host.orders.make({ product: 'room', name: 'Ana', email: 'a@example.com', coupon: 'NOPE' })).rejects.toThrow('coupon: there is no such coupon');
    await host.orders.refund('o1', 'cancelled by the guest');
    await host.orders.refund('o3');
    await expect(host.orders.refund('o1')).rejects.toThrow('gives nothing back by itself');
    await expect(host.orders.refund('o2')).rejects.toThrow('gives nothing back by itself');
    await expect(host.orders.refund('o9')).rejects.toThrow('gives nothing back by itself');
    expect(moved).toEqual(['make room ×3 24–27 December coupon WINTER', 'make room', 'refund o1 cancelled by the guest', 'refund o3']);
    expect(orders[0]).toMatchObject({ state: 'refunded', refundable: false });
  });

  test('renews, changes a plan, and sends text messages, each said (ADR 0112, ADR 0151 d4, ADR 0153 d2)', async () => {
    const { host, moved, orders, texts } = testHost({ renewPaid: true, orders: [{ id: 'o1', state: 'paid', email: 'a@example.com', lines: [{ product: 'plans/monthly', renews: 1 }] }] });
    expect(await host.orders.again('o1', 'plans/monthly')).toMatchObject({ state: 'paid', renews: 'o1', lines: [{ product: 'plans/monthly' }] });
    expect(await host.orders.again('o1', 'plans/monthly', 'plans/yearly')).toMatchObject({ lines: [{ product: 'plans/yearly' }] });
    await expect(host.orders.again('o9', 'plans/monthly')).rejects.toThrow('no such order');
    const changed = await host.orders.changePlan('o1', 'plans/monthly', 'plans/yearly', { from: '2026-12-01T00:00:00Z', until: '2027-01-01T00:00:00Z' });
    expect(changed).toMatchObject({ state: 'paid', changes: 'o1', lines: [{ product: 'plans/yearly' }] });
    await expect(host.orders.changePlan('o9', 'plans/monthly', 'plans/yearly', { from: '', until: '' })).rejects.toThrow('no such order');
    await expect(host.orders.changePlan('o1', 'plans/weekly', 'plans/yearly', { from: '', until: '' })).rejects.toThrow('has no line of plans/weekly');
    expect(orders).toHaveLength(4);
    expect(moved).toEqual(['again o1 plans/monthly', 'again o1 plans/monthly plans/yearly', 'change o1 plans/monthly plans/yearly 2026-12-01T00:00:00Z 2027-01-01T00:00:00Z']);
    await host.sms.send('+40722000000', 'Booked', 'booking.booked');
    await host.sms.forget('+40722000000');
    expect(texts).toEqual([{ to: '+40722000000', text: 'Booked', what: 'booking.booked' }]);
    expect(moved.at(-1)).toBe('forget +40722000000');
    await expect(testHost({ smsFails: true }).host.sms.send('owner', 'x')).rejects.toThrow('sends text messages');
  });

  test('a deposit, and its rest made once after it is paid (ADR 0154 d10)', async () => {
    const { host, moved, orders } = testHost({ orders: [{ id: 'o1', state: 'paid' }] });
    const made = await host.orders.make({ product: 'room', name: 'Ana', email: 'a@example.com', deposit: 30 });
    expect(made).toMatchObject({ deposit: { percent: 30 } });
    await expect(host.orders.rest(String(made.id))).rejects.toThrow('was not paid');
    await expect(host.orders.rest('o1')).rejects.toThrow('no such deposit order');
    orders.find((o) => o.id === made.id)!.state = 'paid';
    const rest = await host.orders.rest(String(made.id), false);
    expect(rest).toMatchObject({ id: `${made.id}-rest`, state: 'waiting', restOf: made.id, link: `/_/order/${made.id}-rest` });
    expect((await host.orders.rest(String(made.id))).id).toBe(rest.id);
    expect(moved).toEqual(['make room deposit 30%', `rest ${made.id} untold`]);
  });

  test('moves orders, and says each move', async () => {
    const { host, moved, orders } = testHost({ orders: [{ id: 'o1', state: 'waiting' }] });
    expect(await host.orders.get('o1')).toEqual({ id: 'o1', state: 'waiting' });
    expect(await host.orders.get('o2')).toBeNull();
    await host.orders.paid('o1');
    await host.orders.tracking('o1', 'T1');
    await host.orders.sent('o1', 'T1');
    await host.orders.completed('o1');
    await host.orders.refunded('o1');
    expect(moved).toEqual(['paid o1', 'tracking o1 T1', 'sent o1 T1', 'completed o1', 'refunded o1']);
    expect(orders[0]).toEqual({ id: 'o1', state: 'refunded', tracking: 'T1' });
  });

  test('lends the site, its pictures and pages, its members and their mail', async () => {
    const ana = { id: 'm1', name: 'Ana', email: 'ana@example.com', language: 'ro', levels: [] as string[] };
    const { host, mail } = testHost({
      site: { name: 'Oak', language: 'en', languages: ['ro'] },
      pictures: { '/media/a.webp': { type: 'image/webp', data: 'AA==' } },
      published: [{ address: '/about', title: 'About', description: '', language: 'en', type: 'page', date: '2026-11-30' }],
      members: [ana],
      levels: [{ id: 'gold', name: 'Gold' }],
    });
    expect(await host.site()).toEqual({ name: 'Oak', language: 'en', languages: ['ro'], url: 'https://example.com' });
    expect(await testHost().host.site()).toEqual({ name: 'A site', language: 'en', languages: [], url: 'https://example.com' });
    expect(await host.picture('/media/a.webp')).toEqual({ type: 'image/webp', data: 'AA==' });
    expect(await host.picture('/media/none.webp')).toBeNull();
    expect((await host.published()).map((p) => p.address)).toEqual(['/about']);
    expect(await testHost().host.published()).toEqual([]);
    expect(await host.members.get('m1')).toBe(ana);
    expect(await host.members.get('m2')).toBeNull();
    expect(await host.members.find('ANA@example.com')).toBe(ana);
    expect(await host.members.levels()).toEqual([{ id: 'gold', name: 'Gold' }]);
    expect(await testHost().host.members.levels()).toEqual([]);
    expect(await host.members.give('m1', 'gold')).toEqual(['gold']);
    expect(await host.members.give('m1', 'gold')).toEqual(['gold']);
    expect(await host.members.take('m1', 'gold')).toEqual([]);
    await expect(host.members.give('m2', 'gold')).rejects.toThrow('no such member');
    await host.mail.send('m1', 'welcome');
    await host.mail.send('m1', 'lesson', { link: '/lessons/1' });
    expect(mail).toEqual([
      { id: 'm1', message: 'welcome' },
      { id: 'm1', message: 'lesson', values: { link: '/lessons/1' } },
    ]);
  });
});
