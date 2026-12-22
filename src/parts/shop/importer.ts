/**
 * What the shop does for an import of a WooCommerce shop (ADR 0136): turns
 * itself on with its type of products, and takes the stock, coupons and
 * reviews the plan brings. Nothing already in the shop is replaced (ADR 0009
 * d9): a coupon whose code is taken, or a review brought before, stays as it
 * is.
 */
import { createHash } from 'node:crypto';
import { type ContentType, MAX_COUPONS, normalizeShopSettings } from '../../core/index.ts';
import type { ProductHere } from '../../import/products-csv.ts';
import type { ShopImporter } from '../../import/run.ts';
import { type WooAnswers, wooAnswers } from '../../import/woo.ts';
import type { Store } from '../../site/store.ts';
import { productsTypeFor, shopGate } from './gate.ts';
import { shopSchema, stockId, keepLimits } from './schema.ts';

/** What a CSV of products is read against (ADR 0158): the type that sells, what the owner said of the prices, and the products already here. */
export async function productsPlanner(store: Store, given: { currency?: string | null; prices?: string | null; weight?: string | null }): Promise<{ type: ContentType; answers: WooAnswers; today: string; here: ProductHere[] }> {
  const site = await store.site();
  const type = await productsTypeFor(store);
  const kept = site.types.some((t) => t.id === type.id) ? await store.entryDrafts(type.id) : [];
  return {
    type,
    answers: wooAnswers(given, site.business?.currency || 'RON'),
    today: new Date().toISOString().slice(0, 10),
    here: kept.flatMap(({ post }) => (post.product ? [{ slug: post.slug, title: post.title, product: post.product }] : [])),
  };
}

export function shopImporter(store: Store): ShopImporter {
  const db = store.database();
  return {
    async open(planned, currency, reviews) {
      let site = await store.site();
      const main = site.business?.currency || 'RON';
      let note: string | undefined;
      if (currency && currency !== main) {
        // The prices are kept in the main currency (ADR 0134 d1): a shop that has sold nothing yet takes the old one's.
        const selling = site.types.filter((t) => t.sells);
        let any = false;
        for (const t of selling) if ((await store.entries(t.id)).length) any = true;
        if (any) return { refused: `their prices are in ${currency} and this shop's main currency is ${main}. Change it in Settings, Site, or import into a new site` };
        site = { ...site, business: { ...(site.business ?? {}), currency } as NonNullable<typeof site.business> };
        await store.setSite(site);
        note = `The shop's main currency is now ${currency}, as the old shop's was.`;
      }
      const settings = normalizeShopSettings(await store.shopSettings());
      if (!settings.on) {
        await db.make(shopSchema(db.kind));
        await store.setShopSettings({ ...settings, on: true });
        note = [note, 'The shop was turned on, to take the products. Its ways to pay and to deliver are set in Settings, Shop.'].filter(Boolean).join(' ');
      } else await db.make(shopSchema(db.kind));
      // The type the plan was made with, or the one that sells now (the same, unless the site changed in between).
      site = await store.site();
      let type: ContentType = site.types.find((t) => t.sells) ?? (site.types.some((t) => t.id === planned.id || t.path === planned.path) ? await productsTypeFor(store) : planned);
      if (reviews && !type.reviews) type = { ...type, reviews: true };
      if (!site.types.some((t) => t.id === type.id && t.reviews === type.reviews)) {
        await store.setSite({ ...site, types: site.types.some((t) => t.id === type.id) ? site.types.map((t) => (t.id === type.id ? type : t)) : [...site.types, type] });
      }
      const after = normalizeShopSettings(await store.shopSettings());
      return { type, rates: after.rates, vat: after.vat, currency: (await store.site()).business?.currency || 'RON', ...(note ? { note } : {}) };
    },

    async stock(typeId, slug, stock) {
      const product = `${typeId}/${slug}`;
      await db.run('DELETE FROM shop_stock WHERE product = ?', [product]);
      for (const [variant, quantity] of Object.entries(stock)) {
        if (!Number.isSafeInteger(quantity) || quantity < 0) continue;
        await db.run('INSERT INTO shop_stock (id, product, variant, quantity) VALUES (?, ?, ?, ?)', [stockId(product, variant), product, variant, quantity]);
      }
    },

    restock: (typeId, slug, stock) => shopGate(store).restock(typeId, slug, stock),

    async coupons(list) {
      let added = 0;
      let have = Number((await db.rows<{ n: number }>('SELECT COUNT(*) AS n FROM shop_coupons', []))[0]?.n ?? 0);
      const now = new Date().toISOString();
      for (const coupon of list) {
        if (have >= MAX_COUPONS) break;
        if ((await db.rows('SELECT code FROM shop_coupons WHERE code = ?', [coupon.code])).length) continue;
        await db.run('INSERT INTO shop_coupons (code, kind, value, ends, uses, used, minimum, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
          coupon.code, coupon.kind, coupon.value, coupon.ends, coupon.uses, coupon.used, coupon.minimum, now,
        ]);
        // Its limits (ADR 0151 d3): products, categories, addresses, free delivery.
        await keepLimits(db, coupon);
        have++;
        added++;
      }
      return added;
    },

    async reviews(typeId, list) {
      const language = (await store.site()).language;
      let added = 0;
      for (const review of list) {
        const product = `${typeId}/${review.product}`;
        // Brought, not bought here: the order it names is the old shop's comment, so a review is brought once.
        const order = `woo:${review.key}`.slice(0, 64);
        const id = createHash('sha256').update(`${order}|${product}`).digest('hex').slice(0, 40);
        if ((await db.rows('SELECT id FROM shop_reviews WHERE id = ?', [id])).length) continue;
        const at = Number.isNaN(Date.parse(review.at)) ? new Date().toISOString() : new Date(review.at).toISOString();
        await db.run('INSERT INTO shop_reviews (id, product, order_id, name, stars, body, language, state, answer, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          id, product, order, review.name, review.stars, review.body, language, 'shown', review.answer, at, at,
        ]);
        added++;
      }
      if (added) await store.touch();
      return added;
    },
  };
}
