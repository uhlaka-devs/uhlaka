/**
 * What a page shows the visitor signed in, and nobody else (ADR 0089 d5,
 * step 5): a part of an entry or a block an extension fills by the visitor's
 * id ("Your progress", "Courses of this visitor"). The page is built and
 * kept with a mark where it goes; the runtime puts the part there only in
 * the answer to a visitor signed in, which no cache keeps. The site draws it
 * in one closed shape, as a section of My account (d6): a title, rows of a
 * link, a state in words and a bar of how far.
 */
import { type AccountRow, type AccountSection, visitorMarkOf, VISITOR_MARKS } from '../core/index.ts';
import { escape } from './framed.ts';

/** A section drawn by the site from its rows; `empty` is said when it has none. */
export function sectionHtml(section: AccountSection, empty: string, attributes = ''): string {
  const row = (r: AccountRow): string =>
    `<li>${r.href ? `<a href="${escape(r.href)}">${escape(r.title)}</a>` : `<span>${escape(r.title)}</span>`}` +
    (r.state ? ` · <span class="account-state">${escape(r.state)}</span>` : '') +
    (r.progress !== null ? ` <progress class="account-progress" max="100" value="${r.progress}">${r.progress}%</progress>` : '') +
    `</li>`;
  const list = section.rows.length ? `<ul class="account-rows">${section.rows.map(row).join('')}</ul>` : `<p>${escape(section.empty || empty)}</p>`;
  return `<div class="account-section" data-account-section="${escape(section.id)}"${attributes}>${section.title ? `<h2>${escape(section.title)}</h2>` : ''}${list}</div>`;
}

/** Whether a built page holds a part for the visitor signed in. */
export const hasVisitorParts = (html: string): boolean => html.includes('<!--uhlaka:visitor ');

/**
 * The page with each mark replaced: by the part the extension gives for this
 * visitor (asked all at once), or by nothing when it gives none.
 */
export async function fillVisitorParts(html: string, ask: (extension: string, what: string, entry: string) => Promise<AccountSection | null>, empty: string): Promise<string> {
  const marks = [...new Set(html.match(VISITOR_MARKS) ?? [])];
  const drawn = new Map(
    await Promise.all(
      marks.map(async (mark): Promise<[string, string]> => {
        const at = visitorMarkOf(mark);
        const section = at ? await ask(at.extension, at.what, at.entry).catch(() => null) : null;
        return [mark, section ? sectionHtml(section, empty, ' data-visitor-part') : ''];
      }),
    ),
  );
  return html.replace(VISITOR_MARKS, (mark) => drawn.get(mark) ?? '');
}
