import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { SideController, SideSessions } from "./controller.ts";
import { SideBusy } from "../api.ts";
import { empty } from "./session.ts";

const source = { parentId: "a", cwd: "project" };
const draft = { text: "question" };
const confirmed = (key) => ({
  ...empty,
  turns: [
    { ...draft, key, status: "completed", answer: "ok", attachments: [] },
  ],
});
const busy = { ...empty, busy: true, canStop: true };
const api = {
  encode: async () => [],
  read: async () => empty,
  send: async (_, key) => confirmed(key),
};

test("side opens with immediate echo; late history cannot undo it or overwrite the next draft", async () => {
  const stale = Promise.withResolvers();
  const session = new SideController(source, {
    ...api,
    read: () => stale.promise,
  });
  const read = session.read();
  assert(session.submit(draft, {}));
  const key = session.pending.clientId;
  assert.equal(session.pending.payload.text, draft.text);
  assert.equal(session.getSnapshot().draft.text, "");
  session.patch({ draft: { text: "next" } });
  await settle();
  stale.resolve(empty);
  await read;
  assert.equal(session.pending, undefined);
  assert.deepEqual(session.getSnapshot().snapshot, confirmed(key));
  assert.equal(session.getSnapshot().draft.text, "next");
});

test("explicit busy rejection queues once and resumes with the same identity without a mounted view", async (t) => {
  const calls = [];
  let snapshot = busy;
  const session = new SideController(source, {
    ...api,
    read: async () => snapshot,
    send: async (_, key) => {
      calls.push(key);
      if (calls.length === 1) throw new SideBusy("busy");
      return confirmed(key);
    },
  });
  t.after(() => session.dispose());
  session.submit(draft, {});
  const key = session.pending.clientId;
  await settle();
  assert.equal(session.pending.phase, "queued");
  assert.equal(session.submit(draft, {}), false);
  snapshot = empty;
  await session.read();
  assert.deepEqual(calls, [key, key]);
  assert.equal(session.pending, undefined);
});

test("queued cancellation invalidates an unfinished read and never sends", async (t) => {
  const stale = Promise.withResolvers();
  let sends = 0;
  const session = new SideController(source, {
    ...api,
    read: () => stale.promise,
    send: async () => sends++,
  });
  t.after(() => session.dispose());
  session.patch({ snapshot: busy });
  session.submit(draft, {});
  session.cancel();
  stale.resolve(empty);
  await settle();
  assert.equal(sends, 0);
  assert.equal(session.pending, undefined);
});

test("unknown side POST is reconciled by key only, never by replay", async () => {
  let sends = 0,
    snapshot = empty;
  const session = new SideController(source, {
    ...api,
    read: async () => snapshot,
    send: async () => {
      sends++;
      throw new TypeError("offline");
    },
  });
  session.submit(draft, {});
  const key = session.pending.clientId;
  await settle();
  assert.equal(session.pending.phase, "uncertain");
  assert.equal(session.submit(draft, {}), false);
  snapshot = confirmed(key);
  await session.read();
  assert.equal(session.pending, undefined);
  assert.equal(sends, 1);
});

test("failure preserves later edits; disposal cancels pending preparation", async () => {
  const session = new SideController(source, {
    ...api,
    encode: async () => {
      throw Error("bad file");
    },
  });
  session.submit(draft, {});
  session.patch({ draft: { text: "next" } });
  await settle();
  assert.equal(session.getSnapshot().draft.text, "next");
  assert.equal(session.getSnapshot().recovery.text, draft.text);
  let sends = 0;
  const gone = new SideController(source, {
    ...api,
    send: async () => sends++,
  });
  gone.submit(draft, {});
  gone.dispose();
  await settle();
  assert.equal(sends, 0);
});

test("saved pages and lagging head preserve identity, status, and later drafts", async (t) => {
  const oldest = Promise.withResolvers();
  let head = { ...confirmed("recent"), cursor: "older" };
  const sessions = new SideSessions({
    ...api,
    read: async (_, cursor) => (cursor ? oldest.promise : head),
  });
  t.after(() => sessions.dispose());
  const bound = { ...source, savedId: "child" };
  const session = sessions.get(bound);
  await session.read();
  const paging = session.previous();
  session.submit(draft, {});
  const key = session.pending.clientId;
  session.patch({ draft: { text: "later" } });
  const other = sessions.get({ ...source, savedId: "different" });
  assert.equal(other.getSnapshot().draft.text, "");
  assert.equal(other.pending, undefined);
  await settle();
  assert.equal(session.pending.phase, "accepted");
  oldest.resolve({ ...confirmed("old"), busy: true, canStop: true });
  await paging;
  assert.equal(session.getSnapshot().snapshot.busy, false);
  assert.equal(session.getSnapshot().snapshot.canStop, false);
  assert.equal(session.pending.clientId, key);
  head = {
    ...empty,
    turns: [...confirmed("recent").turns, ...confirmed(key).turns],
  };
  await session.read();
  assert.equal(session.pending, undefined);
  assert.deepEqual(
    session.getSnapshot().snapshot.turns.map((t) => t.key),
    ["old", "recent", key],
  );
  assert.equal(sessions.get(bound).getSnapshot().draft.text, "later");
});

test("saved discard invalidates late pages; repeated cursor never duplicates rows", async () => {
  const late = Promise.withResolvers();
  let page = { ...confirmed("old"), cursor: "again" };
  const session = new SideController(
    { ...source, savedId: "child" },
    {
      ...api,
      read: async (_, cursor) =>
        cursor ? page : { ...confirmed("current"), cursor: "again" },
      control: async () => empty,
    },
  );
  await session.read();
  await session.previous();
  assert.equal(session.getSnapshot().error?.code, "thread.sideCursorRepeated");
  assert.equal(session.getSnapshot().snapshot.turns.length, 1);
  page = late.promise;
  const loading = session.previous();
  assert(await session.control("discard"));
  late.resolve(confirmed("stale"));
  await loading;
  assert.deepEqual(session.getSnapshot().snapshot, empty);
});

test("saved external run cannot be stopped by the panel; failed send restores draft for explicit retry", async () => {
  let writes = 0;
  const session = new SideController(
    { ...source, savedId: "child" },
    {
      ...api,
      read: async () => ({ ...busy, canStop: false }),
      send: async (_, key) => {
        if (++writes === 1) throw Error("refused");
        return confirmed(key);
      },
    },
  );
  session.submit(draft, {});
  await settle();
  assert.equal(session.getSnapshot().draft.text, draft.text);
  assert.equal(session.pending, undefined);
  assert.equal(writes, 1);
  session.submit(session.getSnapshot().draft, {});
  await settle();
  assert.equal(writes, 2);
  assert.equal(session.getSnapshot().snapshot.canStop, false);
  assert.equal(await session.control("stop"), false);
  assert.equal(session.getSnapshot().draft.text, "");
});

test("disconnect cancels deferred side work while preserving both draft generations", async () => {
  let writes = 0;
  const oldRead = Promise.withResolvers();
  const sessions = new SideSessions({
    ...api,
    read: () => oldRead.promise,
    send: async () => writes++,
  });
  const session = sessions.get(source);
  session.patch({ snapshot: busy });
  session.submit(draft, {});
  session.patch({ draft: { text: "newer" } });
  sessions.disconnect();
  oldRead.resolve(empty);
  await settle();
  assert.equal(session.pending, undefined);
  assert.equal(session.getSnapshot().draft.text, "newer");
  assert.equal(session.getSnapshot().recovery.text, draft.text);
  assert.equal(writes, 0);
  sessions.dispose();
  assert.equal(session.getSnapshot().draft.text, "");
});

test("an already issued side POST survives loss as uncertain, never a fresh send", async () => {
  const post = Promise.withResolvers();
  let writes = 0,
    head = empty;
  const session = new SideController(source, {
    ...api,
    read: async () => head,
    send: async () => {
      writes++;
      return post.promise;
    },
  });
  session.submit(draft, {});
  await settle();
  const key = session.pending.clientId;
  session.disconnect();
  post.resolve(confirmed(key));
  await settle();
  await session.read();
  assert.equal(session.pending.phase, "uncertain");
  assert.equal(session.submit(draft, {}), false);
  head = confirmed(key);
  await session.read();
  assert.equal(session.pending, undefined);
  assert.equal(writes, 1);
});

test("idle side cache releases snapshots without evicting unfinished drafts", async () => {
  const sessions = new SideSessions(api);
  const preserved = sessions.get(source);
  preserved.patch({ draft });
  const idle = sessions.get({ ...source, parentId: "idle" });
  idle.patch({ snapshot: confirmed("old") });
  for (let i = 0; i < 22; i++)
    sessions.get({ ...source, parentId: "other-" + i });
  assert.equal(sessions.get(source), preserved);
  assert.equal(preserved.getSnapshot().draft.text, draft.text);
  assert.equal(idle.getSnapshot().snapshot.turns.length, 0);
});
