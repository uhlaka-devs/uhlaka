import { describe, expect, test } from 'bun:test';
import { hostUpload, type UploadState } from '../src/admin/hostUpload.ts';
import { t } from '../src/admin/messages.ts';
import type { UploadRecord, UploadStatus } from '../src/site/upload.ts';

const record = { at: '2026-12-28T10:00:00Z' } as unknown as UploadRecord;
const status = (over: Partial<UploadStatus>): UploadStatus => ({ reach: 'served', host: null, auto: false, pending: null, blocked: '', over: false, last: null, running: null, queued: null, ...over });
const running = { done: 1, of: 2 } as unknown as UploadStatus['running'];

function make(answers: UploadStatus[], staff = true) {
  const state: UploadState = { upload: null, uploadDone: null, published: null };
  const failed: unknown[] = [];
  const asked: string[] = [];
  const next = (call: string) => async () => {
    asked.push(call);
    const answer = answers.shift();
    if (!answer) throw new Error('no answer');
    return answer;
  };
  const upload = hostUpload(state, { uploadStatus: next('status'), uploadNow: next('now'), cancelUpload: next('cancel') }, () => staff, (e) => failed.push(e));
  return { state, failed, asked, upload };
}

describe('the upload to a static host, as the admin follows it', () => {
  test('a served site is asked once and not again', async () => {
    const { state, asked, upload } = make([status({})]);
    await upload.followUpload();
    expect(state.upload?.reach).toBe('served');
    expect(asked).toEqual(['status']);
  });
  test('someone who does not publish is not asked', async () => {
    const { state, asked, upload } = make([status({})], false);
    await upload.followUpload();
    expect(state.upload).toBeNull();
    expect(asked).toEqual([]);
  });
  test('a status that cannot be read is no status', async () => {
    const { state, upload } = make([]);
    state.upload = status({});
    await upload.followUpload();
    expect(state.upload).toBeNull();
  });
  test('an upload pressed for is said once it has finished', async () => {
    const { state, asked, upload } = make([status({ running }), status({ running }), status({ last: record })]);
    state.published = { text: 'x', button: true };
    await upload.uploadNow();
    expect(state.published).toBeNull();
    expect(state.uploadDone).toBeNull();
    await upload.followUpload();
    expect(state.uploadDone).toEqual(record);
    expect(asked).toEqual(['now', 'status', 'status']);
  });
  test('an upload that cannot start says why', async () => {
    const { failed, upload } = make([]);
    await upload.uploadNow();
    expect(failed).toHaveLength(1);
  });
  test('after Publish: an upload by itself can be cancelled, one by hand is offered', async () => {
    const host = { kind: 'ftp', name: 'FTP' } as unknown as UploadStatus['host'];
    const auto = make([status({ reach: 'served' })]);
    auto.state.upload = status({ reach: 'files', host, auto: true });
    auto.upload.saidPublished();
    expect(auto.state.published).toEqual({ text: t.deploy.published, button: false, cancel: true });
    await auto.upload.cancelUpload();
    expect(auto.state.published).toEqual({ text: t.deploy.cancelled, button: true });
    const manual = make([]);
    manual.state.upload = status({ reach: 'files', host });
    manual.upload.saidPublished();
    expect(manual.state.published).toEqual({ text: t.deploy.publishedManual, button: true });
    const none = make([]);
    none.state.upload = status({ reach: 'files' });
    none.upload.saidPublished();
    expect(none.state.published).toBeNull();
  });
});
