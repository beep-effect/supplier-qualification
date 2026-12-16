import { expect, test } from "bun:test";
import { CursorFeed } from "../src/web/knowledge/cursor-feed.ts";

class Channel extends EventTarget {
  readonly CLOSED = 2;
  readyState = 1;
  close() {
    this.readyState = this.CLOSED;
  }
}

function exercise() {
  const opened: Channel[] = [];
  const feed = new CursorFeed(() => {
    const next = new Channel();
    opened.push(next);
    return next as EventSource;
  });
  return { feed, opened };
}

test("switching graph pages reuses a cursor until the exercise closes", () => {
  const { feed, opened } = exercise();
  for (let visit = 0; visit < 20; visit++) feed.idle(feed.open());
  expect(opened).toHaveLength(1);
  feed.close();
  expect(opened[0]!.readyState).toBe(2);
});

test("a reset between pages drops the old stream and its late cleanup leaves the new one open", () => {
  const { feed, opened } = exercise();
  const first = feed.open();
  feed.idle(first);
  first.dispatchEvent(new Event("reset"));
  expect(first.readyState).toBe(first.CLOSED);
  const next = feed.open();
  feed.close(first);
  feed.idle(first);
  expect(next.readyState).toBe(1);
  expect(opened).toHaveLength(2);
  feed.close();
});

test("a transport closed by the server is never used to subscribe again", () => {
  const { feed } = exercise();
  const first = feed.open();
  first.close();
  expect(feed.open()).not.toBe(first);
  feed.close();
});
