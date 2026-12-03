// DOCX output targets Word directly, so we reference the real "Calibri" font
// name (as the original reference documents do) rather than the embedded
// Carlito substitute used for PDF - Word resolves it from the user's system.
export const DOCX_FONT = "Calibri";

export const DOCX_COLORS = {
  name: "111111",
  heading: "1F2937",
  body: "222222",
  bodyMuted: "333333",
  meta: "444444",
  accent: "2563EB",
};

export const DOCX_SIZES = {
  name: 48, // half-points = 24pt
  tagline: 22,
  contact: 19,
  sectionHeading: 23,
  jobTitle: 21,
  body: 21,
  bodySmall: 18,
};

// twips (1/20 pt); matches pgMar read from the reference .docx
export const DOCX_MARGINS = {
  top: 520,
  bottom: 520,
  left: 760,
  right: 760,
};
