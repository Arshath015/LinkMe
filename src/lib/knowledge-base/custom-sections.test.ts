import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeCustomSectionDraft,
  normalizeCustomSectionFields,
} from "@/lib/knowledge-base/custom-sections";

test("normalizes AI-generated fields into unique, editable section fields", () => {
  const fields = normalizeCustomSectionFields({
    fields: [
      {
        label: "Award / title",
        type: "text",
        placeholder: "Award name",
        helpText: "Use the official name.",
        required: true,
      },
      {
        label: "Year",
        type: "year",
        placeholder: "2025",
        helpText: "",
        required: false,
      },
    ],
  });

  assert.deepEqual(fields, [
    {
      id: "award-title",
      label: "Award / title",
      type: "text",
      placeholder: "Award name",
      helpText: "Use the official name.",
      required: true,
    },
    {
      id: "year",
      label: "Year",
      type: "year",
      placeholder: "2025",
      helpText: "",
      required: false,
    },
  ]);
});

test("rejects malformed or duplicate AI-generated fields instead of saving a generic fallback", () => {
  assert.throws(
    () =>
      normalizeCustomSectionFields({
        fields: [
          { label: "Name", type: "text", required: true },
          { label: "name", type: "textarea", required: false },
        ],
      }),
    /duplicate field labels/
  );
  assert.throws(() => normalizeCustomSectionFields({ fields: [{ label: "Award", type: "unknown", required: true }] }));
});

test("extracts only supplied initial facts and leaves fields without evidence blank", () => {
  const draft = normalizeCustomSectionDraft({
    fields: [
      {
        label: "Publication Title",
        type: "text",
        placeholder: "",
        helpText: "",
        required: true,
        initialValue: "Adaptive entropy based weighted decision optimization for Emotion recognition",
      },
      {
        label: "Venue",
        type: "text",
        placeholder: "",
        helpText: "",
        required: true,
        initialValue: "ICC3 2026 conference",
      },
      {
        label: "Year",
        type: "year",
        placeholder: "",
        helpText: "",
        required: true,
        initialValue: "2026",
      },
      {
        label: "Authors",
        type: "text",
        placeholder: "",
        helpText: "",
        required: false,
        initialValue: "",
      },
    ],
  }, `Publication i have published a paper called "Adaptive entropy based weighted decision optimization for Emotion recognition" in ICC3 2026 conference`);

  assert.equal(draft.initialEntryValues["publication-title"], "Adaptive entropy based weighted decision optimization for Emotion recognition");
  assert.equal(draft.initialEntryValues.venue, "ICC3 2026 conference");
  assert.equal(draft.initialEntryValues.year, "2026");
  assert.equal(draft.initialEntryValues.authors, "");
  assert.throws(
    () =>
      normalizeCustomSectionDraft(
        {
          fields: [
            { label: "Title", type: "text", required: true, initialValue: "A paper" },
            { label: "Award", type: "text", required: false, initialValue: "Best Research Award" },
          ],
        },
        "Publication, a paper title"
      ),
    /not present in your input/
  );
});
