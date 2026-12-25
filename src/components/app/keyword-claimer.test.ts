import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("keyword placement groups expose a multi-select picker with removable selected placement chips", async () => {
  const component = await readFile("src/components/app/keyword-claimer.tsx", "utf8");

  assert.match(component, /<DropdownMenuCheckboxItem/);
  assert.match(component, /Select all experiences/);
  assert.match(component, /<DropdownMenuLabel>Skills section<\/DropdownMenuLabel>/);
  assert.match(component, /groupPlacementOptions\.map/);
  assert.match(component, /className="z-50 w-\[min\(28rem,calc\(100vw-2rem\)\)\]/);
  assert.match(component, /draft\.placements\.map\(\(placement\)/);
  assert.match(component, /aria-label={`Remove \$\{placementLabelByValue\.get\(placement\)/);
});
