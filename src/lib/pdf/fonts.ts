import { Font } from "@react-pdf/renderer";
import path from "node:path";

let registered = false;

/**
 * Registers Carlito (SIL OFL, metric-compatible Calibri replacement) once per
 * server process. Calibri itself is not redistributable, and the original
 * resumes use it via the Office theme, so Carlito reproduces identical line
 * breaks/spacing without licensing issues.
 */
export function registerFonts() {
  if (registered) return;
  const dir = path.join(process.cwd(), "src", "assets", "fonts");
  Font.register({
    family: "Carlito",
    fonts: [
      { src: path.join(dir, "Carlito-Regular.ttf"), fontWeight: "normal", fontStyle: "normal" },
      { src: path.join(dir, "Carlito-Bold.ttf"), fontWeight: "bold", fontStyle: "normal" },
      { src: path.join(dir, "Carlito-Italic.ttf"), fontWeight: "normal", fontStyle: "italic" },
      { src: path.join(dir, "Carlito-BoldItalic.ttf"), fontWeight: "bold", fontStyle: "italic" },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]); // disable automatic hyphenation
  registered = true;
}
