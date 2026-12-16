/** Exercise the self-contained export without a server or a network connection. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import axe from "axe-core";
import { chromium } from "playwright";
const file = resolve(".local/knowledge-review/Graph-replay.html");
const url = pathToFileURL(file).href;
const executablePath = [
  process.env.CHROMIUM_PATH,
  chromium.executablePath(),
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath });
const errors: string[] = [];
try {
  const page = await browser.newPage({
    viewport: { width: 728, height: 950 },
    offline: true,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url() !== url) errors.push("Unexpected external request");
  });
  await page.goto(url);
  await page.locator(".kg-network").waitFor();
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  async function inspect() {
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    );
    const violations = await page.evaluate(async () => {
      const results = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      return results.violations.map(
        (v) =>
          v.id +
          " " +
          v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" ") + " " + n.failureSummary?.slice(0, 130))
            .join(", "),
      );
    });
    errors.push(...violations);
  }
  await page.evaluate(axe.source);
  await inspect();
  await page.locator("summary").click();
  await page.locator(".quote .frag").filter({ hasText: "Flint Ridge Mills" }).click();
  assert.equal(await page.locator(".node-info strong").innerText(), "Flint Ridge Mills");
  await btn("Focus").click();
  await page.locator(".kg-card.is-center").first().waitFor({ state: "visible" });
  await inspect();
  await btn("Network").click();
  const list = page.locator(".steps button");
  assert.equal(await list.count(), 9);
  for (let i = 0; i < 9; i++) {
    await list.nth(i).click();
    await page.locator(".kg-network").waitFor();
    assert.equal(
      await page.locator(".tally").innerText(),
      (i === 8 ? "1 order" : "0 orders") + " · " + (i + 1) + " of 9",
    );
    assert((await page.locator(".kg-dot").count()) >= 34);
    if (i === 3) {
      assert.equal(await page.locator(".node-info strong").innerText(), "Allergen Declaration");
      assert((await page.locator(".kg-network line[stroke-dasharray]").count()) >= 2);
    }
    if (i > 3)
      assert.equal(await page.locator(".kg-network .kg-dot[data-dot^='draft:']").count(), 0);
  }
  assert.equal(await page.locator(".node-info strong").innerText(), "PO-1042");
  await btn("Previous checkpoint").click();
  assert.equal(await page.locator(".node-info strong").innerText(), "Quality · Approve");
  await btn("Next checkpoint").click();
  await page.setViewportSize({ width: 375, height: 870 });
  await inspect();
  await btn("Zoom in").click();
  await btn("Reset network").click();
  await btn("Focus on selection").click();
  await inspect();
  assert.deepEqual(errors, []);
  console.log(
    "Offline replay passed all 9 checkpoints, quote navigation, proposed impact, layouts, zoom and accessibility checks without outbound requests.",
  );
} finally {
  await browser.close();
}
