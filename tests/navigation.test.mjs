import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the navigation indicator follows the active module route", async () => {
  const source = await readFile(new URL("../src/components/app-shell.tsx", import.meta.url), "utf8");

  assert.match(source, /const isActive = pathname === href \|\| pathname\.startsWith\(`\$\{href\}\/`\)/);
  assert.match(source, /\{isActive && <span className="nav-active-dot"/);
  assert.doesNotMatch(source, /key === "dashboard" && <span className="nav-active-dot"/);
});

test("exchange-rate updates refresh the application header", async () => {
  const shellSource = await readFile(new URL("../src/components/app-shell.tsx", import.meta.url), "utf8");
  const financeSource = await readFile(new URL("../src/components/finance-manager.tsx", import.meta.url), "utf8");

  assert.match(shellSource, /finance-exchange-rate-updated/);
  assert.match(shellSource, /api\/v1\/exchange-rates\/latest/);
  assert.match(financeSource, /window\.dispatchEvent\(new Event\("finance-exchange-rate-updated"\)\)/);
});

test("badge actions stay in a dedicated responsive grid", async () => {
  const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.badge-row \.badge-actions \{/);
  assert.match(css, /\.badge-row \.badge-actions \.table-action \{/);
  assert.match(css, /@media \(max-width: 480px\)/);
});

test("badge mouse and keyboard actions use separate event paths", async () => {
  const users = await readFile(new URL("../src/components/users-manager.tsx", import.meta.url), "utf8");
  assert.match(users, /if \(event\.detail === 0\) return;/);
  assert.match(users, /if \(event\.detail !== 0\) return;/);
  assert.match(users, /data-badge-action="toggle"/);
  assert.match(users, /data-badge-action="delete"/);
});

test("the sidebar organization toggle is the only repeated organization label", async () => {
  const shell = await readFile(new URL("../src/components/app-shell.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(shell, /nav-caption/);
  assert.match(shell, /nav-section-toggle/);
  assert.match(shell, /aria-expanded=\{modulesExpanded\}/);
});

test("notifications refresh automatically and on window focus", async () => {
  const menu = await readFile(new URL("../src/components/notifications-menu.tsx", import.meta.url), "utf8");
  assert.match(menu, /30_000/);
  assert.match(menu, /visibilitychange/);
  assert.match(menu, /addEventListener\("focus"/);
});

test("badge authorization button explicitly submits the badge form", async () => {
  const users = await readFile(new URL("../src/components/users-manager.tsx", import.meta.url), "utf8");
  assert.match(users, /type="button"/);
  assert.match(users, /submitBadgeForm\(/);
  assert.match(users, /Renseignez le nom, l’ID de carte et la direction/);
  assert.match(users, /badge-create-form/);
});
