// Copies fictional sample seed data into place when no private seed exists.
import fs from "node:fs";
import path from "node:path";

const source = path.join("src", "data", "knowledge-base-sample");
const target = path.join("src", "data", "knowledge-base");
fs.mkdirSync(target, { recursive: true });
for (const file of fs.readdirSync(source)) {
  const destination = path.join(target, file);
  if (!fs.existsSync(destination)) fs.copyFileSync(path.join(source, file), destination);
}
