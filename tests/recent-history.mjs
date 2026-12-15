import test from "node:test";
import assert from "node:assert/strict";
import { RecentHistory } from "../apps/web/src/history.ts";

const version = {
  id: "thread",
  cwd: "/project",
  updatedAt: "v1",
  archived: false,
};
const turns = [{ id: "t", items: [], status: "completed" }];

test("preview requires the same live thread, path and revision", () => {
  const cache = new RecentHistory();
  cache.remember(version, turns, true);
  assert.equal(cache.read(version).turns, turns);
  assert.equal(cache.read(version).earlier, true);
  for (const patch of [
    { id: "other" },
    { cwd: "/other" },
    { updatedAt: "v2" },
    { archived: true },
  ])
    assert.equal(cache.read({ ...version, ...patch }), undefined);
  cache.entries.get(version.id).until = performance.now();
  assert.equal(cache.read(version), undefined);
});

test("running and oversized histories replace stale previews with a miss", () => {
  const cache = new RecentHistory();
  for (const invalid of [
    [],
    [{ ...turns[0], status: "inProgress" }],
    [{ ...turns[0], items: [{ text: "x".repeat(1_500_001) }] }],
  ]) {
    cache.remember(version, turns, false);
    cache.remember(version, invalid, false);
    assert.equal(cache.read(version), undefined);
  }
  cache.remember(version, turns, false);
  for (let n = 0; n < 4; n++)
    cache.remember({ ...version, id: String(n) }, turns, false);
  assert.equal(cache.read(version), undefined);
  assert.equal(cache.entries.size, 4);
});
