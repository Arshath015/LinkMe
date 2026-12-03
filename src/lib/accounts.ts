import "server-only";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { createJsonIfAbsent, deleteStoredFile, deleteUserData, readJson } from "@/lib/store";

const PASSWORD_KEY_LENGTH = 64;

function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      PASSWORD_KEY_LENGTH,
      { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derived) => {
        if (error) reject(error);
        else resolve(derived as Buffer);
      }
    );
  });
}

export interface StoredAccount {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
  dataScope: string;
  createdAt: string;
}

export type PublicAccount = Pick<StoredAccount, "id" | "email" | "fullName" | "createdAt">;

export class AccountAlreadyExistsError extends Error {
  constructor() {
    super("An account with this email already exists.");
    this.name = "AccountAlreadyExistsError";
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailHash(email: string): string {
  return createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

function accountPath(hash: string): string {
  if (!/^[\da-f]{64}$/i.test(hash)) throw new Error("Invalid account identifier.");
  return `accounts/${hash}.json`;
}

function isStoredAccount(value: unknown): value is StoredAccount {
  if (!value || typeof value !== "object") return false;
  const account = value as Partial<StoredAccount>;
  return (
    typeof account.id === "string" &&
    /^[\da-f-]{36}$/i.test(account.id) &&
    typeof account.email === "string" &&
    typeof account.fullName === "string" &&
    typeof account.passwordHash === "string" &&
    typeof account.dataScope === "string" &&
    (account.dataScope === "legacy" || account.dataScope === account.id) &&
    typeof account.createdAt === "string"
  );
}

export async function getAccountByEmail(email: string): Promise<StoredAccount | null> {
  const account = await readJson<unknown>(accountPath(emailHash(email)));
  return isStoredAccount(account) ? account : null;
}

export async function getAccountBySession(
  userId: string,
  hash: string
): Promise<StoredAccount | null> {
  const account = await readJson<unknown>(accountPath(hash));
  return isStoredAccount(account) && account.id === userId ? account : null;
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derivePasswordKey(password, salt);
  return `scrypt$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

async function passwordMatches(password: string, encoded: string): Promise<boolean> {
  const [algorithm, saltText, hashText] = encoded.split("$");
  if (algorithm !== "scrypt" || !saltText || !hashText) return false;
  try {
    const salt = Buffer.from(saltText, "base64url");
    const expected = Buffer.from(hashText, "base64url");
    if (salt.length !== 16 || expected.length !== PASSWORD_KEY_LENGTH) return false;
    const actual = await derivePasswordKey(password, salt);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function verifyAccountPassword(email: string, password: string): Promise<StoredAccount | null> {
  const account = await getAccountByEmail(email);
  if (!account) {
    await passwordMatches(password, `scrypt$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(PASSWORD_KEY_LENGTH).toString("base64url")}`);
    return null;
  }
  return (await passwordMatches(password, account.passwordHash)) ? account : null;
}

export async function createAccount(input: {
  id?: string;
  email: string;
  fullName: string;
  password: string;
  legacyOwnerEmail: string;
}): Promise<StoredAccount> {
  const email = normalizeEmail(input.email);
  const id = input.id ?? randomUUID();
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("Invalid account identifier.");
  const ownerEmail = normalizeEmail(input.legacyOwnerEmail);
  const account: StoredAccount = {
    id,
    email,
    fullName: input.fullName.trim(),
    passwordHash: await hashPassword(input.password),
    dataScope: ownerEmail && email === ownerEmail ? "legacy" : id,
    createdAt: new Date().toISOString(),
  };

  try {
    await createJsonIfAbsent(accountPath(emailHash(email)), account);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new AccountAlreadyExistsError();
    }
    if (
      error instanceof Error &&
      ("status" in error && error.status === 409 ||
        error.message.toLowerCase().includes("already exists") ||
        error.message.toLowerCase().includes("already present"))
    ) {
      throw new AccountAlreadyExistsError();
    }
    throw error;
  }
  return account;
}

export function publicAccount(account: StoredAccount): PublicAccount {
  const { id, email, fullName, createdAt } = account;
  return { id, email, fullName, createdAt };
}

export async function deleteAccount(account: StoredAccount): Promise<void> {
  if (account.dataScope === "legacy") {
    throw new Error("The shared legacy workspace cannot be deleted from this account.");
  }
  await deleteUserData(account.dataScope);
  await deleteStoredFile(accountPath(emailHash(account.email)));
}
