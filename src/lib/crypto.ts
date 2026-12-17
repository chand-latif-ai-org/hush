// Client-side encryption for locked documents.
// The PIN never leaves the device. The server only ever sees ciphertext and a PIN verifier.

export const PBKDF2_ITERATIONS = 600_000;
const PREFIX = "enc1:";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function newSalt(): string {
  return toB64(crypto.getRandomValues(new Uint8Array(16)));
}

async function deriveBits(pin: string, saltB64: string): Promise<ArrayBuffer> {
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  // 512 bits: first half is the AES key, second half feeds the verifier. Neither half reveals the other.
  return crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromB64(saltB64), iterations: PBKDF2_ITERATIONS },
    base,
    512,
  );
}

export interface PinKey {
  key: CryptoKey;
  verifier: string;
}

export async function derivePinKey(pin: string, saltB64: string): Promise<PinKey> {
  const bits = new Uint8Array(await deriveBits(pin, saltB64));
  const key = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
  const verifier = toB64(new Uint8Array(await crypto.subtle.digest("SHA-256", bits.slice(32))));
  return { key, verifier };
}

export async function encryptText(key: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text)));
  return PREFIX + toB64(iv) + ":" + toB64(ct);
}

export async function decryptText(key: CryptoKey, payload: string): Promise<string> {
  if (!payload.startsWith(PREFIX)) throw new Error("Not an encrypted payload");
  const [ivB64, ctB64] = payload.slice(PREFIX.length).split(":");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(ivB64) }, key, fromB64(ctB64));
  return dec.decode(pt);
}

export const isEncrypted = (s: string | null | undefined) => !!s && s.startsWith(PREFIX);
