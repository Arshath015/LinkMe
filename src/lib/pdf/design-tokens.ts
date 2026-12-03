// Typography & layout extracted from the reference documents:
// a private domestic resume (domestic reference)
// a private Gulf resume (Gulf reference)
// knowledge-base/my-resume-word-template/*.docx (page size/margins/colors read from document.xml + styles.xml)
//
// Font: original docx uses Calibri (via theme fonts). Calibri itself can't be embedded/redistributed,
// so we use Carlito (SIL OFL, metric-compatible drop-in replacement) in src/assets/fonts/ for both
// the PDF renderer and any future DOCX font registration, preserving identical line-wrapping.

export const PAGE = {
  widthPt: 612, // 8.5in Letter
  heightPt: 792, // 11in Letter
  marginTopPt: 26, // 520 twips
  marginBottomPt: 26,
  marginLeftPt: 38, // 760 twips
  marginRightPt: 38,
};

export const COLORS = {
  name: "#111111",
  heading: "#1F1F1F",
  body: "#222222",
  bodyMuted: "#333333",
  meta: "#444444",
  accent: "#C80815", // link/company color
  rule: "#111111",
};

export const FONT_SIZES = {
  name: 24, // sz48
  tagline: 11, // sz22
  contact: 9.5, // sz19
  sectionHeading: 11.5,
  jobTitle: 10.5, // sz21
  body: 10.5, // sz21
  bodySmall: 9, // sz18
  small: 8, // sz16
};

export const FONT_FAMILY = "Carlito";

// Tightened from 1.32 to reclaim vertical space without touching font size
// or content - still comfortably readable at this body size.
export const LINE_HEIGHT = 1.2;

export const SECTION_SPACING_PT = 8;
export const BULLET_SPACING_PT = 2;
