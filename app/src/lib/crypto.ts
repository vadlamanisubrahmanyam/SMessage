import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';

/**
 * End-to-end encryption for KinChat, built on NaCl (tweetnacl, pure JS so it runs in Expo Go).
 *
 * - Each device has an X25519 identity key pair. The secret key never leaves the device
 *   (iOS Keychain / Android Keystore via expo-secure-store).
 * - Messages: the JSON payload is sealed per recipient device with nacl.box
 *   (X25519 + XSalsa20-Poly1305), authenticated with the sender's key.
 * - Media: each file gets a random 32-byte key and is encrypted with nacl.secretbox;
 *   the key travels inside the (already encrypted) message payload.
 *
 * TODO(v2): move to MLS or the Signal protocol for forward secrecy, and to a native
 * libsodium binding for faster encryption of large videos.
 */

// tweetnacl needs a CSPRNG; use the platform's secure random source.
nacl.setPRNG((x, n) => {
  const bytes = Crypto.getRandomBytes(n);
  for (let i = 0; i < n; i++) x[i] = bytes[i];
});

const SECRET_KEY = 'kinchat.identity.secret';

export interface IdentityKeys {
  publicKey: string; // base64
  secretKey: Uint8Array;
}

let cached: IdentityKeys | null = null;

export async function getOrCreateIdentity(): Promise<IdentityKeys> {
  if (cached) return cached;
  const stored = await SecureStore.getItemAsync(SECRET_KEY);
  let pair: nacl.BoxKeyPair;
  if (stored) {
    pair = nacl.box.keyPair.fromSecretKey(decodeBase64(stored));
  } else {
    pair = nacl.box.keyPair();
    await SecureStore.setItemAsync(SECRET_KEY, encodeBase64(pair.secretKey));
  }
  cached = { publicKey: encodeBase64(pair.publicKey), secretKey: pair.secretKey };
  return cached;
}

export async function resetIdentity(): Promise<void> {
  cached = null;
  await SecureStore.deleteItemAsync(SECRET_KEY);
}

/** Encrypts a payload for one recipient device. Returns a compact JSON string. */
export function sealFor(payload: unknown, recipientPublicKey: string, senderSecretKey: Uint8Array): string {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const box = nacl.box(decodeUTF8(JSON.stringify(payload)), nonce, decodeBase64(recipientPublicKey), senderSecretKey);
  return JSON.stringify({ n: encodeBase64(nonce), b: encodeBase64(box) });
}

/** Decrypts an envelope from a known sender device. Returns null if tampered or not for us. */
export function openFrom<T>(ciphertext: string, senderPublicKey: string, recipientSecretKey: Uint8Array): T | null {
  try {
    const { n, b } = JSON.parse(ciphertext) as { n: string; b: string };
    const plain = nacl.box.open(decodeBase64(b), decodeBase64(n), decodeBase64(senderPublicKey), recipientSecretKey);
    return plain ? (JSON.parse(encodeUTF8(plain)) as T) : null;
  } catch {
    return null;
  }
}

export interface MediaKey {
  key: string; // base64, 32 bytes
  nonce: string; // base64, 24 bytes
}

export function encryptMedia(bytes: Uint8Array): { data: Uint8Array; mediaKey: MediaKey } {
  const key = nacl.randomBytes(nacl.secretbox.keyLength);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const data = nacl.secretbox(bytes, nonce, key);
  return { data, mediaKey: { key: encodeBase64(key), nonce: encodeBase64(nonce) } };
}

export function decryptMedia(data: Uint8Array, mediaKey: MediaKey): Uint8Array | null {
  return nacl.secretbox.open(data, decodeBase64(mediaKey.nonce), decodeBase64(mediaKey.key));
}

/** Short fingerprint two family members can compare in person. */
export function safetyNumber(publicKey: string): string {
  const hash = nacl.hash(decodeBase64(publicKey));
  const digits = Array.from(hash.slice(0, 10), (b) => String(b % 100).padStart(2, '0')).join('');
  return digits.match(/.{1,5}/g)!.join(' ');
}
