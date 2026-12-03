import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import type { ReactElement } from "react";

export async function renderPdfBuffer(doc: ReactElement): Promise<Buffer> {
  // react-pdf's types expect its own DocumentProps element; our callers always
  // pass a <Document> from @react-pdf/renderer, so this cast is safe.
  return renderToBuffer(doc as Parameters<typeof renderToBuffer>[0]);
}
