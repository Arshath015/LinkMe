import "server-only";
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { join } from "node:path";

interface PdfParseModule {
  PDFParse: new (options: { data: Buffer }) => {
    getText(params?: { parseHyperlinks?: boolean }): Promise<{ text: string }>;
    destroy(): Promise<void>;
  };
}

function loadPdfParser(): PdfParseModule {
  const require = createRequire(join(process.cwd(), "package.json"));
  return require("pdf-parse") as PdfParseModule;
}

/**
 * Extracts text from an uploaded document. Supports PDF, DOCX, and plain text.
 * PDF callers can preserve embedded hyperlink annotations as Markdown links.
 * Legacy .doc (pre-2007 binary Word format) isn't reliably parseable without
 * native tooling we can't ship to Vercel serverless, so it's rejected with a
 * clear message pointing to the supported formats.
 */
export async function extractTextFromUpload(
  file: File,
  options: { parseHyperlinks?: boolean } = {}
): Promise<string> {
  const name = file.name.toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());

  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    const { PDFParse } = loadPdfParser();
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText({ parseHyperlinks: options.parseHyperlinks });
      return result.text.trim();
    } finally {
      await parser.destroy();
    }
  }

  if (name.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    return result.value.trim();
  }

  if (name.endsWith(".doc")) {
    throw new Error(
      "Legacy .doc files aren't supported. Please save it as .docx or .pdf, or paste the text directly."
    );
  }

  if (name.endsWith(".txt") || file.type === "text/plain") {
    return buffer.toString("utf8").trim();
  }

  throw new Error(
    "Unsupported file type. Please upload a PDF, DOCX, or TXT file, or paste the text directly."
  );
}
