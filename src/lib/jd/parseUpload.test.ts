import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";

function createPdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const stream = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream,
  ];

  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  document += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document, "ascii");
}

test("extracts PDF text through the statically imported parser", async () => {
  assert.ok(Reflect.get(globalThis, "DOMMatrix"));
  assert.ok(Reflect.get(globalThis, "ImageData"));
  assert.ok(Reflect.get(globalThis, "Path2D"));

  const pdfBytes = Uint8Array.from(createPdf("LinkMe PDF parser deployment smoke test"));
  const file = new File([pdfBytes], "resume.pdf", {
    type: "application/pdf",
  });

  const text = await extractTextFromUpload(file);

  assert.match(text, /LinkMe PDF parser deployment smoke test/);
});
