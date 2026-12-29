/**
 * The JSON Schema of a Uhlaka content file (`uhlaka.content/1`, ADR 0057), for
 * whoever writes one by hand or with an AI: a whole site, ready at its first
 * start, brought in by `uhlaka import` or the import screen.
 *
 * The blocks are made from the core's own list (`BLOCKS`), so a block type or
 * a field added there is in the schema the next time this runs, and
 * `test/content-schema.test.ts` fails while the file in docs/ is behind.
 *
 *   bun tools/content-schema.ts      writes docs/content-schema.json
 */
import { BLOCKS, type BlockDef, DOCUMENT_CATEGORY_ID, COUPON_CODE_MAX, COUPON_KINDS, COUPON_PIECES_MAX, ENTRY_PART, MAX_COMBINATIONS, MAX_PRODUCT_OPTIONS, MAX_SHIPPING, PRODUCT_CONDITIONS, MAX_VALUES, ORDER_STATES, type Field, FORM_FIELD_KINDS, FILE_KINDS, FORM_FILES_MAX, FORM_PERCENTS_MAX, FORMULA_MAX, PRICE_STEPS_MAX, MAX_FORM_TO, LIST_LOOKS, MARKS, POPUP_LOOK, POPUP_OFTEN, POPUP_WHEN, POPUP_WHERE, TABLE_MAX_COLUMNS, TABLE_MAX_ROWS, TRAIT_PART_PLACES, TRAIT_PART_SHOWS, TYPE_FIELD_KINDS, FIELD_FORMATS, GROUP_FIELD_KINDS, LIST_WHERE_OPS, MAX_GROUP_FIELDS, MAX_LIST_WHERE } from '../src/core/index.ts';

/** A type's field's rules (ADR 0109 d1), checked when an entry is published, never when its draft is saved. */
const FIELD_RULES = {
  required: { const: true, description: 'Must be filled in to publish.' },
  min: { type: 'number', description: 'A short or long text: the fewest characters; a number: the smallest; a group: the fewest items.' },
  max: { type: 'number', description: 'A short or long text: the most characters; a number: the largest; a group: the most items.' },
  format: { enum: [...FIELD_FORMATS], description: 'A short text: what it must be.' },
};
/** A condition of a list (ADR 0109 d3): a field, how it compares, a value. */
const LIST_WHERE = { type: 'object', required: ['field', 'op'], properties: { field: { type: 'string' }, op: { enum: [...LIST_WHERE_OPS] }, value: { type: 'string', description: 'A text or a choice, a number, a day `YYYY-MM-DD`, `yes` or `no`, a linked entry\'s address. Not for `set` and `empty`.' } } };
import { CONTENT_FORMAT } from '../src/site/transfer.ts';
import { openApiText } from '../src/site/api-v1.ts';

type Schema = Record<string, unknown>;

const SLUG = '^[a-z0-9]+(?:-[a-z0-9]+)*$';
const LANGUAGE = '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$';

const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });

/** What one field of a block holds, as `cleanField` in src/core/blocks.ts keeps it. */
function fieldSchema(field: Field): Schema {
  switch (field.kind) {
    case 'text':
      return {
        type: 'string',
        maxLength: field.max ?? 300,
        ...(field.code ? { description: 'Kept line by line, in a fixed-width font; never translated.' } : field.multiline ? { description: 'Line breaks are kept.' } : {}),
      };
    case 'richtext':
      return ref('richText');
    case 'image':
      return nullable(ref('image'));
    case 'link':
      return nullable(ref('link'));
    case 'source':
      return { type: 'string', pattern: SLUG, description: "A content type's id: `posts`, or one the file or the site defines." };
    case 'section':
      return { type: 'string', pattern: SLUG, description: 'The slug of a section in `sections`.' };
    case 'category':
      return { type: 'string', pattern: `(${DOCUMENT_CATEGORY_ID.source})|^$`, description: "The id of a category of the site's documents (`c_…`), shown whole; '' for the files chosen in `items`. Only a running site has categories: leave it out of a content file." };
    case 'form':
      return { type: 'string', pattern: SLUG, maxLength: 60, description: 'The name of a form in `forms`; `contact` is made for every site.' };
    case 'extension':
      return { type: 'string', pattern: '^[a-z][a-z0-9-]{1,39}/[a-z][a-z0-9-]{1,39}$', description: '`<extension>/<block>`, from an extension installed on the site.' };
    case 'part':
      return { type: 'string', pattern: ENTRY_PART.source };
    case 'number':
      return { type: 'integer', minimum: field.min, maximum: field.max };
    case 'list':
      return { type: 'array', maxItems: field.max, items: fieldsObject(field.item) };
    case 'file':
      return nullable({ ...ref('file'), description: field.accept === 'document' ? 'A document from the library, or any address.' : `A ${field.accept} file from the library, or the address of a page on a service that plays it.` });
    case 'table':
      return ref('table');
    case 'check':
      return { type: 'boolean' };
    case 'choice':
      return { enum: ['', ...field.options] };
    case 'waiting':
      return nullable({
        type: 'object',
        required: ['from', 'kind', 'id'],
        additionalProperties: false,
        description: "Set by the WordPress import only, for a plugin's list or file (WP-Filebase's) whose package has not come yet: leave it out.",
        properties: { from: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$' }, kind: { enum: ['list', 'tree', 'file'] }, id: { type: 'integer', minimum: 1 } },
      });
    case 'moment':
      return nullable({
        type: 'object',
        required: ['at'],
        additionalProperties: false,
        properties: { at: { type: 'string', format: 'date-time', description: 'The instant, in UTC.' }, zone: { type: 'string', description: 'The time zone it is said in on the site (`Europe/Bucharest`); UTC when left out.' } },
      });
  }
}

const fieldsObject = (fields: Record<string, Field>): Schema => ({
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, fieldSchema(field)])),
});

/** One block type: its content, and children when it holds other blocks. */
function blockSchema(type: string, def: BlockDef): Schema {
  return {
    type: 'object',
    required: ['type', 'content'],
    additionalProperties: false,
    properties: {
      id: { type: 'string', description: 'Optional: made when absent.' },
      type: { const: type },
      content: fieldsObject(def.fields),
      variant: { type: 'string', description: "One of the style's variants for this type." },
      from: {
        type: 'object',
        description: "Its fields filled from elsewhere, by the field's name (ADR 0107 d7): `field:<key>` from the entry the page is drawn for (`title`, `excerpt`, `date`, `cover`, or one of its type's fields), or `site:name`, `site:phone`, `site:email`, `site:address`. Only text, rich text, picture and link fields.",
        additionalProperties: { type: 'string', pattern: '^(field:[a-z][a-z0-9_-]{0,59}|site:(name|phone|email|address))$' },
      },
      who: {
        type: 'object',
        additionalProperties: false,
        description: 'Who sees the block, and when (ADR 0107 d6). Left out: everyone, always.',
        properties: {
          people: { enum: ['signed', 'guests', 'members'], description: 'Visitors signed in, not signed in, or members of `levels`.' },
          levels: { type: 'array', items: { type: 'string' }, description: 'With `people: members`: the level ids.' },
          language: { type: 'string', description: 'Only in this language.' },
          from: { type: 'string', format: 'date-time', description: 'Shown from this instant (UTC).' },
          until: { type: 'string', format: 'date-time', description: 'Shown until this instant (UTC).' },
          zone: { type: 'string', description: 'The time zone the dates are said in (`Europe/Bucharest`).' },
        },
      },
      style: { type: 'object', description: "How the block departs from the style (style tokens only), and under `phone` its values on a phone for paddingBlock, paddingInline, marginBlock, gap, fontSize and textAlign. Leave it out: the style's look is the point." },
      ...(def.container
        ? {
            children: {
              type: 'array',
              items: ref('block'),
              ...(type === 'tabs' ? { maxItems: 8, description: 'One child for each of `content.items`, at the same place: a `group` holding the tab\'s blocks.' } : {}),
            },
          }
        : {}),
    },
  };
}

const docSchema = (draft: Schema, description: string): Schema => ({
  type: 'object',
  description,
  required: ['slug', 'draft'],
  additionalProperties: false,
  properties: {
    slug: { type: 'string', description: "The address. '' is the home page (pages only)." },
    draft: draft,
    published: { ...nullable(draft), description: 'What visitors see. Usually the same as `draft`; null or absent leaves it a draft.' },
    scheduled: { type: 'string', format: 'date-time', description: 'Published then, by the site.' },
    author: { type: 'string', description: 'A key into `people`.' },
  },
});

const seo = {
  seoTitle: { type: 'string', maxLength: 70, description: 'The title search engines and previews show, when it differs from the title.' },
  shareImage: ref('image'),
  noindex: { const: true },
};

export function contentSchema(): Schema {
  const blocks = Object.entries(BLOCKS as Record<string, BlockDef>);
  const span = {
    type: 'object',
    required: ['text'],
    additionalProperties: false,
    properties: { text: { type: 'string', minLength: 1 }, marks: { type: 'array', items: { enum: [...MARKS] } }, href: { type: 'string' }, nofollow: { const: true } },
  };
  const spans = { type: 'array', items: ref('span') };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: `A Uhlaka content file (${CONTENT_FORMAT})`,
    description:
      'A site, or part of one, in one file: what `uhlaka import <site.db> <file>` and the import screen take. Made from src/core by tools/content-schema.ts; do not edit by hand. Every value is cleaned again by the program when it comes in: what this schema forbids is dropped there, not trusted.',
    type: 'object',
    required: ['format', 'from', 'types', 'people', 'comments', 'media'],
    properties: {
      format: { const: CONTENT_FORMAT },
      program: { type: 'string', description: 'What wrote it: `uhlaka 0.1.0`, or the name of the tool or agent.' },
      madeAt: { type: 'string', format: 'date-time' },
      parts: { type: 'array', items: { type: 'string' }, description: '`pages`, `sections`, `forms`, `design`, `type:<id>`, `shop`, `orders`. Shown on the import screen.' },
      from: {
        type: 'object',
        required: ['name', 'language'],
        properties: { name: { type: 'string' }, url: { type: 'string' }, language: { type: 'string', pattern: LANGUAGE }, languages: { type: 'array', items: { type: 'string', pattern: LANGUAGE } } },
      },
      settings: ref('settings'),
      style: {
        type: 'object',
        description: 'Taken only into a site with no pages yet. A style is a document: start from one in styles/.',
        properties: { draft: nullable({ type: 'object' }), published: nullable({ type: 'object' }) },
      },
      theme: {
        type: 'object',
        deprecated: true,
        description: 'What files made before ADR 0121 call `style`: still read as it. Write `style`.',
        properties: { draft: nullable({ type: 'object' }), published: nullable({ type: 'object' }) },
      },
      layouts: { type: 'array', items: { type: 'object' }, description: "The site's layouts (ADR 0035). Leave it out for the ready ones." },
      redirects: {
        type: 'array',
        description: 'Old addresses (ADR 0036, 0142). `from` is a path, or a whole section ending in `/*`; `to` a path on this site or an `https://` address, ending in `*` after a section to keep the rest; `code` 302 for a while, 410 gone (then `to` is empty); left out, 301.',
        items: { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' }, code: { enum: [302, 410] } } },
      },
      pages: { type: 'array', items: docSchema(ref('page'), 'A page.') },
      sections: { type: 'array', items: docSchema(ref('section'), 'Blocks written once and shown on many pages by a `section` block (ADR 0033).') },
      forms: { type: 'array', items: ref('form') },
      types: { type: 'array', items: ref('typePart'), description: 'Each kind of entry with its entries. `posts` is in every site; give it here to bring posts.' },
      people: {
        type: 'array',
        description: 'Who wrote the entries, as the site shows them. Never an account or a password.',
        items: { type: 'object', required: ['key', 'email', 'name'], properties: { key: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' }, bio: { type: 'string' }, picture: { type: 'string' } } },
      },
      comments: { type: 'array', items: { type: 'object' }, description: 'Approved comments. Usually empty in a new site.' },
      shop: ref('shop'),
      orders: { type: 'array', items: { type: 'object' }, description: `The shop's orders, as another Uhlaka site exported them (states: ${ORDER_STATES.join(', ')}). They name their buyers: never write them by hand.` },
      media: {
        type: 'array',
        description: 'Files carried in the file. A new site may leave it empty and use https addresses for pictures.',
        items: { type: 'object', required: ['label', 'data'], properties: { name: { type: 'string' }, label: { type: 'string' }, alt: { type: 'string', description: 'For a picture: the words offered for people who cannot see it (ADR 0072).' }, data: { type: 'string', contentEncoding: 'base64' }, variants: { type: 'array', items: { type: 'string', contentEncoding: 'base64' }, description: 'Not read: the site makes the smaller copies itself (ADR 0100).' }, focus: { type: 'object', required: ['x', 'y'], additionalProperties: false, properties: { x: { type: 'integer', minimum: 0, maximum: 100 }, y: { type: 'integer', minimum: 0, maximum: 100 } }, description: 'For a picture: the point, in percent from the left and from the top, that stays in sight when a page crops it (ADR 0100).' } } },
      },
    },
    $defs: {
      image: { type: 'object', required: ['src', 'alt'], additionalProperties: false, properties: { src: { type: 'string', pattern: '^(https?://|/)', description: 'https://… or /media/…' }, alt: { type: 'string', maxLength: 300, description: 'What the picture shows, for someone who cannot see it.' } } },
      link: { type: 'object', required: ['label', 'href'], additionalProperties: false, properties: { label: { type: 'string', maxLength: 80 }, href: { type: 'string', description: '/a-page/, https://…, mailto:, tel:' }, nofollow: { const: true } } },
      file: { type: 'object', required: ['src', 'label'], additionalProperties: false, properties: { src: { type: 'string' }, label: { type: 'string' } } },
      table: {
        type: 'object',
        required: ['header', 'rows'],
        additionalProperties: false,
        properties: { header: { type: 'boolean', description: 'The first row is the headings.' }, rows: { type: 'array', maxItems: TABLE_MAX_ROWS, items: { type: 'array', maxItems: TABLE_MAX_COLUMNS, items: { type: 'string' } } } },
      },
      span,
      richText: {
        type: 'array',
        description: 'Text as typed nodes, never HTML.',
        items: {
          oneOf: [
            { type: 'object', required: ['type', 'children'], additionalProperties: false, properties: { type: { const: 'paragraph' }, children: spans } },
            { type: 'object', required: ['type', 'level', 'children'], additionalProperties: false, properties: { type: { const: 'heading' }, level: { enum: [2, 3, 4] }, children: spans } },
            { type: 'object', required: ['type', 'children'], additionalProperties: false, properties: { type: { const: 'quote' }, children: spans } },
            { type: 'object', required: ['type', 'ordered', 'items'], additionalProperties: false, properties: { type: { const: 'list' }, ordered: { type: 'boolean' }, items: { type: 'array', items: spans } } },
          ],
        },
      },
      block: { oneOf: blocks.map(([type]) => ref(`block-${type}`)) },
      ...Object.fromEntries(blocks.map(([type, def]) => [`block-${type}`, blockSchema(type, def)])),
      page: {
        type: 'object',
        required: ['title', 'blocks'],
        properties: {
          title: { type: 'string' },
          description: { type: 'string', description: 'For search engines and previews; empty: taken from the words.' },
          inMenu: { type: 'boolean', description: 'In the menu the site makes while `settings.menu` is null.' },
          blocks: { type: 'array', items: ref('block') },
          layout: { type: 'string' },
          over: { type: 'boolean', description: 'When the page starts with a hero: true puts the header over it, false keeps it above it, on this page only (ADR 0117 d5). Leave it out to follow the style.' },
          translations: { type: 'object', description: 'The page in the other languages, by language (ADR 0032).' },
          ...seo,
        },
      },
      section: {
        type: 'object',
        required: ['blocks'],
        properties: {
          title: { type: 'string' },
          blocks: { type: 'array', items: ref('block') },
          popup: {
            type: 'object',
            description: 'Shown as a pop-up (ADR 0107 d4). A button, a hero or the menu opens it with the address `#popup-<slug>`. Absent: an ordinary section.',
            required: ['where', 'when', 'often', 'look'],
            properties: {
              where: { enum: [...POPUP_WHERE], description: '`all` pages; the pages drawn in `layout`; the `pages` named.' },
              layout: { type: 'string', description: 'With `where: "layout"`: the layout\'s id.' },
              pages: { type: 'array', items: { type: 'string' }, description: 'With `where: "pages"`: the pages\' slugs in the main language (`""` is the home page).' },
              when: { enum: [...POPUP_WHEN], description: 'On arrival (`now`, `5s`, `15s`), after half the page is scrolled (`half`), when the pointer leaves for the browser\'s bar (`leave`), or only by a button (`button`).' },
              often: { enum: [...POPUP_OFTEN], description: 'Once each visit, once then after 7 or 30 days, or every time.' },
              look: { enum: [...POPUP_LOOK], description: 'A box in the middle, a bar at the bottom, a panel at the side.' },
            },
          },
        },
      },
      money: { anyOf: [{ type: 'integer', minimum: 0, description: 'In the smallest unit: 4999 is 49.99.' }, { type: 'string', pattern: '^\\d{1,9}([.,]\\d{1,2})?$', description: 'As typed: "49.99" or "49,99".' }] },
      product: {
        type: 'object',
        description: 'What an entry of a type that `sells` is sold at (ADR 0065 d2). Prices include VAT.',
        properties: {
          price: ref('money'),
          sale: { ...ref('money'), description: 'The price it is sold at for now; below `price`.' },
          prices: {
            type: 'object',
            description: "The owner's own prices in the shop's other currencies (ADR 0134 d1), by ISO 4217 code: `{ \"EUR\": { \"price\": \"9.99\" } }`. A currency left out is `price` converted at the shop's rate. A combination in `variants` may carry its own `prices` too.",
            propertyNames: { pattern: '^[A-Z]{3}$' },
            additionalProperties: { type: 'object', properties: { price: ref('money'), sale: ref('money') } },
          },
          sku: { type: 'string', maxLength: 60 },
          gtin: { type: 'string', maxLength: 40, description: 'The barcode on its package (ADR 0165 d3): a GTIN (EAN, UPC, ISBN) of 8, 12, 13 or 14 digits, its check digit right. With options, each combination in `variants` has its own.' },
          brand: { type: 'string', maxLength: 70, description: 'Who makes it (ADR 0165 d3); left out, the type\'s field that means the brand.' },
          condition: { enum: [...PRODUCT_CONDITIONS], description: 'Left out: new.' },
          notOnGoogle: { type: 'boolean', description: 'Kept out of Google Shopping (ADR 0165 d4).' },
          weight: { anyOf: [{ type: 'integer', minimum: 1, maximum: 1000000, description: 'In grams: 500 is half a kilogram.' }, { type: 'string', pattern: '^\\d{1,4}([.,]\\d{1,3})?$', description: 'In kilograms, as typed: "0.5" or "0,5".' }] },
          vat: { type: 'number', minimum: 0, maximum: 100, description: "One of the shop's rates; left out, the first." },
          counted: { type: 'boolean', description: "Its stock is counted: give it in `shop.stock`." },
          delivered: { type: 'boolean', description: 'False for a product only downloaded or used (ADR 0126 d3): its buyers give no address and choose no delivery. Left out: it is sent.' },
          giftCard: { type: 'boolean', description: 'A gift card (ADR 0135 d2): sold without VAT or coupon, never sent; its code is e-mailed once the order is paid. Its values are its price or its options\' prices.' },
          giftOwn: { type: 'object', description: 'A gift card of the buyer\'s own value, between two sums of the main currency (`"10"`, `"500"`).', required: ['min', 'max'], properties: { min: ref('money'), max: ref('money') }, additionalProperties: false },
          lowStock: { type: 'integer', minimum: 0, maximum: 100000, description: 'The owner is told when what is left of it goes down to this (ADR 0135 d4), in place of the shop\'s number.' },
          saleFrom: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}Z)?$', description: 'The first day its sale prices hold (ADR 0151 d1), UTC, or the minute they start (`2026-12-24T18:00Z`, ADR 0154 d2); left out, from now.' },
          saleUntil: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}Z)?$', description: 'The last day its sale prices hold (ADR 0151 d1), included, or the minute they end (ADR 0154 d2); left out, for good.' },
          saleZone: { type: 'string', maxLength: 60, description: 'The time zone the minutes were chosen in (`Europe/Bucharest`), so the page says the hour as meant (ADR 0154 d2); left out, UTC.' },
          backorders: { type: 'boolean', description: 'A counted product (not a gift card) that may be ordered once none is left (ADR 0151 d2); its stock may then be below 0.' },
          files: {
            type: 'array',
            maxItems: 10,
            description: 'What its buyers download once the order is paid (ADR 0126 d2): each names a file of `shop.files` by `id`; `variant` gives it only to the buyers of one combination.',
            items: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[a-f0-9]{32}\\.[a-z0-9]{2,4}$' }, label: { type: 'string', maxLength: 120 }, size: { type: 'integer', minimum: 0 }, variant: { type: 'string' } } },
          },
          options: {
            type: 'array',
            maxItems: MAX_PRODUCT_OPTIONS,
            description: `What it is sold in: \`{ "name": "Size", "values": ["S", "M"] }\`. At most ${MAX_COMBINATIONS} combinations.`,
            items: { type: 'object', required: ['name', 'values'], properties: { name: { type: 'string', maxLength: 40 }, values: { type: 'array', maxItems: MAX_VALUES, items: { type: 'string', maxLength: 40 } } } },
          },
          variants: { type: 'object', description: 'By combination (`M / Red`): its own price, sale, sku, weight and gtin, when they differ.' },
        },
      },
      shop: {
        type: 'object',
        description: "The shop (ADR 0065): its settings, taken with the old site's settings; what is left of each product counted, and the coupons, brought into a shop that is on.",
        properties: {
          settings: {
            type: 'object',
            description: 'Settings → Shop.',
            properties: {
              on: { type: 'boolean' },
              vat: { type: 'boolean', description: 'The site charges VAT.' },
              rates: { type: 'array', items: { type: 'number', minimum: 0, maximum: 100 } },
              transfer: { type: 'object', description: 'Paying by bank transfer.', properties: { on: { type: 'boolean' }, holder: { type: 'string' }, iban: { type: 'string' }, bank: { type: 'string' } } },
              cod: { type: 'boolean', description: 'Cash on delivery.' },
              shipping: {
                type: 'array',
                maxItems: MAX_SHIPPING,
                items: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 80 }, price: ref('money'), free: { ...ref('money'), description: 'Free from this much.' }, pickup: { type: 'string', description: 'Picked up at this address.' } } },
              },
              currencies: {
                type: 'array',
                maxItems: 10,
                description: 'The currencies it sells in besides the main one, `settings.business.currency` (ADR 0134 d1): each with its frozen `rate` (how much of it one unit of the main currency is) and how converted prices are rounded.',
                items: { type: 'object', required: ['code', 'rate'], properties: { code: { type: 'string', pattern: '^[A-Z]{3}$' }, rate: { type: 'number', exclusiveMinimum: 0 }, rounding: { enum: ['none', 'whole', '99'] }, source: { enum: ['ecb', 'bnr', 'typed'] }, day: { type: 'string' } } },
              },
              terms: { type: 'string', description: 'The terms page, as /terms/.' },
              google: { type: 'boolean', description: 'The products are offered to Google Shopping (ADR 0165): `/google-products.xml` is served for Google Merchant Center to read.' },
              downloads: { type: 'object', description: "How long a buyer's links to their files work (ADR 0126 d4).", properties: { days: { type: 'integer', minimum: 1, maximum: 365 }, times: { type: 'integer', minimum: 1, maximum: 100, description: 'Downloads of each file.' } } },
            },
          },
          files: {
            type: 'array',
            description: 'The files products give their buyers (ADR 0126 d2), carried in a complete export; brought only into a shop that is on.',
            items: { type: 'object', required: ['name', 'data'], properties: { name: { type: 'string', description: 'The name a product\'s `files[].id` gives.' }, label: { type: 'string', maxLength: 120 }, data: { type: 'string', contentEncoding: 'base64' } } },
          },
          stock: {
            type: 'array',
            items: { type: 'object', required: ['product', 'variant', 'quantity'], properties: { product: { type: 'string', description: '`<type>/<slug>`' }, variant: { type: 'string', description: "A combination (`M / Red`), or '' for the product." }, quantity: { type: 'integer', minimum: 0 } } },
          },
          coupons: {
            type: 'array',
            items: {
              type: 'object',
              required: ['code', 'kind', 'value'],
              description: 'A code a buyer types in the cart (ADR 0065 d8). One coupon an order; it takes off the products, and makes delivery free only with `free` (ADR 0151 d3).',
              properties: {
                code: { type: 'string', pattern: '^[A-Za-z0-9_-]+$', maxLength: COUPON_CODE_MAX },
                kind: { enum: [...COUPON_KINDS], description: '`percent`: `value` from 1 to 100; `amount`: `value` is a sum in the smallest unit; `items`: `value` from 1 to 100, the percentage the pieces `buy` and `get` name are made cheaper by (ADR 0154 d1).' },
                value: { type: 'integer', minimum: 0, description: 'Above 0, unless the coupon only makes delivery free (`free`).' },
                ends: { type: 'string', format: 'date', description: 'The last day it is taken; left out, it does not end.' },
                uses: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }], description: 'How many orders may use it; null for no limit.' },
                minimum: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }], description: 'The smallest sum of products, in the smallest unit.' },
                products: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9/-]*$' }, description: 'Only these products (`<type>/<slug>`) are taken off (ADR 0151 d3).' },
                categories: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 80 }, description: 'Only products in these categories are taken off (ADR 0151 d3).' },
                emails: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 254 }, description: 'Only these buyers: an address, or a domain written `@example.com` (ADR 0151 d3).' },
                free: { type: 'boolean', description: 'The order\'s delivery costs nothing (ADR 0151 d3).' },
                renewals: { type: 'boolean', description: 'Taken off again on every renewal of an order it was used on, until it ends (ADR 0151 d5).' },
                notProducts: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9/-]*$' }, description: 'These products (`<type>/<slug>`) are never taken off, whatever names them (ADR 0154 d1).' },
                notCategories: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 80 }, description: 'Products in these categories are never taken off (ADR 0154 d1).' },
                notSale: { type: 'boolean', description: 'A product on sale is not taken off (ADR 0154 d1).' },
                perBuyer: { type: 'integer', minimum: 1, description: 'How many orders one buyer may use it on, told apart by account, mailbox and phone (ADR 0154 d1).' },
                buy: { type: 'integer', minimum: 0, maximum: COUPON_PIECES_MAX, description: '`items`: for every so many pieces bought (0: the cheapest pieces of the order, once) (ADR 0154 d1).' },
                get: { type: 'integer', minimum: 1, maximum: COUPON_PIECES_MAX, description: '`items`: this many more, the cheapest, are made cheaper by `value` percent (ADR 0154 d1).' },
                once: { type: 'boolean', description: '`items`: the offer is given once an order (ADR 0154 d1).' },
              },
            },
          },
        },
      },
      entry: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          date: { type: 'string', format: 'date', description: 'YYYY-MM-DD, for a dated type.' },
          excerpt: { type: 'string' },
          order: { type: 'integer', minimum: 0, maximum: 9999, description: 'Where it stands in an undated type\'s list, smallest first (ADR 0097 d1).' },
          cover: nullable(ref('image')),
          categories: { type: 'array', items: { type: 'string' } },
          tags: { type: 'array', items: { type: 'string' } },
          fields: { type: 'object', description: "Values for the type's fields, by key." },
          product: ref('product'),
          blocks: { type: 'array', items: ref('block') },
          ...seo,
        },
      },
      contentType: {
        type: 'object',
        required: ['id', 'name', 'singular', 'path'],
        properties: {
          id: { type: 'string', pattern: SLUG },
          name: { type: 'string', description: '"Projects"' },
          singular: { type: 'string', description: '"Project"' },
          path: { type: 'string', pattern: SLUG, description: 'Its entries are at /<path>/<slug>/.' },
          dated: { type: 'boolean' },
          categories: { type: 'boolean' },
          feed: { type: 'boolean' },
          comments: { const: true },
          commentsBy: { enum: ['signed', 'members'], description: 'Who may write under its entries (ADR 0120 d1); left out: anyone, with a name and an e-mail. Only with `comments`.' },
          commentLevels: { type: 'array', items: { type: 'string', pattern: SLUG }, maxItems: 20, description: 'With `commentsBy: "members"`: the member levels any of which lets a visitor write.' },
          topics: { const: true, description: 'Visitors may start a conversation of their own (ADR 0120 d2), kept as an entry of this type. Only with `commentsBy`.' },
          topicCategories: { type: 'array', items: { type: 'string', maxLength: 60 }, maxItems: 20, description: 'With `topics` and `categories`: the categories a visitor files a topic under.' },
          sells: { type: 'boolean', description: 'Its entries are products, each with a `product` (ADR 0065 d1). Only while the shop is on.' },
          reviews: { const: true, description: 'Buyers of a paid order may review its products, with 1 to 5 stars; the owner approves each before it is shown (ADR 0126 d1). Only with `sells`.' },
          trait: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,39}/[a-z][a-z0-9_]{0,39}$', description: 'Brought by an extension (ADR 0089 d1): `<extension>/<trait>`, such as `courses/course`. Turning that extension on makes no second type with this trait.' },
          layout: { type: 'string', pattern: SLUG, description: 'The layout its pages are drawn in (ADR 0035); left out: the standard one.' },
          list: {
            type: 'object',
            description: 'Its template, the list (ADR 0088; looks magazine and titles, ADR 0090); left out: one under another, every part of a card shown.',
            properties: {
              look: { enum: [...LIST_LOOKS] },
              hide: { type: 'array', items: { enum: ['picture', 'meta', 'excerpt'] } },
              excerpt: { enum: ['long', 'short'] },
              more: { type: 'boolean' },
              where: { type: 'array', maxItems: MAX_LIST_WHERE, description: 'Only the entries where all of these hold are on its list, categories and tags (ADR 0109 d3); each keeps its own page.', items: LIST_WHERE },
              order: { type: 'object', required: ['field'], description: 'Ordered by one of its fields (a short text, a number, a date, a choice) instead of by date or the order given (ADR 0109 d3).', properties: { field: { type: 'string' }, desc: { const: true, description: 'Largest, latest or last in the alphabet first.' } } },
            },
          },
          entry: {
            type: 'object',
            description: 'Its template, the entry (ADR 0085 d7, ADR 0088); left out: the picture under the title, the author\'s box only.',
            properties: {
              cover: { enum: ['below', 'above', 'behind', 'none'] },
              readingTime: { type: 'boolean' },
              author: { type: 'boolean' },
              nextPrev: { type: 'boolean' },
              share: { type: 'boolean' },
              contents: { type: 'boolean' },
              nav: { type: 'boolean', description: 'The type\'s entries beside it, in sections (ADR 0097 d3).' },
              section: { type: 'string', description: 'A section drawn after each entry.' },
            },
          },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              required: ['key', 'label', 'kind'],
              properties: {
                key: { type: 'string', pattern: '^[a-z0-9_]{1,40}$' },
                label: { type: 'string' },
                kind: { enum: [...TYPE_FIELD_KINDS] },
                options: { type: 'array', items: { type: 'string' } },
                to: { type: 'string' },
                many: { const: true },
                trait: { type: 'string', description: 'Added by that extension\'s trait (ADR 0089 step 4): `<extension>/<trait>`.' },
                ...FIELD_RULES,
                unique: { const: true, description: 'A short text or a number: no two published entries of the type hold the same (ADR 0109 d1).' },
                notBefore: { type: 'string', description: 'A number or a date: never below what the field of this key holds, of the same kind (ADR 0154 d8): an end not before its start.' },
                when: { type: 'object', required: ['field', 'is'], description: 'Shown, drawn and checked only when another field of the type, a yes-or-no or a choice that is itself always shown, holds this value: `yes`, `no` or one of its choices (ADR 0109 d1).', properties: { field: { type: 'string' }, is: { type: 'string' } } },
                fields: {
                  type: 'array',
                  maxItems: MAX_GROUP_FIELDS,
                  description: 'A repeating group\'s fields (kind `group`, ADR 0109 d2): each item of the entry\'s list holds one of each. One level only: no link to entries and no group inside.',
                  items: { type: 'object', required: ['key', 'label', 'kind'], properties: { key: { type: 'string', pattern: '^[a-z0-9_]{1,40}$' }, label: { type: 'string' }, kind: { enum: [...GROUP_FIELD_KINDS] }, options: { type: 'array', items: { type: 'string' } }, ...FIELD_RULES } },
                },
              },
            },
          },
          parts: {
            type: 'array',
            description: 'The parts of the entry an extension\'s trait adds (ADR 0089 step 4), each where the owner put it on the default page.',
            items: {
              type: 'object',
              required: ['id', 'shows', 'field', 'trait'],
              properties: { id: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' }, label: { type: 'string' }, shows: { enum: [...TRAIT_PART_SHOWS] }, field: { type: 'string', description: 'One of its link fields.' }, place: { enum: [...TRAIT_PART_PLACES] }, trait: { type: 'string' } },
            },
          },
        },
      },
      typePart: {
        type: 'object',
        required: ['type', 'entries'],
        properties: {
          type: ref('contentType'),
          template: { type: 'object', description: "The type's own page as blocks; null for the default one.", properties: { draft: nullable({ type: 'array', items: ref('block') }), published: nullable({ type: 'array', items: ref('block') }) } },
          entries: { type: 'array', items: docSchema(ref('entry'), 'An entry of the type.') },
        },
      },
      form: {
        type: 'object',
        required: ['name', 'title', 'fields', 'consent', 'button', 'sent', 'failed'],
        properties: {
          name: { type: 'string', pattern: SLUG, maxLength: 60 },
          title: { type: 'string' },
          fields: {
            type: 'array',
            maxItems: 30,
            items: {
              type: 'object',
              required: ['id', 'kind', 'label', 'required'],
              properties: {
                id: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,39}$', not: { enum: ['back', 'form', 'website', 'consent', 'total', 'order'] } },
                kind: { enum: [...FORM_FIELD_KINDS], description: '`step` is not a field: the line where the next step starts, its label the step\'s title (ADR 0107 d5).' },
                label: { type: 'string' },
                required: { type: 'boolean' },
                options: { type: 'array', items: { type: 'string' } },
                when: {
                  type: 'object',
                  required: ['field'],
                  description: 'Shown only when an earlier field holds a value, or, for a choice, the option in `is` (ADR 0107 d5).',
                  properties: { field: { type: 'string' }, is: { type: 'string' } },
                },
                accept: { type: 'array', items: { enum: [...FILE_KINDS] }, description: 'A `file` field: the kinds of file it takes.' },
                most: { type: 'integer', minimum: 1, maximum: FORM_FILES_MAX, description: 'A `file` field: how many files, at most 10 MB each.' },
                prices: { type: 'array', items: { type: 'integer', minimum: 0 }, description: 'A choice: the price of each option, in cents of the main currency, in their order; 0 is no price (ADR 0143 d1).' },
                unit: { type: 'integer', minimum: 1, description: 'A `number` field: its price for one, in cents of the main currency; the number is then a quantity, 0 to 999 (ADR 0143 d1).' },
                steps: {
                  type: 'array',
                  maxItems: PRICE_STEPS_MAX,
                  items: { type: 'object', required: ['from', 'unit'], properties: { from: { type: 'integer', minimum: 2, maximum: 999 }, unit: { type: 'integer', minimum: 0 } } },
                  description: 'A `number` field with a `unit`: prices for more (ADR 0153 d4). From `from` on, each one costs `unit` (cents); the whole quantity is at the price of the last step it reaches. Each step from more, and cheaper, than the one before.',
                },
              },
            },
          },
          to: { type: 'array', maxItems: MAX_FORM_TO, items: { type: 'string', format: 'email' }, description: 'More addresses each message goes to, beside the owner.' },
          then: { type: 'string', description: "After sending, the page the visitor goes to, by its address in the main language ('' is the home page); left out, the form's `sent` words." },
          consent: { type: 'string', description: 'What the visitor agrees to, ticked before anything is sent.' },
          button: { type: 'string' },
          sent: { type: 'string' },
          failed: { type: 'string' },
          translations: { type: 'object' },
          base: { type: 'integer', minimum: 1, description: 'A price always counted, in cents of the main currency (ADR 0143 d1).' },
          pay: { type: 'boolean', description: 'Paid through the shop when its total is more than 0: the visitor is taken to an order of the total (ADR 0143 d3). Needs a required `email` field with no `when`, and the shop on.' },
          rate: { type: 'number', minimum: 0, maximum: 100, description: "A paid form's VAT rate, one of the shop's; left out, the shop's first (ADR 0143 d3)." },
          percents: {
            type: 'array',
            maxItems: FORM_PERCENTS_MAX,
            items: { type: 'object', required: ['label', 'percent'], properties: { label: { type: 'string', maxLength: 120 }, percent: { type: 'number', minimum: -100, maximum: 100, not: { const: 0 } } } },
            description: 'Percentages of the total (ADR 0153 d4): a fee (10) or a discount (-5), each shown and kept as a line of its own; translated in `translations.<language>.percents`, in the same order.',
          },
          formula: {
            type: 'string',
            maxLength: FORMULA_MAX,
            description:
              "The total, as a formula (ADR 0153 d4), in the main currency (not cents): numbers, + - * /, brackets, < <= > >= == !=, min, max, round(x[, digits]) and if(condition, then, else). Names: each `number` or choice field's id with `_` for `-`, and `sum` (what the prices add up to). A choice reads its price, or its position (1, 2, …) without prices; boxes without prices read how many are ticked. A form whose formula names anything else is refused when saved, and left without it on import.",
          },
        },
      },
      settings: {
        type: 'object',
        description: "The site's settings (the `Site` of src/core/page.ts). Taken only into a site with no pages yet; what is left out keeps its default.",
        required: ['name', 'language'],
        properties: {
          name: { type: 'string' },
          language: { type: 'string', pattern: LANGUAGE },
          languages: { type: 'array', items: { type: 'string', pattern: LANGUAGE }, description: 'The other languages, after `language`.' },
          url: { type: 'string', description: 'https://example.com, no trailing slash.' },
          logo: nullable(ref('image')),
          action: { ...nullable(ref('link')), description: 'The one button in the header.' },
          header: {
            type: 'object',
            description: 'What the header shows besides the logo, the menu and the button (ADR 0085 d3).',
            properties: {
              bar: { type: 'string', description: "The slug of a section shown in a bar above the header, such as a phone number and opening hours." },
              search: { type: 'boolean', description: 'A search in the header.' },
              cart: { type: 'boolean', description: 'A link to the cart in the header, while the shop is on.' },
              call: { type: 'boolean', description: 'A Call button beside the menu button on a phone, to the phone number of `business` (ADR 0118 d2); drawn only while there is one.' },
            },
          },
          footer: { type: 'string' },
          footerLinks: { type: 'array', items: ref('link') },
          menu: { anyOf: [{ type: 'null' }, { type: 'array', items: { type: 'object' } }], description: 'null: the site makes the menu from the pages marked inMenu.' },
          types: { type: 'array', items: ref('contentType') },
          shareImage: ref('image'),
          business: { type: 'object', description: 'The business as a place people come to: address, hours (ADR 0061 d2).' },
        },
      },
    },
  };
}

/** The schema as the file in docs/ holds it. */
export const contentSchemaText = (): string => `${JSON.stringify(contentSchema(), null, 2)}\n`;

if (import.meta.main) {
  await Bun.write(new URL('../docs/content-schema.json', import.meta.url), contentSchemaText());
  // The public API's description (ADR 0101 d6) lives beside the content's schema, made from the code the same way.
  await Bun.write(new URL('../docs/openapi.json', import.meta.url), openApiText());
  console.log('Wrote docs/content-schema.json and docs/openapi.json');
}
