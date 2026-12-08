import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const headerComponent = readFileSync(
  new URL("../src/components/document-header.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const printableDocuments = [
  ["reports-manager.tsx", /<DocumentHeader\s*\/>/],
  ["emergency-fund-manager.tsx", /<DocumentHeader\s*\/>/],
  ["store-manager.tsx", /<DocumentHeader\s*\/>/],
  ["hr-manager.tsx", /hr-payroll-print[\s\S]{0,80}<DocumentHeader\s*\/>/],
];

test("the shared letterhead uses the supplied image and crops its blank lower area", () => {
  assert.ok(existsSync(new URL("../public/MoJo Header.png", import.meta.url)));
  assert.match(headerComponent, /src="\/MoJo%20Header\.png"/);
  assert.match(styles, /\.document-header\s*\{[^}]*aspect-ratio:\s*7\s*\/\s*1;[^}]*break-inside:\s*avoid;[^}]*break-after:\s*avoid;/);
  assert.match(styles, /\.document-header img\s*\{[^}]*object-fit:\s*cover;[^}]*object-position:\s*center top;/);
});

test("every browser-print document includes the shared letterhead", () => {
  for (const [file, pattern] of printableDocuments) {
    const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
    assert.match(source, pattern, `${file} should render the shared letterhead`);
  }
});

test("reports and receipts do not repeat the organization name under the letterhead", () => {
  const reports = readFileSync(new URL("../src/components/reports-manager.tsx", import.meta.url), "utf8");
  const store = readFileSync(new URL("../src/components/store-manager.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(reports, /<DocumentHeader\s*\/>\s*<div>\s*<span>\{copy\.organization\}/);
  assert.doesNotMatch(store, /<DocumentHeader\s*\/>\s*<span className="eyebrow">MoJo PIKtures<\/span>/);
});

test("the report category title is centered below the letterhead when printed", () => {
  assert.match(styles, /@media print\s*\{[\s\S]*?\.reports-print-header h2\s*\{[^}]*text-align:\s*center;/);
});

test("print headers stay in document flow instead of repeating on every page", () => {
  assert.doesNotMatch(styles, /\.document-header[^{]*\{[^}]*position:\s*(?:fixed|running)\b/);
  assert.match(styles, /\.reports-print-header\s*\{[^}]*break-inside:\s*avoid;[^}]*break-after:\s*avoid;/);
});
