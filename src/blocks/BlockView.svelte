<script lang="ts">
/** One block: the wrapper every type shares, then the type's own component. */
import { type Block, BLOCKS, choiceCss, filledBlock, languageName, measureFor, shownIn, whoInWords, whoMarks } from '../core/index.ts';
import { COMPONENTS } from './components.ts';
import { getEntry, getMeasure, getSite, isEditing, marker, setMeasure } from './editing.ts';
import { wordsFor } from './words.ts';

/** The page's own choice of the header over its first block (ADR 0117 d5), given to that block only. */
let { block: given, over }: { block: Block; over?: 'yes' | 'no' } = $props();
/** Its fields filled from the entry it is drawn for and the site's own values (ADR 0107 d7). */
const entry = getEntry();
const block = $derived(given.from ? filledBlock(given, { entry: entry ? { post: entry.post, type: entry.type } : null, site: getSite()?.site ?? { name: '' } }, BLOCKS[given.type].fields) : given);
// The width this block runs at, for the pictures inside it (ADR 0005 d8).
const outer = getMeasure();
// svelte-ignore state_referenced_locally
setMeasure(outer.layout, measureFor(getSite()?.site.pictures?.widths ?? {}, outer.layout, block.type, block.style?.maxWidth));
const Component = $derived(COMPONENTS[block.type]);
const mark = marker();
const editing = isEditing();
/**
 * Who sees it, and when (ADR 0107 d6). In another language it is not drawn;
 * on the site, the server keeps or leaves it out for each visitor between
 * two marks; in the editor it is drawn, with the condition in words.
 */
const where = getSite();
const language = where?.site.language ?? 'en';
const who = $derived(block.who);
const shown = $derived(editing || shownIn(who, language));
const marks = $derived(!editing && who && (who.people || who.from || who.until) ? whoMarks(block.id, who) : null);
const said = $derived.by(() => {
  if (!editing || !who) return undefined;
  const w = wordsFor(language);
  const zone = who.zone || 'UTC';
  const date = (iso: string): string => {
    try {
      return new Date(iso).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
    } catch {
      return iso;
    }
  };
  return whoInWords(who, { signed: w.whoSigned, guests: w.whoGuests, members: w.whoMembers, language: w.whoLanguage, from: w.whoFrom, until: w.whoUntil }, { level: (id) => where?.site.levelNames?.[id] ?? id, language: languageName, date });
});
// Hidden on a phone or on a wide screen (ADR 0085 d4): in the editor only faded, so it can still be chosen.
const hide = $derived(block.style?.hideOn);
const hidden = $derived(hide && 'value' in hide && choiceCss('hideOn', hide.value) !== null ? `${editing ? 'cms-' : ''}hide-${hide.value}` : '');
/** The block's own motion, over the style's for the whole site (ADR 0085 d8). */
const own = (prop: 'appear' | 'hover'): string | undefined => {
  const value = block.style?.[prop];
  return value && 'value' in value && choiceCss(prop, value.value) !== null ? String(value.value) : undefined;
};
</script>

{#if shown}
  {#if marks}{@html marks.open}{/if}
  <section class={['b', `b-${block.type}`, block.variant && `v-${block.variant}`, hidden]} data-b={block.id} data-type={mark(block.type)} data-appear={own('appear')} data-hover={own('hover')} data-who={said} data-over={over}>
    <div class="b-in"><Component {block} /></div>
  </section>
  {#if marks}{@html marks.close}{/if}
{/if}
