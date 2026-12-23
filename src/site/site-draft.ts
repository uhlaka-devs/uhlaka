/**
 * A site drafted from a description (ADR 0157): asked of the extension that
 * answers `site.draft`, kept until the owner takes it or throws it away, and
 * copied into the site as a ready-made one is, every page a draft.
 *
 * The draft is kept with the site rather than in this process: writing it
 * takes a minute or two, and the owner may close the page and come back.
 */
import {
  applyPalette,
  cleanSiteDraft,
  DRAFT_LIMITS,
  DRAFT_PALETTES,
  DRAFT_PARTS,
  type DraftChoices,
  type DraftPicture,
  draftBlocks,
  draftNotes,
  draftPath,
  isObject,
  PALETTES,
  type Page,
  readyWordsFor,
  type Site,
  SITE_ICON_NAMES,
  type SiteDraft,
  type SiteStyle,
  str,
} from '../core/index.ts';
import { type ApplyHow, type ApplyReport, copySite, shippedReadySites } from './ready-sites.ts';
import { sampleWords } from './start.ts';
import type { Store } from './store.ts';
import { CONTENT_FORMAT, type ContentFile, type ContentMedia } from './transfer.ts';
import { VERSION } from './version.ts';

/** Asks the extension; `extensionHost().drafter`. */
export interface Drafter {
  who: () => Promise<string | null>;
  draft: (input: Record<string, unknown>) => Promise<unknown>;
}

export interface KeptDraft {
  status: 'running' | 'done' | 'failed';
  /** When it was asked for: a later one, or throwing it away, is told from this one by it. */
  at: string;
  description: string;
  /** What the owner asked to be different since, in order: their words as much as the description. */
  changes: string[];
  /** The draft, or the one before the change asked for. */
  draft: SiteDraft | null;
  error: string;
}

/** Longer than an extension may take (300 seconds): a draft still running then was lost with the process that wrote it. */
const LOST_MS = 6 * 60_000;

/** What the styles the program carries look like, for one who cannot see them. */
export const STYLE_SAYS: Record<string, string> = {
  Blueprint: 'friendly and modern: rounded corners, coloured cards, a bold headline; for services, shops, clinics',
  Studio: 'elegant: old-style headings, thin lines, much space, dark on a dark device; for restaurants, photographers, crafts',
  Plain: 'quiet and simple: plain letters, few ornaments; for offices, consultants, associations',
  Linen: 'soft and warm: slender old-style letters, wide space, linen colours; for weddings, hotels, spas, interiors',
  Gazette: 'like a printed newspaper: book letters, square corners, thin rules; for magazines, writers, publishers, history',
  Meadow: 'fresh and gentle: very round shapes, soft pastel cards; for children, schools, farms, wellbeing, charities',
  Signal: 'dark and technical: a typewriter-like headline, a bright accent; for software, workshops, games, music',
  Poster: 'loud and playful: huge headlines, thick black lines, square corners; for events, studios, street food, sport',
};

/** The pictures the program's ready-made sites carry (free of rights, ADR 0123 d4), by a name a model can choose. */
function pictureShelf(language: string): Map<string, { shows: string; picture: DraftPicture; media: ContentMedia }> {
  return new Map(
    shippedReadySites().flatMap(({ head, file }) => {
      const words = readyWordsFor(head, language);
      return file.media.flatMap((media) => (media.alt ? [[media.label, { shows: media.alt, picture: { src: `/media/${media.name}`, alt: words[media.alt] ?? media.alt }, media }] as const] : []));
    }),
  );
}

const choicesOf = (styles: readonly SiteStyle[], language: string): DraftChoices => ({
  styles: styles.map((s) => ({ id: s.name, says: STYLE_SAYS[s.name] ?? s.name })),
  pictures: [...pictureShelf(language)].map(([id, p]) => ({ id, shows: p.shows })),
});

const ownWords = (kept: Pick<KeptDraft, 'description' | 'changes'>): string => [kept.description, ...kept.changes].join('\n');

/** What is kept, or null; one that has been running for too long has failed. */
export async function keptDraft(store: Store, now = Date.now()): Promise<KeptDraft | null> {
  const raw = await store.siteDraft();
  if (!isObject(raw)) return null;
  const kept = raw as unknown as KeptDraft;
  return kept.status === 'running' && now - Date.parse(kept.at) > LOST_MS ? { ...kept, status: 'failed', error: 'The writing was interrupted. Try again.' } : kept;
}

/** Asks for a draft, or for the kept one changed. Resolves once it is asked for; `written` when it is there. */
export async function askDraft(store: Store, drafter: Drafter, styles: readonly SiteStyle[], input: { description: unknown; change: unknown }): Promise<{ kept: KeptDraft; written: Promise<void> }> {
  const before = await keptDraft(store);
  if (before?.status === 'running') throw new Error('a site is already being written');
  const change = str(input.change, DRAFT_LIMITS.change).trim();
  const changing = change !== '' && before?.draft != null;
  const description = changing ? before.description : str(input.description, DRAFT_LIMITS.description).trim();
  if (description.length < 20) throw new Error('say a little more: what you do, for whom, and where');
  const site = await store.site();
  const kept: KeptDraft = { status: 'running', at: new Date().toISOString(), description, changes: changing ? [...before.changes, change].slice(-10) : [], draft: changing ? before.draft : null, error: '' };
  await store.setSiteDraft(kept);
  const choices = choicesOf(styles, site.language);
  const written = (async () => {
    let next: KeptDraft;
    try {
      const answer = await drafter.draft({
        description,
        name: site.name,
        language: site.language,
        ...(changing ? { before: kept.draft, changes: kept.changes } : {}),
        parts: Object.entries(DRAFT_PARTS).map(([id, part]) => ({ id, ...part })),
        styles: choices.styles,
        palettes: DRAFT_PALETTES,
        pictures: choices.pictures,
        icons: SITE_ICON_NAMES,
        limits: { pages: DRAFT_LIMITS.pages, sections: DRAFT_LIMITS.sections, items: DRAFT_LIMITS.items },
      });
      const draft = cleanSiteDraft(isObject(answer) ? answer.site : null, ownWords(kept), choices);
      if (!draft) throw new Error('No site came back. Try again, or describe it in other words.');
      next = { ...kept, status: 'done', draft };
    } catch (error) {
      next = { ...kept, status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 500) };
    }
    // Thrown away, or asked for again, while it was being written: this one is nobody's.
    if (((await store.siteDraft()) as KeptDraft | null)?.at === kept.at) await store.setSiteDraft(next);
  })();
  return { kept, written };
}

/** The style a draft asks for, over the site's own when it names none. */
export function draftStyle(draft: SiteDraft, styles: readonly SiteStyle[], own: SiteStyle): SiteStyle {
  const style = styles.find((s) => s.name === draft.style) ?? own;
  const palette = PALETTES.find((p) => p.id === draft.palette);
  return palette ? applyPalette(style, palette) : style;
}

/** A draft as the content file it becomes: its pages, its style, the header's button, the footer and the business's details. */
export function draftFile(draft: SiteDraft, site: Site, styles: readonly SiteStyle[], own: SiteStyle): ContentFile {
  const shelf = pictureShelf(site.language);
  const words = sampleWords(site.language);
  const pictures = new Map([...shelf].map(([id, p]) => [id, p.picture]));
  const pages = draft.pages.map((page) => ({ slug: page.slug, draft: { title: page.title, description: page.description, inMenu: page.menu, blocks: draftBlocks(draft, page, words, pictures) }, published: null }));
  const used = new Set(draft.pages.flatMap((p) => p.sections.map((s) => s.picture)));
  const business = { ...site.business, ...(draft.phone ? { phone: draft.phone } : {}), ...(draft.email ? { email: draft.email } : {}), ...(draft.street ? { street: draft.street } : {}), ...(draft.city ? { city: draft.city } : {}) };
  return {
    format: CONTENT_FORMAT,
    program: `uhlaka ${VERSION}`,
    madeAt: new Date().toISOString(),
    parts: ['pages', 'design'],
    from: { name: site.name, url: '', language: site.language, languages: [] },
    settings: { ...site, ...(draft.button ? { action: { label: draft.button, href: draftPath(draft.to) } } : {}), ...(draft.footer ? { footer: draft.footer } : {}), ...(Object.keys(business).length ? { business } : {}) },
    style: { draft: draftStyle(draft, styles, own), published: null },
    pages,
    types: [],
    people: [],
    comments: [],
    media: [...shelf].filter(([id]) => used.has(id)).map(([id, p]) => ({ ...p.media, alt: pictures.get(id)?.alt ?? '' })),
  };
}

/** What the admin shows of the kept draft: its pages and what is left for the owner to do. */
export function shownDraft(kept: KeptDraft | null) {
  if (!kept) return null;
  const { draft, ...rest } = kept;
  return { ...rest, site: draft ? { style: draft.style, palette: draft.palette, pages: draft.pages.map((p) => ({ slug: p.slug, title: p.title, parts: p.sections.map((s) => s.part) })), ...draftNotes(draft, ownWords(kept)) } : null };
}

/** One page of the kept draft, with what it is drawn in, for a look before it is taken; null when there is none. */
export function draftPage(draft: SiteDraft, slug: string, file: ContentFile): { page: Page; pictures: Map<string, string> } | null {
  const doc = file.pages?.find((p) => p.slug === slug);
  if (!doc) return null;
  // Its pictures are not in the library yet: each is carried in the page.
  const pictures = new Map(file.media.map((m) => [`/media/${m.name}`, `data:image/${m.name.split('.').pop() === 'png' ? 'png' : m.name.endsWith('webp') ? 'webp' : 'jpeg'};base64,${m.data}`]));
  return { page: { slug, ...(doc.draft as Omit<Page, 'slug'>) }, pictures };
}

/** Takes the kept draft into the site, as a ready-made one is (ADR 0123 d3), and keeps it no longer. */
export async function takeDraft(store: Store, styles: readonly SiteStyle[], how: ApplyHow, backup: () => Promise<string | null>): Promise<ApplyReport> {
  const kept = await keptDraft(store);
  if (!kept?.draft || kept.status === 'running') throw new Error('there is no written site to take');
  const own = await store.siteStyle();
  if (!own) throw new Error('this site has no style yet');
  const report = await copySite(store, draftFile(kept.draft, await store.site(), styles, own), how, { backup });
  // Only its style: the pages may still be wanted.
  if (how !== 'style') await store.setSiteDraft(null);
  return report;
}
