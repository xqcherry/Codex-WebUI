import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { connect } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("persistent link has a fixed 30-day deadline", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "webui-link-"));
  process.env.CODEX_HOME = home;
  const { links, linkSocket, redeem, linkExpiry, forget } =
    await import("../apps/bff/link.mts");
  const { hash } = await import("../apps/bff/runtime.mts");
  t.after(() => rm(home, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const srv = await links("http://127.0.0.1:43101", () => {});
  t.after(() => srv.close());
  await once(srv, "listening");
  const issue = async () => {
    const c = connect(linkSocket);
    c.write("link");
    let url = "";
    for await (const part of c) url += part;
    return new URL(url).searchParams.get("token");
  };
  const code = await issue(),
    key = hash("client"),
    end = Date.now() + 30 * 86400000;
  assert.equal(redeem(code, key), end);
  forget(key);
  assert.equal(linkExpiry(key), 0);
  t.mock.timers.tick(30 * 86400000 - 1);
  assert.equal(redeem(code, key), end);
  t.mock.timers.tick(1);
  assert.equal(linkExpiry(key), 0);
  assert.equal(redeem(code, key), 0);
  assert((await issue()) !== code);
});
