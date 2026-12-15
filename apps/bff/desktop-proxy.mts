import { execFile } from "node:child_process";
import { isIP } from "node:net";
import { promisify } from "node:util";

const exec = promisify(execFile);
const schema = "org.gnome.system.proxy";

// Use only the desktop's explicitly configured manual HTTP proxies. Keep shell
// and service overrides intact; never read desktop proxy credentials or PAC.
export async function nativeEnvironment(
  env: NodeJS.ProcessEnv,
  settings = async (suffix: string, key: string) =>
    (
      await exec("/usr/bin/gsettings", ["get", schema + suffix, key], {
        env,
        timeout: 1000,
        maxBuffer: 8192,
      })
    ).stdout.trim(),
) {
  if (
    Object.keys(env).some(
      (key) => /^(https?|all)_proxy$/i.test(key) && !!env[key],
    )
  )
    return env;

  try {
    if ((await settings("", "mode")) !== "'manual'") return env;
    const [same, auth, ignored] = await Promise.all([
      settings("", "use-same-proxy"),
      settings(".http", "use-authentication"),
      settings("", "ignore-hosts"),
    ]);
    if (auth !== "false") return env;
    async function proxy(kind: ".http" | ".https") {
      const [value, port] = await Promise.all([
        settings(kind, "host"),
        settings(kind, "port"),
      ]);
      const host = value.match(/^'([\w.:-]+)'$/)?.[1];
      if (
        !host ||
        (host.includes(":") && isIP(host) !== 6) ||
        !/^\d{1,5}$/.test(port) ||
        Number(port) < 1 ||
        Number(port) > 65535
      )
        return undefined;
      return `http://${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
    }
    const [http, https] = await Promise.all([
      proxy(".http"),
      same === "true" ? undefined : proxy(".https"),
    ]);
    if (!http && !https) return env;
    // A tunnel to the desktop proxy must not see local provider traffic.
    const hosts = ignored.matchAll(/'([*.\w:/-]+)'/g);
    const bypass = [
      ...new Set([
        "localhost",
        "127.0.0.1",
        "::1",
        ...(
          env.no_proxy ??
          env.NO_PROXY ??
          Array.from(hosts, ([, host]) => host.replace(/^\*\./, ".")).join(",")
        )
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ]),
    ].join(",");
    return {
      ...env,
      ...(http ? { HTTP_PROXY: http } : {}),
      ...(https || (same === "true" && http)
        ? { HTTPS_PROXY: https ?? http }
        : {}),
      NO_PROXY: bypass,
      no_proxy: bypass,
    };
  } catch {
    return env; // Headless Linux and other desktop environments.
  }
}

export type ProxyMode = { mode: "auto" } | { mode: "manual"; address: string };
export const automaticProxy: ProxyMode = { mode: "auto" };

export async function proxyEnvironment(
  env: NodeJS.ProcessEnv,
  config: ProxyMode,
) {
  const bypass = [
    ...new Set([
      "localhost",
      "127.0.0.1",
      "::1",
      ...(env.no_proxy ?? env.NO_PROXY ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ]),
  ].join(",");
  if (config.mode === "manual") {
    const clean = Object.fromEntries(
      Object.entries(env).filter(
        ([key]) => !/^(https?|all|no)_proxy$/i.test(key),
      ),
    );
    return {
      env: {
        ...clean,
        HTTP_PROXY: config.address,
        HTTPS_PROXY: config.address,
        NO_PROXY: bypass,
        no_proxy: bypass,
      },
      source: "manual" as const,
    };
  }
  const inferred = await nativeEnvironment(env);
  const source =
    inferred !== env
      ? "desktop"
      : Object.entries(env).some(
            ([key, value]) => /^(https?|all)_proxy$/i.test(key) && !!value,
          )
        ? "environment"
        : "none";
  return {
    env:
      source === "environment"
        ? { ...env, NO_PROXY: bypass, no_proxy: bypass }
        : inferred,
    source,
  };
}
