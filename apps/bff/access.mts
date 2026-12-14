import type { FastifyInstance, FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import { consume, secret, hash } from "./runtime.mts";
import { z } from "zod";
type Session = {
  factors: Set<string>;
  pages: Set<string>;
  idle: number;
  end: number;
  close: Set<() => void>;
};
export function access(app: FastifyInstance, origin: string) {
  app.register(cookie);
  const sessions = new Map<string, Session>(),
    name = "cw_" + secret().slice(0, 12);
  const key = (r: FastifyRequest) => hash(r.cookies[name] || "");
  const active = (s: Session) => s.end > Date.now() && s.idle > Date.now();
  function revoke(k: string) {
    const s = sessions.get(k);
    sessions.delete(k);
    s?.close.forEach((fn) => fn());
  }
  setInterval(() => {
    for (const [k, s] of sessions) if (!active(s)) revoke(k);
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
      return res.code(403).send({});
    if (!r.routeOptions.url?.startsWith("/api/")) return;
    if (
      h.origin !== origin ||
      h["sec-fetch-site"] !== "same-origin" ||
      h["x-webui"] !== "1" ||
      h["content-type"] !== "application/json"
    )
      return res.code(403).send({});
    if (r.routeOptions.url === "/api/v1/session") return;
    const s = sessions.get(key(r));
    if (!s || !active(s) || !s.pages.has(hash(String(h["x-page"]))))
      return res.code(401).send({});
    if (
      ["/api/v1/activity", "/api/v1/action", "/api/v1/answer"].includes(
        r.routeOptions.url,
      )
    )
      s.idle = Date.now() + 1800000;
  });
  app.post("/api/v1/session", async (r, res) => {
    const { code, factor } = z
      .strictObject({
        code: z.string().optional(),
        factor: z.string().optional(),
      })
      .parse(r.body);
    let s = sessions.get(key(r)),
      recovery = factor;
    if (code) {
      if (failures >= 12) return res.code(429).send({});
      if (!consume(code)) {
        failures++;
        return res.code(401).send({});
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
        sessions.set(hash(id), s);
        res.setCookie(name, id, {
          httpOnly: true,
          sameSite: "strict",
          path: "/api/v1",
        });
      }
    }
    if (!s || !active(s) || !recovery || !s.factors.has(hash(recovery)))
      return res.code(401).send({});
    const page = secret();
    if (s.pages.size >= 64) s.pages.delete(s.pages.values().next().value!);
    s.pages.add(hash(page));
    return { page, factor: recovery };
  });
  app.post("/api/v1/activity", async () => ({}));
  app.post("/api/v1/logout", async (r) => {
    revoke(key(r));
    return {};
  });
  return (r: FastifyRequest) => sessions.get(key(r))!;
}
