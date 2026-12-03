// Session-token helper shared by route handlers and the Next.js proxy.

const SESSION_COOKIE = "rb_session";

export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionClaims {
  userId: string;
  emailHash: string;
  dataScope: string;
  expiresAt: number;
}

function sessionSecret(): string {
  const secret = process.env.AUTH_SECRET || (
    process.env.NODE_ENV !== "production"
      ? process.env.APP_PASSWORD || process.env.BLOB_READ_WRITE_TOKEN
      : ""
  );
  if (!secret) throw new Error("Set AUTH_SECRET before enabling account sessions.");
  return secret;
}

async function hmacHex(key: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decode(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function validClaims(value: unknown): value is SessionClaims {
  if (!value || typeof value !== "object") return false;
  const claims = value as Partial<SessionClaims>;
  return (
    typeof claims.userId === "string" &&
    /^[\da-f-]{36}$/i.test(claims.userId) &&
    typeof claims.emailHash === "string" &&
    /^[\da-f]{64}$/i.test(claims.emailHash) &&
    typeof claims.dataScope === "string" &&
    (claims.dataScope === "legacy" || claims.dataScope === claims.userId) &&
    typeof claims.expiresAt === "number" &&
    Number.isFinite(claims.expiresAt) &&
    Date.now() < claims.expiresAt
  );
}

export async function createSessionToken(claims: Omit<SessionClaims, "expiresAt">): Promise<string> {
  const payload = encode(JSON.stringify({ ...claims, expiresAt: Date.now() + SESSION_DURATION_MS }));
  const signature = await hmacHex(sessionSecret(), `resume-builder-session-v1:${payload}`);
  return `${payload}.${signature}`;
}

export async function verifySessionToken(token: string | undefined): Promise<SessionClaims | null> {
  if (!token) return null;
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;
  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!/^[\da-f]{64}$/i.test(signature)) return null;
  const expected = await hmacHex(sessionSecret(), `resume-builder-session-v1:${payload}`);
  if (signature.length !== expected.length) return null;
  let mismatch = 0;
  for (let i = 0; i < signature.length; i++) mismatch |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (mismatch !== 0) return null;
  try {
    const claims: unknown = JSON.parse(decode(payload));
    return validClaims(claims) ? claims : null;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;
