import { fetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { api } from './api';
import { decryptMedia, encryptMedia } from './crypto';
import type { MediaRef } from './localDb';

/**
 * Encrypts a local recording and uploads it to object storage.
 * TODO(v1.1): chunked, resumable uploads for long videos on weak mobile data.
 */
export async function uploadEncrypted(uri: string, mime: string, durationMs?: number): Promise<MediaRef> {
  const plain = await new File(uri).bytes();
  const { data, mediaKey } = encryptMedia(plain);
  const { blobId, uploadUrl } = await api.createBlob(data.byteLength);
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    // secretbox returns a view into a larger buffer; send an exact-size copy.
    body: new Uint8Array(data).buffer,
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  return { blobId, mime, durationMs, ...mediaKey };
}

const extensionFor = (mime: string) => (mime.includes('mp4') ? 'mp4' : mime.includes('quicktime') ? 'mov' : 'm4a');

/** Downloads and decrypts a media file once, then serves it from the cache. */
export async function downloadDecrypted(media: MediaRef): Promise<string> {
  const target = new File(Paths.cache, `${media.blobId}.${extensionFor(media.mime)}`);
  if (target.exists) return target.uri;
  const { downloadUrl } = await api.blobUrl(media.blobId);
  const res = await fetch(downloadUrl);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const plain = decryptMedia(new Uint8Array(await res.arrayBuffer()), media);
  if (!plain) throw new Error('Could not decrypt media');
  target.create();
  target.write(plain);
  return target.uri;
}
