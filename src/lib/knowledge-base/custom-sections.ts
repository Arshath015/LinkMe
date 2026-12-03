import type { CustomSectionField, CustomSectionFieldType } from "./types";

export interface NormalizedCustomSectionDraft {
  fields: CustomSectionField[];
  initialEntryValues: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFieldType(value: unknown): value is CustomSectionFieldType {
  return value === "text" || value === "textarea" || value === "year" || value === "date" || value === "url";
}

function fieldId(label: string, index: number, usedIds: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `field-${index + 1}`;
  let id = base;
  let suffix = 2;
  while (usedIds.has(id)) id = `${base}-${suffix++}`;
  usedIds.add(id);
  return id;
}

function normalizeSourceText(value: string): string {
  return value
    .replace(/[‐-―]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/\u00a0/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCustomSectionFields(value: unknown): CustomSectionField[] {
  if (!isRecord(value) || !Array.isArray(value.fields) || value.fields.length < 2 || value.fields.length > 8) {
    throw new Error("The generated section layout must contain between 2 and 8 fields.");
  }

  const labels = new Set<string>();
  const ids = new Set<string>();
  return value.fields.map((rawField, index) => {
    if (!isRecord(rawField)) throw new Error("The generated section layout contains an invalid field.");
    const label = typeof rawField.label === "string" ? rawField.label.trim() : "";
    const type = rawField.type;
    if (!label || label.length > 70 || !isFieldType(type)) {
      throw new Error("The generated section layout contains an invalid field label or type.");
    }
    const normalizedLabel = label.toLowerCase();
    if (labels.has(normalizedLabel)) throw new Error("The generated section layout contains duplicate field labels.");
    labels.add(normalizedLabel);

    if (typeof rawField.required !== "boolean") {
      throw new Error("The generated section layout contains an invalid required-field setting.");
    }
    const placeholder = typeof rawField.placeholder === "string" ? rawField.placeholder.trim() : "";
    const helpText = typeof rawField.helpText === "string" ? rawField.helpText.trim() : "";
    if (placeholder.length > 100 || helpText.length > 180) {
      throw new Error("The generated section layout contains field guidance that is too long.");
    }

    return {
      id: fieldId(label, index, ids),
      label,
      type,
      placeholder,
      helpText,
      required: rawField.required,
    };
  });
}

export function normalizeCustomSectionDraft(value: unknown, sourceText: string): NormalizedCustomSectionDraft {
  const fields = normalizeCustomSectionFields(value);
  if (!isRecord(value) || !Array.isArray(value.fields)) {
    throw new Error("The generated section layout is invalid.");
  }

  const source = normalizeSourceText(sourceText);
  const initialEntryValues: Record<string, string> = {};
  value.fields.forEach((rawField, index) => {
    if (!isRecord(rawField) || typeof rawField.initialValue !== "string" || rawField.initialValue.length > 4000) {
      throw new Error("The generated section contains an invalid initial value.");
    }
    const initialValue = rawField.initialValue.trim();
    const normalizedValue = normalizeSourceText(initialValue);
    if (normalizedValue && !source.includes(normalizedValue)) {
      throw new Error("The generated section included a detail that was not present in your input.");
    }
    initialEntryValues[fields[index].id] = initialValue;
  });

  return { fields, initialEntryValues };
}
