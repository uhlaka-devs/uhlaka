/**
 * The upload to a static host (ADR 0086 d4), as the admin follows it: where
 * it stands, asked again while one waits or goes, an upload pressed for,
 * cancelled, and what is said after Publish. The state is `App.svelte`'s,
 * read and written through `state`, since the menu, the screens and the bar
 * show it; the server is reached through `calls`, so tests give their own.
 */
import { t } from './messages.ts';
import type { UploadRecord, UploadStatus } from '../site/upload.ts';

/** What the snackbar says after Publish on such a site, and whether it offers the button. */
export type PublishedNote = { text: string; button: boolean; cancel?: boolean };

/** The state the upload is shown by. */
export interface UploadState {
  /** Where the site stands on its static host, for whoever publishes; null on a site Uhlaka serves. */
  upload: UploadStatus | null;
  /** The upload pressed for, said in its panel once it is done. */
  uploadDone: UploadRecord | null;
  published: PublishedNote | null;
}

/** The server's calls it makes (`api.ts`). */
export interface UploadCalls {
  uploadStatus: () => Promise<UploadStatus>;
  uploadNow: () => Promise<UploadStatus>;
  cancelUpload: () => Promise<UploadStatus>;
}

export function hostUpload(state: UploadState, calls: UploadCalls, staff: () => boolean, fail: (error: unknown) => void) {
  let uploadPressed = false;
  let uploadTimer: ReturnType<typeof setTimeout> | undefined;
  let publishedTimer: ReturnType<typeof setTimeout> | undefined;

  /** Asks again: each second while an upload waits or goes, otherwise now and then, for one made by itself. */
  async function followUpload(): Promise<void> {
    clearTimeout(uploadTimer);
    if (!staff()) return;
    const before = state.upload?.running ?? null;
    let upload: UploadStatus;
    try {
      upload = state.upload = await calls.uploadStatus();
    } catch {
      state.upload = null;
      return;
    }
    if (before && !upload.running && uploadPressed) {
      uploadPressed = false;
      state.uploadDone = upload.last;
    }
    if (upload.reach !== 'files') return;
    uploadTimer = setTimeout(() => void followUpload(), upload.running || upload.queued ? 1000 : 15_000);
  }
  async function uploadNow(): Promise<void> {
    state.uploadDone = null;
    uploadPressed = true;
    state.published = null;
    try {
      state.upload = await calls.uploadNow();
    } catch (error) {
      fail(error);
    }
    void followUpload();
  }
  /** "Cancel" in the snackbar: the upload waiting to go by itself does not, until the next change. */
  async function cancelUpload(): Promise<void> {
    clearTimeout(publishedTimer);
    try {
      state.upload = await calls.cancelUpload();
      state.published = { text: t.deploy.cancelled, button: true };
      publishedTimer = setTimeout(() => (state.published = null), 8000);
    } catch (error) {
      fail(error);
    }
  }
  /** Said after Publish on a site that is files on a host (ADR 0086 d4). */
  function saidPublished(): void {
    const upload = state.upload;
    if (!upload || upload.reach !== 'files' || !upload.host) return;
    state.published = upload.auto ? { text: t.deploy.published, button: false, cancel: true } : { text: t.deploy.publishedManual, button: true };
    clearTimeout(publishedTimer);
    publishedTimer = setTimeout(() => (state.published = null), 8000);
    setTimeout(() => void followUpload(), 300);
  }
  return { followUpload, uploadNow, cancelUpload, saidPublished };
}
