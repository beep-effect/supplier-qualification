import { expect, test } from "bun:test";
import { destination, first, fragment } from "../src/web/location.ts";

test("a reload can return to the same audit receipt, request, or workspace", () => {
  const choice = "4a".repeat(32);
  expect(destination(fragment("log", "RQ-1045", choice))).toEqual({
    page: "log",
    id: "RQ-1045",
    choice,
  });
  expect(destination(fragment("model", first))).toEqual({ page: "model", id: first });
  expect(destination(fragment("knowledge", first))).toEqual({ page: "knowledge", id: first });
  for (const page of ["lineage", "orders"] as const) {
    expect(destination(fragment(page, "RQ-1044"))).toEqual({ page, id: "RQ-1044" });
  }
});

test("a fragment never carries a note, a grant, or an arbitrary request", () => {
  expect(fragment("log", "invalid", "a private note")).toBe("#log/" + first);
  expect(fragment("knowledge", first, "a private note")).toBe("#knowledge");
  expect(destination("#log/RQ-1045/not-a-digest").choice).toBeUndefined();
  expect(destination("#purchasing/unknown").id).toBe(first);
  expect(destination("#knowledge/RQ-1043/a note").choice).toBeUndefined();
  expect(destination("#lineage/unknown")).toEqual({ page: "lineage", id: first });
});

test("Back can restore another request and a recorded Knowledge approval", () => {
  const choice = "bc".repeat(32);
  const id = "RQ-1045";
  expect(destination(fragment("knowledge", id, choice))).toEqual({ page: "knowledge", id, choice });
  expect(destination(fragment("model", id))).toEqual({ page: "model", id });
  expect(fragment("knowledge", id, "not a digest")).toBe("#knowledge/" + id);
});
