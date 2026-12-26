<script lang="ts">
/**
 * The controls for one style: a block's own (ADR 0001 d7), or a block type's
 * default or variant inside a style (d8). For each property the style's tokens
 * come first; "my own value" is one step further and is marked, because it
 * will not follow the style's tokens when they change.
 */
import {
  ALIGNMENTS,
  BAND_PROPS,
  type BlockStyle,
  FONT_STACKS,
  isFree,
  isFreeValue,
  isOwnValue,
  isPhoneProp,
  type PhoneStyle,
  STYLE_CHOICES,
  STYLE_PROPS,
  type StyleProp,
  type SiteStyle,
  type StyleValue,
  type TokenGroup,
} from '../core/index.ts';
import Icon from './Icon.svelte';
import { t } from './messages.ts';

let {
  style,
  siteStyle,
  onstyle,
  defaultLabel = t.style.siteStyle,
  props = (Object.keys(STYLE_PROPS) as StyleProp[]).filter((prop) => !BAND_PROPS.includes(prop)),
  phone = false,
}: {
  style: BlockStyle | undefined;
  siteStyle: SiteStyle;
  onstyle: (style: BlockStyle) => void;
  defaultLabel?: string;
  /** The properties offered: a header's, or a block's (ADR 0085 d4). */ props?: StyleProp[];
  /** The editor shows the page as a phone: the rows a phone may change edit its values (ADR 0107 d3). */ phone?: boolean;
} = $props();

/** Whether this row edits the phone's value. */
const onPhone = (prop: StyleProp): boolean => phone && isPhoneProp(prop);
/** The value this row shows: the phone's, on a phone, for the rows a phone may change. */
const current = (prop: StyleProp): StyleValue | undefined => (onPhone(prop) ? style?.phone?.[prop as keyof PhoneStyle] : style?.[prop]);

const styleProps = $derived(props);
/** Properties whose custom input is open but does not hold a valid value yet. */
let drafts = $state<Partial<Record<StyleProp, string>>>({});

const kindOf = (prop: StyleProp) => STYLE_PROPS[prop].kind;
const tokens = (prop: StyleProp): string[] => (kindOf(prop) === 'align' || kindOf(prop) === 'choice' ? [] : Object.keys(siteStyle.tokens[kindOf(prop) as TokenGroup]));
const choices = (prop: StyleProp): readonly string[] | null =>
  kindOf(prop) === 'align' ? ALIGNMENTS : kindOf(prop) === 'font' ? Object.keys(FONT_STACKS) : kindOf(prop) === 'choice' ? Object.keys(STYLE_CHOICES[prop] ?? {}) : null;
const choiceLabel = (prop: StyleProp, choice: string): string =>
  kindOf(prop) === 'align' ? (t.style.align[choice] ?? choice) : kindOf(prop) === 'choice' ? (t.style.choices[prop]?.[choice] ?? choice) : choice;

function mode(prop: StyleProp): string {
  if (prop in drafts) return '$custom';
  const value = current(prop);
  if (!value) return '';
  if (!isFree(value)) return `token:${value.token}`;
  return choices(prop) ? `value:${value.value}` : '$custom';
}

function set(prop: StyleProp, value: StyleValue | undefined): void {
  const next: BlockStyle = { ...(style ?? {}) };
  if (onPhone(prop)) {
    const phoneStyle: PhoneStyle = { ...(style?.phone ?? {}) };
    if (value) phoneStyle[prop as keyof PhoneStyle] = value;
    else delete phoneStyle[prop as keyof PhoneStyle];
    if (Object.keys(phoneStyle).length) next.phone = phoneStyle;
    else delete next.phone;
  } else if (value) next[prop] = value;
  else delete next[prop];
  onstyle(next);
}

function choose(prop: StyleProp, choice: string): void {
  delete drafts[prop];
  if (choice === '') set(prop, undefined);
  else if (choice.startsWith('token:')) set(prop, { token: choice.slice(6) });
  else if (choice.startsWith('value:')) set(prop, { value: choice.slice(6) });
  else {
    const now = current(prop);
    drafts[prop] = now && isFree(now) ? now.value : '';
  }
}

function type(prop: StyleProp, value: string): void {
  drafts[prop] = value;
  // Only a value that would survive saving is applied; until then the block keeps what it had.
  if (isFreeValue(kindOf(prop), value)) set(prop, { value });
}

const customValue = (prop: StyleProp): string => {
  const value = current(prop);
  return drafts[prop] ?? (value && isFree(value) ? value.value : '');
};
</script>

{#each styleProps as prop (prop)}
  <label class={['field', { phone: onPhone(prop) }]}>
    <span>{#if onPhone(prop)}<span class="phone-mark" title={t.style.onPhone}><Icon name="smartphone" size={14} /></span>{/if}{t.style.props[prop]}{#if isOwnValue(prop, current(prop))}<em class="own" title={t.style.custom}>●</em>{/if}</span>
    <select value={mode(prop)} onchange={(e) => choose(prop, e.currentTarget.value)} data-style={prop} data-phone={onPhone(prop) ? '' : undefined}>
      <option value="">{onPhone(prop) ? t.style.sameAsWide : defaultLabel}</option>
      {#each tokens(prop) as token}<option value={`token:${token}`}>{token}</option>{/each}
      {#if choices(prop)}
        {#each choices(prop) ?? [] as choice}
          <option value={`value:${choice}`}>{choiceLabel(prop, choice)} {kindOf(prop) === 'font' ? `(${t.style.custom})` : ''}</option>
        {/each}
      {:else}
        <option value="$custom">{t.style.custom}…</option>
      {/if}
    </select>
    {#if mode(prop) === '$custom'}
      <span class="custom">
        {#if kindOf(prop) === 'color'}
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(customValue(prop)) ? customValue(prop) : '#000000'} oninput={(e) => type(prop, e.currentTarget.value)} />
        {/if}
        <input
          type="text"
          placeholder={kindOf(prop) === 'color' ? '#1a73e8' : '2rem'}
          value={customValue(prop)}
          oninput={(e) => type(prop, e.currentTarget.value.trim())}
          aria-invalid={customValue(prop) !== '' && !isFreeValue(kindOf(prop), customValue(prop))}
          data-custom={prop}
        />
      </span>
      {#if customValue(prop) !== '' && !isFreeValue(kindOf(prop), customValue(prop))}<small class="bad">{t.style.invalid}</small>{/if}
    {/if}
  </label>
{/each}

<style>
  .phone-mark { display: inline-flex; vertical-align: -2px; margin-inline-end: var(--sp-1); color: var(--primary); }
</style>
