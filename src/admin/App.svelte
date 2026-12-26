<script lang="ts">
/**
 * The editor. It holds one page as a document, changes it only through the
 * core's tree operations, and asks the server to draw it. The canvas in the
 * middle is the real page; `frame.ts` runs inside it.
 */
import { onMount, untrack } from 'svelte';
import {
  type Block,
  type ContentType,
  contentTypes,
  entryPath,
  pageDescription,
  pagePath,
  MAX_ORDER,
  postDescription,
  listPath,
  type MenuList,
  POSTS_TYPE,
  ENTRY_PARTS,
  type BlockDef,
  BLOCKS,
  type BlockStyle,
  type BlockType,
  countFreeValues,
  countFreeColors,
  otherPalette,
  shownBy,
  createBlock,
  duplicate,
  copyEntry,
  copyPage,
  findById,
  fits,
  freshCopy,
  type KeptPart,
  normalizeBlocks,
  insertAt,
  isBlockType,
  isContainerType,
  moveTo,
  nudge,
  type Page,
  type Post,
  type Site,
  type SiteStyle,
  parentIdOf,
  patternBlocks,
  exampleWordsIn,
  placeholderWords,
  pageStartBlocks,
  PAGE_STARTS,
  patchById,
  removeById,
  resetToSiteStyle,
  slugify,
  slugIn,
  pagesIn,
  languageName,
  prefixOf,
  SECTION_KIND,
  popupHref,
  SITE_PAGE_KIND,
  isSitePage,
  type SitePage,
  languageOf,
  type Layout,
  READY_LAYOUTS,
  STANDARD,
  typeIn,
  type LinkTarget,
  linkChoices,
  altFromName,
  linkSuggestions,
  type Field,
  checkEntryFields,
  type FieldIssue,
  type BroughtReady,
  traitOf,
} from '../core/index.ts';
import { api, enterProposal, type ExtensionInfo, ExamplesLeft, FieldsRefused, SavedByOther, type SaveConflict, signedIn, type Doc, type Kind, type MediaItem, type NotesState, type NoteThread, type PostInfo, type State, type TranslationInfo, type UploadStatus } from './api.ts';
import EditingNow from './EditingNow.svelte';
import NotesPanel from './NotesPanel.svelte';
import NotesScreen from './NotesScreen.svelte';
import PopupPanel from './PopupPanel.svelte';
import PreviewLink from './PreviewLink.svelte';
import Icon from './Icon.svelte';
import { applyScheme, storedScheme } from './SchemeChoice.svelte';
import ContentList from './ContentList.svelte';
import Layouts from './Layouts.svelte';
import { layoutName } from './layouts.ts';
import { BLOCK_GROUPS, BLOCK_WORDS, matches } from './blockGroups.ts';
import ReadyParts from './ReadyParts.svelte';
import { blockNeeds as needsOf, giveStaticSite } from './staticSite.ts';
import Extensions from './Extensions.svelte';
import ExtensionScreen from './ExtensionScreen.svelte';
import { findView, type ViewPlace } from '../view/index.ts';
import ExtensionTools from './ExtensionTools.svelte';
import SiteCheck from './SiteCheck.svelte';
import Sections from './Sections.svelte';
import Schedule from './Schedule.svelte';
import Versions from './Versions.svelte';
import ContentTypes from './ContentTypes.svelte';
import EntryFieldsForm from './EntryFieldsForm.svelte';
import ProductForm from './ProductForm.svelte';
import ImageField from './ImageField.svelte';
import ImportScreen from './ImportScreen.svelte';
import ExportScreen from './ExportScreen.svelte';
import ReadySites from './ReadySites.svelte';
import MediaLibrary from './MediaLibrary.svelte';
import People from './People.svelte';
import Profile from './Profile.svelte';
import Reviews from './Reviews.svelte';
import Messages from './Messages.svelte';
import Orders from './Orders.svelte';
import Coupons from './Coupons.svelte';
import GiftCards from './GiftCards.svelte';
import ShopReviews from './ShopReviews.svelte';
import Backups from './Backups.svelte';
import Security from './Security.svelte';
import StaticHost from './StaticHost.svelte';
import UploadBar from './UploadBar.svelte';
import type { UploadRecord } from '../site/upload.ts';
import Stats from './Stats.svelte';
import Forms from './Forms.svelte';
import Comments from './Comments.svelte';
import PageLock from './PageLock.svelte';
import Trash from './Trash.svelte';
import Proposals from './Proposals.svelte';
import TemplateWords from './TemplateWords.svelte';
import Audience from './Audience.svelte';
import Fields from './Fields.svelte';
import { adminLanguage, say, t } from './messages.ts';
import { uploadFile } from './sizes.ts';
import { setPath } from './paths.ts';
import SeoPanel from './SeoPanel.svelte';
import SeoTable from './SeoTable.svelte';
import ClosedSite from './ClosedSite.svelte';
import SitePanel from './SitePanel.svelte';
import StylePanel from './StylePanel.svelte';
import WhoPanel from './WhoPanel.svelte';
import FromPanel from './FromPanel.svelte';
import PageTree from './PageTree.svelte';
import BlockTools from './BlockTools.svelte';
import GroupPanel from './GroupPanel.svelte';
import TabsPanel from './TabsPanel.svelte';
import DesignPanel from './DesignPanel.svelte';
// Light, dark or like the device, as this person chose on this device (ADR 0084 d4).
applyScheme(storedScheme());
import { DESIGN_PARTS, type DesignPart } from './siteStyleEdit.ts';

let site = $state.raw<State | null>(null);
/** What is open in the editor: a page or a blog post. */
let page = $state.raw<Doc | null>(null);
let kind = $state<Kind>('page');
/** The page being written is a translation of another (ADR 0032): its words only, unless it is split. */
let translation = $state<TranslationInfo | null>(null);
/**
 * The published pages and entries in the language being written, that a page
 * could link to (ADR 0077 d1).
 */
const linkTargets = $derived.by((): LinkTarget[] => {
  if (!site) return [];
  const language = translation?.language ?? site.site.language;
  const main = language === site.site.language;
  const pages = site.pages.filter((p) => p.published && (p.language ?? site?.site.language) === language).map((p) => ({ title: p.title, path: pagePath(p.slug) }));
  const entries = contentTypes(site.site).flatMap((type) =>
    (site?.entries[type.id] ?? []).flatMap((entry): LinkTarget[] => {
      if (!entry.published) return [];
      if (main) return [{ title: entry.title, path: entryPath(type, entry.slug) }];
      const own = entry.translations?.find((tr) => tr.language === language);
      return own && site ? [{ title: entry.title, path: entryPath(typeIn(site.site, type, language), own.slug.slice(prefixOf(language).length + 1)) }] : [];
    }),
  );
  return [...pages, ...entries];
});
const fixed = $derived(translation !== null && !translation.split);
/** Which section of the admin is showing: a list, or the builder with one page or post open. */
let view = $state<'settings' | 'pages' | 'sections' | 'forms' | 'layouts' | 'media' | 'trash' | 'proposals' | 'messages' | 'orders' | 'coupons' | 'giftcards' | 'reviews' | 'backups' | 'security' | 'check' | 'stats' | 'seo' | 'comments' | 'people' | 'me' | 'review' | 'notes' | 'types' | 'import' | 'export' | 'deploy' | 'extensions' | 'ready' | 'edit' | `list:${string}` | `ext:${string}`>('pages');
/** Put off until this time, on this device (ADR 0106 d6): the reminder to set up a second factor. */
const LATER_KEY = 'uhlaka:second-factor-later';
const LATER_DAYS = 7;
let secondFactorLater = $state(Number(globalThis.localStorage?.getItem(LATER_KEY) ?? 0) > Date.now());
function putOffSecondFactor(): void {
  try {
    localStorage.setItem(LATER_KEY, String(Date.now() + LATER_DAYS * 86_400_000));
  } catch {
    // Without storage, it is put off until the admin is opened again.
  }
  secondFactorLater = true;
}
let selected = $state<string | null>(null);
/** The form the Forms screen opens on, when a form block asked for it (ADR 0049). */
let formAsked = $state('');
/** A type opened from the side menu (ADR 0094): '' for "+ New type", an id for its gear; `n` opens it again when asked twice; `from` is the screen to go back to. */
let typeAsked = $state<{ id?: string; n: number; from: typeof view }>({ n: 0, from: 'pages' });
/** Opens a type's fields, or a new type, from the side menu. */
const askType = (id: string): void => {
  typeAsked = { id, n: typeAsked.n + 1, from: view === 'types' ? typeAsked.from : view };
  view = 'types';
};
let tab = $state<'content' | 'style'>('content');
let saving = $state<'saved' | 'saving' | 'unsaved' | 'error'>('saved');
let failure = $state('');
/** When what is open was last saved, as the server said (ADR 0098 d1): a save is checked against it. */
let revision = $state<string | null>(null);
/** Someone else saved it after it was opened here: the choice is asked, and nothing is saved until it is made. */
let conflict = $state<SaveConflict | null>(null);
/** Said for a moment beside the state: their newer save was brought in. */
let notice = $state('');
/** Design open beside the page, and which of its parts (ADR 0082); '' while blocks are edited. */
let design = $state<'' | DesignPart>('');
/** The conversations between colleagues on what is open (ADR 0160), whether they are shown beside it, and the mark they were read at. */
let notes = $state.raw<NoteThread[]>([]);
let notesOpen = $state(false);
let notesMark = '';
/** The canvas shows the header as on the site, sticky included, while Design is open. */
const siteStyleMode = $derived(design !== '');
/** The site's own words are being edited (Settings, or Design's header or footer): the admin keeps what is typed. */
/** The content type whose template is open in Design (ADR 0088). */
let templateType = $state('');
/** Its open tab (ADR 0088 d2). */
let templateTab = $state<'list' | 'entry'>('list');
const siteMode = $derived(view === 'settings' || design === 'header' || design === 'templates' || design === 'footer');
let past = $state.raw<Block[][]>([]);
let future = $state.raw<Block[][]>([]);

let frame: HTMLIFrameElement | undefined = $state();
let frameReady = false;
let siteStyleVersion = 0;
/** The scheme the canvas shows the page in (ADR 0074 d5): null, what the style starts in. */
let previewScheme = $state<'light' | 'dark' | null>(null);
/** A ready-made style shown on the canvas before it is chosen (ADR 0149 d8), by name; '' for the site's own. */
let tryingStyle = $state('');
/**
 * The style's own history (ADR 0149 d7): each change of the style kept, so
 * Undo and Redo bring it back while Design is open. It lasts while the admin
 * is open, across pages, as the style is one for the whole site.
 */
let stylePast = $state.raw<SiteStyle[]>([]);
let styleFuture = $state.raw<SiteStyle[]>([]);
/** When the style last changed: changes closer than this are one step (a colour dragged, a size slid). */
let styleAt = 0;
/** What the canvas shows: the scheme chosen above it, or what the site shows on this computer. */
const canvasScheme = $derived.by(() => {
  if (previewScheme) return previewScheme;
  const shows = site ? shownBy(site.siteStyle) : 'light';
  return shows !== 'visitor' ? shows : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
});
/** The canvas as a phone or a tablet shows the page: the same page, narrower. */
const DEVICES = ['wide', 'tablet', 'phone'] as const;
const WIDTHS: Record<(typeof DEVICES)[number], string | undefined> = { wide: undefined, tablet: '820px', phone: '390px' };
let device = $state<(typeof DEVICES)[number]>('wide');
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let siteStyleTimer: ReturnType<typeof setTimeout> | undefined;
let siteTimer: ReturnType<typeof setTimeout> | undefined;
/** A style or site settings edited here and not sent yet: their timers send them, and so does Publish. */
let siteStyleToSend: SiteStyle | null = null;
let siteToSend: Site | null = null;
/** Edits counted, and the last of each the server has answered for. */
let siteStyleEdits = 0;
let siteStyleDone = 0;
let siteEdits = 0;
let siteDone = 0;
/** The site as the server answered, with the style and settings edited here since kept: an answer is not newer than they are. */
const taken = (answer: State): State =>
  site ? { ...answer, ...(siteStyleEdits !== siteStyleDone ? { siteStyle: site.siteStyle, siteStyleChanged: true } : {}), ...(siteMode || siteEdits !== siteDone ? { site: site.site } : {}) } : answer;
/**
 * The writes of the style and of the site's settings, one after another. Each
 * answer is the whole site, so one that came back late would put an older
 * state over a newer one: the "Publish the style" button back after it was
 * published, a choice undone on the screen.
 */
let writing: Promise<unknown> = Promise.resolve();
const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
  const run = writing.then(work);
  writing = run.catch(() => {});
  return run;
};
/** The canvas asked for most lately: an earlier drawing that comes back after it is not shown. */
let drawing = 0;
/** The save on its way: the next one waits for it (see `save`). */
let saveRun: Promise<void> = Promise.resolve();
/** The last text typed on the canvas, so one stretch of typing is one undo step. */
let typing = { key: '', at: 0 };

const block = $derived(page && selected ? findById(page.blocks, selected) : null);
const def = $derived(block ? (BLOCKS[block.type] as BlockDef) : null);
const types = $derived(site ? contentTypes(site.site) : []);
/** The content type of what is open; none for a page. */
/** A content type's own page is open (ADR 0015), not a page or an entry. */
const designing = $derived(kind.startsWith('template:') || kind.startsWith(SITE_PAGE_KIND));
/** One of the pages of the site is open (ADR 0089 d5): the cart, checkout, an order or My account, as blocks around its own part. */
const sitePage = $derived<SitePage | undefined>(kind.startsWith(SITE_PAGE_KIND) && isSitePage(kind.slice(SITE_PAGE_KIND.length)) ? (kind.slice(SITE_PAGE_KIND.length) as SitePage) : undefined);
const designed = $derived<ContentType | undefined>(designing ? types.find((ty) => `template:${ty.id}` === kind.split('@')[0]) : undefined);
/** The category whose own page is open (ADR 0152 d4), by its address; '' for the type's page. */
const designedCategory = $derived(designed && kind.includes('@') ? kind.slice(kind.indexOf('@') + 1) : '');
/** A section is being written (ADR 0033). */
const sectioning = $derived(kind === SECTION_KIND);
const type = $derived<ContentType | undefined>(kind === 'page' || designing || sectioning ? undefined : types.find((ty) => ty.id === kind));
/**
 * What the entry's fields break of their rules (ADR 0109 d1), shown under
 * each once a publish was refused, and checked again as the author fixes
 * them; what only the site knows (another entry holds the same) stays until
 * the next try.
 */
let ruleCheck = $state<{ slug: string; taken: FieldIssue[] } | null>(null);
const fieldIssues = $derived(
  ruleCheck && type && page && 'date' in page && ruleCheck.slug === page.slug ? [...checkEntryFields(type, page.fields), ...ruleCheck.taken.filter((i) => i.rule === 'unique')] : [],
);
// The entries that link to the one open (ADR 0052 d4), said beside its delete button.
const usedBy = $derived<string[]>(type && !designed ? ((site?.entries[type.id]?.find((p) => p.slug === page?.slug)?.usedBy) ?? []) : []);
const info = $derived(
  designed
    ? site?.templates[designedCategory ? `${designed.id}@${designedCategory}` : designed.id]
    : sitePage
      ? site?.templates[kind]
      : // An entry's translation is published with its entry (ADR 0054).
      // A section's state is the section's, not a page's of the same name.
      (type ? site?.entries[type.id] : sectioning ? site?.sections : site?.pages)?.find((p) => p.slug === page?.slug || (!!type && !!translation && p.slug === translation.of)),
);
/** What the entry block can show on the page being designed: the parts every entry has, then the type's own fields. */
const parts = $derived(designed ? [...ENTRY_PARTS.map((part) => ({ id: part, name: t.parts[part] ?? part })), ...designed.fields.map((f) => ({ id: `field:${f.key}`, name: f.label })), ...(designed.parts ?? []).map((p) => ({ id: `trait:${p.id}`, name: p.label }))] : []);
/** The lists a menu can lead to: each content type that has an entry. */
const menuLists = $derived<MenuList[]>(types.filter((ty) => (site?.entries[ty.id]?.length ?? 0) > 0).map((ty) => ({ id: ty.id, title: ty.name, href: listPath(ty) })));
/** Where a link may lead, offered as its address is typed (ADR 0149 d3). */
const choices = $derived(site ? linkChoices(site.site, site.pages, site.entries, site.sections, { ...t.linkChoices, popup: t.sections.popupLink }) : []);
/** The list the open page or entry came from. */
const home = $derived<typeof view>(designing ? 'types' : sectioning ? 'sections' : kind === 'page' ? 'pages' : `list:${kind}`);
/** An editor writes and publishes content; the site, the style and the people are the owner's (ADR 0022). */
const owner = $derived(site?.me.role === 'owner');
/** Something on the security screen the owner has not looked at since it changed (ADR 0133 d3). */
let securityDot = $state(false);
/** The owner and the editors write the whole site; an author and a contributor only their own entries (ADR 0055 d1). */
const staff = $derived(site?.me.role === 'owner' || site?.me.role === 'editor');
/** The proposal this tab works in (ADR 0166): the pages, the media and the look of the site, and nothing that reaches visitors. */
const proposal = $derived(site?.proposal ?? null);
/** Who changes how the site looks: the owner, and an editor inside a proposal, where it changes nothing yet. */
const designer = $derived(owner || (staff && proposal !== null));
let proposalUrl = $state('');
async function previewProposal(): Promise<void> {
  if (!proposal) return;
  // Opened at once, inside the click, so the browser lets it; the address comes when it is made.
  const tab = window.open('about:blank', '_blank');
  try {
    if (saving !== 'saved') await save();
    proposalUrl = (await api.proposalLink(proposal.id)).path;
    if (tab) {
      tab.opener = null;
      tab.location.replace(proposalUrl);
    }
  } catch (error) {
    tab?.close();
    fail(error);
  }
}
/** Sent to the owner, and back to the site; the owner goes to the list, where it is accepted. */
async function finishProposal(send: boolean): Promise<void> {
  if (!proposal) return;
  try {
    if (saving !== 'saved') await save();
    clearTimeout(siteStyleTimer);
    await sendSiteStyle();
    if (send) await api.sendProposal(proposal.id);
    enterProposal('');
  } catch (error) {
    fail(error);
  }
}

/** Where the site stands on its static host (ADR 0086 d4), for whoever publishes; null on a site Uhlaka serves. */
let upload = $state<UploadStatus | null>(null);
// What a static host will not do is said where it is chosen (ADR 0086 d7): the screens below read this.
const staticSite = $state({ on: false, formsElsewhere: false, commentsElsewhere: false });
giveStaticSite(staticSite);
$effect(() => {
  staticSite.on = upload?.reach === 'files';
  staticSite.formsElsewhere = (site?.site.forms ?? '') !== '' || !!site?.site.formsOutside;
  staticSite.commentsElsewhere = (site?.site.forms ?? '') !== '';
});
const blockNeeds = (type: string) => needsOf(staticSite, type);
/** The upload pressed for, said in its panel once it is done. */
let uploadDone = $state<UploadRecord | null>(null);
let uploadPressed = false;
let uploadTimer: ReturnType<typeof setTimeout> | undefined;
/** What the snackbar says after Publish on such a site, and whether it offers the button. */
let published = $state<{ text: string; button: boolean; cancel?: boolean } | null>(null);
let publishedTimer: ReturnType<typeof setTimeout> | undefined;

/** Asks again: each second while an upload waits or goes, otherwise now and then, for one made by itself. */
async function followUpload(): Promise<void> {
  clearTimeout(uploadTimer);
  if (!staff) return;
  const before = upload?.running ?? null;
  try {
    upload = await api.uploadStatus();
  } catch {
    upload = null;
    return;
  }
  if (before && !upload.running && uploadPressed) {
    uploadPressed = false;
    uploadDone = upload.last;
  }
  if (upload.reach !== 'files') return;
  uploadTimer = setTimeout(() => void followUpload(), upload.running || upload.queued ? 1000 : 15_000);
}
async function uploadNow(): Promise<void> {
  uploadDone = null;
  uploadPressed = true;
  published = null;
  try {
    upload = await api.uploadNow();
  } catch (error) {
    fail(error);
  }
  void followUpload();
}
/** "Cancel" in the snackbar: the upload waiting to go by itself does not, until the next change. */
async function cancelUpload(): Promise<void> {
  clearTimeout(publishedTimer);
  try {
    upload = await api.cancelUpload();
    published = { text: t.deploy.cancelled, button: true };
    publishedTimer = setTimeout(() => (published = null), 8000);
  } catch (error) {
    fail(error);
  }
}
/** Said after Publish on a site that is files on a host (ADR 0086 d4). */
function saidPublished(): void {
  if (!upload || upload.reach !== 'files' || !upload.host) return;
  published = upload.auto ? { text: t.deploy.published, button: false, cancel: true } : { text: t.deploy.publishedManual, button: true };
  clearTimeout(publishedTimer);
  publishedTimer = setTimeout(() => (published = null), 8000);
  setTimeout(() => void followUpload(), 300);
}
/** A contributor publishes nothing: their entries are sent for review (ADR 0055 d4). */
const contributor = $derived(site?.me.role === 'contributor');
/** The entries a list shows: all of them, or for an author and a contributor their own. */
const listedOf = (id: string): PostInfo[] => (site?.entries[id] ?? []).filter((e) => staff || e.author === site?.me.id);
/** Where the open entry is in its review, if anywhere. */
const review = $derived(info && 'review' in info ? (info as PostInfo).review : undefined);
/** The note an editor writes to send an entry back. */
let returnNote = $state('');
/** The conversations still open on the page being written. */
const openNotes = $derived(notes.filter((n) => !n.done));
/** How many entries wait to be read (ADR 0055 d4). */
const waiting = $derived(site ? Object.values(site.entries).flat().filter((e) => e.review?.state === 'waiting').length : 0);
const freeOnPage = $derived(page ? countFreeValues(page.blocks) : 0);
/** Where visitors find what is open: none for a section or a content type's own page, which have no address. */
const publicPath = $derived(
  !page || !site || designing || sectioning
    ? ''
    : type
      ? translation
        ? entryPath(typeIn(site.site, type, translation.language), page.slug.slice(prefixOf(translation.language).length + 1))
        : entryPath(type, page.slug)
      : pagePath(page.slug),
);

/** The site's languages, as a question of an extension offers them. */
const siteLanguages = $derived(site ? [site.site.language, ...site.site.languages].map((language) => ({ language, name: languageName(language) })) : []);

/** An extension's answer on the block being edited: put in its place, as one step to undo. */
async function runOnBlock(name: string, action: string, ask: Record<string, string>): Promise<void> {
  if (!page || !block) return;
  const id = block.id;
  try {
    const { block: next } = await api.runOnBlock(name, action, block, page.slug, ask, fixed);
    failure = '';
    patch(id, () => next);
  } catch (error) {
    fail(error);
  }
}
/** An extension's answer on the page: its title, description and blocks, as one step to undo. */
async function runOnPage(name: string, action: string, ask: Record<string, string>): Promise<void> {
  if (!page) return;
  try {
    const { page: next } = await api.runOnPage(name, action, page, ask, fixed);
    failure = '';
    // Words only: a title for search engines the action wrote (ADR 0059 d1), never the picture or the choice to hide.
    change({ ...page, title: next.title || page.title, description: next.description, blocks: next.blocks, ...(next.seoTitle ? { seoTitle: next.seoTitle } : {}) });
  } catch (error) {
    fail(error);
  }
}

/** On a page of the main language, an action for each language runs on every translation of it (ADR 0034). */
const everyLanguage = $derived(!!site && !!page && !translation && !designing && site.site.languages.length > 0 && (sectioning || !!type || (kind === 'page' && languageOf(site.site, page.slug) === site.site.language)));
/** Saves the page, then fills in what each translation does not say yet; says which languages it did. */
async function runEveryLanguage(name: string, action: string, ask: Record<string, string>): Promise<string> {
  if (!page || !site) return '';
  try {
    await save();
    const { done, skipped, pages, sections, posts, entries, templates } = await api.runEachLanguage(name, action, page.slug, kind, ask);
    site = { ...site, pages, sections, posts, entries, templates };
    failure = '';
    const names = (list: string[]): string => list.map(languageName).join(', ');
    return [done.length ? say(t.ext.eachDone, { languages: names(done) }) : '', skipped.length ? say(t.ext.eachSplit, { languages: names(skipped) }) : ''].filter(Boolean).join(' ');
  } catch (error) {
    fail(error);
    return '';
  }
}

const fail = (error: unknown): void => {
  failure = error instanceof Error ? error.message : String(error);
};

/** The blocks on the page a static host cannot answer, by id, and what for (ADR 0086 d7): a band on each, in the editor only. */
function serverMarks(blocks: readonly Block[]): Record<string, string> {
  const marks: Record<string, string> = {};
  const walk = (list: readonly Block[]): void => {
    for (const b of list) {
      const need = blockNeeds(b.type);
      if (need) marks[b.id] = need;
      if (b.children) walk(b.children);
    }
  };
  walk(blocks);
  return marks;
}

/** "Choose where messages go", from a form's band: Settings, at Where messages go (ADR 0086 d6). */
function openFormService(): void {
  if (!owner) return;
  design = '';
  view = 'settings';
  requestAnimationFrame(() => {
    const choice = document.querySelector<HTMLElement>('[data-forms-to]');
    choice?.scrollIntoView({ block: 'center' });
    choice?.querySelector<HTMLInputElement>('input:checked')?.focus();
  });
}

/** The type whose list the canvas shows: its template's list is open in Design (ADR 0007, ADR 0088); '' otherwise. */
const listShown = $derived(design === 'templates' && templateTab === 'list' ? templateType || types[0]?.id || '' : '');
// The canvas is drawn again when it starts or stops showing a list, or shows another type's.
$effect(() => {
  void listShown;
  untrack(() => void draw());
});

async function draw(): Promise<void> {
  if (!page || !frameReady || !frame?.contentWindow) return;
  const asked = ++drawing;
  try {
    // While a template's list is open, the canvas shows that list, not the page (ADR 0007).
    const list = listShown;
    const { body, css } = list ? await api.renderList(list) : await api.render(page, kind);
    // A later drawing is on its way, of a newer page: this one would undo it on the canvas.
    if (asked !== drawing || !frame?.contentWindow) return;
    frame.contentWindow.postMessage(
      {
        type: 'render',
        body,
        css,
        selected: list ? null : selected,
        siteStyleVersion,
        scheme: previewScheme,
        siteStyleMode,
        labels: { types: t.types, fields: t.fields, empty: t.empty, actions: t.actions, format: t.format },
        needs: list ? [] : serverMarks(page.blocks),
        needsLabels: { ...t.staticMarks },
        links: $state.snapshot(choices),
        trying: tryingStyle,
      },
      location.origin,
    );
  } catch (error) {
    fail(error);
  }
}

function scheduleSave(): void {
  saving = 'unsaved';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 700);
}

/**
 * Saves the page, after the save already on its way if there is one. Sent
 * together, both would carry the revision the page was opened at; the first
 * replaces it, and the second is refused as someone else's (ADR 0098 d1):
 * Publish pressed while the page was being saved stopped there, silently.
 */
function save(keepTheirs = false): Promise<void> {
  clearTimeout(saveTimer);
  const run = saveRun.then(() => saveNow(keepTheirs));
  saveRun = run.catch(() => {});
  return run;
}

async function saveNow(keepTheirs: boolean): Promise<void> {
  clearTimeout(saveTimer);
  if (!page || !site || conflict) return;
  const sent = page;
  saving = 'saving';
  try {
    const saved = await api.save(sent, false, kind, translation, designing ? null : revision, keepTheirs);
    const { pages, sections, posts, entries, templates } = saved;
    site = { ...site, pages, sections, posts, entries, templates };
    if (saved.revision) revision = saved.revision;
    // Something may have changed while the request was out; then it is not saved yet.
    saving = page === sent ? 'saved' : 'unsaved';
    failure = '';
  } catch (error) {
    if (error instanceof SavedByOther) {
      // Someone else saved it since it was opened (ADR 0098 d1): what is written here waits for the choice.
      conflict = error.conflict;
      saving = 'unsaved';
      return;
    }
    saving = 'error';
    fail(error);
  }
}

/** "Take theirs": what was written here goes among the versions, and their page is opened. */
async function takeTheirs(): Promise<void> {
  if (!page) return;
  try {
    await api.setAside(page, kind, translation);
    conflict = null;
    saving = 'saved';
    await open(page.slug, kind);
  } catch (error) {
    fail(error);
  }
}

/** "Keep mine": saved over theirs, which is kept among the versions first. */
async function keepMine(): Promise<void> {
  if (!conflict) return;
  revision = conflict.revision;
  conflict = null;
  await save(true);
}

/** A save newer than the one opened here, heard while nothing here waits to be saved: shown at once (ADR 0098 d2). */
async function heardNewer(at: string): Promise<void> {
  if (!page || !revision || at <= revision || saving !== 'saved' || conflict) return;
  await open(page.slug, kind);
  notice = t.together.reloaded;
  setTimeout(() => (notice = ''), 6000);
}

const when = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'short' });

/** Every change to the page goes through here. */
function change(next: Doc, options: { redraw?: boolean; step?: boolean } = {}): void {
  if (!page) return;
  if (options.step !== false) {
    past = [...past.slice(-99), page.blocks];
    future = [];
  }
  page = next;
  scheduleSave();
  if (options.redraw !== false) {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(draw, 120);
  }
}

const setBlocks = (blocks: Block[], options?: { redraw?: boolean; step?: boolean }): void => {
  if (page && blocks !== page.blocks) change({ ...page, blocks }, options);
};

function undo(): void {
  const previous = past[past.length - 1];
  if (!page || !previous) return;
  past = past.slice(0, -1);
  future = [...future, page.blocks];
  change({ ...page, blocks: previous }, { step: false });
}

function redo(): void {
  const next = future[future.length - 1];
  if (!page || !next) return;
  future = future.slice(0, -1);
  past = [...past, page.blocks];
  change({ ...page, blocks: next }, { step: false });
}

/** Puts a new block at a place. Deeper than a page allows, it is refused and the author is told. */
function insert(type: BlockType, parent: string | null, index: number, content: Record<string, unknown> = {}): void {
  if (layoutFixed()) return;
  if (!page) return;
  const fresh = { ...createBlock(type) };
  fresh.content = { ...fresh.content, ...content };
  // A list names one of the site's own types: a new site has no blog to fall back on (ADR 0093).
  if ((type === 'entries' || type === 'archive') && !types.some((ty) => ty.id === fresh.content.source)) {
    const own = (type === 'archive' ? types.find((ty) => ty.dated) : undefined) ?? types[0];
    // Titled by the type's own name, not by a blog the site may not have.
    if (own) fresh.content = { ...fresh.content, source: own.id, ...(type === 'entries' && !content.title ? { title: own.name } : {}) };
  }
  if (!fits(page.blocks, parent, fresh)) {
    failure = t.app.tooDeep;
    return;
  }
  failure = '';
  setBlocks(insertAt(page.blocks, parent, index, fresh));
  selected = fresh.id;
  tab = 'content';
}

/** A new block goes into the selected group, else right after the selected block (tabs too: their tabs hold groups), else at the end. */
function add(type: BlockType, content: Record<string, unknown> = {}): void {
  if (!page) return;
  const current = selected ? findById(page.blocks, selected) : null;
  if (current && isContainerType(current.type) && current.type !== 'tabs') {
    insert(type, current.id, current.children?.length ?? 0, content);
  } else if (current) {
    const parent = parentIdOf(page.blocks, current.id) ?? null;
    const siblings = parent ? (findById(page.blocks, parent)?.children ?? []) : page.blocks;
    insert(type, parent, siblings.findIndex((b) => b.id === current.id) + 1, content);
  } else {
    insert(type, null, page.blocks.length, content);
  }
}

/** Which tab of "Add a block" is open: the blocks, or the ready-made parts (ADR 0107 d1). */
let leftTab = $state<'blocks' | 'ready' | 'tree'>('blocks');

/** The blocks kept as ready-made (ADR 0107 d8), fetched when the Ready-made tab first opens. */
let mine = $state.raw<KeptPart[]>([]);
let mineAsked = false;
$effect(() => {
  if (leftTab !== 'ready' || mineAsked) return;
  mineAsked = true;
  api.parts().then((answer) => (mine = answer.parts), () => {});
});

/** Blocks put on the page as a copy (a part of Mine, a pasted block): after the band that holds the selected block, else at the end. */
function addCopies(blocks: Block[]): void {
  if (layoutFixed() || !page || !blocks.length) return;
  const fresh = freshCopy(normalizeBlocks(blocks).blocks);
  let top = selected && findById(page.blocks, selected) ? selected : null;
  for (let up = top ? parentIdOf(page.blocks, top) : null; up; up = parentIdOf(page.blocks, up)) top = up;
  const at = top ? page.blocks.findIndex((b) => b.id === top) + 1 : page.blocks.length;
  let next = page.blocks;
  fresh.forEach((block, i) => (next = insertAt(next, null, at + i, block)));
  failure = '';
  setBlocks(next);
  selected = fresh[0]?.id ?? null;
  tab = 'content';
}

/** A pasted block goes right after the one selected, in the same group, when it fits there. */
function pasteBlock(copied: Block): void {
  if (layoutFixed() || !page) return;
  const [fresh] = freshCopy(normalizeBlocks([copied]).blocks);
  if (!fresh) return;
  const current = selected ? findById(page.blocks, selected) : null;
  const parent = current ? (parentIdOf(page.blocks, current.id) ?? null) : null;
  const siblings = parent ? (findById(page.blocks, parent)?.children ?? []) : page.blocks;
  if (!fits(page.blocks, parent, fresh)) {
    failure = t.app.tooDeep;
    return;
  }
  failure = '';
  setBlocks(insertAt(page.blocks, parent, current ? siblings.findIndex((b) => b.id === current.id) + 1 : siblings.length, fresh));
  selected = fresh.id;
}

async function keepPart(block: Block, name: string): Promise<void> {
  const current = (await api.parts()).parts;
  mine = (await api.setParts([...current, { id: '', name, blocks: [block] }])).parts;
  mineAsked = true;
}

async function forgetPart(id: string): Promise<void> {
  mine = (await api.setParts(mine.filter((p) => p.id !== id))).parts;
}

/** A block chosen in the page's tree: selected, and shown on the canvas. */
function selectFromTree(id: string | null): void {
  selected = id;
  tab = 'content';
  frame?.contentWindow?.postMessage({ type: 'select', selected: id }, location.origin);
}

/**
 * A ready-made part, copied onto the page (ADR 0107 d1): its blocks go after
 * the band that holds the selected block, else at the end, as one step to undo.
 */
function addPattern(id: string): void {
  if (layoutFixed()) return;
  if (!page) return;
  const fresh = patternBlocks(id, t.patterns.words);
  if (!fresh.length) return;
  let top = selected && findById(page.blocks, selected) ? selected : null;
  for (let up = top ? parentIdOf(page.blocks, top) : null; up; up = parentIdOf(page.blocks, up)) top = up;
  const at = top ? page.blocks.findIndex((b) => b.id === top) + 1 : page.blocks.length;
  let blocks = page.blocks;
  fresh.forEach((block, i) => (blocks = insertAt(blocks, null, at + i, block)));
  failure = '';
  setBlocks(blocks);
  selected = fresh[0]?.id ?? null;
  tab = 'content';
}

/** An extension's block that is not a Test asks no questions (ADR 0089 step 6). */
const withoutTest = (fields: Record<string, Field>): Record<string, Field> => Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'questions' && key !== 'pass'));

/** The blocks the extensions that are on add (ADR 0062 d6), each offered in the list by its own name. */
const extensionBlocks = $derived(
  (site?.extensions ?? [])
    .filter((e) => e.enabled)
    .flatMap((e) => (e.blocks ?? []).map((b) => ({ id: `${e.name}/${b.name}`, group: b.group, asks: b.asks, label: e.messages[adminLanguage()]?.[b.label] || e.messages[adminLanguage().split('-')[0] ?? '']?.[b.label] || b.label }))),
);

/** The ready-made templates the extensions that are on bring for their types (ADR 0090 d5), in the admin's language. */
const broughtTemplates = $derived(
  (site?.extensions ?? [])
    .filter((e) => e.enabled)
    .flatMap((e): BroughtReady[] => {
      const word = (text: string): string => e.messages[adminLanguage()]?.[text] || e.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;
      return (e.templates ?? []).map((t) => ({
        trait: traitOf(e.name, t.trait),
        from: word(e.displayName),
        list: t.list.map((r) => ({ ...r, id: `${e.name}:${r.id}`, name: word(r.name), line: word(r.line) })),
        entry: t.entry.map((r) => ({ ...r, id: `${e.name}:${r.id}`, name: word(r.name), line: word(r.line) })),
      }));
    }),
);

/** What is typed in the search over "Add a block" (ADR 0073). */
let blockQuery = $state('');
/**
 * The blocks offered, group by group, as the search leaves them; a group left
 * empty is not shown. An extension's block is in the group of what it does,
 * with the program's own (ADR 0089 d4): there is no group of extensions.
 */
const blockGroups = $derived(
  BLOCK_GROUPS.map((group) => ({
    id: group.id,
    // A part of the entry only on a type's page; a page of the site's own part only on that page, and once (ADR 0089 d5).
    types: group.types.filter((ty) => (ty !== 'entry' || !!designed) && (ty !== 'own' || (!!sitePage && !!page && !hasOwn(page.blocks))) && matches(blockQuery, t.types[ty] ?? ty, t.blockNames[ty] ?? '', t.blockHints[ty] ?? '', BLOCK_WORDS[ty] ?? '', ty)),
    extensions: extensionBlocks.filter((one) => one.group === group.id && matches(blockQuery, one.label, one.id)),
  })).filter((group) => group.types.length + group.extensions.length > 0),
);

/** Whether the page of the site holds its own part already. */
const hasOwn = (blocks: Block[]): boolean => blocks.some((b) => b.type === 'own' || hasOwn(b.children ?? []));

/** A block dropped at a place on the page. `index` counts the blocks there with the moved one left out. */
function move(id: string, parent: string | null, index: number): void {
  if (layoutFixed()) return;
  if (!page) return;
  const moved = findById(page.blocks, id);
  if (!moved) return;
  const from = parentIdOf(page.blocks, id) ?? null;
  const siblings = from ? (findById(page.blocks, from)?.children ?? []) : page.blocks;
  // Dropped where it already was: nothing to do, and nothing to undo.
  if (from === parent && siblings.findIndex((b) => b.id === id) === index) return;
  if (parent !== null && !fits(page.blocks, parent, moved)) {
    failure = t.app.tooDeep;
    return;
  }
  failure = '';
  selected = id;
  setBlocks(moveTo(page.blocks, id, parent, index));
}

function act(id: string, action: 'up' | 'down' | 'duplicate' | 'delete'): void {
  if (!page || layoutFixed()) return;
  if (action === 'up') setBlocks(nudge(page.blocks, id, -1));
  else if (action === 'down') setBlocks(nudge(page.blocks, id, 1));
  else if (action === 'duplicate') setBlocks(duplicate(page.blocks, id));
  else {
    if (selected === id) selected = null;
    setBlocks(removeById(page.blocks, id));
  }
}

const patch = (id: string, fn: (b: Block) => Block, options?: { redraw?: boolean; step?: boolean }): void => {
  if (page) setBlocks(patchById(page.blocks, id, fn), options);
};

/**
 * Files dropped onto the page from the computer (ADR 0149 d1): each goes to
 * the library as the panel's upload sends it (a photograph made light), then
 * onto the page where it fell, as one step to undo: one picture as a picture
 * block, several as a gallery, a video or a sound as its block, documents as
 * one list of files. Dropped onto a picture block, the first picture takes
 * its place there; onto a gallery, the pictures are added to it, and onto a
 * list of files, the documents (ADR 0154 d5), as far as each holds.
 */
async function dropFiles(files: File[], parent: string | null, index: number, onto: string | null): Promise<void> {
  if (!page || !files.length || layoutFixed()) return;
  notice = say(t.dropped.uploading, { n: String(files.length) });
  const made: { item: MediaItem; file: File }[] = [];
  const problems: string[] = [];
  for (const file of files.slice(0, 48)) {
    try {
      made.push({ item: (await uploadFile(file)).item, file });
    } catch (error) {
      problems.push(say(t.dropped.failed, { name: file.name, error: error instanceof Error ? error.message : String(error) }));
    }
  }
  const picture = (one: { item: MediaItem; file: File }) => ({ src: one.item.path, alt: one.item.alt || altFromName(one.file.name) });
  const pictures = made.filter((m) => m.item.kind === 'image');
  const blocks: Block[] = [];
  const target = onto ? findById(page.blocks, onto) : null;
  if (target?.type === 'image' && pictures[0]) {
    const first = pictures.shift() as { item: MediaItem; file: File };
    patch(target.id, (b) => ({ ...b, content: { ...b.content, image: picture(first) } }));
  }
  // Into a gallery or a list of files (ADR 0154 d5): what it holds goes in, after what is there; the rest is placed as before.
  if (target?.type === 'gallery' && pictures.length) {
    const had = Array.isArray(target.content.images) ? (target.content.images as unknown[]) : [];
    const room = Math.max(0, 48 - had.length);
    const taken = pictures.splice(0, room);
    if (taken.length) patch(target.id, (b) => ({ ...b, content: { ...b.content, images: [...had, ...taken.map((one) => ({ image: picture(one), caption: '' }))] } }));
  }
  const intoFiles = target?.type === 'files';
  const fresh = (type: BlockType, content: Record<string, unknown>): Block => {
    const b = createBlock(type);
    return { ...b, content: { ...b.content, ...content } };
  };
  if (pictures.length === 1) blocks.push(fresh('image', { image: picture(pictures[0] as { item: MediaItem; file: File }) }));
  else if (pictures.length > 1) blocks.push(fresh('gallery', { title: '', images: pictures.map((one) => ({ image: picture(one), caption: '' })) }));
  for (const one of made) {
    if (one.item.kind === 'video') blocks.push(fresh('video', { video: { src: one.item.path, label: '' }, title: one.item.label.replace(/\.[a-z0-9]{2,4}$/i, '') }));
    if (one.item.kind === 'audio') blocks.push(fresh('audio', { audio: { src: one.item.path, label: '' }, title: one.item.label.replace(/\.[a-z0-9]{2,4}$/i, '') }));
  }
  const documents = made.filter((m) => m.item.kind === 'document');
  const fileItem = (one: { item: MediaItem; file: File }) => ({ file: { src: one.item.path, label: one.item.label.replace(/\.[a-z0-9]{2,4}$/i, '') }, text: '' });
  if (target && intoFiles && documents.length) {
    const had = Array.isArray(target.content.items) ? (target.content.items as unknown[]) : [];
    const taken = documents.splice(0, Math.max(0, 30 - had.length));
    if (taken.length) patch(target.id, (b) => ({ ...b, content: { ...b.content, items: [...had, ...taken.map(fileItem)] } }));
  }
  if (documents.length) blocks.push(fresh('files', { title: '', items: documents.map(fileItem) }));
  if (page && blocks.length) {
    if (!blocks.every((b) => fits(page?.blocks ?? [], parent, b))) {
      parent = null;
      index = page.blocks.length;
    }
    let next = page.blocks;
    blocks.forEach((b, i) => (next = insertAt(next, parent, index + i, b)));
    setBlocks(next);
    selected = blocks[0]?.id ?? selected;
  }
  notice = problems.length ? problems.join(' ') : say(t.dropped.done, { n: String(made.length) });
  setTimeout(() => (notice = ''), 8000);
}

function onFrameMessage(event: MessageEvent): void {
  if (event.origin !== location.origin || event.source !== frame?.contentWindow || event.data?.uhlaka !== true) return;
  const message = event.data as { type: string; part?: string; id: string | null; path: string; value: unknown; action: 'up'; parent: string | null; index: number; blockType: string; files?: unknown[]; onto?: unknown };
  const place = (): boolean => (message.parent === null || typeof message.parent === 'string') && Number.isInteger(message.index);
  if (message.type === 'ready') {
    frameReady = true;
    draw();
  } else if (message.type === 'site') {
    // Edit where you click (ADR 0082 d3): the header or the footer, whole.
    if (designer) openDesign(message.part === 'footer' ? 'footer' : 'header');
  } else if (message.type === 'forms-service') {
    openFormService();
  } else if (message.type === 'select') {
    selected = message.id;
  } else if (message.type === 'notes' && message.id) {
    void showNotes(message.id);
    selectFromTree(message.id);
  } else if (message.type === 'edit' && message.id) {
    // Typed on the page: the page already shows it, so nothing is redrawn.
    const key = `${message.id}:${message.path}`;
    const step = key !== typing.key || Date.now() - typing.at > 1500;
    typing = { key, at: Date.now() };
    patch(message.id, (b) => ({ ...b, content: setPath(b.content, message.path, message.value) }), { redraw: false, step });
  } else if (message.type === 'action' && message.id) {
    act(message.id, message.action);
  } else if (message.type === 'move' && message.id && place()) {
    move(message.id, message.parent, message.index);
  } else if (message.type === 'insert' && message.blockType.startsWith('extension:') && place()) {
    // A block an extension adds, dragged in from the list by its own name (ADR 0062 d6).
    insert('extension', message.parent, message.index, { block: message.blockType.slice('extension:'.length) });
  } else if (message.type === 'insert' && isBlockType(message.blockType) && place()) {
    insert(message.blockType, message.parent, message.index);
  } else if (message.type === 'title' && typeof message.value === 'string') {
    // An entry's title typed on the page (ADR 0149 d5): as the field in the panel takes it; an empty one keeps the last.
    const title = message.value.slice(0, 200);
    if (page && title.trim() && 'date' in page) change({ ...page, title }, { redraw: false, step: false });
  } else if (message.type === 'files' && Array.isArray(message.files) && place()) {
    void dropFiles(message.files.filter((f): f is File => f instanceof File), message.parent, message.index, typeof message.onto === 'string' ? message.onto : null);
  }
}

async function open(slug: string, next: Kind = 'page'): Promise<void> {
  try {
    if (saving !== 'saved') await save();
    const opened = await api.page(slug, next);
    kind = next;
    page = opened.page;
    revision = opened.revision ?? null;
    conflict = null;
    translation = opened.translation ?? null;
    selected = null;
    past = [];
    future = [];
    saving = 'saved';
    notes = [];
    notesMark = '';
    await draw();
    void readNotes();
  } catch (error) {
    fail(error);
  }
}

/** The notes on what is open, read again; an answer for a page left meanwhile is dropped. A type's page and the pages of the site take none. */
async function readNotes(): Promise<void> {
  if (!page || designing) return;
  const at = { slug: page.slug, kind };
  try {
    const now = await api.notes(at);
    if (page?.slug === at.slug && kind === at.kind) tookNotes(now);
  } catch {
    // Notes that cannot be read never stop anyone from writing.
  }
}
function tookNotes(now: NotesState): void {
  notes = now.notes;
  if (site) site = { ...site, notesWaiting: now.waiting };
  markNotes();
}
/** The open notes counted on each block of the canvas (ADR 0160 d4). */
function markNotes(): void {
  const counts: Record<string, number> = {};
  for (const note of openNotes) if (note.block) counts[note.block] = (counts[note.block] ?? 0) + 1;
  const marks = Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, { count, label: say(t.notes.mark, { count }) }]));
  frame?.contentWindow?.postMessage({ type: 'notes', marks }, location.origin);
}
/** A mark that changed says a colleague wrote, answered or settled something here. */
function heardNotes(mark: string): void {
  if (mark === notesMark) return;
  notesMark = mark;
  if (notes.length || !mark.startsWith('0 ')) void readNotes();
}
/** The notes beside the page, in the place of Design; on a block, when one is given. */
async function showNotes(block?: string): Promise<void> {
  if (block) selected = block;
  notesOpen = true;
  if (!design) return;
  design = '';
  await draw();
}
/** A page opened from a note, with its notes beside it. */
async function openAtNotes(slug: string, next: Kind): Promise<void> {
  await edit(slug, next);
  await showNotes();
}

/** Chosen from a list: opened in the builder. */
async function edit(slug: string, next: Kind): Promise<void> {
  await open(slug, next);
  view = 'edit';
}

/** Opened from "Ready to publish" (ADR 0162), on the block the finding is about. */
async function editAt(place: { kind: string; slug: string; block?: string }): Promise<void> {
  design = '';
  await edit(place.slug, place.kind);
  if (place.block && page?.slug === place.slug && findById(page.blocks, place.block)) {
    selectFromTree(place.block);
    await draw();
  }
}

/** The screen a finding is fixed on: one of the menu's, or a part of Design. */
function openFromCheck(to: string): void {
  if (to === 'design/style') void openDesign('style');
  else if (to === 'design/footer') void openDesign('footer');
  else if (to.startsWith('templates/')) void openTemplates(to.slice('templates/'.length));
  else {
    design = '';
    view = to as typeof view;
  }
}

function takeLists({ pages, sections, posts, entries, templates }: Pick<State, 'pages' | 'sections' | 'posts' | 'entries' | 'templates'>): void {
  if (site) site = { ...site, pages, sections, posts, entries, templates };
}

/** After a fix made on the server: the lists, the settings and the page held open are read again, so an old copy is never saved over it. */
async function rereadAll(): Promise<void> {
  site = await api.state();
  if (page && saving === 'saved' && !sitePage) await open(page.slug, kind);
}

/** A section that lives on the page itself: the builder, with that panel open. */
/** Design, beside the page being edited, at one of its parts (ADR 0082 d2). */
async function openDesign(part: DesignPart): Promise<void> {
  view = 'edit';
  if (design === part) return;
  notesOpen = false;
  design = part;
  await draw();
}

/** Templates from outside the builder (the navigation, a content type): the canvas shows an entry of the type. */
async function openTemplates(id = templateType): Promise<void> {
  templateType = id;
  await showTemplate(id);
  await openDesign('templates');
}

/** A template is seen on one of its type's entries (ADR 0088): the canvas opens the first, when the type has one. */
async function showTemplate(id: string): Promise<void> {
  const of = id || types[0]?.id || '';
  const first = site?.entries[of]?.[0];
  if (first && (kind !== of || page?.slug !== first.slug)) await open(first.slug, of);
}

/**
 * Each screen has an address of its own, after the key in the address's end:
 * `#at=media`, `#at=edit/page/about`. Reloading keeps the screen, Back goes to
 * the one before, and a screen opens in a new tab. The key stays where it is.
 */
const AT = 'at';
const SCREENS = new Set(['pages', 'sections', 'forms', 'layouts', 'media', 'trash', 'proposals', 'messages', 'orders', 'coupons', 'giftcards', 'reviews', 'backups', 'security', 'check', 'stats', 'comments', 'people', 'me', 'review', 'notes', 'types', 'import', 'export', 'deploy', 'extensions', 'ready']);
/** A list asked to start a new page or entry at once (`#at=new/page`), until it has. */
let adding = $state('');
/** Set while an address is being followed, so following it does not write a new one. */
let following = false;
/** Addresses are written once the one the admin was opened at has been followed. */
let routed = $state(false);
const here = $derived(view !== 'edit' ? view : design ? `design/${design}` : page ? `edit/${kind}/${page.slug}` : 'pages');

$effect(() => {
  const at = here;
  if (!routed || following) return;
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.get(AT) === at) return;
  // An address that only asks for something new (from the bar over the site) is not one to go back to.
  const first = !params.has(AT) || (params.get(AT) ?? '').startsWith('new/');
  params.delete(AT);
  // Written by hand so the address reads as it is: `at=edit/page/about`, not `at=edit%2Fpage%2Fabout`.
  const rest = params.toString();
  const next = `${location.pathname}${location.search}#${rest ? `${rest}&` : ''}${AT}=${encodeURIComponent(at).replaceAll('%2F', '/').replaceAll('%3A', ':')}`;
  if (first) history.replaceState(history.state, '', next);
  else history.pushState(history.state, '', next);
});

/** Opens the screen an address names; one it does not know, or that is not this person's, leaves things as they are. */
async function follow(): Promise<void> {
  const at = new URLSearchParams(location.hash.slice(1)).get(AT);
  if (!at || at === here || !site) return;
  // Only what a proposal holds has a screen while working in one (ADR 0166 d3).
  if (site.proposal && !/^(pages$|media$|new\/page$|edit\/page\/|design\/|style$|theme$)/.test(at)) return;
  following = true;
  try {
    if (at === 'settings') {
      if (owner) {
        design = '';
        view = 'settings';
      }
    } else if (at === 'theme' || at === 'style' || at.startsWith('design/')) {
      // `#at=theme` (before ADR 0082) and `#at=style` still lead to the style.
      const part = at === 'theme' || at === 'style' ? 'style' : at.slice('design/'.length);
      if (designer && (DESIGN_PARTS as readonly string[]).includes(part) && !(proposal && part === 'templates')) await openDesign(part as DesignPart);
    } else if (at.startsWith('edit/')) {
      const rest = at.slice('edit/'.length);
      const cut = rest.indexOf('/');
      const next = (cut < 0 ? rest : rest.slice(0, cut)) as Kind;
      const slug = cut < 0 ? '' : rest.slice(cut + 1);
      design = '';
      if (!page || next !== kind || slug !== page.slug) await open(slug, next);
      view = 'edit';
    } else if (at.startsWith('notes/')) {
      // From the email that told of a note (ADR 0160 d3): its page, with the notes beside it.
      const [next = '', ...rest] = at.slice('notes/'.length).split('/');
      await openAtNotes(rest.join('/'), next);
    } else if (at.startsWith('new/')) {
      // From the bar over the site (ADR 0075): the list, with the title of a new one asked at once.
      const wanted = at.slice('new/'.length);
      const listed = wanted === 'page' ? ((site.me.role === 'owner' || site.me.role === 'editor') ? 'pages' : '') : types.some((ty) => ty.id === wanted) ? `list:${wanted}` : '';
      if (listed) {
        design = '';
        adding = wanted;
        view = listed as typeof view;
      }
    } else if (SCREENS.has(at) || (at.startsWith('list:') && types.some((ty) => `list:${ty.id}` === at)) || (at.startsWith('ext:') && site.extensions.some((e) => at.startsWith(`ext:${e.name}/`)))) {
      design = '';
      view = at as typeof view;
    }
  } finally {
    following = false;
  }
}

async function createPage(title: string, newKind: Kind, layout = '', start = 'empty', only = ''): Promise<void> {
  const slug = slugify(title);
  if (!site || !title || !slug) return;
  // A page may start from a ready-made page (ADR 0107 d1); a landing page also takes its layout, unless another was chosen.
  const ready = newKind === 'page' ? PAGE_STARTS.find((one) => one.id === start) : undefined;
  const blocks = ready ? pageStartBlocks(ready.id, t.patterns.words) : [];
  if (ready?.layout && (!layout || layout === STANDARD) && (site.site.layouts ?? READY_LAYOUTS).some((one) => one.id === ready.layout)) layout = ready.layout;
  try {
    // An entry without a date is dated today by the server.
    const fresh = newKind === 'page' || newKind === SECTION_KIND ? { slug, title, description: '', inMenu: newKind === 'page', blocks, ...(layout && layout !== STANDARD ? { layout } : {}) } : ({ slug, title, blocks: [], ...(only ? { only } : {}) } as unknown as Post);
    const { pages, sections, posts, entries, templates } = await api.save(fresh, true, newKind);
    site = { ...site, pages, sections, posts, entries, templates };
    await edit(slug, newKind);
  } catch (error) {
    fail(error);
  }
}

/** The products of a type that sells, as a CSV file to change and bring back (ADR 0158 d4). */
async function takeProducts(of: string, path: string): Promise<void> {
  try {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await api.productsFile(of));
    link.download = `${path}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) {
    fail(error);
  }
}

/** A whole page or entry copied (ADR 0128): a draft of its own at a free address, opened in the builder. */
async function duplicatePage(slug: string, of: Kind): Promise<void> {
  if (!site) return;
  try {
    // What is being written on it is saved first, so the copy has it.
    if (page && page.slug === slug && kind === of) await save();
    const { page: source } = await api.page(slug, of);
    const title = say(t.app.copyTitle, { title: source.title || t.app.home });
    const copy = of === 'page' ? copyPage(source as Page, title, site.pages.map((p) => p.slug)) : copyEntry(source as Post, title, (site.entries[of] ?? []).map((e) => e.slug));
    const { pages, sections, posts, entries, templates } = await api.save(copy, true, of);
    site = { ...site, pages, sections, posts, entries, templates };
    await edit(copy.slug, of);
  } catch (error) {
    fail(error);
  }
}

/** A page in another language (ADR 0032): its words written over the main page's, opened in the builder. */
async function translatePage(slug: string, language: string, of: Kind = 'page'): Promise<void> {
  if (!site) return;
  try {
    const { page: started, pages, sections, posts, entries, templates } = await api.translate(slug, language, of);
    site = { ...site, pages, sections, posts, entries, templates };
    await edit(started.slug, of);
  } catch (error) {
    fail(error);
  }
}

/** Splits the translation being written (ADR 0032 d4): its blocks become its own. */
async function splitPage(): Promise<void> {
  if (!site || !translation) return;
  try {
    await save();
    const { page: split, translation: now, pages, sections, posts, entries, templates } = await api.split(translation.of, translation.language, kind);
    site = { ...site, pages, sections, posts, entries, templates };
    page = split;
    translation = now;
    await draw();
  } catch (error) {
    fail(error);
  }
}

/** A translation keeps the main page's blocks: what would change them is said, not done. */
function layoutFixed(): boolean {
  if (fixed) failure = t.inspector.translationNote;
  return fixed;
}

async function removePage(): Promise<void> {
  if (!site || !page || (kind === 'page' && page.slug === '')) return;
  // Asked first (ADR 0155 d6), and said whether it can be brought back. What only goes back to its default is not a deletion.
  if (!designing) {
    const words = { title: page.title };
    if (!confirm(proposal && !translation ? say(t.proposals.removeConfirm, words) : translation ? say(t.trash.translationConfirm, { ...words, language: languageName(translation.language) }) : say(info?.published ? t.trash.confirmPublished : t.trash.confirm, words))) return;
  }
  try {
    clearTimeout(saveTimer);
    saving = 'saved';
    const { pages, sections, posts, entries, templates } = await api.remove(page.slug, kind);
    site = { ...site, pages, sections, posts, entries, templates };
    // A page of the site goes back to its own part alone, and stays open (ADR 0089 d5).
    if (sitePage) return await open(page.slug, kind);
    view = home;
    await open('');
  } catch (error) {
    fail(error);
  }
}

async function publish(): Promise<void> {
  if (!site || !page) return;
  // Example words of a ready-made part, left as they were, are not published (ADR 0107 d1).
  const left = exampleWordsIn(page.blocks, [...placeholderWords(), ...placeholderWords(t.patterns.words)]);
  if (kind === 'page' && left.length) {
    failure = say(t.patterns.examplesLeft, { words: left.slice(0, 3).join('", "') });
    return;
  }
  // An entry is checked against its fields' rules before it goes (ADR 0109 d1): the site checks again, and alone knows what another entry holds.
  if (type && 'date' in page) {
    const broken = checkEntryFields(type, page.fields);
    if (broken.length) {
      ruleCheck = { slug: page.slug, taken: [] };
      failure = say(t.ctypes.cannotPublish, { count: broken.length });
      return;
    }
  }
  try {
    await save();
    if (saving !== 'saved') return;
    const { pages, sections, posts, entries, templates } = await api.publish(page.slug, kind);
    site = { ...site, pages, sections, posts, entries, templates };
    ruleCheck = null;
    saidPublished();
  } catch (error) {
    if (error instanceof FieldsRefused && page) {
      ruleCheck = { slug: page.slug, taken: error.issues };
      failure = say(t.ctypes.cannotPublish, { count: error.issues.length });
      return;
    }
    // A ready-made site's example sentences, which only the server knows (ADR 0123 p2).
    if (error instanceof ExamplesLeft) {
      failure = say(t.patterns.examplesLeftSite, { words: error.examples.slice(0, 3).join('", "') });
      return;
    }
    fail(error);
  }
}

/** A contributor's entry, saved and sent to be read (ADR 0055 d4). */
async function askReview(): Promise<void> {
  if (!site || !page) return;
  try {
    await save();
    if (saving !== 'saved') return;
    const { pages, sections, posts, entries, templates } = await api.askReview(page.slug, kind);
    site = { ...site, pages, sections, posts, entries, templates };
  } catch (error) {
    fail(error);
  }
}

/** Sent back to its contributor with a note, by an owner or an editor. */
async function returnReview(note: string): Promise<void> {
  if (!site || !page) return;
  try {
    const { pages, sections, posts, entries, templates } = await api.returnReview(page.slug, kind, note);
    site = { ...site, pages, sections, posts, entries, templates };
  } catch (error) {
    fail(error);
  }
}

/** Gives the open entry to someone else (ADR 0055 d2): the owner's and the editors' choice. */
async function setAuthor(id: string): Promise<void> {
  if (!site || !page) return;
  try {
    const { pages, sections, posts, entries, templates } = await api.setAuthor(page.slug, kind, id);
    site = { ...site, pages, sections, posts, entries, templates };
    await draw();
  } catch (error) {
    fail(error);
  }
}

/** A ready-made style in place of the site's own (ADR 0082 d4): the panel has asked first when that loses changes. */
async function chooseSiteStyle(siteStyle: SiteStyle): Promise<void> {
  if (!site) return;
  keepStyleStep(site.siteStyle, true);
  tryingStyle = '';
  try {
    site = await api.setSiteStyle(siteStyle);
    siteStyleVersion += 1;
    await draw();
  } catch (error) {
    fail(error);
  }
}

/**
 * A style the builder has already checked. The admin shows it at once; the
 * server gets it a moment later, and then the canvas fetches the stylesheet
 * again. This is the style being worked on: visitors see it after "Publish style".
 */
function editSiteStyle(siteStyle: SiteStyle, step = true): void {
  if (!site) return;
  if (step) keepStyleStep(site.siteStyle);
  site = { ...site, siteStyle, siteStyleChanged: true };
  siteStyleToSend = siteStyle;
  siteStyleEdits += 1;
  clearTimeout(siteStyleTimer);
  siteStyleTimer = setTimeout(() => void sendSiteStyle(), 250);
}

/** The style as it was before a change, kept for Undo (ADR 0149 d7); changes in quick succession are one step, unless `apart`. */
function keepStyleStep(before: SiteStyle, apart = false): void {
  const now = Date.now();
  if (apart || now - styleAt > 1000 || !stylePast.length) stylePast = [...stylePast.slice(-49), before];
  styleAt = apart ? 0 : now;
  styleFuture = [];
}

/** The style one step back, or forward again: sent as any change is, and visitors see it after "Publish style". */
function undoStyle(): void {
  const previous = stylePast[stylePast.length - 1];
  if (!site || !previous) return;
  stylePast = stylePast.slice(0, -1);
  styleFuture = [...styleFuture, site.siteStyle];
  styleAt = 0;
  editSiteStyle(previous, false);
}
function redoStyle(): void {
  const next = styleFuture[styleFuture.length - 1];
  if (!site || !next) return;
  styleFuture = styleFuture.slice(0, -1);
  stylePast = [...stylePast, site.siteStyle];
  styleAt = 0;
  editSiteStyle(next, false);
}
/** While Design is open at the style, the header or the footer, Undo and Redo are the style's; else the page's. */
const styleUndo = $derived(!!design && design !== 'templates');

// Leaving the style's panel stops showing a ready-made style that was only being looked at.
$effect(() => {
  if (design !== 'style' && tryingStyle) void tryStyle('');
});

/** Shows a ready-made style on the page before it is chosen (ADR 0149 d8); '' goes back to the site's own. */
async function tryStyle(name: string): Promise<void> {
  tryingStyle = name;
  await draw();
}

/** The style being edited, sent now: by its timer, or before it is published, so the publishing takes it. */
async function sendSiteStyle(): Promise<void> {
  clearTimeout(siteStyleTimer);
  const siteStyle = siteStyleToSend;
  const edit = siteStyleEdits;
  siteStyleToSend = null;
  if (!siteStyle) return void (await writing);
  try {
    const answer = await inTurn(() => api.setSiteStyle(siteStyle));
    siteStyleDone = edit;
    site = taken(answer);
    siteStyleVersion += 1;
    await draw();
  } catch (error) {
    fail(error);
  }
}

/**
 * The site's settings as they are being typed. The admin keeps what was typed
 * (a link with no address yet is not a link to the server, but it is not to be
 * taken from under the author's hands); the server's cleaned copy is taken
 * when the panel closes.
 */
function editSite(next: Site): void {
  if (!site) return;
  site = { ...site, site: next };
  siteToSend = next;
  siteEdits += 1;
  clearTimeout(siteTimer);
  siteTimer = setTimeout(() => void sendSite(), 250);
}

async function sendSite(): Promise<void> {
  clearTimeout(siteTimer);
  const next = siteToSend;
  const edit = siteEdits;
  siteToSend = null;
  if (!next) return;
  try {
    const answer = await inTurn(() => api.setSite(next));
    siteDone = edit;
    // While the panel is open the screen keeps what is typed there.
    site = taken(answer);
    await draw();
  } catch (error) {
    fail(error);
    // What was refused is not kept on the screen either: the panel shows what is saved.
    if (site) site = { ...site, site: (await api.state()).site };
  }
}

/** The admin in another language: saved at once, then opened again, since its words are read when it starts. */
/** Downloads a language of the community's list (ADR 0137 d4); the state that comes back lists it as the installation's. */
async function downloadLanguage(language: string): Promise<boolean> {
  try {
    const next = await inTurn(() => api.downloadLanguage(language));
    if (site) site = { ...site, languages: next.languages, offeredLanguages: next.offeredLanguages };
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

async function setAdminLanguage(adminLanguage: string): Promise<void> {
  if (!site) return;
  clearTimeout(siteTimer);
  siteToSend = null;
  try {
    const next = { ...site.site, adminLanguage };
    await inTurn(() => api.setSite(next));
    location.reload();
  } catch (error) {
    fail(error);
  }
}

/** The page at another address (ADR 0036): saved first, then moved; the old address leads to the new one. */
async function movePage(input: HTMLInputElement): Promise<void> {
  if (!page || !site || kind !== 'page') return;
  const from = page.slug;
  try {
    await save();
    const { page: moved } = await api.move(from, input.value);
    // The menu follows the page, so the site is read again.
    site = await api.state();
    await edit(moved.slug, 'page');
  } catch (error) {
    input.value = from;
    fail(error);
  }
}

/** The entry at another address (ADR 0152 d1), as a page moves: saved first, then moved; the old address leads to the new one. */
async function moveEntry(input: HTMLInputElement): Promise<void> {
  if (!page || !site || !type || translation) return;
  const from = page.slug;
  const of = kind;
  try {
    await save();
    const { page: moved, pages, sections, posts, entries, templates } = await api.move(from, input.value, of);
    site = { ...site, pages, sections, posts, entries, templates };
    await edit(moved.slug, of);
  } catch (error) {
    input.value = from;
    fail(error);
  }
}

/** The layouts as the owner set them (ADR 0035). Answers with the reason when the site refuses, '' when it took them. */
async function saveLayouts(next: Layout[]): Promise<string> {
  if (!site) return '';
  try {
    site = await api.setSite({ ...site.site, layouts: next });
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The content types as the owner set them. Answers with the reason when the site refuses, '' when it took them. */
async function saveTypes(next: ContentType[]): Promise<string> {
  if (!site) return '';
  try {
    site = await api.setSite({ ...site.site, types: next });
    await draw();
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function signOut(): Promise<void> {
  try {
    await api.signOut();
  } finally {
    location.reload();
  }
}

/** The site was changed by something other than this screen (an import): read it again. */
/** A view an extension's button opens, on a screen of its own: it is reached from its place, never from a menu (ADR 0089 d2). */
function openExtensionView(name: string, id: string): void {
  view = `ext:${name}/${id}`;
}

/** The extensions' screens of the Shop group (ADR 0114 d6), in the order they are on. */
const shopScreens = $derived((site?.extensions ?? []).filter((e) => e.enabled).flatMap((extension) => (extension.views ?? []).filter((doc) => doc.place === 'shop').map((doc) => ({ extension, doc }))));
/** The extensions' screens of the People group (ADR 0115 d4): the newsletter's subscribers. */
const peopleScreens = $derived((site?.extensions ?? []).filter((e) => e.enabled).flatMap((extension) => (extension.views ?? []).filter((doc) => doc.place === 'people').map((doc) => ({ extension, doc }))));
const screenTitle = (extension: ExtensionInfo, text: string): string => extension.messages[adminLanguage()]?.[text] || extension.messages[adminLanguage().split('-')[0] ?? '']?.[text] || text;

/** From Extensions to where one of its screens is drawn (ADR 0089 d2): Settings, Orders, Statistics or its own screen in the Shop, at that screen. */
function onplace(place: ViewPlace, name: string, id: string): void {
  if (place === 'shop' || place === 'people') {
    view = `ext:${name}/${id}`;
    return;
  }
  if (place === 'orders') view = 'orders';
  else if (place === 'stats') view = 'stats';
  else {
    design = '';
    view = 'settings';
  }
  // Once the place is drawn, the section is brought into sight.
  requestAnimationFrame(() => document.getElementById(`placed-${name}-${id}`)?.scrollIntoView({ block: 'start' }));
}

/** From a form block to its form, on the Forms screen. */
function openForm(name: string): void {
  formAsked = name;
  view = 'forms';
}

/**
 * The site read again, once something was saved. Of several reads under way
 * only the last counts: one asked before a later change was saved, and
 * answered after it, would put the old value back on the screen.
 */
let reads = 0;
async function reload(): Promise<void> {
  const read = ++reads;
  try {
    const answer = await api.state();
    if (read !== reads) return;
    site = answer;
    await draw();
  } catch (error) {
    fail(error);
  }
}

/**
 * Once the site's words are no longer being edited, the server's cleaned copy
 * is taken (a link left without an address is dropped then, not while typed).
 */
let wasSite = false;
$effect(() => {
  const now = siteMode;
  if (wasSite && !now) void settleSite();
  wasSite = now;
});
async function settleSite(): Promise<void> {
  if (!site) return;
  try {
    clearTimeout(siteTimer);
    siteToSend = null;
    const next = site.site;
    const edit = siteEdits;
    const answer = await inTurn(() => api.setSite(next));
    siteDone = edit;
    site = taken(answer);
    await draw();
  } catch (error) {
    fail(error);
  }
}

async function toggleDesign(): Promise<void> {
  design = design ? '' : 'style';
  if (design) notesOpen = false;
  await draw();
}

async function publishSiteStyle(): Promise<void> {
  try {
    // A change made a moment ago is still on its timer: it goes first, or it would come after and mark the style changed again.
    await sendSiteStyle();
    site = taken(await inTurn(() => api.publishSiteStyle()));
    saidPublished();
  } catch (error) {
    fail(error);
  }
}

function onKey(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
  const target = event.target as HTMLElement;
  if (target.matches('input, textarea, select')) return;
  event.preventDefault();
  if (styleUndo) {
    if (event.shiftKey) redoStyle();
    else undoStyle();
  } else if (event.shiftKey) redo();
  else undo();
}

onMount(() => {
  window.addEventListener('message', onFrameMessage);
  window.addEventListener('popstate', follow);
  (async () => {
    try {
      site = await api.state();
      // The menu is there from now on. A screen chosen in it while the rest loads stays chosen:
      // the address the admin was opened at does not take the person back from it.
      const shown = view;
      await open('');
      await followUpload();
      signedIn.staff = staff;
      if (view === shown) {
        // An author and a contributor start at their own entries: the pages are not theirs (ADR 0055 d1).
        if (!staff) view = `list:${types.find((ty) => ty.id === POSTS_TYPE)?.id ?? types[0]?.id ?? ''}`;
        await follow();
        // A static site with no host yet opens where the host is set (ADR 0087 d2).
        if (owner && view === 'pages' && upload?.reach === 'files' && !upload.host) view = 'deploy';
      }
      routed = true;
      if (owner && site?.accounts) void api.securityDot().then((d) => (securityDot = d.dot && view !== 'security')).catch(() => {});
    } catch (error) {
      fail(error);
    }
  })();
  return () => {
    window.removeEventListener('message', onFrameMessage);
    window.removeEventListener('popstate', follow);
  };
});
</script>

<svelte:window onkeydown={onKey} />

{#if !site || !page}
  <p class="notice">{failure || '…'}</p>
{:else}
  <!-- Where a link may lead besides an address: the sections shown as pop-ups (ADR 0107 d4), offered by each address field. -->
  <!-- Where a link may lead (ADR 0149 d3): the site's pages, entries, categories and pop-ups, offered by each address field. -->
  <datalist id="popup-links">
    {#each choices as one (one.href)}<option value={one.href} label={one.label}></option>{/each}
  </datalist>
  <div class={['editor admin', { building: view === 'edit' }]}>
    <!-- Like a page builder elsewhere, the builder takes the whole window: the page needs the width. -->
    <nav class="rail" aria-label={t.nav.label} hidden={view === 'edit'}>
      {#if proposal}
        <!-- Working in a proposal (ADR 0166 d3): only what it may change. -->
        <span class="site"><strong>{site.site.name}</strong><small>{t.proposals.working}</small></span>
        <span class="group">{t.nav.groups.content}</span>
        <button type="button" aria-current={view === 'pages' ? 'page' : undefined} onclick={() => (view = 'pages')} data-nav="pages"><Icon name="file-text" />{t.nav.pages}</button>
        <button type="button" aria-current={view === 'media' ? 'page' : undefined} onclick={() => (view = 'media')} data-nav="media"><Icon name="image" />{t.nav.media}</button>
        <span class="group">{t.nav.groups.design}</span>
        <button type="button" onclick={() => openDesign('style')} data-nav="style"><Icon name="palette" />{t.look.parts.style}</button>
        <button type="button" onclick={() => openDesign('header')} data-nav="header"><Icon name="panel-top" />{t.look.parts.header}</button>
        <button type="button" onclick={() => openDesign('footer')} data-nav="footer"><Icon name="panel-bottom" />{t.look.parts.footer}</button>
      {:else}
      <!-- The way out to the site, as visitors see it, in a tab of its own (like the admin bar elsewhere). -->
      <a class="site" href="/" target="_blank" rel="noopener" data-view-site><strong>{site.site.name}</strong><small>{t.nav.viewSite} ↗</small></a>
      <!-- In groups, each named by what it holds (ADR 0082 d5). Content types come first: they are the site's own (ADR 0094). -->
      {#if owner}
        <!-- The group's name leads to all the types at once, with their templates. -->
        <button type="button" class="group" aria-current={view === 'types' && typeAsked.id === undefined ? 'page' : undefined} onclick={() => ((typeAsked = { n: typeAsked.n + 1, from: view }), (view = 'types'))} data-nav="types">{t.nav.groups.types}</button>
      {:else if types.length}
        <span class="group">{t.nav.groups.types}</span>
      {/if}
      {#each types as ty (ty.id)}
        <span class="type" data-nav-type={ty.id}>
          <button type="button" aria-current={view === `list:${ty.id}` || (view === 'types' && typeAsked.id === ty.id) ? 'page' : undefined} onclick={() => (view = `list:${ty.id}`)} data-nav={ty.id}><Icon name={ty.id === POSTS_TYPE ? 'newspaper' : 'folder'} />{ty.name}</button>
          {#if owner}<button type="button" class="gear" onclick={() => askType(ty.id)} aria-label={say(t.nav.typeFields, { type: ty.name })} title={say(t.nav.typeFields, { type: ty.name })} data-type-gear={ty.id}><Icon name="settings" /></button>{/if}
        </span>
      {/each}
      {#if owner}
        <button type="button" class="new-type" aria-current={view === 'types' && typeAsked.id === '' ? 'page' : undefined} onclick={() => askType('')} data-nav="new-type"><Icon name="plus" />{t.nav.newType}</button>
      {/if}
      <span class="group">{t.nav.groups.content}</span>
      {#if staff}
      <button type="button" aria-current={view === 'pages' ? 'page' : undefined} onclick={() => (view = 'pages')} data-nav="pages"><Icon name="file-text" />{t.nav.pages}</button>
      {/if}
      {#if staff}
      <button type="button" aria-current={view === 'sections' ? 'page' : undefined} onclick={() => (view = 'sections')} data-nav="sections"><Icon name="layout-template" />{t.nav.sections}</button>
      {/if}
      <button type="button" aria-current={view === 'media' ? 'page' : undefined} onclick={() => (view = 'media')} data-nav="media"><Icon name="image" />{t.nav.media}</button>
      {#if owner}
        <button type="button" aria-current={view === 'forms' ? 'page' : undefined} onclick={() => ((formAsked = ''), (view = 'forms'))} data-nav="forms"><Icon name="clipboard-list" />{t.nav.forms}</button>
      {/if}
      <button type="button" aria-current={view === 'trash' ? 'page' : undefined} onclick={() => (view = 'trash')} data-nav="trash"><Icon name="trash" />{t.nav.trash}</button>
      {#if owner}
        <span class="group">{t.nav.groups.design}</span>
        <button type="button" aria-current={view === 'ready' ? 'page' : undefined} onclick={() => (view = 'ready')} data-nav="ready"><Icon name="layout-grid" />{t.nav.ready}</button>
        <button type="button" onclick={() => openDesign('style')} data-nav="style"><Icon name="palette" />{t.look.parts.style}</button>
        <button type="button" onclick={() => openDesign('header')} data-nav="header"><Icon name="panel-top" />{t.look.parts.header}</button>
        <button type="button" onclick={() => openDesign('footer')} data-nav="footer"><Icon name="panel-bottom" />{t.look.parts.footer}</button>
        <button type="button" aria-current={view === 'layouts' ? 'page' : undefined} onclick={() => (view = 'layouts')} data-nav="layouts"><Icon name="layout-dashboard" />{t.nav.layouts}</button>
        <button type="button" onclick={() => openTemplates()} data-nav="templates"><Icon name="layout-list" />{t.look.parts.templates}</button>
      {/if}
      <span class="group">{t.nav.groups.people}</span>
      {#if staff}
      <button type="button" aria-current={view === 'review' ? 'page' : undefined} onclick={() => (view = 'review')} data-nav="review"><Icon name="clipboard-check" />{t.nav.review}{waiting ? ` (${waiting})` : ''}</button>
      <button type="button" aria-current={view === 'proposals' ? 'page' : undefined} onclick={() => (view = 'proposals')} data-nav="proposals"><Icon name="layers" />{t.nav.proposals}{site.proposalsWaiting ? ` (${site.proposalsWaiting})` : ''}</button>
      {/if}
      <!-- Notes from colleagues are everyone's, whatever their role (ADR 0160 d2). -->
      <button type="button" aria-current={view === 'notes' ? 'page' : undefined} onclick={() => (view = 'notes')} data-nav="notes"><Icon name="sticky-note" />{t.nav.notes}{site.notesWaiting ? ` (${site.notesWaiting})` : ''}</button>
      {#if owner}
        <button type="button" aria-current={view === 'messages' ? 'page' : undefined} onclick={() => (view = 'messages')} data-nav="messages"><Icon name="mail" />{t.nav.messages}</button>
      {/if}
      {#if staff && types.some((ty) => ty.comments)}
        <button type="button" aria-current={view === 'comments' ? 'page' : undefined} onclick={() => (view = 'comments')} data-nav="comments"><Icon name="message-square" />{t.nav.comments}</button>
      {/if}
      {#if owner && site.accounts}
        <button type="button" aria-current={view === 'people' ? 'page' : undefined} onclick={() => (view = 'people')} data-nav="people"><Icon name="users" />{t.nav.people}</button>
      {/if}
      {#if owner}
        {#each peopleScreens as { extension, doc } (`${extension.name}/${doc.id}`)}
          <!-- An extension's screen of the People group (ADR 0115 d4): the newsletter's subscribers. -->
          <button type="button" aria-current={view === `ext:${extension.name}/${doc.id}` ? 'page' : undefined} onclick={() => (view = `ext:${extension.name}/${doc.id}`)} data-nav={`people-${extension.name}-${doc.id}`}><Icon name="mail" />{screenTitle(extension, doc.title)}</button>
        {/each}
      {/if}
      <!-- With the shop off, the group still holds an extension's screens of it: free bookings need no shop (ADR 0114 d6). -->
      {#if (site.shop.on || shopScreens.length) && (owner || (staff && site.shop.editors))}
        <span class="group">{t.nav.groups.shop}</span>
        {#if site.shop.on}
          <button type="button" aria-current={view === 'orders' ? 'page' : undefined} onclick={() => (view = 'orders')} data-nav="orders"><Icon name="shopping-cart" />{t.nav.orders}</button>
          <button type="button" aria-current={view === 'coupons' ? 'page' : undefined} onclick={() => (view = 'coupons')} data-nav="coupons"><Icon name="ticket-percent" />{t.nav.coupons}</button>
          <button type="button" aria-current={view === 'giftcards' ? 'page' : undefined} onclick={() => (view = 'giftcards')} data-nav="giftcards"><Icon name="gift" />{t.nav.giftCards}</button>
          {#if site.site.types.some((ty) => ty.sells && ty.reviews)}
            <button type="button" aria-current={view === 'reviews' ? 'page' : undefined} onclick={() => (view = 'reviews')} data-nav="reviews"><Icon name="star" />{t.nav.reviews}</button>
          {/if}
        {/if}
        {#each shopScreens as { extension, doc } (`${extension.name}/${doc.id}`)}
          <!-- An extension's screen of the Shop (ADR 0114 d6): the bookings' calendar. -->
          <button type="button" aria-current={view === `ext:${extension.name}/${doc.id}` ? 'page' : undefined} onclick={() => (view = `ext:${extension.name}/${doc.id}`)} data-nav={`shop-${extension.name}-${doc.id}`}><Icon name={doc.type === 'calendar' ? 'calendar' : 'clipboard-list'} />{screenTitle(extension, doc.title)}</button>
        {/each}
      {/if}
      {#if staff}
      <span class="group">{t.nav.groups.tools}</span>
      {#if staff}<button type="button" aria-current={view === 'check' ? 'page' : undefined} onclick={() => (view = 'check')} data-nav="check"><Icon name="circle-check-big" />{t.check.heading}</button>{/if}
      <button type="button" aria-current={view === 'stats' ? 'page' : undefined} onclick={() => (view = 'stats')} data-nav="stats"><Icon name="chart-line" />{t.nav.stats}</button>
      <button type="button" aria-current={view === 'seo' ? 'page' : undefined} onclick={() => (view = 'seo')} data-nav="seo"><Icon name="search" />{t.nav.seo}</button>
      {/if}
      {#if owner}
        <button type="button" aria-current={view === 'import' ? 'page' : undefined} onclick={() => (view = 'import')} data-nav="import"><Icon name="upload" />{t.nav.import}</button>
        <button type="button" aria-current={view === 'export' ? 'page' : undefined} onclick={() => (view = 'export')} data-nav="export"><Icon name="download" />{t.nav.export}</button>
        <!-- Only on a site of files on a host (ADR 0086 d2): a served site sees nothing of hosts. -->
        {#if owner && upload?.reach === 'files'}<button type="button" aria-current={view === 'deploy' ? 'page' : undefined} onclick={() => (view = 'deploy')} data-nav="deploy"><Icon name="cloud-upload" />{t.deploy.heading}</button>{/if}
        <button type="button" aria-current={view === 'extensions' || view.startsWith('ext:') ? 'page' : undefined} onclick={() => (view = 'extensions')} data-nav="extensions"><Icon name="puzzle" />{t.ext.heading}</button>
        <button type="button" aria-current={view === 'backups' ? 'page' : undefined} onclick={() => (view = 'backups')} data-nav="backups"><Icon name="archive" />{t.nav.backups}</button>
        {#if site.accounts}<button type="button" aria-current={view === 'security' ? 'page' : undefined} onclick={() => ((securityDot = false), (view = 'security'))} data-nav="security"><Icon name="shield-check" />{t.nav.security}{#if securityDot}<span class="security-dot" role="img" aria-label={t.nav.securityDot} title={t.nav.securityDot} data-security-dot></span>{/if}</button>{/if}
        <button type="button" aria-current={view === 'settings' ? 'page' : undefined} onclick={() => ((design = ''), (view = 'settings'))} data-nav="settings"><Icon name="settings" />{t.nav.settings}</button>
      {/if}
      {#if site.accounts}
        <span class="grow"></span>
        <button type="button" aria-current={view === 'me' ? 'page' : undefined} onclick={() => (view = 'me')} data-nav="me"><Icon name="circle-user" />{t.nav.me}</button>
        <small class="me">{site.me.name || site.me.email}</small>
        <button type="button" onclick={signOut} data-sign-out>{t.door.signOut}</button>
      {/if}
      {/if}
    </nav>

    {#if view !== 'edit'}
    <div class="main">
      <!-- A nudge, not a rule (ADR 0106 d6): whoever has no second factor is reminded, and may put it off for a week. -->
      {#if site.accounts && !site.me.twoFactor && !site.me.passkeys && !secondFactorLater && view !== 'me'}
        <p class="nudge" role="status" data-second-factor-nudge>
          <span>{t.secondFactorNudge.text}</span>
          <button type="button" class="text" onclick={() => (view = 'me')} data-second-factor-nudge-go>{t.secondFactorNudge.go}</button>
          <button type="button" class="text" onclick={putOffSecondFactor} data-second-factor-nudge-later>{t.secondFactorNudge.later}</button>
        </p>
      {/if}
      {#if upload?.reach === 'files'}
        <!-- The top bar on a site that is files on a host: where it stands, always in the same place (ADR 0086 d4). -->
        <header class="topbar" data-topbar>
          <strong class="brand">UH</strong><span class="where">{site.site.name}</span><span class="grow"></span>
          {#if site.alone}<button type="button" class="alone" onclick={() => (view = 'backups')} title={t.backups.keepCopy} data-site-alone>{t.backups.alone} · {t.backups.keepCopy}</button>{/if}
          <UploadBar status={upload} done={uploadDone} onupload={uploadNow} onclose={() => (uploadDone = null)} onsettings={() => (view = 'deploy')} />
        </header>
      {/if}
      {#if site.closed}
        <!-- The site closed to visitors (ADR 0139 d8): said at the top of every screen, so it is never forgotten. -->
        <p class="closed-note" role="status" data-closed-note><strong>{site.closed.how === 'soon' ? t.closed.badgeSoon : t.closed.badgeMaintenance}</strong> {t.closed.badgeHint}{#if owner} <button type="button" class="text" onclick={() => ((design = ''), (view = 'settings'))} data-closed-open>{t.closed.change}</button>{/if}</p>
      {/if}
      {#if proposal}
        <div class="proposal" role="status" data-proposal-band>
          <span><strong>{say(t.proposals.band, { title: proposal.title })}</strong> {t.proposals.bandHint}</span>
          <span class="grow"></span>
          <button type="button" onclick={previewProposal} data-proposal-band-preview>{t.proposals.preview}</button>
          <button type="button" onclick={() => finishProposal(false)} data-proposal-leave>{t.proposals.leave}</button>
          <button type="button" class="primary" onclick={() => finishProposal(!owner)} data-proposal-finish>{owner ? t.proposals.toAccept : t.proposals.send}</button>
        </div>
      {/if}
      <div class="content">
        {#if view === 'pages'}
          <div class="stack">
            <ContentList kind="page" items={site.pages} site={site.site} adding={adding === 'page'} onadding={() => (adding = '')} onopen={(slug) => edit(slug, 'page')} layouts={site.site.layouts ?? READY_LAYOUTS} oncreate={(title, layout, start) => createPage(title, 'page', layout, start)} ontranslate={translatePage} onduplicate={staff ? (slug) => duplicatePage(slug, 'page') : undefined} />
            {#if !proposal}<p class="to-check"><button type="button" onclick={() => (view = 'check')} data-to-check><Icon name="circle-check-big" />{t.check.heading}</button></p>{/if}
          </div>
        {:else if view === 'sections'}
          <Sections sections={site.sections} site={site.site} onopen={(slug) => edit(slug, SECTION_KIND)} oncreate={(title) => createPage(title, SECTION_KIND)} ontranslate={(slug, language) => translatePage(slug, language, SECTION_KIND)} />
        {:else if view === 'settings'}
          <section class="screen settings" data-screen="settings">
            <h1>{t.site.heading}</h1>
            <p class="hint" data-panel-intro="site">{t.site.intro}</p>
            <ClosedSite closed={site.closed} onchange={reload} ondesign={() => ((design = ''), edit('closed', `${SITE_PAGE_KIND}closed`))} />
            <SitePanel site={site.site} languages={site.languages} offered={site.offeredLanguages ?? []} ondownload={downloadLanguage} onchange={editSite} onadminlanguage={setAdminLanguage} shop={site.shop} onshop={reload} extensions={site.extensions} onopen={openExtensionView} />
          </section>
        {:else if view === 'layouts'}
          <Layouts site={site.site} sections={site.sections} onsave={saveLayouts} />
        {:else if view === 'types'}
          {#key typeAsked.n}<ContentTypes open={typeAsked.id} onclose={(id) => (view = id && types.some((ty) => ty.id === id) ? `list:${id}` : typeAsked.from === 'types' ? 'pages' : typeAsked.from)} site={site.site} shop={site.shop.on} counts={Object.fromEntries(types.map((ty) => [ty.id, site?.entries[ty.id]?.length ?? 0]))} templates={site.templates} terms={Object.fromEntries(types.map((ty) => [ty.id, [...new Set((site?.entries[ty.id] ?? []).flatMap((e) => e.terms ?? []))]]))} onsave={saveTypes} ontemplate={(id) => openTemplates(id)} />{/key}
        {:else if view.startsWith('list:')}
          {const listed = $derived(types.find((ty) => `list:${ty.id}` === view))}
          {#if listed}
            {#key listed.id}
              <ContentList kind={listed.id} type={listed} adding={adding === listed.id} onadding={() => (adding = '')} items={listedOf(listed.id)} people={site.people} site={site.site} onopen={(slug) => edit(slug, listed.id)} oncreate={(title, _layout, _start, only) => createPage(title, listed.id, '', 'empty', only)} ontranslate={(slug, language) => translatePage(slug, language, listed.id)} onduplicate={(slug) => duplicatePage(slug, listed.id)} ontake={staff ? () => void takeProducts(listed.id, listed.path) : undefined} />
            {/key}
          {/if}
        {:else if view === 'media'}
          <MediaLibrary {owner} />
        {:else if view === 'trash'}
          <Trash {types} people={site.people} onback={({ pages, sections, posts, entries, templates }) => site && (site = { ...site, pages, sections, posts, entries, templates })} />
        {:else if view === 'proposals'}
          <Proposals {owner} me={site.me.id} onwaiting={(count) => site && (site = { ...site, proposalsWaiting: count })} onsite={() => void reload()} />
        {:else if view === 'forms'}
          {#key formAsked}<Forms site={site.site} open={formAsked} pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)} onchange={(forms) => site && (site = { ...site, forms: forms.map((f) => ({ name: f.name, title: f.title })) })} />{/key}
        {:else if view === 'messages'}
          <Messages />
        {:else if view === 'orders'}
          <Orders extensions={site.extensions} onopen={openExtensionView} />
        {:else if view === 'giftcards'}
          <GiftCards currency={site.site.business?.currency || 'RON'} currencies={(site.shop.currencies ?? []).map((c) => c.code)} />
        {:else if view === 'coupons'}
          <Coupons currency={site.site.business?.currency || 'RON'} />
        {:else if view === 'reviews'}
          <ShopReviews types={site.site.types} entries={site.entries} />
        {:else if view === 'deploy' && owner && upload?.reach === 'files'}
          <section class="screen" data-screen="deploy">
            <h1>{t.deploy.heading}</h1>
            <p class="hint">{t.deploy.intro}</p>
            {#if !upload?.host}<p class="hint" data-deploy-moving>{t.deploy.moving} <button type="button" class="move-link" onclick={() => (view = 'backups')} data-deploy-move>{t.deploy.moveLink}</button></p>{/if}
            <StaticHost site={site.site} last={upload?.last?.at ?? ''} alone={site.alone} onkeep={() => (view = 'backups')} onaddress={(url) => site && editSite({ ...site.site, url })} onchanged={followUpload} />
          </section>
        {:else if view === 'check' && staff}
          <SiteCheck {owner} pages={site.pages.length + Object.values(site.entries).reduce((n, list) => n + list.length, 0)} statement={!site.pages.some((p) => p.slug === slugify(t.patterns.words.accessibilityPage ?? ''))} onstatement={() => createPage(t.patterns.words.accessibilityPage ?? '', 'page', '', 'accessibility')} onedit={editAt} onopen={openFromCheck} onlists={takeLists} onfixed={rereadAll} />
        {:else if view === 'security'}
          <Security onopen={(to) => (view = to as typeof view)} />
        {:else if view === 'backups'}
          <Backups alone={site.alone} staticSite={upload?.reach === 'files'} onchanged={reload} />
        {:else if view === 'stats'}
          <Stats onchange={(next) => site && (site = { ...site, extensions: next })} onopen={openExtensionView} />
        {:else if view === 'seo'}
          <SeoTable extensions={site.extensions} onopen={(slug, kind) => edit(slug, kind)} />
        {:else if view === 'comments'}
          <Comments site={site.site} entries={site.entries} pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)} />
        {:else if view === 'import'}
          <ImportScreen ondone={reload} />
        {:else if view === 'ready'}
          <ReadySites siteStyle={site.siteStyle} ondone={reload} onextensions={() => (view = 'extensions')} />
        {:else if view === 'export'}
          <ExportScreen site={site.site} />
        {:else if view === 'people'}
          <People />
        {:else if view === 'notes'}
          <NotesScreen {site} {types} onopen={openAtNotes} onwaiting={(count) => site && (site = { ...site, notesWaiting: count })} />
        {:else if view === 'review'}
          <Reviews {types} entries={site.entries} people={site.people} onopen={(slug, of) => edit(slug, of)} />
        {:else if view === 'me'}
          <Profile me={site.me} accounts={site.accounts} siteFile={site.siteFile} onsaved={(next) => (site = next)} />
        {:else if view === 'extensions'}
          <Extensions extensions={site.extensions} shop={site.shop.on} onchange={(next) => site && (site = { ...site, extensions: next })} {onplace} onparts={reload} onsettings={() => ((design = ''), (view = 'settings'))} />
        {:else if view.startsWith('ext:')}
          {const [name, screen] = $derived(view.slice(4).split('/'))}
          {const extension = $derived(site.extensions.find((e) => e.name === name))}
          {const found = $derived(extension ? findView(extension.views ?? [], screen ?? '') : null)}
          {#if extension && found}
            {#key view}<ExtensionScreen {extension} doc={found.view === found.doc ? found.doc : { ...found.view, spec: found.doc.spec, id: screen ?? '', title: found.view.title ?? found.doc.title }} onnavigate={(id) => (view = `ext:${extension.name}/${id}`)} />{/key}
          {/if}
        {/if}
      </div>
    </div>
    {/if}
    {#if failure && view !== 'edit'}<p class="bad toast" role="alert">{failure}</p>{/if}
    {#if published && upload?.host}
      <p class="toast published" role="status" data-published-note>{published.text}{#if published.button}<button type="button" class="text" onclick={uploadNow} data-published-upload>{say(t.deploy.upload, { host: upload.host.name })}</button>{:else if published.cancel}<button type="button" class="text" onclick={cancelUpload} data-published-cancel>{t.deploy.cancel}</button>{/if}</p>
    {/if}
    {#if site.shared.kind === 'valkey' && !site.shared.up && view !== 'edit'}<p class="bad toast" role="alert" data-valkey-down>{t.performance.warning}</p>{/if}
    {#if site.backupFailed && view !== 'edit' && view !== 'backups'}<p class="bad toast" role="alert" data-backup-failed>{t.backups.warning}</p>{/if}

    <!-- The builder stays in the page while a list shows, so the canvas is ready when a page is chosen. -->
    <div class="builder" hidden={view !== 'edit'}>
    <header class="bar">
      <button type="button" class="quiet" onclick={() => (sitePage && design !== 'templates' ? openTemplates() : ((design = ''), (view = home)))} data-back>← {sitePage ? t.look.parts.templates : designed ? t.ctypes.heading : type ? type.name : t.nav.pages}</button>
      <strong class="doc">{page.title}</strong>
      {#if styleUndo}
        <button type="button" onclick={undoStyle} disabled={stylePast.length === 0} data-undo-style title={t.look.undoStyle} aria-label={t.look.undoStyle}>↶</button>
        <button type="button" onclick={redoStyle} disabled={styleFuture.length === 0} data-redo-style title={t.look.redoStyle} aria-label={t.look.redoStyle}>↷</button>
      {:else}
        <button type="button" onclick={undo} disabled={past.length === 0} data-undo title={t.bar.undo} aria-label={t.bar.undo}>↶</button>
        <button type="button" onclick={redo} disabled={future.length === 0} title={t.bar.redo} aria-label={t.bar.redo}>↷</button>
      {/if}
      <span class="devices" role="group" aria-label={t.bar.device}>
        {#each DEVICES as d (d)}<button type="button" aria-pressed={device === d} onclick={() => (device = d)} data-device={d}>{t.bar[d]}</button>{/each}
      </span>
      {#if otherPalette(site.siteStyle)}
        <span class="devices" role="group" aria-label={t.siteStyle.schemes.preview}>
          {#each ['light', 'dark'] as const as scheme (scheme)}<button type="button" aria-pressed={canvasScheme === scheme} onclick={() => { previewScheme = scheme; draw(); }} data-preview-scheme={scheme}>{scheme === 'light' ? t.siteStyle.schemes.previewLight : t.siteStyle.schemes.previewDark}</button>{/each}
        </span>
      {/if}
      <span class="status" data-state={saving} role="status">{failure && saving === 'error' ? `${t.bar.error}: ${failure}` : notice || t.bar[saving]}</span>
      {#if !designing}{#key `${kind}/${page.slug}`}<EditingNow slug={page.slug} {kind} onnewer={heardNewer} onnotes={heardNotes} />{/key}{/if}
      <span class="grow"></span>
      {#if !designing && !proposal}<button type="button" class={{ on: notesOpen }} onclick={() => (notesOpen ? (notesOpen = false) : showNotes())} aria-pressed={notesOpen} title={openNotes.length ? say(t.notes.openCount, { count: openNotes.length }) : t.notes.hint} data-notes-mode>{t.notes.open}{openNotes.length ? ` (${openNotes.length})` : ''}</button>{/if}
      {#if designer}
      <!-- One way in to how the site looks: Design, beside the page (ADR 0082). -->
      <button type="button" class={{ on: !!design }} onclick={toggleDesign} aria-pressed={!!design} data-design-mode>{design ? t.look.done : t.look.open}</button>
      {#if site.siteStyleChanged && !proposal}<button type="button" onclick={publishSiteStyle} title={t.siteStyle.changed} data-publish-style>{t.siteStyle.publish}</button>{/if}
      {/if}
      {#if publicPath && info?.published && !proposal}<a class="out" href={publicPath} target="_blank" rel="noopener" title={t.bar.viewPageHint} data-view-page>{t.bar.viewPage} ↗</a>{/if}
      {#if upload?.reach === 'files'}<UploadBar status={upload} done={uploadDone} compact onupload={uploadNow} onclose={() => (uploadDone = null)} onsettings={() => (view = 'deploy')} />{/if}
      <span class="sep"></span>
      {#if proposal}
        <!-- Nothing is published from inside a proposal: it is seen whole, and sent. -->
        <span class="state" title={t.proposals.bandHint} data-proposal-tag>{say(t.proposals.band, { title: proposal.title })}</span>
        <button type="button" onclick={previewProposal} data-proposal-band-preview>{t.proposals.preview}</button>
        <button type="button" class="primary" onclick={() => finishProposal(!owner)} data-proposal-finish>{owner ? t.proposals.toAccept : t.proposals.send}</button>
      {:else}
      <span class="state" data-review-state={review?.state ?? ''}>{review ? (review.state === 'waiting' ? t.review.waiting : t.review.returned) : !info?.published ? t.bar.draft : info.changed || saving !== 'saved' ? t.bar.changed : t.bar.published}</span>
      {#if contributor}
        <button type="button" class="primary" onclick={askReview} disabled={!type || info?.published || (review?.state === 'waiting' && saving === 'saved')} data-ask-review>{t.review.send}</button>
      {:else}
        <button type="button" class="primary" onclick={publish} disabled={info?.published && !info.changed && saving === 'saved'}>{t.bar.publish}</button>
      {/if}
      {/if}
    </header>

    {#if conflict}
      <!-- Someone else saved the page after it was opened here (ADR 0098 d1): their save or this one, and nothing is lost either way. -->
      <div class="conflict" role="alertdialog" aria-labelledby="conflict-title" data-save-conflict>
        <h2 id="conflict-title">{t.together.conflictTitle}</h2>
        <p>{conflict.you ? say(t.together.conflictYou, { time: when(conflict.at) }) : conflict.name ? say(t.together.conflictBy, { name: conflict.name, time: when(conflict.at) }) : say(t.together.conflictSomeone, { time: when(conflict.at) })}</p>
        <p class="hint">{t.together.conflictAsk}</p>
        <div class="choices">
          <button type="button" onclick={takeTheirs} data-take-theirs>{t.together.takeTheirs}</button>
          <button type="button" class="primary" onclick={keepMine} data-keep-mine>{t.together.keepMine}</button>
        </div>
        <p class="hint">{translation ? t.together.takeTheirsHintTranslation : t.together.takeTheirsHint} {t.together.keepMineHint}</p>
      </div>
    {/if}

    <aside class="left">
      <h2>{t.app.blocks}</h2>
      <div class="devices left-tabs" role="group" aria-label={t.app.blocks}>
        <button type="button" aria-pressed={leftTab === 'blocks'} onclick={() => (leftTab = 'blocks')} data-left-tab="blocks">{t.patterns.tabBlocks}</button>
        <button type="button" aria-pressed={leftTab === 'ready'} onclick={() => (leftTab = 'ready')} data-left-tab="ready">{t.patterns.tabReady}</button>
        <button type="button" aria-pressed={leftTab === 'tree'} onclick={() => (leftTab = 'tree')} data-left-tab="tree">{t.patterns.tabTree}</button>
      </div>
      {#if leftTab === 'tree'}
        <PageTree blocks={page?.blocks ?? []} {selected} onselect={selectFromTree} onmove={move} />
      {:else if leftTab === 'ready'}
        <ReadyParts onpick={addPattern} {mine} onmine={(part) => addCopies(part.blocks)} onforget={forgetPart} />
      {:else}
      <input type="search" class="find" placeholder={t.app.blockSearch} aria-label={t.app.blockSearch} bind:value={blockQuery} data-block-search />
      {#each blockGroups as group (group.id)}
        <details class="blocks" open data-block-group={group.id}>
          <summary>{t.blockGroups[group.id] ?? group.id}</summary>
          <ul class="library">
            {#each group.types as type (type)}
              <li>
                <button
                  type="button"
                  draggable="true"
                  title={blockNeeds(type) ? t.staticMarks[blockNeeds(type) ?? ''] : (t.blockHints[type] ?? '')}
                  data-needs-server={blockNeeds(type) ?? undefined}
                  ondragstart={(e) => {
                    e.dataTransfer?.setData('application/x-uhlaka-type', type);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onclick={() => add(type)}
                  data-add={type}>{t.blockNames[type] ?? t.types[type] ?? type}{#if blockNeeds(type)}<span class="needs-server" aria-label={t.staticMarks.badge}>!</span>{/if}</button>
              </li>
            {/each}
            {#each group.extensions as one (one.id)}
              <li>
                <button
                  type="button"
                  draggable="true"
                  title={one.label}
                  ondragstart={(e) => {
                    e.dataTransfer?.setData('application/x-uhlaka-type', `extension:${one.id}`);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onclick={() => add('extension', { block: one.id })}
                  data-add-extension={one.id}>{one.label}</button>
              </li>
            {/each}
          </ul>
        </details>
      {:else}
        <p class="hint" data-no-block>{t.app.noBlock}</p>
      {/each}
      <p class="hint">{t.app.blocksHint}</p>
      {/if}
    </aside>

    <main class="canvas">
      <iframe bind:this={frame} src="/preview" title={page.title} style:max-width={WIDTHS[device]} data-showing={device}></iframe>
    </main>

    <aside class="right">
      {#if design}
        <DesignPanel
          part={design}
          site={site.site}
          siteStyle={site.siteStyle}
          ready={site.siteStyles}
          readyFrom={site.siteStylesFrom ?? {}}
          changed={site.siteStyleChanged}
          pages={pagesIn(site.site, site.site.language, site.pages)}
          lists={menuLists}
          sections={site.sections}
          shop={site.shop.on}
          accounts={site.visitorAccounts}
          handPicked={page ? countFreeColors(page.blocks) : 0}
          bind:templateType
          bind:templateTab
          ontype={showTemplate}
          custom={site.templates}
          categories={Object.fromEntries(types.map((ty) => [ty.id, [...new Set((site?.entries[ty.id] ?? []).flatMap((e) => e.categories ?? []))]]))}
          brought={broughtTemplates}
          onpage={(id) => ((design = ''), edit(id, `template:${id}`))}
          onsitepage={(id) => ((design = ''), edit(id, `${SITE_PAGE_KIND}${id}`))}
          onpart={(part) => openDesign(part)}
          onsite={editSite}
          onsitestyle={editSiteStyle}
          onchoose={chooseSiteStyle}
          trying={tryingStyle}
          ontry={tryStyle}
          onpublish={publishSiteStyle}
          proposing={proposal !== null}
        />
      {:else if notesOpen && !designing}
        {#key `${kind}/${page.slug}`}
          <NotesPanel slug={page.slug} {kind} {notes} blocks={page.blocks} {selected} me={site.me.id} people={site.people} mails={site.accounts} onselect={selectFromTree} onchange={tookNotes} onclose={() => (notesOpen = false)} />
        {/key}
      {:else if block && def}
        <h2>{t.types[block.type] ?? block.type}</h2>
        {#key block.id}
          <BlockTools
            {block}
            onnote={designing ? undefined : () => showNotes()}
            onpaste={pasteBlock}
            onstyle={(style) =>
              patch(block.id, (b) => {
                const { style: _old, ...rest } = b;
                return Object.keys(style).length ? { ...rest, style } : rest;
              })}
            onkeep={(name) => keepPart(block, name)}
          />
        {/key}
        <div class="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'content'} onclick={() => (tab = 'content')}>{t.inspector.content}</button>
          <button type="button" role="tab" aria-selected={tab === 'style'} onclick={() => (tab = 'style')}>{t.inspector.style}</button>
        </div>
        {#if tab === 'content' && block.type === 'group'}
          {#key block.id}
            <GroupPanel {block} siteStyle={site.siteStyle} onpatch={(change) => patch(block.id, change)} />
          {/key}
        {:else if tab === 'content' && block.type === 'tabs'}
          {#key block.id}
            <TabsPanel {block} onpatch={(change) => patch(block.id, change)} />
          {/key}
        {:else if tab === 'content'}
          {#key block.id}
            <Fields
              fields={block.type === 'extension' && !extensionBlocks.find((one) => one.id === block.content.block)?.asks ? withoutTest(def.fields) : def.fields}
              content={block.content}
              sources={types}
              sections={site.sections.filter((one) => !sectioning || one.slug !== page?.slug)}
              forms={site.forms}
              blocks={extensionBlocks}
              onform={owner ? openForm : undefined}
              {parts}
              onchange={(path, value) => patch(block.id, (b) => ({ ...b, content: setPath(b.content, path, value) }))}
            />
          {/key}
          <ExtensionTools extensions={proposal ? [] : site.extensions} on="block" languages={siteLanguages} onrun={runOnBlock} />
          {#key block.id}
            <FromPanel
              {block}
              types={designed ? [designed] : type ? [type] : sectioning ? types : []}
              onfrom={(from) =>
                patch(block.id, (b) => {
                  const { from: _old, ...rest } = b;
                  return from ? { ...rest, from } : rest;
                })}
            />
            <WhoPanel
              {block}
              language={site.site.language}
              languages={[site.site.language, ...site.site.languages]}
              onwho={(who) =>
                patch(block.id, (b) => {
                  const { who: _old, ...rest } = b;
                  return who ? { ...rest, who } : rest;
                })}
            />
          {/key}
        {:else}
          {#key block.id}
            <StylePanel
              {block}
              siteStyle={site.siteStyle}
              phone={device === 'phone'}
              onstyle={(style: BlockStyle) =>
                patch(block.id, (b) => {
                  const { style: _old, ...rest } = b;
                  return Object.keys(style).length ? { ...rest, style } : rest;
                })}
              onvariant={(variant) =>
                patch(block.id, (b) => {
                  const { variant: _old, ...rest } = b;
                  return variant ? { ...rest, variant } : rest;
                })}
            />
          {/key}
        {/if}
      {:else if sitePage}
        <h2>{t.sitePages.names[sitePage]}</h2>
        <p class="hint">{t.sitePages.intro[sitePage]}</p>
        <p class="hint">{t.sitePages.own}</p>
        {#if site.templates[kind]?.custom}
          <button type="button" class="danger" onclick={removePage} data-site-page-reset>{t.sitePages.reset}</button>
          <small>{t.design.resetHint}</small>
        {/if}
      {:else if designed}
        {#if designedCategory}
          {const shownCategory = $derived((site.entries[designed.id] ?? []).flatMap((e) => e.categories ?? []).find((c) => slugify(c) === designedCategory) ?? designedCategory)}
          <h2>{say(t.design.headingCategory, { singular: designed.singular.toLowerCase(), category: shownCategory })}</h2>
          <p class="hint">{say(t.design.introCategory, { name: designed.name })}</p>
        {:else}
          <h2>{say(t.design.heading, { singular: designed.singular.toLowerCase() })}</h2>
          <p class="hint">{say(t.design.intro, { name: designed.name })}</p>
        {/if}
        {#if site.templates[designedCategory ? `${designed.id}@${designedCategory}` : designed.id]?.custom && site.site.languages.some((l) => l !== site?.site.language)}
          {#key kind}<TemplateWords id={designedCategory ? `${designed.id}@${designedCategory}` : designed.id} languages={site.site.languages.filter((l) => l !== site?.site.language)} onlists={(lists) => site && (site = { ...site, ...lists })} />{/key}
        {/if}
        {#if site.templates[designedCategory ? `${designed.id}@${designedCategory}` : designed.id]?.custom}
          <button type="button" class="danger" onclick={removePage} data-design-reset>{designedCategory ? t.design.resetCategory : t.design.reset}</button>
          <small>{t.design.resetHint}</small>
        {/if}
      {:else}
        <h2>{type ? type.singular : sectioning ? t.sections.one : t.inspector.page}</h2>
        <label class="field">
          <span>{t.inspector.title}</span>
          <input type="text" maxlength="200" value={page.title} oninput={(e) => page && e.currentTarget.value.trim() && change({ ...page, title: e.currentTarget.value }, { step: false })} />
        </label>
        <label class="field">
          <span>{t.inspector.description}</span>
          <textarea rows="3" maxlength="300" value={page.description} placeholder={type && 'date' in page ? postDescription({ ...page, description: '' }) : pageDescription({ ...(page as Page), description: '' })} data-description oninput={(e) => page && change({ ...page, description: e.currentTarget.value }, { step: false, redraw: false })}></textarea>
          <small>{t.inspector.descriptionHint}</small>
        </label>
        {#if !sectioning}
          {const entry = $derived(type && 'date' in page ? page : null)}
          <SeoPanel
            seo={page}
            title={page.slug || entry ? `${page.title} · ${site.site.name}` : site.site.name}
            description={entry ? postDescription(entry) : pageDescription(page as Page)}
            address={`${site.site.url || ''}${type && entry ? (translation ? entryPath(typeIn(site.site, type, translation.language), page.slug.slice(prefixOf(translation.language).length + 1)) : entryPath(type, page.slug)) : pagePath(page.slug)}`}
            fallback={entry?.cover ?? site.site.shareImage ?? null}
            suggestions={linkSuggestions(page.blocks, linkTargets, type && entry ? entryPath(type, page.slug) : pagePath(page.slug))}
            translation={!!translation}
            onchange={(seo) => page && change({ ...page, ...seo }, { step: false, redraw: false })}
          />
        {/if}
        {#if type && 'date' in page && translation}
          {const post = $derived(page)}
          {const within = $derived(translation)}
          {const languageLabel = $derived(languageName(within.language))}
          <label class="field">
            <span>{say(t.inspector.address, { language: languageLabel })}</span>
            <input
              type="text"
              value={post.slug.slice(prefixOf(within.language).length + 1)}
              onchange={(e) => site && change({ ...post, slug: slugIn(site.site, within.language, slugify(e.currentTarget.value) || within.of) }, { step: false, redraw: false })}
              data-translation-address
            />
          </label>
          <label class="field">
            <span>{t.posts.excerpt}</span>
            <textarea rows="3" maxlength="400" value={post.excerpt} oninput={(e) => change({ ...post, excerpt: e.currentTarget.value }, { step: false, redraw: false })} data-post-excerpt></textarea>
          </label>
          {#if post.cover}
            {const cover = $derived(post.cover)}
            <label class="field">
              <span>{say(t.ctypes.coverAlt, { language: languageLabel })}</span>
              <input type="text" maxlength="300" value={cover.alt} onchange={(e) => change({ ...post, cover: { ...cover, alt: e.currentTarget.value } }, { step: false })} data-cover-alt />
            </label>
          {/if}
          {#each type.fields.filter((f) => f.kind === 'text' || f.kind === 'longtext') as field (field.key)}
            <label class="field">
              <span>{field.label}</span>
              {#if field.kind === 'longtext'}
                <textarea rows="3" maxlength="2000" value={String(post.fields[field.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [field.key]: e.currentTarget.value } }, { step: false })} data-entry-field={field.key}></textarea>
              {:else}
                <input type="text" maxlength="300" value={String(post.fields[field.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [field.key]: e.currentTarget.value } }, { step: false })} data-entry-field={field.key} />
              {/if}
            </label>
          {/each}
          <!-- A repeating group's words, item by item (ADR 0109 d2): the rest of each item is the main entry's. -->
          {#each type.fields.filter((f) => f.kind === 'group') as group (group.key)}
            {const items = $derived(Array.isArray(post.fields[group.key]) ? (post.fields[group.key] as Record<string, unknown>[]) : [])}
            {#each items as item, i (i)}
              {#each (group.fields ?? []).filter((f) => f.kind === 'text' || f.kind === 'longtext') as inner (inner.key)}
                <label class="field">
                  <span>{group.label} {i + 1}: {inner.label}</span>
                  <input type="text" maxlength={inner.kind === 'longtext' ? 2000 : 300} value={String(item[inner.key] ?? '')} onchange={(e) => change({ ...post, fields: { ...post.fields, [group.key]: items.map((one, j) => (j === i ? { ...one, [inner.key]: e.currentTarget.value } : one)) } }, { step: false })} data-entry-group-word={`${group.key}.${i}.${inner.key}`} />
                </label>
              {/each}
            {/each}
          {/each}
          {#if within.split}
            <p class="hint" data-split-note>{say(t.ctypes.splitEntryNote, { language: languageLabel })}</p>
          {:else}
            <p class="hint">{t.ctypes.translationNote}</p>
            <button type="button" onclick={splitPage} data-split>{say(t.ctypes.splitEntry, { language: languageLabel })}</button>
            <small>{t.ctypes.splitEntryHint}</small>
          {/if}
        {:else if type && 'date' in page}
          {const post = $derived(page)}
          {#if staff && !type.sells}
            <label class="field">
              <span>{t.inspector.pageAddress}</span>
              <input type="text" value={post.slug} onchange={(e) => moveEntry(e.currentTarget)} data-entry-address />
              <small>{t.inspector.pageAddressHint}</small>
            </label>
          {/if}
          {#if type.dated}
          <label class="field">
            <span>{t.posts.date}</span>
            <input type="date" value={post.date} onchange={(e) => e.currentTarget.value && change({ ...post, date: e.currentTarget.value }, { step: false })} data-post-date />
          </label>
          {/if}
          {#if type.categories}
          <label class="field">
            <span>{t.posts.categories}</span>
            <input
              type="text"
              value={post.categories.join(', ')}
              onchange={(e) => change({ ...post, categories: e.currentTarget.value.split(',').map((c) => c.trim()).filter(Boolean) }, { step: false })}
              data-post-categories
            />
            <small>{t.posts.categoriesHint}</small>
          </label>
          <label class="field">
            <span>{t.posts.tags}</span>
            <input
              type="text"
              value={post.tags.join(', ')}
              onchange={(e) => change({ ...post, tags: e.currentTarget.value.split(',').map((c) => c.trim()).filter(Boolean) }, { step: false })}
              data-post-tags
            />
            <small>{t.posts.tagsHint}</small>
          </label>
          {/if}
          <label class="field">
            <span>{t.posts.excerpt}</span>
            <textarea rows="3" maxlength="400" value={post.excerpt} oninput={(e) => change({ ...post, excerpt: e.currentTarget.value }, { step: false, redraw: false })} data-post-excerpt></textarea>
            <small>{t.posts.excerptHint}</small>
          </label>
          {#if !type.dated}
          <label class="field">
            <span>{t.posts.order}</span>
            <input
              type="number"
              min="0"
              max={MAX_ORDER}
              step="1"
              value={post.order ?? ''}
              onchange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                const { order: _old, ...rest } = post;
                change(Number.isInteger(n) && n >= 0 && n <= MAX_ORDER ? { ...rest, order: n } : rest, { step: false });
              }}
              data-post-order
            />
            <small>{t.posts.orderHint}</small>
          </label>
          {/if}
          <div class="field">
            <ImageField label={t.posts.cover} value={post.cover} onchange={(cover) => change({ ...post, cover: cover.src ? cover : null }, { step: false })} />
          </div>
          <EntryFieldsForm {type} {types} entries={site.entries} own={post.slug} values={post.fields} issues={fieldIssues} onchange={(fields) => change({ ...post, fields }, { step: false })} />
          {#if type.sells && site.shop.on}
            <ProductForm product={post.product} shop={site.shop} kind={type.id} slug={post.slug} onchange={(product) => change({ ...post, product }, { step: false })} />
          {/if}
          {const entry = $derived(info as PostInfo | undefined)}
          {#if staff && site.accounts}
            <label class="field">
              <span>{t.review.author}</span>
              <select value={entry?.author ?? ''} onchange={(e) => setAuthor(e.currentTarget.value)} data-entry-author>
                <option value="">{t.review.nobody}</option>
                {#each site.people as person (person.id)}<option value={person.id}>{person.name}</option>{/each}
              </select>
            </label>
          {/if}
          {#if staff && entry?.review?.state === 'waiting'}
            <label class="field">
              <span>{t.review.note}</span>
              <textarea rows="3" maxlength="500" bind:value={returnNote} data-review-note></textarea>
            </label>
            <button type="button" onclick={() => returnReview(returnNote).then(() => (returnNote = ''))} data-review-back>{t.review.back}</button>
          {/if}
          {#if contributor && entry?.review?.state === 'returned'}
            <p class="hint" data-review-returned>{say(t.review.returnedNote, { note: entry.review.note })}</p>
          {:else if contributor && entry?.review?.state === 'waiting'}
            <p class="hint">{t.review.sent}</p>
          {:else if contributor && entry?.published}
            <p class="hint" data-review-published>{t.review.published}</p>
          {/if}
        {:else if 'inMenu' in page && translation}
          {const within = $derived(translation)}
          {const languageLabel = $derived(languageName(within.language))}
          {#if !sectioning}
          <label class="field">
            <span>{say(t.inspector.address, { language: languageLabel })}</span>
            <input
              type="text"
              value={page.slug.slice(prefixOf(within.language).length + 1)}
              disabled={within.of === ''}
              onchange={(e) => page && site && change({ ...page, slug: slugIn(site.site, within.language, slugify(e.currentTarget.value) || within.of) }, { step: false, redraw: false })}
              data-translation-address
            />
          </label>
          {/if}
          {#if within.split}
            <p class="hint" data-split-note>{say(t.inspector.splitNote, { language: languageLabel })}</p>
          {:else}
            <p class="hint">{t.inspector.translationNote}</p>
            <button type="button" onclick={splitPage} data-split>{say(t.inspector.split, { language: languageLabel })}</button>
            <small>{t.inspector.splitHint}</small>
          {/if}
        {:else if sectioning}
          {const info = $derived(site.sections.find((one) => one.slug === page?.slug))}
          <p class="hint" data-section-used>{t.sections.usedOn}: {info?.usedOn.length ? info.usedOn.join(', ') : t.sections.unused}</p>
          <PopupPanel
            popup={(page as Page).popup}
            name={page.title}
            layouts={site.site.layouts ?? READY_LAYOUTS}
            pages={site.pages.filter((p) => !p.translated && languageOf(site!.site, p.slug) === site!.site.language)}
            onchange={(popup) => {
              if (!page) return;
              const { popup: _was, ...rest } = page as Page;
              change(popup ? { ...rest, popup } : rest, { step: false, redraw: false });
            }}
          />
        {:else if 'inMenu' in page}
          {#if kind === 'page' && page.slug !== '' && !proposal}
            <label class="field">
              <span>{t.inspector.pageAddress}</span>
              <input type="text" value={page.slug} onchange={(e) => movePage(e.currentTarget)} data-page-address />
              <small>{t.inspector.pageAddressHint}</small>
            </label>
          {/if}
          <label class={['check', { off: site.site.menu !== null }]} title={site.site.menu !== null ? t.inspector.inMenuOff : undefined}>
            <input type="checkbox" disabled={site.site.menu !== null} checked={page.inMenu} onchange={(e) => page && 'inMenu' in page && change({ ...page, inMenu: e.currentTarget.checked }, { step: false })} />
            <span>{t.inspector.inMenu}</span>
          </label>
          <label class="field">
            <span>{t.layouts.pick}</span>
            <select value={page.layout ?? STANDARD} onchange={(e) => page && 'inMenu' in page && change({ ...page, layout: e.currentTarget.value === STANDARD ? undefined : e.currentTarget.value })} data-page-layout>
              {#each site.site.layouts ?? READY_LAYOUTS as layout (layout.id)}<option value={layout.id}>{layoutName(layout)}</option>{/each}
            </select>
          </label>
          {#if page.blocks[0]?.type === 'hero'}
            <label class="field">
              <span>{t.inspector.over}</span>
              <select value={page.over === undefined ? '' : page.over ? 'yes' : 'no'} onchange={(e) => page && 'inMenu' in page && change({ ...page, over: e.currentTarget.value === '' ? undefined : e.currentTarget.value === 'yes' })} data-page-over>
                <option value="">{t.inspector.overStyle}</option>
                <option value="yes">{t.inspector.overYes}</option>
                <option value="no">{t.inspector.overNo}</option>
              </select>
              <small>{t.inspector.overHint}</small>
            </label>
          {/if}
        {/if}
        {#if freeOnPage > 0}
          <p class="hint">{say(t.style.free, { count: freeOnPage })}</p>
          <button type="button" onclick={() => page && setBlocks(resetToSiteStyle(page.blocks))}>{t.style.resetPage}</button>
        {/if}
        <p class="hint">{t.inspector.nothing}</p>
        <ExtensionTools extensions={proposal ? [] : site.extensions} on="page" languages={siteLanguages} onrun={runOnPage} oneach={everyLanguage && staff ? runEveryLanguage : undefined} />
        {#if !designing && !sectioning && !translation && !contributor && !proposal}
          {#key `${kind}/${page.slug}`}<Schedule slug={page.slug} {kind} />{/key}
          {#if kind === 'page' && page.slug !== ''}{#key page.slug}<PageLock slug={page.slug} />{/key}{/if}
          {#if type}{#key `${kind}/${page.slug}`}<PageLock slug={page.slug} type={kind} />{/key}{/if}
          {#if type || kind === 'page'}{#key `${kind}/${page.slug}`}<PreviewLink slug={page.slug} {kind} stopper={staff} />{/key}{/if}
          {#if type || page.slug !== ''}{#key `${kind}/${page.slug}`}<Audience kind={type ? 'entry' : 'page'} key={type ? `${kind}/${page.slug}` : page.slug} />{/key}{/if}
        {/if}
        {#if !designing && !(type && translation)}
          {#key `${kind}/${page.slug}`}<Versions slug={page.slug} {kind} onrestore={(doc) => change(doc)} />{/key}
        {/if}
        {#if !designing && !sectioning && !translation && (type || (kind === 'page' && staff))}
          <button type="button" onclick={() => page && duplicatePage(page.slug, kind)} title={t.app.duplicateHint} data-duplicate-page>{t.app.duplicate}</button>
        {/if}
        {#if (type || page.slug !== '') && !(contributor && info?.published)}
          {#if usedBy.length}<p class="hint" data-used-by>{say(t.ctypes.usedBy, { count: usedBy.length, titles: usedBy.join(', ') })}</p>{/if}
          <button type="button" class="danger" onclick={removePage}>{translation ? say(t.inspector.deleteTranslation, { language: languageName(translation.language) }) : sectioning ? t.sections.delete : !type ? t.inspector.deletePage : kind === POSTS_TYPE ? t.posts.deletePost : t.ctypes.deleteEntry}</button>
        {/if}
      {/if}
      {#if failure && saving !== 'error'}<p class="bad" role="alert">{failure}</p>{/if}
    </aside>
    </div>
  </div>
{/if}

<style>
  .conflict { position: fixed; z-index: 50; top: 4.5rem; left: 50%; translate: -50% 0; width: min(32rem, calc(100vw - 2rem)); display: grid; gap: var(--sp-2); padding: var(--sp-4); border-radius: var(--shape-lg); background: var(--surface-high); color: var(--on-surface); border: 1px solid var(--outline-variant); box-shadow: var(--elev-3); }
  .conflict h2 { margin: 0; font-size: var(--size-l); text-transform: none; letter-spacing: normal; }
  .conflict p { margin: 0; }
  .conflict .choices { display: flex; gap: var(--sp-2); justify-content: flex-end; }
  .move-link { margin: 0; padding: 0; border: 0; background: none; color: var(--primary); text-decoration: underline; cursor: pointer; font: inherit; }
  /* Everything below is drawn with the admin's tokens (src/admin/tokens.css, ADR 0084): roles and steps, never values. */
  :global(html, body) { height: 100%; margin: 0; }
  :global(body) { --under: var(--surface); font: var(--body-m); color: var(--on-surface); background: var(--surface); -webkit-font-smoothing: antialiased; }
  :global(*) { box-sizing: border-box; }
  :global(:focus-visible) { outline: 3px solid var(--primary); outline-offset: 2px; }
  .notice { margin: var(--sp-16) auto; max-width: 30rem; text-align: center; }
  .admin { display: grid; height: 100vh; grid-template-columns: 13.5rem 1fr; }
  .admin.building { grid-template-columns: 1fr; }
  .rail[hidden] { display: none; }
  /* The menu at the side: a light surface, a pill behind the screen you are on. */
  .rail { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-3); overflow-y: auto; background: var(--surface-low); color: var(--on-surface-variant); }
  .rail .group { margin: var(--sp-4) var(--sp-4) var(--sp-1); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  .rail .site + .group { margin-top: var(--sp-1); }
  /* The name of the first group leads to all the types: it looks like the other names, and shows it can be pressed. */
  :global(.editor .rail button.group) { min-height: 0; margin: var(--sp-1) var(--sp-4) var(--sp-1); padding: var(--sp-1) 0; border-radius: var(--shape-xs, 4px); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; }
  :global(.editor .rail button.group:hover) { text-decoration: underline; background: none !important; }
  :global(.editor .rail button.group[aria-current='page']) { background: none; color: var(--on-surface); }
  /* A type, and its gear at the end: the fields are a click away, never in Tools. */
  .rail .type { display: flex; align-items: center; }
  :global(.editor .rail .type button:first-child) { flex: 1; min-width: 0; }
  :global(.editor .rail .type button.gear) { flex: none; justify-content: center; width: var(--target); padding: 0; opacity: 0.7; }
  :global(.editor .rail .type button.gear:hover) { opacity: 1; }
  :global(.editor .rail button.new-type) { color: var(--primary); }
  .rail .me { padding: 0 var(--sp-4); color: var(--on-surface-variant); font: var(--body-s); overflow-wrap: anywhere; }
  .rail .site { display: grid; gap: 2px; padding: var(--sp-2) var(--sp-4) var(--sp-3); margin-bottom: var(--sp-2); border-radius: var(--shape-md); color: var(--on-surface); font: var(--title-m); text-decoration: none; overflow-wrap: anywhere; }
  .rail .site small { font: var(--body-s); color: var(--on-surface-variant); }
  .rail .site:hover { background: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  .rail .site:hover small { text-decoration: underline; }
  .out { display: inline-flex; align-items: center; min-height: var(--target); padding: 0 var(--sp-4); border: 1px solid var(--outline); border-radius: var(--shape-full); color: var(--primary); font: var(--label-l); text-decoration: none; white-space: nowrap; }
  .out:hover { background: color-mix(in oklch, var(--primary) var(--state-hover), transparent); }
  :global(.editor .rail button) { justify-content: flex-start; gap: var(--sp-3); min-height: var(--target); padding: 0 var(--sp-4); border: 0; border-radius: var(--shape-full); background: none; color: var(--on-surface-variant); font: var(--label-l); text-align: start; }
  :global(.editor .rail button:hover:not(:disabled):not([aria-current='page'])) { background: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  :global(.editor .rail button[aria-current='page']) { background: var(--secondary-container); color: var(--on-secondary-container); font-weight: 650; }
  :global(.editor .screen) { overflow-y: auto; padding: var(--sp-6) var(--sp-8); }
  .stack { min-width: 0; overflow-y: auto; }
  .to-check { margin: 0 var(--sp-8) var(--sp-8); }
  /* Settings: one column at reading width, each group of settings a card of its own. */
  .settings { max-width: 46rem; }
  .settings :global(h3) { margin-top: var(--sp-6); padding-top: var(--sp-5); border-top: 1px solid var(--outline-variant); font: var(--title-m); }
  :global(.editor .bar button.on) { background: var(--secondary-container); border-color: transparent; color: var(--on-secondary-container); }
  .stack > :global(.screen) { overflow-y: visible; }
  /* The message at the bottom. */
  .toast.published { gap: var(--sp-3); z-index: 40; }
  /* In the flow above the screen, not over it: it covers nothing. */
  .nudge { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); margin: 0; padding: var(--sp-2) var(--sp-8); background: var(--secondary-container); color: var(--on-secondary-container, var(--on-surface)); border-bottom: 1px solid var(--outline-variant); font-size: var(--size-s); }
  .nudge span { flex: 1 1 20rem; }
  .nudge button { min-height: 0; padding: var(--sp-1) var(--sp-2); border: 0; background: none; color: var(--primary); font-weight: 700; cursor: pointer; }
  .main { display: flex; flex-direction: column; min-width: 0; height: 100vh; }
  .content { flex: 1; min-height: 0; overflow-y: auto; }
  .topbar { display: flex; align-items: center; gap: var(--sp-3); min-height: 3.5rem; padding: var(--sp-2) var(--sp-6); border-bottom: 1px solid var(--outline-variant); background: var(--surface); }
  .topbar .brand { color: var(--primary); font: var(--title-m); font-weight: 800; }
  .topbar .where { font: var(--title-s); }
  .proposal { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); padding: var(--sp-2) var(--sp-4); background: var(--warning-container); color: var(--on-warning-container); }
  .closed-note { margin: 0; padding: var(--sp-1) var(--sp-3); border-inline-start: 3px solid var(--warning); background: var(--warning-container); color: var(--on-surface); font-size: var(--size-s); }
  .topbar .grow { flex: 1; }
  .topbar .alone { padding: var(--sp-1) var(--sp-3); border: 1px solid var(--warning); border-radius: var(--shape-full); background: var(--warning-container); color: var(--on-surface); font: var(--label-l); white-space: nowrap; }
  :global(.editor .toast button.text) { min-height: 0; padding: 0 var(--sp-2); border: 0; color: var(--inverse-primary, var(--primary-container)); font-weight: 700; }
  .toast { position: fixed; inset-block-end: var(--sp-4); inset-inline-end: var(--sp-4); display: flex; align-items: center; min-height: 48px; padding: var(--sp-2) var(--sp-4); border-radius: var(--shape-xs); background: var(--inverse-surface); color: var(--inverse-on-surface); box-shadow: var(--elev-3); }
  .builder { display: grid; min-width: 0; height: 100vh; grid-template: 'bar bar bar' auto 'left canvas right' 1fr / 15rem 1fr 20rem; }
  .builder[hidden] { display: none; }
  .doc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 16rem; font: var(--title-s); }
  .bar { grid-area: bar; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-4); background: var(--surface-lowest); border-bottom: 1px solid var(--outline-variant); }
  .grow { flex: 1; }
  .sep { width: 1px; align-self: stretch; background: var(--outline-variant); }
  .status, .state { color: var(--on-surface-variant); font: var(--body-s); }
  .status[data-state='error'] { color: var(--error); }
  .left, .right { --under: var(--surface-lowest); overflow-y: auto; padding: var(--sp-4); background: var(--surface-lowest); }
  .left { grid-area: left; border-right: 1px solid var(--outline-variant); }
  .right { grid-area: right; border-left: 1px solid var(--outline-variant); }
  .canvas { grid-area: canvas; padding: var(--sp-4); min-width: 0; background: var(--surface-container); }
  .canvas { display: grid; justify-items: center; }
  iframe { width: 100%; height: 100%; border: 1px solid var(--outline-variant); border-radius: var(--shape-md); background: var(--surface-lowest); box-shadow: var(--elev-1); transition: max-width var(--dur-medium-2) var(--ease-standard); }
  /* Segmented buttons: the devices, light and dark. */
  .devices { display: inline-flex; }
  .devices button { border-radius: 0; margin-inline-start: -1px; padding: 0 var(--sp-3); color: var(--on-surface); }
  .devices button:first-child { border-start-start-radius: var(--shape-full); border-end-start-radius: var(--shape-full); padding-inline-start: var(--sp-4); }
  .devices button:last-child { border-start-end-radius: var(--shape-full); border-end-end-radius: var(--shape-full); padding-inline-end: var(--sp-4); }
  .devices button[aria-pressed='true'] { background: var(--secondary-container); color: var(--on-secondary-container); position: relative; }
  h2 { margin: var(--sp-5) 0 var(--sp-2); font: var(--label-m); letter-spacing: 0.04em; text-transform: uppercase; color: var(--on-surface-variant); }
  h2:first-child { margin-top: 0; }
  ul { list-style: none; margin: 0 0 var(--sp-3); padding: 0; display: grid; gap: var(--sp-1); }
  .library { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .left-tabs { display: flex; margin-bottom: var(--sp-3); }
  .left-tabs button { flex: 1; white-space: nowrap; }
  .left-tabs button:first-child, .left-tabs button:last-child { padding-inline: var(--sp-2); }
  .find { width: 100%; min-height: var(--target); margin-bottom: var(--sp-3); padding: 0 var(--sp-4); border: 0; border-radius: var(--shape-full); background: var(--surface-high); color: inherit; font: var(--body-m); }
  .blocks { margin-bottom: var(--sp-2); }
  .blocks summary { cursor: pointer; padding: var(--sp-1) 0; font: var(--title-s); color: var(--on-surface-variant); }
  .blocks .library { margin-top: var(--sp-1); }
  /* Buttons: pills, by weight. Outlined is the ordinary one; .primary is filled, .quiet is text. */
  :global(.editor button) { display: inline-flex; align-items: center; justify-content: center; gap: var(--sp-2); min-height: var(--target); padding: 0 var(--sp-4); border: 1px solid var(--outline); border-radius: var(--shape-full); background: transparent; color: var(--primary); font: var(--label-l); cursor: pointer; transition: background-color var(--dur-short-2) var(--ease-standard), box-shadow var(--dur-short-2) var(--ease-standard); }
  :global(.editor button:hover:not(:disabled)) { background-color: color-mix(in oklch, var(--primary) var(--state-hover), transparent); }
  :global(.editor button:active:not(:disabled)) { background-color: color-mix(in oklch, var(--primary) var(--state-pressed), transparent); }
  :global(.editor button:disabled) { cursor: default; color: color-mix(in oklch, var(--on-surface) var(--disabled-content), transparent); border-color: color-mix(in oklch, var(--on-surface) var(--disabled-container), transparent); }
  :global(.editor button.primary) { background: var(--primary); border-color: transparent; color: var(--on-primary); }
  :global(.editor button.primary:hover:not(:disabled)) { background: color-mix(in oklch, var(--on-primary) var(--state-hover), var(--primary)); box-shadow: var(--elev-1); }
  :global(.editor button.primary:disabled) { background: color-mix(in oklch, var(--on-surface) var(--disabled-container), transparent); color: color-mix(in oklch, var(--on-surface) var(--disabled-content), transparent); }
  :global(.editor button.quiet) { border-color: transparent; padding-inline: var(--sp-3); }
  :global(.editor button.danger) { border-color: transparent; color: var(--error); margin-top: var(--sp-4); }
  :global(.editor button.danger:hover:not(:disabled)) { background-color: color-mix(in oklch, var(--error) var(--state-hover), transparent); }
  /* The blocks to add: small cards, not pills. */
  .library button { width: 100%; height: 100%; min-height: var(--target); padding: var(--sp-2) var(--sp-3); justify-content: flex-start; border-color: var(--outline-variant); border-radius: var(--shape-sm); color: var(--on-surface); font: var(--body-m); text-align: start; line-height: 1.25; }
  .library button:hover:not(:disabled) { background-color: color-mix(in oklch, var(--on-surface) var(--state-hover), transparent); }
  /* A block a static host cannot answer (ADR 0086 d7): a small mark, the reason in its title. It can still be added. */
  .security-dot { width: 0.5rem; height: 0.5rem; margin-inline-start: auto; border-radius: 50%; background: var(--error); flex: none; }
  .library .needs-server { display: inline-grid; place-items: center; flex: none; width: 1.1rem; height: 1.1rem; margin-inline-start: auto; border-radius: 50%; background: var(--warning-container); color: var(--on-surface); font: var(--label-s); }
  /* Tabs: an indicator under the chosen one. */
  .tabs { display: flex; margin-bottom: var(--sp-4); border-bottom: 1px solid var(--outline-variant); }
  .tabs button { flex: 1; position: relative; min-height: 48px; border: 0; border-radius: 0; color: var(--on-surface-variant); font: var(--title-s); }
  .tabs button::after { content: ''; position: absolute; inset-inline: 25%; bottom: 0; height: 3px; border-radius: 3px 3px 0 0; background: var(--primary); transform: scaleX(0); transition: transform var(--dur-medium) var(--ease-decel); }
  .tabs button[aria-selected='true'] { color: var(--primary); }
  .tabs button[aria-selected='true']::after { transform: scaleX(1); }
  :global(.editor .field) { display: block; margin-bottom: var(--sp-4); }
  :global(.editor label > span, .editor legend) { display: block; margin-bottom: var(--sp-1); font: var(--label-m); color: var(--on-surface-variant); }
  /*
   * A field's label sits on its border, as in Material 3: it stays in the flow (a long one wraps, nothing is
   * cut), and its last line crosses the border. Its ground is half what is around the field (--under), half the field.
   */
  :global(.editor label:has(> span:first-child + :is(input[type='text'], input[type='email'], input[type='password'], input[type='number'], input[type='url'], input[type='date'], textarea, select)) > span) { display: table; position: relative; z-index: 1; max-width: calc(100% - var(--sp-6)); margin: 0 0 calc(-1 * var(--sp-2)) var(--sp-2); padding: 0 var(--sp-1); background: linear-gradient(to bottom, var(--under) 50%, var(--surface-lowest) 50%); }
  :global(.editor label:has(> span:first-child + :is(input, textarea, select)) :is(input, textarea, select)) { padding-top: var(--sp-3); }
  :global(.editor label:focus-within > span:first-child) { color: var(--primary); }
  :global(.editor label:has(> [aria-invalid='true']) > span:first-child) { color: var(--error); }
  /* Fields: outlined, the border doubles in the primary colour when you type. */
  :global(.editor input[type='text'], .editor input[type='email'], .editor input[type='password'], .editor input[type='number'], .editor input[type='url'], .editor input[type='date'], .editor textarea, .editor select) { width: 100%; min-height: var(--target); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline); border-radius: var(--shape-xs); background: var(--surface-lowest); color: var(--on-surface); font: var(--body-l); transition: border-color var(--dur-short-2) var(--ease-standard); }
  :global(.editor :is(input, textarea, select):hover:not(:disabled):not(:focus)) { border-color: var(--on-surface); }
  :global(.editor :is(input[type='text'], input[type='email'], input[type='password'], input[type='number'], input[type='url'], input[type='date'], textarea, select):focus-visible) { outline: 0; border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); }
  :global(.editor input[aria-invalid='true']) { border-color: var(--error); box-shadow: inset 0 0 0 1px var(--error); }
  :global(.editor input[type='checkbox'], .editor input[type='radio']) { width: 18px; height: 18px; accent-color: var(--primary); }
  :global(.editor textarea) { resize: vertical; }
  :global(.editor fieldset) { margin: 0; padding: var(--sp-3) var(--sp-4); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); }
  :global(.editor fieldset label) { display: block; margin-bottom: var(--sp-2); }
  :global(.editor .item) { padding-bottom: var(--sp-2); margin-bottom: var(--sp-3); border-bottom: 1px dashed var(--outline-variant); }
  :global(.editor .hint, .editor small) { display: block; color: var(--on-surface-variant); font: var(--body-s); }
  :global(.editor .bad) { color: var(--error); font: var(--body-s); }
  :global(.editor .own) { color: var(--warning); font-style: normal; margin-inline-start: var(--sp-1); }
  :global(.editor .custom) { display: flex; gap: var(--sp-1); margin-top: var(--sp-1); }
  :global(.editor .custom input[type='color']) { width: var(--target); min-height: var(--target); padding: 2px; border: 1px solid var(--outline); border-radius: var(--shape-xs); background: none; }
  .check { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .check span { margin: 0; }
  .check.off { opacity: 0.55; }
</style>
