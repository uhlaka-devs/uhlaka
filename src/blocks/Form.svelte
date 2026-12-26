<script lang="ts">
/**
 * A form a visitor writes to the owner with (ADR 0049): the block names a
 * form built on the Forms screen, and the form's fields are drawn here, in
 * the page's language. It is plain HTML: it posts to the site's server or
 * its form service, which sends the visitor back to this page at `#…-sent`
 * or `#…-failed`, and the stylesheet shows the matching words (ADR 0019).
 * No script, on the site or in the form.
 *
 * A choice is sent as its words in the main language, so every language's
 * messages read alike; the visitor reads its words in theirs.
 *
 * To an outside form service (ADR 0086 d6) the form posts to the address the
 * service gave: each field under its label in the main language, the consent
 * with its words, the service's own trap field (`_gotcha`), and, when the
 * site's address is known, the page to come back to (`_next`).
 *
 * Stronger forms (ADR 0107 d5): a form split by "New step" rows draws each
 * step as a fieldset, and a field shown on a condition names the field it
 * waits for (`data-when`, `data-is`), drawn without `required`. The site's
 * script then shows one step at a time and hides what does not apply; without
 * it the form is one long form, and the server checks the same conditions.
 * A file field sends the form as `multipart/form-data`; it is not drawn for
 * an outside service, which Uhlaka does not send files to.
 *
 * Prices (ADR 0143): an option with a price says it beside its words and
 * carries it (`data-price`, in cents), a number with a price for one says it
 * beside its label (`data-unit`), and the form its fee (`data-base`). The
 * site's script adds them up in the total under the fields, drawn hidden;
 * the server counts the same sum when it is sent. An outside service is sent
 * neither prices nor a total.
 *
 * In the shop's other currencies (ADR 0151 d6): each price is drawn in each
 * (`data-currency`, an option's words in `data-money`) and carried in each
 * (`data-prices`, `data-units`, `data-bases`, converted to the cent at the
 * shop's frozen rate); the script adds up in the buyer's, and the server
 * counts the same sum in it.
 *
 * Counting more than a sum (ADR 0153 d4): a quantity's prices for more
 * (`data-tiers`, by currency), each percentage a line of its own
 * (`data-form-line`), and the owner's formula read by the server into a tree
 * (`data-formula`) with what each name reads (`data-vars`): the script counts
 * it with the same rules as the server, in the main currency, then converts
 * it (`data-rates`: each other currency's rate and smallest unit).
 */
import { acceptOf, type Block, buyerCurrency, convert, drawnCurrencies, FORM_FILE_MAX_BYTES, formIn, formOf, formsAddress, formSteps, formulaName, formulaOf, hasPrices, minorDigits, moneyText, optionValues, pagePath, QUANTITY_MOST, type ShownField } from '../core/index.ts';
import { getSite, isEditing, marker } from './editing.ts';
import { wordsFor } from './words.ts';

let { block }: { block: Block } = $props();
const c = $derived(block.content as { title?: string; intro?: string });
const editing = isEditing();
const mark = marker();
const where = getSite();
const outside = where?.site.formsOutside ?? '';
const action = outside || `${formsAddress(where?.site ?? { forms: '' })}/send`;
const id = (name: string): string => `f-${block.id}-${name}`;
const language = where?.site.language ?? 'en';
const words = wordsFor(language);
const found = $derived(where?.site.formDefs?.[formOf(block)]);
const form = $derived(found ? formIn(found, language) : null);
/**
 * The name a field is sent under: its id to Uhlaka; to an outside service its
 * label in the main language, but `email` for the first address field, the
 * name those services read as the address to answer.
 */
const firstEmail = $derived(found?.fields.find((f) => f.kind === 'email')?.id);
const nameOf = (field: { id: string }): string => (!outside ? field.id : field.id === firstEmail ? 'email' : (found?.fields.find((f) => f.id === field.id)?.label ?? field.id));
const back = (): string => (found?.then !== undefined ? `${where?.site.url ?? ''}${pagePath(found.then)}` : `${where?.site.url ?? ''}${where?.path ?? '/'}#${id('sent')}`);
/** The fields drawn: an outside service is sent no file. */
const fields = $derived((form?.fields ?? []).filter((f) => !(outside && f.kind === 'file')));
const steps = $derived(formSteps(fields));
const stepped = $derived(steps.length > 1);
const files = $derived(!outside && fields.some((f) => f.kind === 'file'));
/** Whether a field waits for another: then the browser is not told it is required, as it may be hidden. */
const waits = (field: ShownField): boolean => !!field.when && fields.some((f) => f.id === field.when?.field);
/** Prices are drawn only for Uhlaka's own server, which counts them (ADR 0143 d2). */
const priced = $derived(!outside && !!found && hasPrices(found));
const currency = where?.site.business?.currency || 'RON';
const money = (cents: number): string => moneyText(cents, currency, language);
const priceOf = (field: ShownField, i: number): number => (priced ? (field.prices?.[i] ?? 0) : 0);
const unitOf = (field: ShownField): number => (priced && field.kind === 'number' ? (field.unit ?? 0) : 0);
/** Every currency the shop sells in (ADR 0151 d6), the main one first, while the shop is on; one is only the main. */
const shop = where?.site.shop;
const each = $derived(priced && shop ? drawnCurrencies(shop) : [{ code: currency, currency: null }]);
const many = $derived(each.length > 1);
const showing = $derived(shop ? buyerCurrency(currency, shop.currencies ?? [], language) : currency);
/** A price of the main currency in one of the others, to the cent; the main one as it is. */
const inCurrency = (cents: number, c: (typeof each)[number]): number => (c.currency ? convert(cents, { ...c.currency, rounding: 'none' }) : cents);
/** The same price in every other currency, for the script, by code; undefined with only the main one or no price. */
const others = (cents: number): string | undefined => (many && cents ? JSON.stringify(Object.fromEntries(each.slice(1).map((c) => [c.code, inCurrency(cents, c)]))) : undefined);
const shownIn = (field: ShownField, i: number, c: (typeof each)[number]): string => (priceOf(field, i) ? `${field.shown[i]} (+${moneyText(inCurrency(priceOf(field, i), c), c.code, language)})` : (field.shown[i] ?? ''));
const shownOption = (field: ShownField, i: number): string => shownIn(field, i, each.find((c) => c.code === showing) ?? (each[0] as (typeof each)[number]));
/** A quantity's prices for more (ADR 0153 d4), in each currency, for the script. */
const tiers = (field: ShownField): string | undefined => (priced && field.steps?.length ? JSON.stringify(Object.fromEntries(each.map((c) => [c.code, (field.steps ?? []).map((s) => [s.from, inCurrency(s.unit, c)])]))) : undefined);
const smallest = (code: string): number => (minorDigits(code) === 0 ? 100 : 1);
/** The formula read (ADR 0153 d4), and what each of its names reads: a number typed, or a choice's options' values. */
const tree = $derived(priced && found ? formulaOf(found) : null);
const vars = $derived(
  tree && found
    ? JSON.stringify(
        Object.fromEntries(
          found.fields
            .filter((f) => f.kind === 'number' || f.options.length)
            .map((f) => {
              const values = optionValues(f);
              return [formulaName(f.id), f.kind === 'number' ? [nameOf(f), 'n'] : [nameOf(f), 'o', Object.fromEntries(f.options.map((o, i) => [o, values[i] ?? 0]))]];
            }),
        ),
      )
    : undefined,
);
const rates = $derived(priced && many && (tree || form?.percents) ? JSON.stringify(Object.fromEntries(each.slice(1).map((c) => [c.code, [c.currency?.rate ?? 1, smallest(c.code)]]))) : undefined);
const say = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));
</script>

{#snippet one(field: ShownField)}
  {const when = $derived(waits(field) ? field.when : undefined)}
  {const required = $derived(field.required && !when)}
  {#if field.kind === 'radio' || field.kind === 'checkboxes'}
    <fieldset class="form-field" data-when={when ? nameOf({ id: when.field }) : undefined} data-is={when?.is || undefined} data-required={when && field.required ? '1' : undefined}>
      <legend>{field.label}{#if field.required}<span class="form-required" aria-hidden="true">*</span>{/if}</legend>
      {#each field.options as option, i (option)}
        <label class="form-choice">
          <input type={field.kind === 'radio' ? 'radio' : 'checkbox'} name={nameOf(field)} value={option} required={field.kind === 'radio' && required} disabled={editing} data-price={priceOf(field, i) || undefined} data-prices={others(priceOf(field, i))} />
          {#if many && priceOf(field, i)}{#each each as one (one.code)}<span data-currency={one.code} hidden={one.code !== showing}>{shownIn(field, i, one)}</span>{/each}{:else}{shownOption(field, i)}{/if}
        </label>
      {/each}
    </fieldset>
  {:else}
    <p class="form-field" data-when={when ? nameOf({ id: when.field }) : undefined} data-is={when?.is || undefined} data-required={when && field.required ? '1' : undefined}>
      <label for={id(field.id)}>{field.label}{#if unitOf(field)}{' '}{#each many ? each : each.slice(0, 1) as one (one.code)}<span class="form-price" data-currency={many ? one.code : undefined} hidden={many && one.code !== showing}>({[say(words.formEach, { price: moneyText(inCurrency(unitOf(field), one), one.code, language) }), ...(field.steps ?? []).map((s) => say(words.formEachFrom, { price: moneyText(inCurrency(s.unit, one), one.code, language), count: s.from }))].join('; ')})</span>{/each}{/if}{#if field.required}<span class="form-required" aria-hidden="true">*</span>{/if}</label>
      {#if field.kind === 'textarea'}
        <textarea id={id(field.id)} name={nameOf(field)} rows="6" maxlength="5000" required={required} disabled={editing}></textarea>
      {:else if field.kind === 'select'}
        <select id={id(field.id)} name={nameOf(field)} required={required} disabled={editing}>
          <option value="">{words.formChoose}</option>
          {#each field.options as option, i (option)}<option value={option} data-price={priceOf(field, i) || undefined} data-prices={others(priceOf(field, i))} data-money={many && priceOf(field, i) ? JSON.stringify(Object.fromEntries(each.map((one) => [one.code, shownIn(field, i, one)]))) : undefined}>{shownOption(field, i)}</option>{/each}
        </select>
      {:else if field.kind === 'email'}
        <input id={id(field.id)} name={nameOf(field)} type="email" maxlength="254" autocomplete="email" required={required} disabled={editing} />
      {:else if field.kind === 'phone'}
        <input id={id(field.id)} name={nameOf(field)} type="tel" maxlength="40" autocomplete="tel" required={required} disabled={editing} />
      {:else if field.kind === 'number' && unitOf(field)}
        <input id={id(field.id)} name={nameOf(field)} type="number" min="0" max={QUANTITY_MOST} step="1" inputmode="numeric" required={required} disabled={editing} data-unit={unitOf(field)} data-units={others(unitOf(field))} data-tiers={tiers(field)} />
      {:else if field.kind === 'number'}
        <input id={id(field.id)} name={nameOf(field)} type="number" step="any" required={required} disabled={editing} />
      {:else if field.kind === 'date'}
        <input id={id(field.id)} name={nameOf(field)} type="date" required={required} disabled={editing} />
      {:else if field.kind === 'file'}
        <input
          id={id(field.id)}
          name={nameOf(field)}
          type="file"
          accept={acceptOf(field)}
          multiple={(field.most ?? 1) > 1}
          required={required}
          disabled={editing}
          aria-describedby={id(`${field.id}-hint`)}
          data-most={field.most ?? 1}
          data-max={FORM_FILE_MAX_BYTES}
          data-too-many={say(words.formTooMany, { count: field.most ?? 1 })}
          data-too-large={words.formTooLarge}
        />
        <small class="form-hint" id={id(`${field.id}-hint`)}>{say(words.formFiles, { count: field.most ?? 1 })}</small>
      {:else}
        <input id={id(field.id)} name={nameOf(field)} type="text" maxlength="200" autocomplete={field.id === 'name' ? 'name' : undefined} required={required} disabled={editing} />
      {/if}
    </p>
  {/if}
{/snippet}

{#if c.title || editing}<h2 data-edit={mark('title')}>{c.title}</h2>{/if}
{#if c.intro || editing}<p class="lead" data-edit={mark('intro')} data-multiline={mark('1')}>{c.intro}</p>{/if}
{#if form}
  <p class="form-note form-sent" id={id('sent')} role="status">{form.sent}</p>
  <p class="form-note form-failed" id={id('failed')} role="alert">{form.failed}</p>
  <form
    class="form"
    method="post"
    action={editing ? undefined : action}
    accept-charset="utf-8"
    enctype={files ? 'multipart/form-data' : undefined}
    data-form={form.name}
    data-steps={stepped ? steps.length : undefined}
    data-next={stepped ? words.formNext : undefined}
    data-back={stepped ? words.formBack : undefined}
    data-step-of={stepped ? words.formStep : undefined}
    data-base={priced ? (form.base ?? 0) : undefined}
    data-bases={priced && many ? JSON.stringify(Object.fromEntries(each.slice(1).map((c) => [c.code, inCurrency(form.base ?? 0, c)]))) : undefined}
    data-formula={tree ? JSON.stringify(tree) : undefined}
    data-vars={vars}
    data-rates={rates}
    data-main-step={priced && (tree || form.percents) ? smallest(currency) : undefined}
    data-bad={tree || form.percents ? words.formTotalBad : undefined}
  >
    {#if outside}
      <input type="hidden" name="_subject" value={found?.title ?? form.title} />
      {#if where?.site.url}<input type="hidden" name="_next" value={back()} />{/if}
    {:else}
      <input type="hidden" name="back" value={where?.path ?? '/'} />
      <input type="hidden" name="form" value={block.id} />
    {/if}
    <!-- Left empty by people; a robot that fills every field gives itself away. -->
    <p class="form-trap" aria-hidden="true"><label>Website <input type="text" name={outside ? '_gotcha' : 'website'} tabindex="-1" autocomplete="off" /></label></p>
    {#if stepped}
      {#each steps as step, i (i)}
        <fieldset class="form-step" data-step={i + 1}>
          {#if step.title}<legend class="form-step-title">{step.title}</legend>{/if}
          {#each step.fields as field (field.id)}{@render one(field)}{/each}
        </fieldset>
      {/each}
    {:else}
      {#each fields as field (field.id)}{@render one(field)}{/each}
    {/if}
    {#if priced}
      <!-- Shown and kept up to date by the site's script; the server counts the same sum (ADR 0143 d2), and the same percentages (ADR 0153 d4). -->
      {#each form.percents ?? [] as line, i (i)}<p class="form-line" hidden>{line.label} ({line.percent > 0 ? '+' : ''}{line.percent}%): <output data-form-line={line.percent}></output></p>{/each}
      <p class="form-total" hidden>{words.formTotal}: <output data-form-total data-total-currency={currency} data-total-showing={showing} data-total-language={language} aria-live="polite">{moneyText(inCurrency(form.base ?? 0, each.find((c) => c.code === showing) ?? (each[0] as (typeof each)[number])), showing, language)}</output></p>
    {/if}
    <p class="form-consent"><input id={id('consent')} name={outside ? 'Consent' : 'consent'} type="checkbox" value={outside ? form.consent : 'yes'} required disabled={editing} /><label for={id('consent')}>{form.consent}</label></p>
    <p class="form-submit"><button class="button" type={editing ? 'button' : 'submit'}>{form.button}</button></p>
  </form>
{:else if editing}
  <p class="form-note shown" data-form-missing>{words.formMissing}</p>
{/if}
