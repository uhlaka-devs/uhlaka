/**
 * A newsletter's issue drawn in HTML (ADR 0148 d5): the entry's title, words
 * and pictures, a button to its page and where to leave, in the colours and
 * type of the site's published style.
 *
 * The program draws it from what the site published, never the extension, as
 * it fills `{text}` (ADR 0115 d2). Mail programs read little CSS, so every
 * look is said on the element itself, in a table one column wide; nothing in
 * it runs, and nothing in it is the reader's own but the address where they
 * leave: a picture is the site's own address, the same for every reader, so
 * opening it tells nobody who read what (ADR 0001 d3).
 */
import { BLOCKS, type Block, type BlockDef, type Field, withoutRightAnswers } from './blocks.ts';
import type { RichText, Span } from './richtext.ts';
import { colorsFor, type SiteStyle } from './sitestyle.ts';
import { FONT_STACKS, type FontStack } from './style.ts';
import { isObject, safeHref, safeSrc } from './util.ts';

/** The colours and type an issue is drawn in. */
export interface MailLook {
  background: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  primary: string;
  onPrimary: string;
  body: string;
  heading: string;
  radius: string;
}

/** The look of a site with no style published: plain, readable, black on white. */
export const PLAIN_LOOK: MailLook = {
  background: '#f4f4f5',
  surface: '#ffffff',
  text: '#18181b',
  muted: '#52525b',
  border: '#e4e4e7',
  primary: '#18181b',
  onPrimary: '#ffffff',
  body: FONT_STACKS.system,
  heading: FONT_STACKS.system,
  radius: '6px',
};

/** A colour a mail program can draw: `#rgb`, `#rrggbb`, `rgb(…)` or a name; anything else is not used. */
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\)|[a-z]{3,20})$/i;
const colour = (value: unknown, fallback: string): string => (typeof value === 'string' && COLOUR.test(value.trim()) ? value.trim() : fallback);
/** A typeface by its stack: a face of the site's own is not in the reader's mail program, so the device's is used. */
const face = (value: unknown, fallback: string): string => (typeof value === 'string' && Object.hasOwn(FONT_STACKS, value) ? FONT_STACKS[value as FontStack] : fallback);

/**
 * The look of the site's published style, in its light colours when it has
 * them (most mail programs draw a message on white, and darken it themselves
 * when the reader asks).
 */
export function mailLook(style: SiteStyle | null): MailLook {
  if (!style) return PLAIN_LOOK;
  const scheme = (style.scheme ?? 'light') === 'light' || style.light ? 'light' : 'dark';
  const c = colorsFor(style, scheme);
  const radius = style.tokens.radius?.md;
  return {
    background: colour(c.surface, PLAIN_LOOK.background),
    surface: colour(c.background, PLAIN_LOOK.surface),
    text: colour(c.text, PLAIN_LOOK.text),
    muted: colour(c.muted, PLAIN_LOOK.muted),
    border: colour(c.border, PLAIN_LOOK.border),
    primary: colour(c.primary, PLAIN_LOOK.primary),
    onPrimary: colour(c['on-primary'], PLAIN_LOOK.onPrimary),
    body: face(style.tokens.font?.body, PLAIN_LOOK.body),
    heading: face(style.tokens.font?.heading, face(style.tokens.font?.body, PLAIN_LOOK.heading)),
    radius: typeof radius === 'string' && /^\d+(\.\d+)?(px|rem|em)$/.test(radius) ? radius.replace(/^(\d+(?:\.\d+)?)r?em$/, (_w, n: string) => `${Math.round(Number(n) * 16)}px`) : PLAIN_LOOK.radius,
  };
}

/** Text as HTML: every string escaped, so nothing a writer typed is ever markup. */
export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * The entry's blocks as HTML for a message: what {@link blocksMailText} says,
 * drawn. Rich text keeps its headings, lists, quotes, bold, italic and links;
 * a picture is drawn as wide as the message, with its `alt`; a link is a
 * button. A block not everyone sees, code and a Test's right answers are left
 * out, as from the text.
 */
export function blocksMailHtml(blocks: Block[], look: MailLook, origin = '', max = 400_000): string {
  const whole = (href: string): string => (/^\/(?!\/)/.test(href) && origin ? `${origin}${href}` : href);
  const p = `margin:0 0 16px;font-family:${look.body};font-size:16px;line-height:1.6;color:${look.text}`;
  const a = `color:${look.primary};text-decoration:underline`;
  const spans = (children: Span[]): string =>
    children
      .map((s) => {
        let out = escapeHtml(s.text);
        if (s.marks?.includes('code')) out = `<code style="font-family:${FONT_STACKS.mono};font-size:15px">${out}</code>`;
        if (s.marks?.includes('italic')) out = `<em>${out}</em>`;
        if (s.marks?.includes('bold')) out = `<strong>${out}</strong>`;
        const href = s.href && !s.href.startsWith('#') ? safeHref(whole(s.href)) : '';
        return href ? `<a href="${escapeHtml(href)}" style="${a}">${out}</a>` : out;
      })
      .join('');
  const heading = (level: number, inner: string): string => {
    const size = level <= 2 ? 24 : level === 3 ? 20 : 18;
    return `<h${level} style="margin:24px 0 12px;font-family:${look.heading};font-size:${size}px;line-height:1.3;color:${look.text}">${inner}</h${level}>`;
  };
  const pieces: string[] = [];
  const field = (name: string, kind: Field, value: unknown): void => {
    switch (kind.kind) {
      case 'text':
        if (typeof value === 'string' && value.trim() && !kind.code) pieces.push(name === 'title' ? heading(2, escapeHtml(value.trim())) : `<p style="${p}">${escapeHtml(value.trim()).replace(/\r?\n/g, '<br>')}</p>`);
        return;
      case 'richtext':
        for (const node of (value as RichText) ?? []) {
          if (node.type === 'list') {
            const tag = node.ordered ? 'ol' : 'ul';
            pieces.push(`<${tag} style="margin:0 0 16px;padding-left:24px;font-family:${look.body};font-size:16px;line-height:1.6;color:${look.text}">${node.items.map((item) => `<li style="margin:0 0 6px">${spans(item)}</li>`).join('')}</${tag}>`);
          } else if (node.type === 'quote') pieces.push(`<blockquote style="margin:0 0 16px;padding:4px 0 4px 16px;border-left:4px solid ${look.border};font-family:${look.body};font-size:17px;line-height:1.6;color:${look.muted}">${spans(node.children)}</blockquote>`);
          else if (node.type === 'heading') pieces.push(heading(node.level, spans(node.children)));
          else if (node.children.some((s) => s.text.trim())) pieces.push(`<p style="${p}">${spans(node.children)}</p>`);
        }
        return;
      case 'link': {
        const href = isObject(value) && typeof value.href === 'string' && !value.href.startsWith('#') ? safeHref(whole(value.href)) : '';
        if (href) pieces.push(mailButton(href, typeof value === 'object' && value && typeof (value as { label?: unknown }).label === 'string' && (value as { label: string }).label ? (value as { label: string }).label : href, look));
        return;
      }
      case 'image': {
        const src = isObject(value) && typeof value.src === 'string' ? safeSrc(whole(value.src)) : '';
        if (src && /^https?:\/\//.test(src)) {
          const alt = isObject(value) && typeof value.alt === 'string' ? value.alt.trim() : '';
          pieces.push(`<p style="margin:0 0 16px"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="552" style="display:block;width:100%;max-width:552px;height:auto;border:0;border-radius:${look.radius}"></p>`);
        }
        return;
      }
      case 'list':
        if (Array.isArray(value)) for (const item of value) if (isObject(item)) for (const [k, f] of Object.entries(kind.item)) field(k, f, item[k]);
        return;
      case 'table':
        if (isObject(value) && Array.isArray(value.rows))
          pieces.push(
            `<table role="presentation" cellpadding="6" cellspacing="0" style="width:100%;margin:0 0 16px;border-collapse:collapse;font-family:${look.body};font-size:15px;color:${look.text}">${(value.rows as unknown[][])
              .map((row) => `<tr>${(Array.isArray(row) ? row : []).map((cell) => `<td style="border:1px solid ${look.border}">${escapeHtml(String(cell ?? ''))}</td>`).join('')}</tr>`)
              .join('')}</table>`,
          );
        return;
      default:
        return;
    }
  };
  const walk = (list: Block[]): void => {
    for (const b of list) {
      if (b.who) continue;
      const def: BlockDef | undefined = BLOCKS[b.type];
      if (!def) continue;
      for (const [name, f] of Object.entries(def.fields)) field(name, f, b.content[name]);
      if (b.children) walk(b.children);
    }
  };
  walk(withoutRightAnswers(blocks));
  let html = '';
  for (const piece of pieces) {
    if (html.length + piece.length > max) break;
    html += piece;
  }
  return html;
}

/** A link drawn as the site's button: a table, as mail programs draw one. */
export function mailButton(href: string, label: string, look: MailLook): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="background:${look.primary};border-radius:${look.radius}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 22px;font-family:${look.body};font-size:16px;font-weight:600;color:${look.onPrimary};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

/** What an issue's message says around its words, in the reader's language. */
export interface IssueWords {
  /** The button to the issue's page: "Read it on the site". */
  read: string;
  /** Under the issue: "You receive this because you signed up on {site}." */
  why: string;
  /** The link where they leave: "Leave the newsletter". */
  leave: string;
}

/** The whole message: the site's name, the issue's title and words, its page, and where to leave. */
export function issueHtml(given: { site: string; title: string; body: string; link: string; unsubscribe: string; language: string; look: MailLook; words: IssueWords }): string {
  const { look, words } = given;
  const site = escapeHtml(given.site);
  const small = `margin:0 0 8px;font-family:${look.body};font-size:13px;line-height:1.5;color:${look.muted}`;
  const link = safeHref(given.link);
  const leave = safeHref(given.unsubscribe);
  return (
    `<!DOCTYPE html><html lang="${escapeHtml(given.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escapeHtml(given.title)}</title></head>` +
    `<body style="margin:0;padding:0;background:${look.background}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${look.background}"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">` +
    `<tr><td style="padding:0 24px 12px;font-family:${look.heading};font-size:15px;font-weight:600;color:${look.muted}">${site}</td></tr>` +
    `<tr><td style="padding:24px;background:${look.surface};border:1px solid ${look.border};border-radius:${look.radius}">` +
    `<h1 style="margin:0 0 20px;font-family:${look.heading};font-size:28px;line-height:1.25;color:${look.text}">${escapeHtml(given.title)}</h1>` +
    given.body +
    (link ? mailButton(link, words.read, look) : '') +
    `</td></tr>` +
    `<tr><td style="padding:16px 24px">` +
    `<p style="${small}">${escapeHtml(words.why.replace('{site}', given.site))}</p>` +
    (leave ? `<p style="${small}"><a href="${escapeHtml(leave)}" style="color:${look.muted};text-decoration:underline">${escapeHtml(words.leave)}</a></p>` : '') +
    `</td></tr></table></td></tr></table></body></html>`
  );
}
