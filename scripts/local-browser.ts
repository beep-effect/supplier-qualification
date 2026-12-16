/** The browser proof uses only the exercise running on this machine. */
import type { Page } from "playwright";

const port = Number(process.env.PORT ?? 4390);
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a local port.");
export const origin = "http://127.0.0.1:" + port;

export async function guard(page: Page, errors: string[]) {
  await page.routeWebSocket("**/*", socket => socket.close());
  await page.route("**/*", route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push("Unexpected external browser request");
    return route.abort();
  });
}
