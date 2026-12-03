import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { createAccount, type StoredAccount } from "@/lib/accounts";
import { createEmptyKnowledgeBase, renameKnowledgeBaseTrack, updateKnowledgeBase } from "@/lib/knowledge-base";
import { demoKnowledgeBase, DEMO_NAME } from "./knowledge-base";

/**
 * Each demo visitor gets a private throwaway account filled with fictional
 * data, so judges never see or overwrite each other's work.
 */
export async function createDemoAccount(): Promise<StoredAccount> {
  const id = randomUUID();
  const email = `demo-${id.slice(0, 8)}@linkme.example`;
  await updateKnowledgeBase(demoKnowledgeBase(createEmptyKnowledgeBase(DEMO_NAME, email)), "core-ai", id);
  await renameKnowledgeBaseTrack(id, "core-ai", "Demo: Data and AI");
  return createAccount({
    id,
    email,
    fullName: DEMO_NAME,
    password: randomBytes(24).toString("base64url"),
    legacyOwnerEmail: "",
  });
}
