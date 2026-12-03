import "server-only";
import { Packer, Document } from "docx";

export async function renderDocxBuffer(doc: Document): Promise<Buffer> {
  return Packer.toBuffer(doc);
}
