import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("collapsed Groq usage popover has an opaque elevated surface and a separated header layout", async () => {
  const styles = await readFile("src/app/globals.css", "utf8");
  const component = await readFile("src/components/app/groq-usage-ring.tsx", "utf8");
  const heading = component.match(
    /className="workspace-nav-usage-heading">([\s\S]*?)<\/div>/
  )?.[1];
  const surfaceStyles = styles.match(
    /\.workspace-nav\.is-collapsed \.workspace-nav-usage-popover\s*\{([^}]+)\}/
  )?.[1];
  const popoverStyles = styles.match(
    /\.workspace-nav\.is-collapsed \.workspace-nav-usage-details\s*\{([^}]+)\}/
  )?.[1];
  const headingStyles = styles.match(
    /\.workspace-nav\.is-collapsed \.workspace-nav-usage-heading\s*\{([^}]+)\}/
  )?.[1];

  assert.match(component, /className="workspace-nav-usage-details workspace-nav-usage-popover"/);
  assert.ok(heading);
  assert.ok(heading.indexOf("<RingSvg") < heading.indexOf("<strong>Groq usage</strong>"));
  assert.ok(heading.indexOf("<strong>Groq usage</strong>") < heading.indexOf("workspace-nav-usage-refresh"));
  assert.match(surfaceStyles ?? "", /background:\s*#111214/);
  assert.match(popoverStyles ?? "", /z-index:\s*50/);
  assert.match(headingStyles ?? "", /grid-template-columns:\s*1\.8rem minmax\(0,\s*1fr\) 1\.8rem/);
});
