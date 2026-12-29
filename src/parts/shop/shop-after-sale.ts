/**
 * What follows a sale in the open shop: paying an order again, a buyer's orders,
 * the files a buyer may download (ADR 0065), and reviews asked for, written and
 * shown with their pictures (ADR 0135 d6, d7). Part of `openShop`, moved here
 * with its text unchanged; it takes what it shares with the other parts from
 * `parts`.
 */
import { createHash } from 'node:crypto';
import {
  filesFor,
  type ProductReviews,
  REVIEWS_SHOWN,
  isFinal,
  moneyText,
  type Site,
  type AccountSection,
  ACCOUNT_ROWS,
} from '../../core/index.ts';
import { type Words, wordsFor } from '../../blocks/words.ts';
import { dueOf, type DownloadShown, dayOf, type Order, type ReviewAsked, type OrderData, type PayAsk, type ShopProviders, stateName } from './pages.ts';
import { reviewPicture } from '../../site/media-files.ts';
import { escape, type Notice } from '../../site/framed.ts';
import {
  type Row,
  DAY,
  REVIEW_PICTURES,
  PAID_STATES,
  plain,
  hashed,
  newSecret,
  asOrder,
  type ShopCore,
} from './shop-common.ts';
import type { CartParts } from './shop-cart.ts';
import type { OrderParts } from './shop-orders.ts';

export function afterSaleParts(parts: ShopCore & CartParts & OrderParts) {
  const { baseOf, db, one, orderLink, settingsOf, store, tell } = parts;

  /**
   * Sends the buyer to pay with an extension's way (ADR 0076 d4.1): where the
   * extension answers, or back to the order, which says the payment did not
   * start and offers it again. The order waits either way.
   */
  async function payWith(order: Order, link: string, providers: ShopProviders | undefined, headers: Record<string, string> = {}, more = ''): Promise<Response> {
    /** The headers sent, with a second cookie when one is given. */
    const sent = (base: Record<string, string>): Headers => {
      const all = new Headers({ ...base, ...headers });
      if (more) all.append('set-cookie', more);
      return all;
    };
    const back = (said: string): Response => {
      const at = new URL(link);
      at.searchParams.set('said', said);
      return new Response(null, { status: 303, headers: sent({ location: `${at.pathname}${at.search}`, 'cache-control': 'no-store' }) });
    };
    const using = providers;
    if (!using) return back('payfailed');
    try {
      const at = await using.pay(order.data.payment, {
        order: askOf(order),
        back: (() => {
          const u = new URL(link);
          u.searchParams.set('said', 'paying');
          return u.href;
        })(),
      });
      return new Response(null, { status: 303, headers: sent({ location: at, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }) });
    } catch {
      return back('payfailed');
    }
  }

  /** An order as a payment extension is told it (ADR 0076 d4.1): with each line that renews, and every how many months (ADR 0112 d3). */
  function askOf(order: Order): PayAsk['order'] {
    const { data } = order;
    // What is left to pay once a gift card paid its part (ADR 0135 d2) is what the payment is asked for.
    return { id: order.id, number: order.number, total: dueOf(data.totals), currency: data.currency, language: order.language, email: order.email, buyer: data.buyer, lines: data.lines, shipping: data.shipping, totals: data.totals };
  }

  /** A visitor's orders, as the section of My account the shop shows (ADR 0089 d6): newest first, each with its day, sum and state. */
  async function ordersOf(visitorId: string, language: string): Promise<AccountSection> {
    const said = wordsFor(language);
    const orders = (await db.rows<Row>('SELECT * FROM shop_orders WHERE visitor_id = ? ORDER BY number DESC LIMIT ?', [visitorId, ACCOUNT_ROWS])).map(asOrder);
    return {
      id: 'shop/orders',
      title: said.myOrders,
      rows: orders.map((o) => ({
        title: said.order.replace('{number}', String(o.number)),
        state: `${dayOf(o.createdAt, language)} · ${moneyText(o.total, o.data.currency, language)} · ${stateName(said, o.state)}`,
        progress: null,
        href: `/_/order/${o.secret}`,
      })),
      empty: said.myOrdersNone,
    };
  }

  // Files to download (ADR 0126 d2, d4).
  /** Whether an order was paid: by the buyer, or, paid on delivery, once it is completed. */
  const paidFor = (order: Pick<Order, 'state' | 'data'>): boolean => (order.data.payment === 'cod' ? order.state === 'completed' : PAID_STATES.includes(order.state));

  /** The files an order's products give now, each once, with the product it came with. */
  const filesOf = async (order: Order): Promise<{ file: string; label: string; product: string }[]> => {
    const out: { file: string; label: string; product: string }[] = [];
    for (const line of order.data.lines) {
      const [typeId, ...rest] = line.product.split('/');
      const entry = typeId ? await store.publishedEntry(typeId, rest.join('/')).catch(() => null) : null;
      for (const f of entry?.product ? filesFor(entry.product, line.variant) : []) if (!out.some((o) => o.file === f.id)) out.push({ file: f.id, label: f.label, product: line.product });
    }
    return out;
  };

  /** Whether an order's buyer will have files to download once it is paid. */
  const filesOwed = async (order: Order): Promise<boolean> => (await filesOf(order)).length > 0;

  /** A buyer's links to their files, as the order's page and the Orders screen show them. */
  const downloadsOf = async (orderId: string): Promise<DownloadShown[]> => {
    const now = new Date().toISOString();
    return (await db.rows<Row>('SELECT * FROM shop_downloads WHERE order_id = ? ORDER BY created_at, label', [orderId])).map((r) => ({
      id: String(r.id),
      label: String(r.label),
      size: 0,
      used: Number(r.used),
      most: Number(r.most),
      until: String(r.until_at),
      open: Number(r.used) < Number(r.most) && String(r.until_at) > now,
    }));
  };

  /**
   * Gives the buyer of a paid order a link to each file its products give
   * (ADR 0126 d4): for as many days and downloads as Settings → Shop says,
   * from now; and tells them, with the links. Given once; `fresh`, from the
   * Orders screen, gives new links in place of the old ones, from the files
   * the products give now. How many links were given.
   */
  async function grant(order: Order, fresh = false): Promise<number> {
    if (!fresh && (await one('SELECT id FROM shop_downloads WHERE order_id = ?', [order.id]))) return 0;
    const files = await filesOf(order);
    if (!files.length) return 0;
    const { downloads } = await settingsOf();
    const now = new Date();
    const until = new Date(now.getTime() + downloads.days * DAY).toISOString();
    if (fresh) await db.run('DELETE FROM shop_downloads WHERE order_id = ?', [order.id]);
    const site = await store.site();
    const page = `${baseOf(site, null)}/_/order/${order.secret}`;
    const lines: string[] = [];
    for (const f of files) {
      const id = newSecret().slice(0, 32);
      await db.run('INSERT INTO shop_downloads (id, order_id, file, label, product, used, most, until_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, order.id, f.file, f.label, f.product, 0, downloads.times, until, now.toISOString()]);
      lines.push(`${f.label}: ${page}/download/${id}`);
    }
    await tell(order.email, 'orderFiles', order, orderLink(site, null, order), { files: lines.join('\n') });
    return files.length;
  }

  /**
   * One download of a file bought (ADR 0126 d4): only while the order stands
   * and was paid, before its link's last day, and while downloads are left,
   * each taken in one statement so two at once never both take the last. The
   * file is sent to keep, under the name the owner gave it.
   */
  async function download(order: Order, id: string, request: Request, said: Words, draw: (title: string, inside: string, notice?: Notice, status?: number) => Response): Promise<Response> {
    const ended = (status: number): Response =>
      draw(said.orderDownloads, `<p data-download-ended>${escape(said.orderDownloadEnded)}</p><p><a href="/_/order/${escape(order.secret)}">${escape(said.order.replace('{number}', String(order.number)))}</a></p>`, undefined, status);
    if (isFinal(order.state) || !paidFor(order)) return ended(404);
    const row = await one('SELECT * FROM shop_downloads WHERE id = ? AND order_id = ?', [id, order.id]);
    const file = row ? await store.shopFileBlob(String(row.file)) : null;
    if (!row || !file) return ended(404);
    const label = String(row.label);
    const ext = String(row.file).split('.').pop() ?? '';
    const name = /\.[A-Za-z0-9]{2,5}$/.test(label) ? label : `${label}.${ext}`;
    const headers = {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'content-length': String(file.blob.size),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    };
    if (request.method === 'HEAD') return new Response(null, { headers });
    if ((await db.changed('UPDATE shop_downloads SET used = used + 1 WHERE id = ? AND used < most AND until_at > ?', [id, new Date().toISOString()])) !== 1) return ended(410);
    // A file of a bucket is sent as a stream, which Bun's response takes only so (as the library's are).
    return new Response('presign' in file.blob ? file.blob.stream() : file.blob, { headers });
  }

  // Reviews (ADR 0126 d1).
  const reviewId = (order: string, product: string): string => hashed(`${order}|${product}`).slice(0, 40);

  /** What the buyer of a paid order may review: each of its products of a type that takes reviews, once, with the review they wrote. */
  async function reviewsAsked(order: Order, site: Site): Promise<ReviewAsked[]> {
    if (isFinal(order.state) || !paidFor(order)) return [];
    const out: ReviewAsked[] = [];
    // The name a review is shown under starts as the buyer's first name.
    const suggested = order.data.buyer.name.split(/\s+/)[0] ?? '';
    for (const line of order.data.lines) {
      if (out.some((a) => a.product === line.product)) continue;
      const [typeId] = line.product.split('/');
      if (!site.types.some((t) => t.id === typeId && t.sells && t.reviews)) continue;
      const row = await one('SELECT * FROM shop_reviews WHERE id = ?', [reviewId(order.id, line.product)]);
      out.push({
        product: line.product,
        name: line.name,
        suggested,
        review: row ? { stars: Number(row.stars), body: String(row.body), name: String(row.name), state: row.state === 'shown' ? 'shown' : 'waiting', pictures: Number((await one('SELECT COUNT(*) AS n FROM shop_review_pictures WHERE review = ?', [String(row.id)]))?.n ?? 0) } : null,
      });
    }
    return out;
  }

  /**
   * Keeps a buyer's review (ADR 0126 d1): one a product an order, from 1 to 5
   * stars, words if they want, under the name they give. A new one, or one
   * changed, waits for the owner; a changed one leaves the product's page
   * until it is approved again. False when it is not one.
   */
  async function review(order: Order, input: { product: string; stars: string; body: string; name: string }, given: Uint8Array[] = []): Promise<boolean> {
    const stars = Number(input.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5 || !input.name) return false;
    if (!(await reviewsAsked(order, await store.site())).some((a) => a.product === input.product)) return false;
    // Its pictures (ADR 0135 d7), each drawn again smaller and without what the camera wrote: one that is not a picture, and nothing is kept.
    const drawn: { bytes: Uint8Array; width: number; height: number }[] = [];
    for (const bytes of given.slice(0, REVIEW_PICTURES)) {
      const made = await reviewPicture(bytes);
      if (!made) return false;
      drawn.push(made);
    }
    const id = reviewId(order.id, input.product);
    const before = await one('SELECT state FROM shop_reviews WHERE id = ?', [id]);
    const now = new Date().toISOString();
    await db.run(db.upsert('shop_reviews', ['id', 'product', 'order_id', 'name', 'stars', 'body', 'language', 'state', 'answer', 'created_at', 'updated_at'], ['id'], ['name', 'stars', 'body', 'state', 'updated_at']), [
      id,
      input.product,
      order.id,
      input.name,
      stars,
      input.body,
      order.language,
      'waiting',
      '',
      now,
      now,
    ]);
    // New pictures take the place of those it had; none sent, those it had stay.
    if (drawn.length) {
      await dropPictures(id);
      for (const p of drawn) {
        const name = `${createHash('sha256').update(p.bytes).digest('hex').slice(0, 32)}.webp`;
        await store.keepShopBytes(name, p.bytes);
        await db.run('INSERT INTO shop_review_pictures (id, review, name, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)', [newSecret().slice(0, 24), id, name, p.width, p.height, now]);
      }
    }
    if (before?.state === 'shown') await store.touch();
    return true;
  }

  /** Deletes a review's pictures (ADR 0135 d7): their rows, and their bytes when no other review holds the same. */
  async function dropPictures(review: string): Promise<void> {
    const rows = await db.rows<Row>('SELECT * FROM shop_review_pictures WHERE review = ?', [review]);
    await db.run('DELETE FROM shop_review_pictures WHERE review = ?', [review]);
    for (const r of rows) if (!(await one('SELECT id FROM shop_review_pictures WHERE name = ?', [String(r.name)]))) await store.dropShopBytes(String(r.name));
  }

  /** A review's pictures, by their addresses on the site (ADR 0135 d7). */
  const picturesOf = async (review: string): Promise<string[]> => (await db.rows<Row>('SELECT id FROM shop_review_pictures WHERE review = ? ORDER BY created_at, id', [review])).map((r) => `/_/review-picture/${String(r.id)}`);

  /** What each product's page shows of its reviews (ADR 0126 d1): those approved, their count and average, the newest first. */
  async function reviewsShown(): Promise<Record<string, ProductReviews>> {
    const out: Record<string, ProductReviews> = {};
    const sums: Record<string, number> = {};
    for (const r of await db.rows<Row>("SELECT * FROM shop_reviews WHERE state = 'shown' ORDER BY created_at DESC, id")) {
      const key = String(r.product);
      const kept = (out[key] ??= { count: 0, average: 0, list: [] });
      kept.count++;
      sums[key] = (sums[key] ?? 0) + Number(r.stars);
      if (kept.list.length < REVIEWS_SHOWN) {
        const pictures = await picturesOf(String(r.id));
        kept.list.push({ id: String(r.id).slice(0, 12), name: String(r.name), stars: Number(r.stars), body: String(r.body), at: String(r.created_at), answer: String(r.answer), ...(pictures.length ? { pictures } : {}) });
      }
    }
    for (const [key, kept] of Object.entries(out)) kept.average = Math.round(((sums[key] ?? 0) / kept.count) * 10) / 10;
    return out;
  }

  /**
   * The e-mail that asks for a review (ADR 0135 d6): once for an order
   * completed `days` ago (within three days of it, so turning it on does not
   * write to every buyer of the past), unless the buyer said no, with each
   * product they have not reviewed yet and a link to its form on the order's
   * page, which their link opens as it always does.
   */
  async function askReviews(now: Date): Promise<void> {
    const settings = await settingsOf();
    if (!settings.reviewMail.on) return;
    const site = await store.site();
    if (!site.types.some((t) => t.sells && t.reviews)) return;
    const until = new Date(now.getTime() - settings.reviewMail.days * DAY).toISOString();
    const from = new Date(now.getTime() - (settings.reviewMail.days + 3) * DAY).toISOString();
    for (const row of await db.rows<Row>("SELECT * FROM shop_orders WHERE state = 'completed' AND updated_at <= ? AND updated_at > ? ORDER BY updated_at LIMIT 50", [until, from])) {
      const order = asOrder(row);
      if (order.data.noReviewMail || order.data.reviewAsked) continue;
      const done = [...order.data.history].reverse().find((h) => h.state === 'completed')?.at ?? order.updatedAt;
      if (done > until || done <= from) continue;
      // Marked first, from the data it was read with: two processes never both send it.
      const data: OrderData = { ...order.data, reviewAsked: now.toISOString() };
      if ((await db.changed('UPDATE shop_orders SET data = ? WHERE id = ? AND data = ?', [JSON.stringify(data), order.id, String(row.data)])) !== 1) continue;
      const asked = await reviewsAsked(order, site);
      const link = orderLink(site, null, order);
      const [page, search = ''] = link.split('?');
      const open: (ReviewAsked & { at: string })[] = [];
      for (const [i, a] of asked.entries()) {
        // Reviewed already, on this order or another of theirs: not asked again.
        if (a.review || (await one('SELECT r.id FROM shop_reviews r JOIN shop_orders o ON o.id = r.order_id WHERE r.product = ? AND o.email = ?', [a.product, order.email]))) continue;
        open.push({ ...a, at: `${page}${search ? `?${search}` : ''}#review-${i + 1}` });
      }
      if (!open.length) continue;
      await tell(order.email, 'reviewAsk', order, link, { products: open.map((a) => `${a.name}: ${a.at}`).join('\n') });
    }
  }

  /** A picture of a review (ADR 0135 d7): to visitors only once its review is shown; to the admin always. */
  async function pictureOf(id: string, shownOnly: boolean): Promise<Response> {
    const row = /^[A-Za-z0-9_-]{10,40}$/.test(id) ? await one('SELECT * FROM shop_review_pictures WHERE id = ?', [id]) : null;
    const shown = row ? await one('SELECT state FROM shop_reviews WHERE id = ?', [String(row.review)]) : null;
    const blob = row && shown && (!shownOnly || shown.state === 'shown') ? await store.shopBytes(String(row.name)) : null;
    if (!blob) return plain('not found', 404);
    return new Response('presign' in blob ? blob.stream() : blob, {
      headers: { 'content-type': 'image/webp', 'cache-control': shownOnly ? 'public, max-age=3600' : 'private, no-store', 'x-content-type-options': 'nosniff' },
    });
  }

  return { payWith, askOf, ordersOf, paidFor, filesOwed, downloadsOf, grant, download, reviewsAsked, review, dropPictures, reviewsShown, askReviews, pictureOf };
}

export type AfterSaleParts = ReturnType<typeof afterSaleParts>;
