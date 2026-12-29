import { describe, expect, test } from 'bun:test';
import { type AddressContext, addressFor, askedBy, atOf, hereOf } from '../src/admin/address.ts';

const owner: AddressContext = { types: ['posts', 'work'], extensions: ['bookings'], proposal: false, designer: true, staff: true };
const author: AddressContext = { ...owner, designer: false, staff: false };
const proposing: AddressContext = { ...owner, proposal: true };

describe('what is showing, as an address', () => {
  test('a screen, Design, a page open, or the pages', () => {
    expect(hereOf('media', '', null, 'page')).toBe('media');
    expect(hereOf('edit', 'header', { slug: 'about' }, 'page')).toBe('design/header');
    expect(hereOf('edit', '', { slug: 'about' }, 'page')).toBe('edit/page/about');
    expect(hereOf('edit', '', { slug: 'hello' }, 'posts')).toBe('edit/posts/hello');
    expect(hereOf('edit', '', null, 'page')).toBe('pages');
  });
});

describe('the address written', () => {
  const at = (hash: string) => ({ pathname: '/admin', search: '?x=1', hash });
  test('keeps the other parameters, reads as it is, and replaces the first', () => {
    expect(addressFor(at('#key=abc'), 'edit/page/about')).toEqual({ next: '/admin?x=1#key=abc&at=edit/page/about', replace: true });
    expect(addressFor(at(''), 'list:work')).toEqual({ next: '/admin?x=1#at=list:work', replace: true });
  });
  test('is pushed after another screen, replaces one that only asked for something new, and is not written twice', () => {
    expect(addressFor(at('#key=abc&at=media'), 'pages')).toEqual({ next: '/admin?x=1#key=abc&at=pages', replace: false });
    expect(addressFor(at('#at=new/page'), 'pages')?.replace).toBe(true);
    expect(addressFor(at('#key=abc&at=media'), 'media')).toBeNull();
  });
  test('is read back', () => {
    expect(atOf('#key=abc&at=edit/page/about')).toBe('edit/page/about');
    expect(atOf('#key=abc')).toBeNull();
  });
});

describe('what an address asks for', () => {
  test('the screens of the menu, a type\'s list, an extension\'s screen', () => {
    expect(askedBy('media', owner)).toEqual({ to: 'screen', view: 'media' });
    expect(askedBy('list:work', owner)).toEqual({ to: 'screen', view: 'list:work' });
    expect(askedBy('list:gone', owner)).toBeNull();
    expect(askedBy('ext:bookings/calendar', owner)).toEqual({ to: 'screen', view: 'ext:bookings/calendar' });
    expect(askedBy('ext:other/calendar', owner)).toBeNull();
    expect(askedBy('nowhere', owner)).toBeNull();
    expect(askedBy('settings', owner)).toEqual({ to: 'settings' });
  });
  test('a page, entry or section to edit, and the notes of one', () => {
    expect(askedBy('edit/page/about', owner)).toEqual({ to: 'edit', kind: 'page', slug: 'about' });
    expect(askedBy('edit/page', owner)).toEqual({ to: 'edit', kind: 'page', slug: '' });
    expect(askedBy('edit/posts/a/b', owner)).toEqual({ to: 'edit', kind: 'posts', slug: 'a/b' });
    expect(askedBy('notes/page/about', owner)).toEqual({ to: 'notes', kind: 'page', slug: 'about' });
  });
  test('Design, with the old names of the style', () => {
    expect(askedBy('design/header', owner)).toEqual({ to: 'design', part: 'header' });
    expect(askedBy('theme', owner)).toEqual({ to: 'design', part: 'style' });
    expect(askedBy('style', owner)).toEqual({ to: 'design', part: 'style' });
    expect(askedBy('design/nothing', owner)).toBeNull();
    expect(askedBy('design/header', author)).toBeNull();
  });
  test('something new, from the bar over the site', () => {
    expect(askedBy('new/page', owner)).toEqual({ to: 'new', wanted: 'page', view: 'pages' });
    expect(askedBy('new/page', author)).toBeNull();
    expect(askedBy('new/work', author)).toEqual({ to: 'new', wanted: 'work', view: 'list:work' });
    expect(askedBy('new/gone', owner)).toBeNull();
  });
  test('in a proposal, only what it may change (ADR 0166 d3)', () => {
    expect(askedBy('pages', proposing)).toEqual({ to: 'screen', view: 'pages' });
    expect(askedBy('edit/page/about', proposing)?.to).toBe('edit');
    expect(askedBy('design/header', proposing)?.to).toBe('design');
    expect(askedBy('design/templates', proposing)).toBeNull();
    expect(askedBy('design/templates', owner)?.to).toBe('design');
    expect(askedBy('edit/posts/hello', proposing)).toBeNull();
    expect(askedBy('settings', proposing)).toBeNull();
    expect(askedBy('new/work', proposing)).toBeNull();
  });
});
