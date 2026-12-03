import { sha256Hex, timingSafeEqual } from "./crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/=+$/, "").replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

export function generateTotpSecret(): string {
  const bytes = new Uint8Array(20); // 160-bit secret per RFC 4226
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export function buildOtpAuthUri(issuer: string, username: string, secret: string): string {
  const cleanIssuer = encodeURIComponent(issuer);
  const label = `${cleanIssuer}:${encodeURIComponent(username)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${cleanIssuer}&algorithm=SHA1&digits=6&period=30`;
}

async function generateTotpAtCounter(secretBytes: Uint8Array, counter: number): Promise<string> {
  const counterBytes = new Uint8Array(8);
  let tmp = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = Number(tmp & 0xffn);
    tmp >>= 8n;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes));
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 1_000_000).padStart(6, "0");
}

export async function verifyTotpCode(secretBase32: string, rawCode: string, window = 1): Promise<boolean> {
  const normalized = rawCode.replace(/\s|-/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;

  const secretBytes = base32Decode(secretBase32);
  if (secretBytes.length === 0) return false;

  const currentCounter = Math.floor(Date.now() / 1000 / 30);
  const inputBytes = new TextEncoder().encode(normalized);

  for (let drift = -window; drift <= window; drift++) {
    const expected = await generateTotpAtCounter(secretBytes, currentCounter + drift);
    const expectedBytes = new TextEncoder().encode(expected);
    if (timingSafeEqual(inputBytes, expectedBytes)) {
      return true;
    }
  }
  return false;
}

export async function generateRecoveryCodes(count = 8): Promise<{ plain: string[]; hashes: string[] }> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const plain: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < count; i++) {
    const rnd = new Uint8Array(8);
    crypto.getRandomValues(rnd);
    let code = "";
    for (let j = 0; j < 8; j++) {
      if (j === 4) code += "-";
      code += chars[rnd[j] % chars.length];
    }
    plain.push(code);
    hashes.push(await sha256Hex(code.replace(/-/g, "").toUpperCase()));
  }

  return { plain, hashes };
}

export async function consumeRecoveryCode(
  storedHashesJson: string | null,
  rawCode: string
): Promise<{ matched: boolean; remainingJson: string }> {
  let hashes: string[] = [];
  try {
    const parsed = storedHashesJson ? JSON.parse(storedHashesJson) : [];
    if (Array.isArray(parsed)) hashes = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    hashes = [];
  }

  const normalized = rawCode.replace(/[\s-]/g, "").toUpperCase();
  if (normalized.length < 6) {
    return { matched: false, remainingJson: JSON.stringify(hashes) };
  }

  const candidateHash = await sha256Hex(normalized);
  const candidateBytes = new TextEncoder().encode(candidateHash);
  let matchedIndex = -1;

  for (let i = 0; i < hashes.length; i++) {
    const hBytes = new TextEncoder().encode(hashes[i]);
    if (timingSafeEqual(candidateBytes, hBytes)) {
      matchedIndex = i;
      break;
    }
  }

  if (matchedIndex === -1) {
    return { matched: false, remainingJson: JSON.stringify(hashes) };
  }

  const remaining = hashes.filter((_, idx) => idx !== matchedIndex);
  return { matched: true, remainingJson: JSON.stringify(remaining) };
}
