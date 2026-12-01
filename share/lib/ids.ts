import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const LIMIT = 256 - (256 % ALPHABET.length); // 248: bytes at or above this are thrown away

/** Base62 id from the OS CSPRNG. Rejection sampling keeps every character equally likely. */
export function randomId(length = 22): string {
  let out = "";
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte >= LIMIT) continue;
      out += ALPHABET[byte % ALPHABET.length];
      if (out.length === length) break;
    }
  }
  return out;
}

const VIDEO_ID = /^[0-9A-Za-z]{22}$/;
export function isVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID.test(value);
}
