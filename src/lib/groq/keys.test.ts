import assert from "node:assert/strict";
import { test } from "node:test";
import { collectGroqKeys } from "@/lib/groq/keys";

test("collects all configured numbered keys in numeric order", () => {
  const keys = collectGroqKeys({
    GROQ_API_KEY_22: "key-22",
    GROQ_API_KEY_2: " key-2 ",
    GROQ_API_KEY_21: "key-21",
    GROQ_API_KEY_1: "key-1",
    GROQ_API_KEY_4: "  ",
    GROQ_API_KEY_invalid: "ignored",
    GROQ_API_KEY_0: "ignored",
  });

  assert.deepEqual(keys, ["key-1", "key-2", "key-21", "key-22"]);
});
