<script lang="ts">
/**
 * Me → AI agents (ADR 0103 d5): how an AI agent (an assistant, an editor
 * that writes code, a script that asks a model) is given this site through
 * MCP. On a served site, a key made here for the agent, sending what it
 * writes for review unless told otherwise, and what to paste in the agent's
 * app with the key already in it. On one's own computer, the command that
 * starts the agent's server for this site's file.
 */
import { api } from './api.ts';
import { say, t } from './messages.ts';

let { accounts, siteFile = '', onmade }: { accounts: boolean; siteFile?: string; onmade?: () => void } = $props();

const address = `${location.origin}/api/mcp`;
let write = $state(true);
let publish = $state(false);
let media = $state(true);
let review = $state(true);
let secret = $state('');
let problem = $state('');
let copied = $state('');

const file = $derived(siteFile || 'site.db');
const quoted = (value: string): string => (/[\s"'$`\\]/.test(value) ? `"${value.replace(/(["$`\\])/g, '\\$1')}"` : value);
/** What each kind of app takes, the key already in it. */
const snippets = $derived(
  accounts
    ? [
        { id: 'claude-code', label: t.agents.claudeCode, text: `claude mcp add --transport http uhlaka ${address} --header "Authorization: Bearer ${secret}"` },
        { id: 'json', label: t.agents.json, text: JSON.stringify({ mcpServers: { uhlaka: { type: 'http', url: address, headers: { Authorization: `Bearer ${secret}` } } } }, null, 2) },
        { id: 'program', label: t.agents.program, text: JSON.stringify({ mcpServers: { uhlaka: { command: 'uhlaka', args: ['mcp', `--site=${location.origin}`], env: { UHLAKA_API_KEY: secret } } } }, null, 2) },
      ]
    : [
        { id: 'claude-code', label: t.agents.claudeCode, text: `claude mcp add uhlaka -- uhlaka mcp ${quoted(file)}` },
        { id: 'json', label: t.agents.jsonLocal, text: JSON.stringify({ mcpServers: { uhlaka: { command: 'uhlaka', args: ['mcp', file] } } }, null, 2) },
      ],
);

const make = async (event: SubmitEvent): Promise<void> => {
  event.preventDefault();
  problem = '';
  try {
    const scopes = ['read', ...(write ? ['write'] : []), ...(publish && !review ? ['publish'] : []), ...(media ? ['media'] : [])];
    secret = (await api.makeApiKey(t.agents.keyName, scopes, review)).secret;
    copied = '';
    onmade?.();
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
};
const copy = async (id: string, text: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(text);
    copied = id;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
};
</script>

<section class="agents" data-ai-agents>
  <h2>{t.agents.heading}</h2>
  <p class="hint">{t.agents.intro}</p>

  {#if accounts}
    <p class="hint">{say(t.agents.address, { address })}</p>
    {#if !secret}
      <form onsubmit={make} data-ai-agent-form>
        <fieldset>
          <legend>{t.agents.may}</legend>
          <label class="check"><input type="checkbox" checked disabled /><span>{t.agents.read}</span></label>
          <label class="check"><input type="checkbox" bind:checked={write} data-ai-agent-scope="write" /><span>{t.agents.write}</span></label>
          <label class="check"><input type="checkbox" bind:checked={media} data-ai-agent-scope="media" /><span>{t.agents.media}</span></label>
          <label class="check"><input type="checkbox" bind:checked={publish} disabled={review} data-ai-agent-scope="publish" /><span>{t.agents.publish}</span></label>
        </fieldset>
        <label class="check">
          <input type="checkbox" bind:checked={review} data-ai-agent-review />
          <span>{t.agents.review}<small>{t.agents.reviewHint}</small></span>
        </label>
        <button type="submit" class="primary">{t.agents.make}</button>
      </form>
    {/if}
  {:else}
    <p class="hint">{t.agents.local}</p>
  {/if}

  {#if !accounts || secret}
    <div class="ready" data-ai-agent-ready>
      {#if secret}<p role="status"><strong>{t.agents.madeTitle}</strong> {t.agents.madeHint}</p>{/if}
      {#each snippets as snippet (snippet.id)}
        <div class="snippet" data-ai-agent-snippet={snippet.id}>
          <div class="head">
            <span>{snippet.label}</span>
            <button type="button" class="quiet" onclick={() => copy(snippet.id, snippet.text)}>{copied === snippet.id ? t.agents.copied : t.agents.copy}</button>
          </div>
          <pre>{snippet.text}</pre>
        </div>
      {/each}
      {#if secret}<button type="button" class="quiet" onclick={() => (secret = '')}>{t.agents.done}</button>{/if}
    </div>
  {/if}
  <p class="hint">{t.agents.after}</p>
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  .agents { display: grid; gap: var(--sp-3); max-width: 36rem; margin-top: var(--sp-6); padding-top: var(--sp-4); border-top: 1px solid var(--outline-variant); }
  h2 { margin: 0; font-size: var(--size-xl); }
  p { margin: 0; }
  form { display: grid; gap: var(--sp-3); justify-items: start; }
  fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  legend { padding: 0; margin-bottom: var(--sp-1); }
  .check { display: flex; gap: var(--sp-2); align-items: flex-start; }
  .check input { margin-top: 0.2rem; }
  .check span { display: grid; gap: 0.2rem; }
  .check small { color: var(--on-surface-variant); }
  .ready { display: grid; gap: var(--sp-3); }
  .ready > button { justify-self: start; }
  .snippet { display: grid; gap: var(--sp-1); }
  .head { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); }
  pre { margin: 0; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--outline-variant); border-radius: var(--radius-m, 8px); font-family: var(--font-mono, monospace); font-size: var(--size-s, 0.85rem); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
