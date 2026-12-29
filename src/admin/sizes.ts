/**
 * Pictures and files from the author's device, as the library takes them.
 *
 * A photograph is made light in the browser before it is sent (shrink.ts):
 * no wider than a page needs, and without where it was taken. Its smaller
 * copies are made by the server (ADR 0100 d3), whatever way a picture comes in.
 */
import { api, type MediaItem } from './api.ts';
import { shrink } from './shrink.ts';

/** A picture from the author's device: made light, then stored; the server answers with its smaller copies made. */
export async function uploadImage(file: File): Promise<{ item: MediaItem; media: MediaItem[] }> {
  return api.upload(await shrink(file), file.name);
}

/** What the library takes, as a file picker offers it (ADR 0046). */
export const ACCEPT_FILES =
  'image/png,image/jpeg,image/gif,image/webp,image/avif,application/pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.doc,.xls,.ppt,.zip,audio/mpeg,audio/mp4,audio/ogg,audio/wav,video/mp4,video/webm,text/vtt,.vtt';

/** Any file from the author's device: a picture as `uploadImage` takes it, anything else as it is. */
export async function uploadFile(file: File): Promise<{ item: MediaItem; media: MediaItem[] }> {
  return /^image\/(png|jpeg|gif|webp|avif)$/.test(file.type) ? uploadImage(file) : api.upload(file, file.name);
}
