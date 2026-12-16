import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";

/** Use browser keystrokes as well as the UI SDK's APG checks. Never accept a destructive action. */
export async function checkDialogs(page: Page) {
  const kit = await Bun.build({
    entrypoints: [fileURLToPath(new URL("./ui-patterns.ts", import.meta.url))],
    target: "browser",
    format: "iife",
    minify: true,
  });
  if (!kit.success || kit.outputs.length !== 1)
    throw new AggregateError(kit.logs, "UI SDK test kit");
  await page.evaluate(await kit.outputs[0]!.text());
  const dialog = page.locator("dialog[open]");
  const close = dialog.getByRole("button", { name: "Close dialog" });
  const cases = [
    ["How to run the demo", "Close dialog"],
    ["New exercise", "Start fresh"],
    ["Prepared example", "Open example"],
  ] as const;
  for (const [name, end] of cases) {
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.press("Enter");
    await dialog.waitFor();
    assert.ok(await close.evaluate((el) => el === document.activeElement), name + " initial focus");
    await page.keyboard.press("Shift+Tab");
    assert.ok(
      await dialog
        .getByRole("button", { name: end, exact: true })
        .evaluate((el) => el === document.activeElement),
      name + " wraps back",
    );
    await page.keyboard.press("Tab");
    assert.ok(await close.evaluate((el) => el === document.activeElement), name + " wraps forward");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(
      await trigger.evaluate((el) => el === document.activeElement),
      name + " restores focus",
    );
    await trigger.click();
    await dialog.evaluate((el) => window.checkDeskPattern(el, "dialog"));
    await dialog.waitFor({ state: "detached" });
    assert.ok(await trigger.evaluate((el) => el === document.activeElement), name + " SDK exit");
  }
}
