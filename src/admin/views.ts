/** Which section of the admin is showing: a list, or the builder with one page or post open. */
export type View = 'settings' | 'pages' | 'sections' | 'forms' | 'layouts' | 'media' | 'trash' | 'proposals' | 'messages' | 'orders' | 'coupons' | 'giftcards' | 'reviews' | 'backups' | 'security' | 'check' | 'stats' | 'seo' | 'comments' | 'people' | 'me' | 'review' | 'notes' | 'types' | 'import' | 'export' | 'deploy' | 'extensions' | 'ready' | 'edit' | `list:${string}` | `ext:${string}`;

/** A type opened from the side menu (ADR 0094): '' for "+ New type", an id for its gear; `n` opens it again when asked twice; `from` is the screen to go back to. */
export type TypeAsked = { id?: string; n: number; from: View };

/** The canvas as a phone or a tablet shows the page: the same page, narrower. */
export const DEVICES = ['wide', 'tablet', 'phone'] as const;
export type Device = (typeof DEVICES)[number];
export const WIDTHS: Record<Device, string | undefined> = { wide: undefined, tablet: '820px', phone: '390px' };
