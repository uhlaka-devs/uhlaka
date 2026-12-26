<script lang="ts">
/**
 * The way into the admin (ADR 0022). On one's own computer the address carries
 * the key and the admin opens at once. On a served admin a person signs in, or
 * arrives by a one-time link: the first owner's, an invitation, or a new
 * password. A link's secret is taken out of the address once it is used. The
 * first owner's page may import a site from an existing Uhlaka installation
 * instead of starting one (ADR 0086 d10).
 */
import { onMount } from 'svelte';
import { api, type CodeNeeded, linkSecret, readyPicture, SecondFactorNeeded, SignInNeeded } from './api.ts';
import App from './App.svelte';
import Passkeys from './Passkeys.svelte';
import { passkeyProblem, passkeysWork, usePasskey } from './passkey.ts';
import TwoFactor from './TwoFactor.svelte';
import { say, t } from './messages.ts';

/** The server's rule (store.ts PASSWORD_MIN); said here so the form can say it first. */
const PASSWORD_MIN = 10;

let stage = $state<'waiting' | 'in' | 'signIn' | 'code' | 'link' | 'key' | 'failed' | 'secondFactor' | 'setupCode'>('waiting');
/** After a right password, with two-factor on (ADR 0105 d3): the ticket, and the code typed. */
let ticket = $state('');
/** What the second step takes: a code from an app, one of the person's passkeys, or either (ADR 0106 d1). */
let takes = $state({ code: true, passkey: false });
const passkeys = passkeysWork();
let code = $state('');
let link = $state.raw<Awaited<ReturnType<typeof api.link>> | null>(null);
/** The first page of a new site (ADR 0048 d4): its name and language, beside the owner's account. */
let siteName = $state('');
let language = $state('');
/** What the site is for (ADR 0123 q2): a ready-made site, the sample pages, or an empty home page. */
let ready = $state('sample');
let email = $state('');
let password = $state('');
let name = $state('');
let busy = $state(false);
let problem = $state('');
/** Said above a form after a site was imported (ADR 0086 d10). */
let notice = $state('');
/** The first page's two ways: a new site, or one imported from an existing installation (ADR 0086 d10). */
let way = $state<'new' | 'import'>('new');
let from = $state<'file' | 'address'>('file');
let backupFile = $state<File | null>(null);
let oldAddress = $state('');
let oldEmail = $state('');
let oldPassword = $state('');

/** Where the admin opens, when the first page's choice goes on there: the site to be described (ADR 0157 d1). */
let onwards = '';

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function attempt(work: () => Promise<unknown>): Promise<void> {
  busy = true;
  problem = '';
  try {
    const done = await work();
    // The link is spent: it should not stay in the address, the history or a bookmark, even when a code comes next.
    if (linkSecret) history.replaceState(null, '', `${location.pathname}${onwards}`);
    if (done && typeof done === 'object' && (done as CodeNeeded).twoFactor) {
      const needed = done as CodeNeeded;
      ticket = needed.ticket;
      takes = { code: needed.code !== false, passkey: needed.passkey === true };
      code = '';
      stage = 'code';
      return;
    }
    await enter();
  } catch (error) {
    problem = passkeyProblem(error, t.door.passkeyCancelled);
  } finally {
    busy = false;
  }
}

const signIn = (event: SubmitEvent): void => {
  event.preventDefault();
  void attempt(() => api.signIn(email, password));
};

/**
 * Into the admin, unless the site requires a second factor this person has
 * not set up yet (ADR 0106 d4): then only that, first.
 */
async function enter(): Promise<void> {
  try {
    await api.state();
    stage = 'in';
  } catch (error) {
    if (!(error instanceof SecondFactorNeeded)) throw error;
    stage = 'secondFactor';
  }
}

/** A passkey alone, or as the second step after the password (ADR 0106 d1). */
const withPasskey = (): void =>
  void attempt(async () => {
    try {
      const { options } = await api.signInQuestion(stage === 'code' ? ticket : '');
      return await api.signInPasskey(await usePasskey(options), stage === 'code' ? ticket : '');
    } catch (error) {
      if (error instanceof SignInNeeded) {
        stage = 'signIn';
        password = '';
      }
      throw error;
    }
  });

const signInCode = (event: SubmitEvent): void => {
  event.preventDefault();
  void attempt(async () => {
    try {
      return await api.signInCode(ticket, code);
    } catch (error) {
      // The ticket ran out or too many codes were wrong: back to the password.
      if (error instanceof SignInNeeded) {
        stage = 'signIn';
        password = '';
      }
      throw error;
    }
  });
};

/** The platform's setup code (ADR 0087 d3) opens the first page, by a link of its own as the one in the logs. */
const openSetup = (event: SubmitEvent): void => {
  event.preventDefault();
  busy = true;
  problem = '';
  void api
    .openSetup(code)
    // main.ts opens a link put in the address.
    .then(({ secret }) => void (location.hash = `link=${secret}`))
    .catch((error: unknown) => {
      problem = message(error);
      busy = false;
    });
};

/** Where someone not signed in goes: the setup code while nobody owns the site (ADR 0087 d3), else signing in. */
const outside = async (): Promise<void> => {
  stage = (await api.setup().catch(() => ({ code: false }))).code ? 'setupCode' : 'signIn';
};

const useLink = (event: SubmitEvent): void => {
  event.preventDefault();
  if (link?.kind !== 'setup') return void attempt(() => api.useLink(linkSecret, { name, email, password }));
  const before = link.site?.language ?? '';
  void attempt(async () => {
    const done = await api.useLink(linkSecret, { name, email, password, siteName, language, ready });
    if (ready === 'describe') {
      onwards = '#at=ready';
      history.replaceState(null, '', `${location.pathname}${onwards}`);
    }
    // The admin speaks the language just chosen: it starts again in it.
    if (language && language !== before) location.reload();
    return done;
  });
};

/** The site of an existing installation, in place of a new one; then signed in, or on to the account, as it came. */
const importSite = (event: SubmitEvent): void => {
  event.preventDefault();
  busy = true;
  problem = '';
  void (async () => {
    try {
      const done = await api.importAtSetup(linkSecret, from === 'file' ? (backupFile as File) : { address: oldAddress, email: oldEmail, password: oldPassword });
      oldPassword = '';
      if (done.me) {
        // Signed in as its owner: the admin starts again, in the site's own language.
        history.replaceState(null, '', location.pathname);
        location.reload();
        return;
      }
      if (done.owner) {
        history.replaceState(null, '', location.pathname);
        email = oldEmail;
        notice = t.door.importedSignIn;
        stage = 'signIn';
        return;
      }
      siteName = done.site.name;
      language = done.site.language;
      notice = t.door.importedNoOwner;
      way = 'new';
    } catch (error) {
      problem = message(error);
    } finally {
      busy = false;
    }
  })();
};

onMount(async () => {
  if (linkSecret) {
    try {
      link = await api.link(linkSecret);
      name = link.name;
      email = link.email;
      siteName = link.site?.name ?? '';
      language = link.site?.language ?? '';
      stage = 'link';
    } catch (error) {
      problem = message(error);
      history.replaceState(null, '', location.pathname);
      await outside();
    }
    return;
  }
  try {
    await enter();
  } catch (error) {
    if (error instanceof SignInNeeded) await outside();
    else if (!api.hasToken) stage = 'key';
    else {
      problem = message(error);
      stage = 'failed';
    }
  }
});
</script>

{#if stage === 'in'}
  <App />
{:else if stage === 'key'}
  <p class="notice">{t.door.key}</p>
{:else if stage === 'failed' || stage === 'waiting'}
  <p class="notice">{problem || '…'}</p>
{:else}
  <main class="door">
    {#if stage === 'signIn'}
      <form onsubmit={signIn} data-sign-in>
        <h1>{t.door.signIn}</h1>
        {#if notice}<p class="good" role="status" data-imported>{notice}</p>{/if}
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        <label class="field"><span>{t.door.email}</span><input type="email" autocomplete="username" required bind:value={email} data-email /></label>
        <label class="field"><span>{t.door.password}</span><input type="password" autocomplete="current-password" required bind:value={password} data-password /></label>
        <button type="submit" class="primary" disabled={busy}>{t.door.go}</button>
        {#if passkeys}<button type="button" class="quiet" disabled={busy} onclick={withPasskey} data-sign-in-passkey>{t.door.passkey}</button>{/if}
        <p class="hint">{t.door.forgot}</p>
      </form>
    {:else if stage === 'setupCode'}
      <form onsubmit={openSetup} data-setup-code>
        <h1>{t.door.setup}</h1>
        <p class="hint">{t.door.setupCodeIntro}</p>
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        <!-- svelte-ignore a11y_autofocus -->
        <label class="field"><span>{t.door.setupCode}</span><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" required maxlength="200" autofocus bind:value={code} data-code /></label>
        <button type="submit" class="primary" disabled={busy}>{t.door.save}</button>
        <p class="hint">{t.door.setupCodeWhere}</p>
      </form>
    {:else if stage === 'code'}
      <form onsubmit={signInCode} data-sign-in-code>
        <h1>{takes.code ? t.door.code : t.door.secondStep}</h1>
        <p class="hint">{takes.code ? t.door.codeIntro : t.door.passkeyIntro}</p>
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        {#if takes.code}
          <!-- svelte-ignore a11y_autofocus -->
          <label class="field"><span>{t.door.codeLabel}</span><input type="text" inputmode="numeric" autocomplete="one-time-code" required maxlength="20" autofocus bind:value={code} data-code /></label>
          <button type="submit" class="primary" disabled={busy}>{t.door.go}</button>
        {/if}
        {#if takes.passkey && passkeys}<button type="button" class={takes.code ? 'quiet' : 'primary'} disabled={busy} onclick={withPasskey} data-code-passkey>{t.door.usePasskey}</button>{/if}
        <p class="hint">{takes.code ? t.door.codeLost : t.door.passkeyLost}</p>
      </form>
    {:else if stage === 'secondFactor'}
      <!-- The site requires a second factor (ADR 0106 d4): set one up, then go on. -->
      <div class="setup" data-second-factor-needed>
        <h1>{t.door.secondFactor}</h1>
        <p class="hint">{t.door.secondFactorIntro}</p>
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        <TwoFactor />
        {#if passkeys}<Passkeys />{/if}
        <button type="button" class="primary" disabled={busy} onclick={() => attempt(async () => null).then(() => void (stage === 'secondFactor' && (problem = t.door.secondFactorStill)))} data-second-factor-go>{t.door.secondFactorGo}</button>
        <button type="button" class="quiet" onclick={() => void api.signOut().finally(() => location.reload())} data-second-factor-sign-out>{t.door.signOut}</button>
      </div>
    {:else if link?.kind === 'setup' && way === 'import'}
      <form onsubmit={importSite} data-import-site>
        <h1>{t.door.importSite}</h1>
        <p class="hint">{t.door.importIntro}</p>
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        <fieldset class="ways">
          <label class="check"><input type="radio" name="from" value="file" bind:group={from} data-from="file" /> {t.door.fromFile}</label>
          <label class="check"><input type="radio" name="from" value="address" bind:group={from} data-from="address" /> {t.door.fromAddress}</label>
        </fieldset>
        {#if from === 'file'}
          <label class="field"><span>{t.door.fromFile}</span><input type="file" accept=".uhlaka-backup,.thecms-backup" required onchange={(e) => (backupFile = e.currentTarget.files?.[0] ?? null)} data-backup-file /></label>
          <p class="hint">{t.door.fromFileHint}</p>
        {:else}
          <label class="field"><span>{t.door.oldAddress}</span><input type="text" inputmode="url" placeholder="https://cms.example.com" required bind:value={oldAddress} data-old-address /></label>
          <label class="field"><span>{t.door.oldEmail}</span><input type="email" autocomplete="off" required bind:value={oldEmail} data-old-email /></label>
          <label class="field"><span>{t.door.oldPassword}</span><input type="password" autocomplete="off" required bind:value={oldPassword} data-old-password /></label>
          <p class="hint">{t.door.fromAddressHint}</p>
        {/if}
        <p class="hint">{t.door.notMoved}</p>
        <button type="submit" class="primary" disabled={busy} data-import-go>{busy ? t.door.importing : t.door.importGo}</button>
        <button type="button" class="quiet" onclick={() => ((way = 'new'), (problem = ''))} disabled={busy} data-way="new">{t.door.back}</button>
      </form>
    {:else if link}
      <form onsubmit={useLink} data-link={link.kind}>
        <h1>{t.door[link.kind]}</h1>
        {#if notice}<p class="good" role="status" data-imported>{notice}</p>{:else}<p class="hint">{say(t.door[`${link.kind}Intro`], { email: link.email })}</p>{/if}
        {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
        {#if link.kind !== 'reset'}
          <label class="field"><span>{t.door.name}</span><input type="text" autocomplete="name" required bind:value={name} data-name /></label>
        {/if}
        {#if link.kind === 'setup'}
          <label class="field"><span>{t.door.siteName}</span><input type="text" maxlength="120" required bind:value={siteName} data-site-name /></label>
          {#if (link.languages ?? []).length > 1}
            <label class="field"><span>{t.door.language}</span>
              <select bind:value={language} data-language>
                {#each link.languages ?? [] as choice (choice.language)}<option value={choice.language}>{(choice.reviewed ?? 1) < 0.9 ? `${choice.name} (${t.site.notReviewed})` : choice.name}</option>{/each}
              </select>
            </label>
          {/if}
          <label class="field"><span>{t.door.email}</span><input type="email" autocomplete="username" required bind:value={email} data-email /></label>
        {/if}
        {#if link.kind === 'setup' && (link.ready ?? []).length}
          <!-- What the site is for (ADR 0123 q2): its kind of business, or the sample pages, or nothing. -->
          <fieldset class="for" data-site-for>
            <legend>{t.door.siteFor}</legend>
            <p class="hint">{t.door.siteForHint}</p>
            <div class="kinds">
              {#each link.ready ?? [] as card (card.id)}
                <label class="kind">
                  <input type="radio" name="ready" value={card.id} bind:group={ready} data-ready={card.id} />
                  <img src={readyPicture(card.id)} alt="" loading="lazy" />
                  <strong>{card.name}</strong>
                  <small>{card.line}{#if card.needs.some((n) => !n.on)}{' '}{say(t.door.readyNeeds, { names: card.needs.map((n) => n.displayName).join(', ') })}{/if}</small>
                </label>
              {/each}
              <label class="kind plain"><input type="radio" name="ready" value="describe" bind:group={ready} data-ready="describe" /><strong>{t.door.startDescribe}</strong><small>{t.door.startDescribeLine}</small></label>
              <label class="kind plain"><input type="radio" name="ready" value="sample" bind:group={ready} data-ready="sample" /><strong>{t.door.startSample}</strong><small>{t.door.startSampleLine}</small></label>
              <label class="kind plain"><input type="radio" name="ready" value="empty" bind:group={ready} data-ready="empty" /><strong>{t.door.startEmpty}</strong><small>{t.door.startEmptyLine}</small></label>
            </div>
          </fieldset>
        {/if}
        <label class="field">
          <span>{t.door.newPassword}</span>
          <input type="password" autocomplete="new-password" required minlength={PASSWORD_MIN} bind:value={password} data-password />
          <small>{say(t.door.passwordHint, { count: PASSWORD_MIN })}</small>
        </label>
        <button type="submit" class="primary" disabled={busy}>{t.door.save}</button>
      </form>
      {#if link.kind === 'setup' && !notice}
        <!-- The other way of the first page (ADR 0086 d10), beside the form rather than in it. -->
        <button type="button" class="quiet other" onclick={() => ((way = 'import'), (problem = ''))} data-way="import">{t.door.importSite}</button>
      {/if}
    {/if}
  </main>
{/if}

<style>
  /* The admin's own rules arrive with it; the door is drawn before, so it brings what it needs. */
  :global(html, body) { height: 100%; margin: 0; }
  :global(body) { font: var(--body-m); color: var(--on-surface); background: var(--surface); }
  .notice { margin: var(--sp-16) auto; max-width: 30rem; text-align: center; }
  .door { display: grid; place-content: center; justify-items: center; min-height: 100vh; padding: var(--sp-4); box-sizing: border-box; }
  .other { width: min(100%, 24rem); margin-top: var(--sp-3); }
  .setup { box-sizing: border-box; width: min(100%, 40rem); padding: var(--sp-6); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); }
  /* What it shows of Me is drawn before the admin's own rules arrive: they are given here. */
  .setup :global(form) { width: auto; padding: 0; border: 0; background: none; }
  .setup :global(button) { width: auto; margin-top: var(--sp-2); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface-lowest); color: var(--primary); font: inherit; font-weight: 600; cursor: pointer; }
  .setup :global(button.primary) { border-color: var(--primary); background: var(--primary); color: var(--on-primary); }
  .setup :global(button:disabled) { opacity: 0.45; cursor: default; }
  .setup :global(input) { box-sizing: border-box; padding: var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface-lowest); color: inherit; font: inherit; }
  .setup :global(.hint) { color: var(--on-surface-variant); font-size: var(--size-s); }
  form { box-sizing: border-box; width: min(100%, 24rem); padding: var(--sp-6); background: var(--surface-lowest); border: 1px solid var(--outline-variant); border-radius: var(--shape-md); }
  h1 { margin: 0 0 var(--sp-3); font-size: var(--size-xl); }
  .field { display: block; margin-bottom: var(--sp-3); }
  .field span { display: block; margin-bottom: 0.2rem; font-size: var(--size-s); color: var(--on-surface-variant); }
  input, select { box-sizing: border-box; width: 100%; padding: var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); background: var(--surface-lowest); color: inherit; font: inherit; }
  .hint, small { display: block; color: var(--on-surface-variant); font-size: var(--size-s); }
  small { margin-top: 0.2rem; }
  .bad { color: var(--error); }
  /* The first page grows wider when it offers the ready-made sites. */
  form:has(.for) { width: min(100%, 52rem); }
  .for { margin: 0 0 var(--sp-3); padding: 0; border: 0; }
  .for legend { font-weight: 600; margin-bottom: var(--sp-1); }
  .kinds { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: var(--sp-2); margin-top: var(--sp-2); }
  .kind { position: relative; display: grid; gap: 0.2rem; align-content: start; padding: 0 0 var(--sp-2); border: 1px solid var(--outline-variant); border-radius: var(--shape-sm); overflow: hidden; cursor: pointer; }
  .kind.plain { padding-top: var(--sp-2); }
  .kind:has(input:checked) { border-color: var(--primary); box-shadow: 0 0 0 2px var(--primary); }
  .kind:has(input:focus-visible) { outline: 2px solid var(--primary); outline-offset: 2px; }
  .kind input { position: absolute; top: var(--sp-1); left: var(--sp-1); width: auto; }
  .kind img { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; background: var(--surface-variant); }
  .kind strong, .kind small { padding: 0 var(--sp-2); }
  .kind.plain strong { padding-left: calc(var(--sp-2) + 1.4rem); }
  .kind small { color: var(--on-surface-variant); font-size: var(--size-s); }
  .good { color: var(--success); }
  .ways { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-4); margin: 0 0 var(--sp-3); padding: 0; border: 0; }
  .check { display: flex; gap: var(--sp-1); align-items: center; }
  .check input { width: auto; }
  button.quiet { background: transparent; color: var(--primary); border-color: var(--outline-variant); font-weight: 500; }
  form > .hint { margin: 0 0 var(--sp-4); }
  form > p.hint:last-child { margin: var(--sp-4) 0 0; }
  button { width: 100%; margin-top: var(--sp-2); padding: var(--sp-2); border: 1px solid var(--primary); border-radius: var(--shape-sm); background: var(--primary); color: var(--on-primary); font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.45; cursor: default; }
</style>
