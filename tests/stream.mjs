import assert from "node:assert/strict";

export async function watch(url, last, tab = "a") {
  const res = await fetch(url + "/api/v1/events", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-session": tab },
    body: JSON.stringify({ last }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(res.status, 200);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  async function read() {
    while (true) {
      while (!buf.includes("\n\n")) {
        const { value, done } = await reader.read();
        if (done) return null;
        buf += value;
      }
      const n = buf.indexOf("\n\n");
      const frame = buf.slice(0, n);
      buf = buf.slice(n + 2);
      if (frame.startsWith("data: ")) return JSON.parse(frame.slice(6));
    }
  }
  return { read, cancel: () => reader.cancel() };
}
