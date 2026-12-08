import "server-only";
import { Buffer } from "node:buffer";
import "./pdfjs-polyfill";
import { PDFParse } from "pdf-parse";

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
