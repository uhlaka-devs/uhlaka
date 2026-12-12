/**
 * Ready-made parts of a page (ADR 0107 d1): blocks that already work together,
 * inserted as a copy that nothing follows afterwards. And the ready-made pages
 * a new page may start from, each a few of those parts in order.
 *
 * They hold words and structure only: no colour, typeface, size or variant of
 * their own, so they look right under every style. Their words are examples
 * a person replaces, given in the admin's language (`PATTERN_WORDS` is the
 * English; a language pack gives the others under `admin.patterns.words`).
 * Pictures are left empty: the editor asks for one, the site leaves it out.
 */
import { BLOCKS, type Block, type BlockDef, type BlockType, normalizeBlocks } from './blocks.ts';
import { paragraphs, type RichText, richTextPlain } from './richtext.ts';

/** The example words of the ready-made parts, in English. */
export const PATTERN_WORDS = {
  heroEyebrow: 'Welcome',
  heroTitle: 'Say in one sentence what you do',
  heroText: 'One or two sentences that say for whom, and why they should choose you.',
  mainButton: 'Get in touch',
  otherButton: 'See our work',
  aboutTitle: 'About us',
  aboutText: 'Who you are and how you started, in a few sentences.',
  aboutMore: 'What makes your work different, and what a client can count on.',
  servicesTitle: 'What we do',
  servicesIntro: 'A sentence about what you offer.',
  service1: 'First service',
  service2: 'Second service',
  service3: 'Third service',
  service4: 'Fourth service',
  serviceText: 'What it is and who it is for, in a sentence.',
  pricesTitle: 'Prices',
  pricesIntro: 'Choose the plan that fits you.',
  plan1: 'Basic',
  plan2: 'Standard',
  plan3: 'Complete',
  price1: '€50',
  price2: '€100',
  price3: '€200',
  period: 'per month',
  planText: 'For whom this plan is.',
  features1: 'What is included\nAnother thing',
  features2: 'Everything in Basic\nOne more thing',
  features3: 'Everything in Standard\nThe most support',
  planButton: 'Choose',
  teamTitle: 'Our team',
  teamIntro: 'The people you will work with.',
  person1: 'A name',
  person2: 'Another name',
  person3: 'A third name',
  role: 'What they do',
  quotesTitle: 'What clients say',
  quote1: 'What a client said about working with you, in their words.',
  quote2: 'Another client, another sentence.',
  quote3: 'A third one, short and true.',
  client1: 'A client',
  client2: 'Another client',
  client3: 'A third client',
  clientRole: 'Their company',
  questionsTitle: 'Questions people ask',
  question1: 'A question people ask often?',
  question2: 'Another question?',
  question3: 'How long does it take?',
  question4: 'How do we start?',
  answer: 'The answer, in a few sentences.',
  workTitle: 'Our work',
  workIntro: 'A few things we made.',
  actionTitle: 'Ready to start?',
  actionText: 'One sentence that says what happens when someone gets in touch.',
  contactTitle: 'Get in touch',
  contactText: 'Write to us, call, or come by. We answer within a day.',
  formTitle: 'Write to us',
  // An accessibility statement (ADR 0132 d5): what the program does, in words an owner may publish as they are.
  a11yTitle: 'Accessibility',
  a11yIntro: 'We want everyone to be able to use this site, whatever they read it with: a screen, a screen reader, a keyboard alone, a phone or a magnifier.',
  a11yDoesTitle: 'What this site does',
  a11yDoes1: 'Every page can be used with a keyboard alone, and the first key press offers to skip straight to the content.',
  a11yDoes2: 'Pictures say what they show, for those who cannot see them.',
  a11yDoes3: 'Text stands out from its background, in light and in dark colours.',
  a11yDoes4: 'Pages fit any screen, from a phone to a wide one, and still work when the text is made larger.',
  a11yDoes5: 'Nothing moves for visitors who asked their device for less motion.',
  a11yDoes6: 'Forms say what each field is for, and what went wrong when something did.',
  a11yStandard: 'This site aims to meet the Web Content Accessibility Guidelines (WCAG) 2.1 at level AA, the standard the European Accessibility Act points to through EN 301 549.',
  a11yKnownTitle: 'What is not accessible yet',
  a11yKnown: 'We know of no part of this site that is hard to use. If you find one, tell us below: we will answer and fix it.',
  // The parts added with the ready-made sites (ADR 0123 p4).
  heroOverTitle: 'A headline over your best picture',
  heroOverText: 'Choose a wide picture: these words sit on it.',
  numbersTitle: 'In numbers',
  number1: 'Years in business',
  number2: 'Clients served',
  number3: 'Would recommend us',
  stepsTitle: 'How it works',
  stepsIntro: 'Three steps from the first message to the work done.',
  step1: 'Tell us what you need',
  step2: 'We send you a plan',
  step3: 'We do the work',
  stepText: 'What happens at this step, in a sentence.',
  logosTitle: 'Who we work with',
  logosIntro: 'A few of the clients who trusted us: put their logos here.',
  postsTitle: 'Latest news',
  postsMore: 'See all the news',
  productsTitle: 'New in the shop',
  productsMore: 'See every product',
  menuTitle: 'Our menu',
  course1: 'Starters',
  course2: 'Mains',
  course3: 'Desserts',
  dish1: 'A dish · €8',
  dish2: 'Another dish · €14',
  dishText: 'What is in it, in a few words.',
  hoursTitle: 'When we are open',
  hoursDay: 'Days',
  hoursTime: 'Opening times',
  weekdays: 'Monday – Friday',
  weekdaysTime: '8:00 – 20:00',
  saturday: 'Saturdays',
  saturdayTime: '9:00 – 13:00',
  sunday: 'Sundays',
  closed: 'Closed all day',
  mapTitle: 'Find us on the map',
  eventTitle: 'Our next event',
  eventText: 'What it is, when and where, in a sentence or two.',
  eventCountdown: 'It starts in',
  eventEnded: 'It has started: come and join us.',
  eventButton: 'Save your place',
  newsletterTitle: 'Hear from us first',
  newsletterText: 'A short letter when there is something new, no more than once a month.',
  newsletterButton: 'Sign me up',
  bookingTitle: 'Book an appointment',
  bookingText: 'Choose a day and a time that suit you, online in a minute.',
  bookingButton: 'Book now',
  videoTitle: 'See how we work',
  videoText: 'A sentence or two about what the video shows, and why it is worth a minute.',
  // The titles of the sample pages a new site may start with.
  homePage: 'Home',
  aboutPage: 'About',
  servicesPage: 'Services',
  contactPage: 'Contact',
  accessibilityPage: 'Accessibility',
};

export type PatternWords = Record<keyof typeof PATTERN_WORDS, string>;

/** Where a ready-made part is listed, in the order a page is built. */
export const PATTERN_GROUPS = ['top', 'about', 'services', 'prices', 'team', 'testimonials', 'questions', 'work', 'action', 'contact'] as const;
export type PatternGroup = (typeof PATTERN_GROUPS)[number];

/** A block as a ready-made part writes it: no id yet, never a style or a variant. */
interface Seed {
  type: BlockType;
  content?: Record<string, unknown>;
  children?: Seed[];
}

export interface Pattern {
  id: string;
  group: PatternGroup;
  blocks: (w: PatternWords) => Seed[];
}

const heading = (text: string, level: 2 | 3 = 2): RichText[number] => ({ type: 'heading', level, children: [{ text }] });
const text = (...nodes: RichText): Seed => ({ type: 'text', content: { body: nodes } });
const link = (label: string) => ({ label, href: '' });
const group = (columns: string, children: Seed[]): Seed => ({ type: 'group', content: columns ? { columns } : {}, children });

/** The program's ready-made parts, in the order they are listed. */
export const PATTERNS: readonly Pattern[] = [
  {
    id: 'hero',
    group: 'top',
    blocks: (w) => [{ type: 'hero', content: { eyebrow: w.heroEyebrow, title: w.heroTitle, subtitle: w.heroText, action: link(w.mainButton), secondaryAction: link(w.otherButton) } }],
  },
  {
    id: 'about-picture',
    group: 'about',
    blocks: (w) => [group('1-1', [{ type: 'image' }, text(heading(w.aboutTitle), ...paragraphs(w.aboutText, w.aboutMore))])],
  },
  {
    id: 'about-text',
    group: 'about',
    blocks: (w) => [text(heading(w.aboutTitle), ...paragraphs(w.aboutText, w.aboutMore))],
  },
  {
    id: 'services-three',
    group: 'services',
    blocks: (w) => [
      {
        type: 'services',
        content: {
          title: w.servicesTitle,
          intro: w.servicesIntro,
          items: [w.service1, w.service2, w.service3].map((title) => ({ title, text: w.serviceText })),
        },
      },
    ],
  },
  {
    id: 'services-four',
    group: 'services',
    blocks: (w) => [
      {
        type: 'services',
        content: { title: w.servicesTitle, items: [w.service1, w.service2, w.service3, w.service4].map((title) => ({ title, text: w.serviceText })) },
      },
    ],
  },
  {
    id: 'prices-three',
    group: 'prices',
    blocks: (w) => [
      {
        type: 'pricing',
        content: {
          title: w.pricesTitle,
          intro: w.pricesIntro,
          plans: [
            { name: w.plan1, price: w.price1, period: w.period, text: w.planText, features: w.features1, action: link(w.planButton) },
            { name: w.plan2, price: w.price2, period: w.period, text: w.planText, features: w.features2, action: link(w.planButton) },
            { name: w.plan3, price: w.price3, period: w.period, text: w.planText, features: w.features3, action: link(w.planButton) },
          ],
        },
      },
    ],
  },
  {
    id: 'team-three',
    group: 'team',
    blocks: (w) => [
      text(heading(w.teamTitle), ...paragraphs(w.teamIntro)),
      group(
        '1-1-1',
        [w.person1, w.person2, w.person3].map((name) => group('', [{ type: 'image' }, text(heading(name, 3), ...paragraphs(w.role))])),
      ),
    ],
  },
  {
    id: 'testimonials-three',
    group: 'testimonials',
    blocks: (w) => [
      {
        type: 'testimonials',
        content: {
          title: w.quotesTitle,
          items: [
            { quote: w.quote1, name: w.client1, role: w.clientRole },
            { quote: w.quote2, name: w.client2, role: w.clientRole },
            { quote: w.quote3, name: w.client3, role: w.clientRole },
          ],
        },
      },
    ],
  },
  {
    id: 'questions',
    group: 'questions',
    blocks: (w) => [{ type: 'faq', content: { title: w.questionsTitle, items: [w.question1, w.question2, w.question3, w.question4].map((question) => ({ question, answer: w.answer })) } }],
  },
  {
    id: 'work-gallery',
    group: 'work',
    blocks: (w) => [{ type: 'gallery', content: { title: w.workTitle, intro: w.workIntro, images: [] } }],
  },
  {
    id: 'action-band',
    group: 'action',
    blocks: (w) => [group('', [text(heading(w.actionTitle), ...paragraphs(w.actionText)), { type: 'buttons', content: { items: [{ action: link(w.mainButton) }] } }])],
  },
  {
    id: 'action-columns',
    group: 'action',
    blocks: (w) => [group('2-1', [text(heading(w.actionTitle), ...paragraphs(w.actionText)), { type: 'buttons', content: { items: [{ action: link(w.mainButton) }, { action: link(w.otherButton) }] } }])],
  },
  {
    id: 'contact-form',
    group: 'contact',
    blocks: (w) => [group('1-1', [{ type: 'contact', content: { title: w.contactTitle, text: w.contactText } }, { type: 'form', content: { form: 'contact', title: w.formTitle } }])],
  },
  // Added with the ready-made sites (ADR 0123 p4); they need no extension, so any page can use them.
  {
    id: 'hero-over',
    group: 'top',
    blocks: (w) => [{ type: 'hero', content: { title: w.heroOverTitle, subtitle: w.heroOverText, image: { src: '', alt: '' }, action: link(w.mainButton) } }],
  },
  {
    id: 'numbers',
    group: 'about',
    blocks: (w) => [{ type: 'numbers', content: { title: w.numbersTitle, items: [{ number: 12, label: w.number1 }, { number: 350, after: '+', label: w.number2 }, { number: 98, after: '%', label: w.number3 }] } }],
  },
  {
    id: 'steps',
    group: 'services',
    blocks: (w) => [{ type: 'features', content: { title: w.stepsTitle, intro: w.stepsIntro, look: '3', items: [{ icon: 'message-circle', title: w.step1, text: w.stepText }, { icon: 'calendar', title: w.step2, text: w.stepText }, { icon: 'circle-check', title: w.step3, text: w.stepText }] } }],
  },
  {
    id: 'logos',
    group: 'testimonials',
    blocks: (w) => [{ type: 'gallery', content: { title: w.logosTitle, intro: w.logosIntro, images: [] } }],
  },
  {
    id: 'latest-posts',
    group: 'work',
    blocks: (w) => [{ type: 'entries', content: { title: w.postsTitle, source: 'posts', count: 3, more: w.postsMore, related: false } }],
  },
  {
    id: 'featured-products',
    group: 'work',
    blocks: (w) => [{ type: 'entries', content: { title: w.productsTitle, source: 'products', count: 4, more: w.productsMore, related: false } }],
  },
  {
    id: 'menu-courses',
    group: 'prices',
    blocks: (w) => [
      text(heading(w.menuTitle)),
      {
        type: 'tabs',
        content: { look: 'tabs', open: true, items: [{ title: w.course1 }, { title: w.course2 }, { title: w.course3 }] },
        children: [w.course1, w.course2, w.course3].map(() => group('', [text(heading(w.dish1, 3), ...paragraphs(w.dishText), heading(w.dish2, 3), ...paragraphs(w.dishText))])),
      },
    ],
  },
  {
    id: 'hours-map',
    group: 'contact',
    blocks: (w) => [
      group('1-1', [
        { type: 'table', content: { title: w.hoursTitle, table: { header: true, rows: [[w.hoursDay, w.hoursTime], [w.weekdays, w.weekdaysTime], [w.saturday, w.saturdayTime], [w.sunday, w.closed]] } } },
        { type: 'embed', content: { title: w.mapTitle } },
      ]),
    ],
  },
  {
    id: 'event-countdown',
    group: 'action',
    blocks: (w) => [group('', [text(heading(w.eventTitle), ...paragraphs(w.eventText)), { type: 'countdown', content: { title: w.eventCountdown, end: 'text', ended: w.eventEnded } }, { type: 'buttons', content: { items: [{ action: link(w.eventButton) }] } }])],
  },
  {
    id: 'newsletter-band',
    group: 'action',
    blocks: (w) => [group('2-1', [text(heading(w.newsletterTitle), ...paragraphs(w.newsletterText)), { type: 'buttons', content: { items: [{ action: link(w.newsletterButton) }] } }])],
  },
  {
    id: 'booking-band',
    group: 'action',
    blocks: (w) => [group('', [text(heading(w.bookingTitle), ...paragraphs(w.bookingText)), { type: 'buttons', content: { items: [{ action: link(w.bookingButton) }] } }])],
  },
  {
    id: 'video-text',
    group: 'about',
    blocks: (w) => [group('1-1', [{ type: 'video', content: {} }, text(heading(w.videoTitle), ...paragraphs(w.videoText))])],
  },
  {
    id: 'accessibility',
    group: 'about',
    blocks: (w) => [
      text(
        heading(w.a11yTitle),
        ...paragraphs(w.a11yIntro),
        heading(w.a11yDoesTitle, 3),
        { type: 'list', ordered: false, items: [w.a11yDoes1, w.a11yDoes2, w.a11yDoes3, w.a11yDoes4, w.a11yDoes5, w.a11yDoes6].map((line) => [{ text: line }]) },
        ...paragraphs(w.a11yStandard),
        heading(w.a11yKnownTitle, 3),
        ...paragraphs(w.a11yKnown),
      ),
    ],
  },
];

/** A ready-made page: the parts it is made of, and the layout it asks for, if not the page's own choice. */
export interface PageStart {
  id: string;
  patterns: string[];
  layout?: string;
}

/** What a new page may start from (ADR 0107 d1); the first, an empty page, is the default. */
export const PAGE_STARTS: readonly PageStart[] = [
  { id: 'empty', patterns: [] },
  { id: 'home', patterns: ['hero', 'services-three', 'about-picture', 'testimonials-three', 'action-band'] },
  { id: 'about', patterns: ['about-picture', 'team-three', 'action-band'] },
  { id: 'services', patterns: ['services-three', 'prices-three', 'questions', 'action-band'] },
  { id: 'contact', patterns: ['contact-form', 'questions'] },
  { id: 'landing', patterns: ['hero', 'services-three', 'testimonials-three', 'prices-three', 'questions', 'action-band'], layout: 'landing' },
  // An accessibility statement (ADR 0132 d5): what the program does, then where to write.
  { id: 'accessibility', patterns: ['accessibility', 'contact-form'] },
];

/** The words given, over the English: a pack that leaves one out says it in English. */
const wordsOf = (given: Partial<Record<string, string>> = {}): PatternWords =>
  Object.fromEntries(Object.entries(PATTERN_WORDS).map(([key, english]) => [key, typeof given[key] === 'string' && given[key] ? given[key] : english])) as PatternWords;

/** A ready-made part's blocks, new and cleaned, in the words given; empty for a part there is not. */
export function patternBlocks(id: string, words?: Partial<Record<string, string>>): Block[] {
  const pattern = PATTERNS.find((p) => p.id === id);
  if (!pattern) return [];
  return normalizeBlocks(pattern.blocks(wordsOf(words))).blocks;
}

/** A ready-made page's blocks, part after part, in the words given. */
export function pageStartBlocks(id: string, words?: Partial<Record<string, string>>): Block[] {
  const start = PAGE_STARTS.find((s) => s.id === id);
  return (start?.patterns ?? []).flatMap((p) => patternBlocks(p, words));
}

/**
 * Example words that a real page may well keep as they are (a "Prices" title,
 * a "Get in touch" button): left out of the check before publishing.
 */
const KEEPABLE = new Set(['a11yTitle', 'a11yIntro', 'a11yDoesTitle', 'a11yDoes1', 'a11yDoes2', 'a11yDoes3', 'a11yDoes4', 'a11yDoes5', 'a11yDoes6', 'a11yStandard', 'a11yKnownTitle', 'a11yKnown', 'accessibilityPage', 'heroEyebrow', 'plan1', 'plan2', 'plan3', 'planButton', 'price1', 'price2', 'price3', 'period', 'pricesTitle', 'aboutTitle', 'teamTitle', 'workTitle', 'actionTitle', 'contactTitle', 'formTitle', 'mainButton', 'otherButton', 'questionsTitle', 'quotesTitle', 'servicesTitle', 'homePage', 'aboutPage', 'servicesPage', 'contactPage']);

/** The example words, in the words given (English for what they leave out), that a page should not be published with. */
export const placeholderWords = (words: Partial<Record<string, string>> = {}): string[] =>
  Object.entries(wordsOf(words))
    .filter(([key, value]) => !KEEPABLE.has(key) && !blockDefaults().has(value.trim()))
    .map(([, value]) => value);

/** The words a block says when it is added on its own: a page may be published with them, as before (ADR 0107 d1 stops only the ready-made parts' own). */
let defaults: Set<string> | null = null;
function blockDefaults(): Set<string> {
  if (defaults) return defaults;
  const found = new Set<string>();
  const look = (value: unknown): void => {
    if (typeof value === 'string') found.add(value.trim());
    else if (Array.isArray(value)) value.forEach(look);
    else if (value && typeof value === 'object') Object.values(value).forEach(look);
  };
  for (const def of Object.values(BLOCKS) as BlockDef[]) {
    look(def.create());
    look(def.children?.());
  }
  defaults = found;
  return found;
}

/**
 * The example words of the ready-made parts still on a page as they were
 * inserted (David, 2026-12-04: the check before publishing stops them, so a
 * beginner does not publish "Say in one sentence what you do"). A field
 * counts when its whole text is one of the examples, in any language given.
 */
export function exampleWordsIn(blocks: readonly Block[], examples: Iterable<string>): string[] {
  const known = new Set([...examples].map((e) => e.trim()).filter((e) => e.length > 3));
  const found = new Set<string>();
  const look = (value: unknown): void => {
    if (typeof value === 'string') {
      if (known.has(value.trim())) found.add(value.trim());
    } else if (Array.isArray(value)) {
      // Rich text: each paragraph or heading on its own.
      if (value.every((node) => node && typeof node === 'object' && 'type' in node && 'children' in node)) {
        for (const node of value as RichText) look(richTextPlain([node]));
      } else value.forEach(look);
    } else if (value && typeof value === 'object') Object.values(value).forEach(look);
  };
  const walk = (list: readonly Block[]): void => {
    for (const block of list) {
      look(block.content);
      if (block.children) walk(block.children);
    }
  };
  walk(blocks);
  return [...found];
}

/** The sample pages a new site may start with (ADR 0107, added 2026-12-04): a ready-made page each, its title and its address. */
export const SAMPLE_PAGES = [
  { slug: '', start: 'home', title: 'homePage' },
  { slug: 'about', start: 'about', title: 'aboutPage' },
  { slug: 'services', start: 'services', title: 'servicesPage' },
  { slug: 'contact', start: 'contact', title: 'contactPage' },
] as const;

/** A sample page as it is saved: what a page's draft takes. */
export interface SamplePage {
  slug: string;
  title: string;
  inMenu: boolean;
  blocks: Block[];
}

/**
 * The sample pages, in the words given: the ready-made pages, with their
 * buttons leading to the other sample pages (the main one to Contact, the
 * other to About) instead of nowhere. Their words are the same examples, so
 * the check before publishing stops any left as they are.
 */
export function samplePages(words?: Partial<Record<string, string>>): SamplePage[] {
  const w = wordsOf(words);
  const where = new Map([
    [w.mainButton, '/contact/'],
    [w.planButton, '/contact/'],
    [w.otherButton, '/about/'],
  ]);
  const lead = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(lead);
    else if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (typeof record.label === 'string' && record.href === '' && where.has(record.label)) record.href = where.get(record.label);
      Object.values(record).forEach(lead);
    }
  };
  return SAMPLE_PAGES.map((sample) => {
    const blocks = pageStartBlocks(sample.start, words);
    lead(blocks);
    return { slug: sample.slug, title: w[sample.title], inMenu: true, blocks };
  });
}

/** A page's blocks without their ids, to tell whether they are still a sample page as it was made. */
export const withoutIds = (blocks: readonly Block[]): unknown =>
  blocks.map(({ id: _id, children, ...rest }) => ({ ...rest, ...(children ? { children: withoutIds(children) } : {}) }));
