/** What each block type's `content` holds once cleaned: the shapes `BLOCKS` declares. */
import type { FileValue, ImageValue, LinkValue, MomentValue, TableValue, WaitingValue } from './blocks.ts';
import type { RichText } from './richtext.ts';
import type { DocumentSort, ListedDocument } from './documents.ts';

export interface HeroContent {
  eyebrow: string;
  title: string;
  subtitle: string;
  image: ImageValue | null;
  action: LinkValue | null;
  secondaryAction: LinkValue | null;
}
export interface TextContent {
  body: RichText;
}
export interface ImageContent {
  image: ImageValue | null;
  caption: string;
}
export interface ServicesContent {
  title: string;
  intro: string;
  items: { title: string; text: string }[];
}
/** A block that lists entries of a content type: the latest posts, a few projects. What it lists is looked up when the page is drawn. */
/** A part of the entry being shown (ADR 0015): one of `ENTRY_PARTS`, `field:<key>`, or `trait:<part>` (ADR 0089 step 4). */
export interface EntryContent {
  part: string;
}

/** What an archive block holds (ADR 0056 d4): which dated type, and whether by year rather than by month. */
export interface ArchiveContent {
  title: string;
  source: string;
  years: boolean;
}
export interface EntriesContent {
  title: string;
  /** A content type's name. One the site does not have lists nothing. */
  source: string;
  count: number;
  /** The words of the link to the whole list; empty for no link. */
  more: string;
  /** Only the entries linked to the entry the page is drawn for, either way (ADR 0052 d3). */
  related: boolean;
  slide: boolean;
  /** Only the entries where every one of these holds (ADR 0109 d3): a field, how it compares, a value. */
  where: { field: string; op: string; value: string }[];
  /** The field they are ordered by; empty: the type's own order. */
  order: string;
  /** Largest, latest or last in the alphabet first. */
  desc: boolean;
}
export interface FormContent {
  title: string;
  intro: string;
  /** What the visitor agrees to by ticking the box. The box is required. */
  consent: string;
  button: string;
  /** Shown once the message was sent. */
  sent: string;
  failed: string;
}
export interface GalleryContent {
  title: string;
  intro: string;
  images: { image: ImageValue | null; caption: string }[];
  /** One by one, sliding (ADR 0107 d2). */
  slide: boolean;
}
export interface FaqContent {
  title: string;
  intro: string;
  items: { question: string; answer: string }[];
}
export interface TestimonialsContent {
  title: string;
  items: { quote: string; name: string; role: string; photo: ImageValue | null }[];
  slide: boolean;
}
export interface PricingContent {
  title: string;
  intro: string;
  /** `features` is one feature a line. */
  plans: { name: string; price: string; period: string; text: string; features: string; action: LinkValue | null }[];
}
export interface ContactContent {
  title: string;
  text: string;
  email: string;
  phone: string;
  address: string;
}
export interface ButtonsContent {
  items: { action: LinkValue | null }[];
}
export interface TableContent {
  title: string;
  table: TableValue;
  caption: string;
}
export interface CodeContent {
  title: string;
  /** As written: every line and space kept (ADR 0067). */
  code: string;
  /** What it is written in (`sh`, `ts`), only to name it; '' for none. */
  language: string;
  caption: string;
}
export interface EmbedContent {
  /** The address the author pasted; `embedOf` makes the player's own. */
  url: string;
  /** What the player is, for a reader that cannot see it. */
  title: string;
  caption: string;
}
export interface VideoContent {
  video: FileValue | null;
  title: string;
  poster: ImageValue | null;
  caption: string;
  /** Its captions, a WebVTT file of the library (ADR 0152 d6), in the page's language. */
  captions?: FileValue | null;
  /** More videos after it, a playlist (ADR 0152 d6): files of the library, each with its title. */
  playlist?: { video: FileValue | null; title: string }[];
}
export interface AudioContent {
  audio: FileValue | null;
  title: string;
  caption: string;
  /** More sound after it, a playlist (ADR 0152 d6): files of the library, each with its title. */
  playlist?: { audio: FileValue | null; title: string }[];
}
export interface FilesContent {
  title: string;
  intro: string;
  /** A category of the library shown whole (ADR 0169 d9); '' for the files chosen in `items`. */
  category?: string;
  /** With the categories under it. */
  below?: boolean;
  /** Its order: '' is by title. */
  sort?: '' | DocumentSort;
  items: { file: FileValue | null; text: string }[];
  /** A WP-Filebase list or file the block waits for (ADR 0169 d11); null once filled. */
  waiting?: WaitingValue | null;
  /** The category's documents, filled when the page is drawn (`fillDocuments`); never kept. */
  listed?: ListedDocument[];
}

/** Tabs (ADR 0107 d2): the title of each, its blocks the child at the same place. */
export interface TabsContent {
  look: '' | 'tabs' | 'stack';
  /** The first starts open. */
  open: boolean;
  items: { title: string }[];
}
export interface FeaturesContent {
  title: string;
  intro: string;
  look: '' | '2' | '3' | '4' | 'list';
  items: { icon: string; title: string; text: string; link: LinkValue | null }[];
}
export interface NumbersContent {
  title: string;
  items: { number: number; before: string; after: string; label: string }[];
}
export interface CountdownContent {
  /** The line above it. */
  title: string;
  until: MomentValue | null;
  end: '' | 'hide' | 'text';
  /** Said once it ended, when `end` is `text`. */
  ended: string;
}
export interface DividerContent {
  look: '' | 'line' | 'space';
  size: '' | 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

/** The Community block (ADR 0120 d2): how many conversations it lists, and whether it offers to start one. */
export interface CommunityContent {
  title: string;
  count: number;
  start: boolean;
}
