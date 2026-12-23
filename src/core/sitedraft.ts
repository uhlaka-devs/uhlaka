/**
 * A site drafted from a description (ADR 0157): what an extension that
 * answers `site.draft` proposes, cleaned, and the pages it becomes.
 *
 * The one that answers (an AI) never writes a page. It chooses from closed
 * lists (the parts below, the site's styles, the palettes, the program's
 * pictures) and writes words; the blocks are made here, of the same blocks
 * the ready-made parts use, so the page is one a person can edit.
 *
 * Nor does it say what only the owner knows. A price, an opening hour, a
 * person's name, a phone number or an address is kept only when the
 * description says it; without it, the ready-made part's example words stand
 * there, which the check before publishing stops (ADR 0107 d1). What a client
 * said is never written at all. Any other number that the description does
 * not say is shown to the owner, to check.
 */
import { type Block, normalizeBlocks } from './blocks.ts';
import { SITE_ICON_NAMES } from './icons.ts';
import { PALETTES } from './palettes.ts';
import { PATTERN_WORDS, patternBlocks } from './patterns.ts';
import { paragraphs, type RichText } from './richtext.ts';
import { isObject, slugify, str } from './util.ts';

/** The question an extension answers to draft a site (ADR 0157 d2). */
export const DRAFT_QUESTIONS = ['site.draft'] as const;
export type DraftQuestion = (typeof DRAFT_QUESTIONS)[number];

/** What a draft may hold, and how long a description may be. */
export const DRAFT_LIMITS = { description: 4000, change: 1000, pages: 6, sections: 10, items: 12, checks: 20 } as const;

/** The parts a page is drafted from: what each is for, and what its items are, told to the one that answers. */
export const DRAFT_PARTS = {
  hero: { says: 'The top of a page: a headline, one or two sentences, a button. First on the home page, at most one on a page.', items: '' },
  about: { says: 'Who they are, beside a picture: a title and one to three short paragraphs.', items: '' },
  text: { says: 'A title and a few paragraphs, for anything the other parts do not fit.', items: '' },
  services: { says: 'What they offer: a title, a sentence, and an item for each service.', items: 'title: the service; text: what it is and for whom, in a sentence' },
  features: { says: 'Reasons to choose them: three to six short points, each with an icon.', items: 'title: the point; text: a sentence; icon: one of the icons' },
  steps: { says: 'How it works, from the first message to the end: three to five steps.', items: 'title: the step; text: what happens' },
  prices: { says: 'A price list. Give items only with prices the description says; otherwise give none, and the owner fills them in.', items: 'title: what is sold; text: its price, as the description says it' },
  hours: { says: 'When they are open. Give items only with hours the description says; otherwise give none, and the owner fills them in.', items: 'title: the days; text: the hours, as the description says them' },
  team: { says: 'The people who work there. Give items only for people the description names; otherwise give none.', items: 'title: the name; text: what they do' },
  questions: { says: 'Questions their clients ask, with answers that follow from the description.', items: 'title: the question; text: the answer' },
  testimonials: { says: 'What clients say. Always without items and words: only the owner has real ones.', items: '' },
  gallery: { says: 'Pictures of their work, which the owner adds: a title and a sentence.', items: '' },
  action: { says: 'A band that asks for one thing: a title, a sentence, a button. Good at the end of a page.', items: '' },
  contact: { says: 'How to reach them, with a form. Once in the site, on the contact page or at the end of the home page.', items: '' },
} as const satisfies Record<string, { says: string; items: string }>;
export type DraftPart = keyof typeof DRAFT_PARTS;
const isPart = (v: unknown): v is DraftPart => typeof v === 'string' && Object.hasOwn(DRAFT_PARTS, v);

export interface DraftItem {
  title: string;
  text: string;
  icon: string;
}

export interface DraftSection {
  part: DraftPart;
  title: string;
  text: string;
  /** A button's words, and the page it leads to (its address, '' for the home page). */
  button: string;
  to: string;
  /** One of the pictures offered, by its id; '' for none. */
  picture: string;
  items: DraftItem[];
}

export interface DraftPage {
  /** Its address: '' for the home page, which comes first. */
  slug: string;
  title: string;
  description: string;
  menu: boolean;
  sections: DraftSection[];
}

export interface SiteDraft {
  /** One of the styles offered, by its name; '' leaves the site's own. */
  style: string;
  /** One of the palettes, by its id; '' leaves the style's colours. */
  palette: string;
  footer: string;
  /** The button in the header, and the page it leads to. */
  button: string;
  to: string;
  /** Only what the description says. */
  phone: string;
  email: string;
  street: string;
  city: string;
  pages: DraftPage[];
}

/** What the one that answers may choose from, sent with the question. */
export interface DraftChoices {
  styles: { id: string; says: string }[];
  pictures: { id: string; shows: string }[];
}

/** The palettes as a model can tell them apart; the words follow each palette's colours. */
export const DRAFT_PALETTES: readonly { id: string; says: string }[] = [
  { id: 'ocean', says: 'blue: trust, technology, services' },
  { id: 'forest', says: 'green: nature, garden, food, outdoors' },
  { id: 'terracotta', says: 'warm orange-brown: restaurants, crafts, homes' },
  { id: 'plum', says: 'purple: creative, events, coaching' },
  { id: 'rose', says: 'red-pink: beauty, weddings, fashion' },
  { id: 'teal', says: 'blue-green: health, clinics, wellbeing' },
  { id: 'honey', says: 'golden brown: bakeries, cafés, tradition' },
  { id: 'graphite', says: 'black and grey: portfolios, architecture, law' },
];

/** The numbers in a text, each as written without separators and piece by piece, so `09:00`, `9.00` and `9` meet. */
function numbersIn(text: string): string[] {
  const plain = (n: string): string => n.replace(/^0+(?=\d)/, '');
  return [...text.matchAll(/\d+(?:[.,\s]\d+)*/g)].flatMap(([found]) => {
    const pieces = found.split(/[.,\s]/);
    return pieces.length > 1 ? [plain(pieces.join('')), ...pieces.map(plain)] : [plain(found)];
  });
}

/** Whether every number of a text is one the owner said. */
function onlySaid(text: string, said: ReadonlySet<string>): boolean {
  return [...text.matchAll(/\d+(?:[.,\s]\d+)*/g)].every(([found]) => {
    const [whole, ...pieces] = numbersIn(found);
    return said.has(whole as string) || (pieces.length > 0 && pieces.every((p) => p === '0' || said.has(p))) || whole === '0';
  });
}

const flat = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** Whether the owner's words hold these, whole words, without minding case or accents. */
const holds = (words: string, asked: string): boolean => flat(asked) !== '' && ` ${flat(words)} `.includes(` ${flat(asked)} `);

const line = (value: unknown, max: number): string => str(value, max).replace(/\s+/g, ' ').trim();
const prose = (value: unknown, max: number): string => str(value, max).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The items of a section, with only what the description says where the part holds facts. */
function cleanItems(raw: unknown, part: DraftPart, words: string, said: ReadonlySet<string>): DraftItem[] {
  if (!DRAFT_PARTS[part].items) return [];
  return (Array.isArray(raw) ? raw : [])
    .slice(0, DRAFT_LIMITS.items)
    .flatMap((one): DraftItem[] => {
      if (!isObject(one)) return [];
      const title = line(one.title, part === 'questions' ? 300 : 120);
      const text = prose(one.text, 600);
      const item = { title, text, icon: part === 'features' && (SITE_ICON_NAMES as readonly string[]).includes(String(one.icon)) ? String(one.icon) : '' };
      if (!title) return [];
      // A price or an hour has a number, and it is the owner's; "closed" and "on request" have none.
      if ((part === 'prices' || part === 'hours') && !(text && onlySaid(`${title} ${text}`, said) && (/\d/.test(text) || holds(words, text)))) return [];
      if (part === 'team' && !holds(words, title)) return [];
      return [item];
    });
}

/**
 * A draft as an extension answered it, cleaned against the choices it was
 * given and the owner's own words; null when it holds no page. The same
 * draft cleaned again is the same draft.
 */
export function cleanSiteDraft(raw: unknown, words: string, choices: DraftChoices): SiteDraft | null {
  if (!isObject(raw)) return null;
  const said = new Set(numbersIn(words));
  const slugs = new Map<string, string>();
  const taken = new Set<string>();
  const given = (Array.isArray(raw.pages) ? raw.pages : []).filter(isObject).slice(0, DRAFT_LIMITS.pages);
  // Each page's address first, so a button may lead to a page that comes later. The first is the home page.
  given.forEach((page, i) => {
    let slug = i === 0 ? '' : slugify(page.slug) || slugify(page.title) || `page-${i + 1}`;
    for (let n = 2; taken.has(slug); n++) slug = `${slugify(page.slug) || slugify(page.title) || 'page'}-${n}`;
    taken.add(slug);
    const asked = i === 0 ? '' : slugify(page.slug);
    if (!slugs.has(asked)) slugs.set(asked, slug);
  });
  const pictures = new Set(choices.pictures.map((p) => p.id));
  const where = (to: unknown): string | null => slugs.get(slugify(to)) ?? (['home', 'index'].includes(slugify(to)) ? '' : null);
  /** The pages a visitor may write from; the first is where a button leads that names no page. */
  const reached: string[] = [];
  const pages = given.map((page, i): DraftPage => {
    const slug = [...taken][i] as string;
    const sections = (Array.isArray(page.sections) ? page.sections : [])
      .filter(isObject)
      .slice(0, DRAFT_LIMITS.sections)
      .flatMap((s): DraftSection[] => {
        if (!isPart(s.part)) return [];
        const part = s.part;
        if (part === 'contact') reached.push(slug);
        // What a client said is the owner's to give: no word of it is taken.
        const mute = part === 'testimonials';
        return [
          {
            part,
            title: mute ? '' : line(s.title, 200),
            text: mute ? '' : prose(s.text, 2000),
            button: part === 'hero' || part === 'action' ? line(s.button, 60) : '',
            to: slugify(s.to),
            picture: (part === 'hero' || part === 'about') && pictures.has(String(s.picture)) ? String(s.picture) : '',
            items: cleanItems(s.items, part, words, said),
          },
        ];
      })
      // One hero on a page, and it is the page's first part.
      .filter((s, n) => s.part !== 'hero' || n === 0)
      .filter((s) => s.part !== 'hero' || s.title);
    return { slug, title: line(page.title, 120) || (i === 0 ? PATTERN_WORDS.homePage : slug), description: line(page.description, 300), menu: page.menu !== false, sections };
  });
  const home = pages[0];
  if (!home || !pages.some((p) => p.sections.length)) return null;
  // Every site can be written to: a draft without a way gets one at the end of its home page.
  if (!reached.length) {
    reached.push('');
    home.sections.push({ part: 'contact', title: '', text: '', button: '', to: '', picture: '', items: [] });
  }
  // A button leads to a page of the draft: one that names none leads to where the business is written to.
  const reach = reached[0] as string;
  for (const page of pages) for (const s of page.sections) s.to = s.button ? (where(s.to) ?? reach) : '';
  const digits = (v: string): string => v.replace(/\D/g, '');
  const phone = line(raw.phone, 40);
  const email = line(raw.email, 254);
  const button = line(raw.button, 60);
  const fact = (value: unknown, max: number): string => (holds(words, line(value, max)) ? line(value, max) : '');
  return {
    style: choices.styles.some((s) => s.id === raw.style) ? String(raw.style) : '',
    palette: PALETTES.some((p) => p.id === raw.palette) ? String(raw.palette) : '',
    footer: onlySaid(line(raw.footer, 300), said) ? line(raw.footer, 300) : '',
    button,
    to: button ? (where(raw.to) ?? reach) : '',
    phone: digits(phone).length >= 5 && digits(words).includes(digits(phone)) ? phone : '',
    email: email.includes('@') && words.toLowerCase().includes(email.toLowerCase()) ? email : '',
    street: fact(raw.street, 200),
    city: fact(raw.city, 120),
    pages,
  };
}

/** The parts whose words are the owner's to give, that stand with example words until then. */
const FILLS = { prices: 'prices-three', hours: 'hours-map', team: 'team-three', testimonials: 'testimonials-three' } as const satisfies Partial<Record<DraftPart, string>>;
const fills = (s: DraftSection): boolean => Object.hasOwn(FILLS, s.part) && !s.items.length;

/** What the owner has to do before a draft is a site: parts left with example words or without pictures, and sentences whose numbers they did not say. */
export function draftNotes(draft: SiteDraft, words: string): { fill: { page: string; part: DraftPart }[]; check: { page: string; text: string }[] } {
  const said = new Set(numbersIn(words));
  const fill = draft.pages.flatMap((page) => page.sections.filter((s) => fills(s) || s.part === 'gallery').map((s) => ({ page: page.title, part: s.part })));
  const check = draft.pages.flatMap((page) =>
    [page.description, ...page.sections.flatMap((s) => [s.title, s.text, ...s.items.flatMap((i) => [i.title, i.text])])].filter((text) => text && !onlySaid(text, said)).map((text) => ({ page: page.title, text: text.slice(0, 300) })),
  );
  return { fill, check: check.slice(0, DRAFT_LIMITS.checks) };
}

export const draftPath = (slug: string): string => (slug ? `/${slug}/` : '/');

/** A picture a draft chose, as a page holds it. */
export interface DraftPicture {
  src: string;
  alt: string;
}

/** The blocks of one page of a draft; `words` are the ready-made parts' in the site's language. */
export function draftBlocks(draft: SiteDraft, page: DraftPage, words: Partial<Record<string, string>>, pictures: ReadonlyMap<string, DraftPicture>): Block[] {
  const w = (key: keyof typeof PATTERN_WORDS): string => words[key] || PATTERN_WORDS[key];
  const link = (s: DraftSection) => ({ label: s.button, href: draftPath(s.to) });
  const heading = (text: string): RichText => (text ? [{ type: 'heading', level: 2, children: [{ text }] }] : []);
  const text = (s: DraftSection) => ({ type: 'text', content: { body: [...heading(s.title), ...paragraphs(...s.text.split(/\n+/).filter(Boolean))] } });
  const items = (s: DraftSection) => s.items.map(({ title, text: about }) => ({ title, text: about }));
  const table = (s: DraftSection) => ({ type: 'table', content: { title: s.title, table: { header: false, rows: s.items.map((i) => [i.title, i.text]) } } });
  const reach = draft.pages.find((p) => p.sections.some((s) => s.part === 'contact'))?.slug ?? '';
  const blocks = page.sections.flatMap((s): unknown[] => {
    if (fills(s)) return lead(patternBlocks(FILLS[s.part as keyof typeof FILLS], words), draftPath(reach));
    const picture = pictures.get(s.picture);
    switch (s.part) {
      case 'hero':
        return [{ type: 'hero', content: { title: s.title, subtitle: s.text, ...(picture ? { image: picture } : {}), ...(s.button ? { action: link(s) } : {}) } }];
      case 'about':
        return picture ? [{ type: 'group', content: { columns: '1-1' }, children: [{ type: 'image', content: { image: picture } }, text(s)] }] : [text(s)];
      case 'text':
        return [text(s)];
      case 'services':
        return [{ type: 'services', content: { title: s.title, intro: s.text, items: items(s) } }];
      case 'features':
      case 'steps':
        return [{ type: 'features', content: { title: s.title, intro: s.text, look: '3', items: s.items.map((i) => ({ icon: i.icon || 'circle-check', title: i.title, text: i.text })) } }];
      case 'prices':
      case 'hours':
        return [table(s), ...(s.text ? [{ type: 'text', content: { body: paragraphs(...s.text.split(/\n+/).filter(Boolean)) } }] : [])];
      case 'team':
        return [{ type: 'services', content: { title: s.title, intro: s.text, items: items(s) } }];
      case 'questions':
        return [{ type: 'faq', content: { title: s.title, intro: s.text, items: s.items.map((i) => ({ question: i.title, answer: i.text })) } }];
      case 'gallery':
        return [{ type: 'gallery', content: { title: s.title, intro: s.text, images: [] } }];
      case 'action':
        return [{ type: 'group', content: {}, children: [text(s), ...(s.button ? [{ type: 'buttons', content: { items: [{ action: link(s) }] } }] : [])] }];
      case 'contact':
        return [
          {
            type: 'group',
            content: { columns: '1-1' },
            children: [
              { type: 'contact', content: { title: s.title || w('contactTitle'), text: s.text, email: draft.email, phone: draft.phone, address: [draft.street, draft.city].filter(Boolean).join('\n') } },
              { type: 'form', content: { form: 'contact', title: w('formTitle') } },
            ],
          },
        ];
      default:
        return [];
    }
  });
  return normalizeBlocks(blocks).blocks;
}

/** The buttons of a ready-made part, which lead nowhere yet, lead to where the business is written to. */
function lead(blocks: Block[], href: string): Block[] {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!isObject(v)) return v;
    const next = Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, walk(inner)]));
    return typeof next.label === 'string' && next.href === '' ? { ...next, href } : next;
  };
  return walk(blocks) as Block[];
}
