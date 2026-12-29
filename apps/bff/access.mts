import { createIssue } from "../../packages/protocol/src/issues.mts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { linkExpiry, redeem, forget } from "./link.mts";
import cookie from "@fastify/cookie";
import { consume, secret, hash, home } from "./runtime.mts";
import { z } from "zod";
type Session = {
  factors: Set<string>;
  pages: Set<string>;
  persistent?: boolean;
  idle: number;
  end: number;
  close: Set<() => void>;
};
export function access(app: FastifyInstance, origin: string) {
  app.register(cookie);
  const sessions = new Map<string, Session>(),
    name = "cw_" + hash(origin + "|" + home).slice(0, 20);
  // Loopback cookies cross ports. Bind each to a separate origin-scoped browser value.
  const clientKey = (r: FastifyRequest, id: string) =>
    hash(JSON.stringify([origin, id, r.headers["x-device"]]));
  const key = (r: FastifyRequest) => clientKey(r, r.cookies[name] || "");
  const active = (s: Session) =>
    s.end > Date.now() && (s.persistent || s.idle > Date.now());
  function revoke(k: string) {
    const s = sessions.get(k);
    sessions.delete(k);
    s?.close.forEach((fn) => fn());
  }
  setInterval(() => {
    for (const [k, s] of sessions)
      if (!active(s) || (s.persistent && !linkExpiry(k))) revoke(k);
  }, 5000).unref();
  let failures = 0;
  setInterval(() => (failures = 0), 10000).unref();
  app.addHook("onRequest", async (r, res) => {
    res.headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'none'",
    });
    const h = r.headers;
    if (
      "http://" + h.host !== origin ||
      Object.keys(h).some((k) => /^(forwarded|x-forwarded|x-real-ip)/.test(k))
    )
      return res.code(403).send({ issue: createIssue("auth.origin") });
    if (!r.routeOptions.url?.startsWith("/api/")) return;
    if (
      h.origin !== origin ||
      h["sec-fetch-site"] !== "same-origin" ||
      h["x-webui"] !== "1" ||
      h["content-type"] !== "application/json"
    )
      return res.code(403).send({ issue: createIssue("auth.origin") });
    if (r.routeOptions.url === "/api/v1/session") return;
    const s = sessions.get(key(r));
    if (!s || !active(s) || !s.pages.has(hash(String(h["x-page"]))))
      return res.code(401).send({ issue: createIssue("auth.access") });
    if (
      ["/api/v1/activity", "/api/v1/action", "/api/v1/answer"].includes(
        r.routeOptions.url,
      )
    )
      s.idle = Date.now() + 1800000;
  });
  app.post("/api/v1/session", async (r, res) => {
    const { code, factor, restore } = z
      .strictObject({
        code: z.string().optional(),
        factor: z.string().optional(),
        restore: z.literal(true).optional(),
      })
      .parse(r.body);
    let s = sessions.get(key(r)),
      recovery = factor;
    const known = linkExpiry(key(r));
    if (code && failures >= 12)
      return res
        .header("Retry-After", "10")
        .code(429)
        .send({ issue: createIssue("auth.limit") });
    const id = known ? r.cookies[name]! : secret();
    const end = code ? redeem(code, clientKey(r, id)) : restore ? known : 0;
    if (end) {
      recovery = secret();
      if (!s?.persistent || !active(s)) {
        s = {
          persistent: true,
          factors: new Set(),
          pages: new Set(),
          end,
          idle: end,
          close: new Set(),
        };
        sessions.set(clientKey(r, id), s);
      }
      if (s.factors.size >= 64)
        s.factors.delete(s.factors.values().next().value!);
      s.factors.add(hash(recovery));
      res.setCookie(name, id, {
        httpOnly: true,
        sameSite: "strict",
        path: "/api/v1",
        expires: new Date(end),
      });
    } else if (code) {
      if (!consume(code)) {
        failures++;
        return res.code(401).send({ issue: createIssue("auth.access") });
      }
      recovery = secret();
      if (s && active(s)) {
        if (s.factors.size >= 64)
          s.factors.delete(s.factors.values().next().value!);
        s.factors.add(hash(recovery));
      } else {
        const id = secret();
        s = {
          factors: new Set([hash(recovery)]),
          pages: new Set(),
          idle: Date.now() + 1800000,
          end: Date.now() + 43200000,
          close: new Set(),
        };
        sessions.set(clientKey(r, id), s);
        res.setCookie(name, id, {
          httpOnly: true,
          sameSite: "strict",
          path: "/api/v1",
        });
      }
    }
    if (!s || !active(s) || !recovery || !s.factors.has(hash(recovery)))
      return res.code(401).send({ issue: createIssue("auth.access") });
    const page = secret();
    if (s.pages.size >= 64) s.pages.delete(s.pages.values().next().value!);
    s.pages.add(hash(page));
    return { page, factor: recovery };
  });
  app.post("/api/v1/activity", async () => ({}));
  app.post("/api/v1/logout", async (r, res) => {
    forget(key(r));
    res.clearCookie(name, { path: "/api/v1" });
    revoke(key(r));
    return {};
  });
  return Object.assign((r: FastifyRequest) => sessions.get(key(r))!, {
    invalidateLinks() {
      for (const [k, s] of sessions) if (s.persistent) revoke(k);
    },
  });
}
