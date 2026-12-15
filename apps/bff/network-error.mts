const transport = [
  "httpConnectionFailed",
  "responseStreamConnectionFailed",
  "responseStreamDisconnected",
  "responseTooManyFailedAttempts",
] as const;

const messages = {
  proxyAuth: "代理要求认证（HTTP 407）",
  proxyRefused: "代理连接被拒绝，请检查地址和端口",
  proxy: "连接代理失败，请检查代理设置",
  timeout: "模型连接超时",
  disconnected: "模型响应连接中断",
  unauthorized: "模型服务拒绝了登录凭据，请检查账号配置",
  rateLimit: "模型服务达到请求或用量限制",
  overloaded: "模型服务繁忙",
  model: "当前模型不可用",
  context: "对话超过模型上下文限制",
  sandbox: "任务受到沙箱限制",
  failed: "执行失败，Codex 未返回可显示的错误详情",
} as const;

export type NetworkIssue = {
  code: keyof typeof messages;
  message: string;
  proxy: boolean;
};
function issue(code: keyof typeof messages): NetworkIssue {
  return { code, message: messages[code], proxy: code.startsWith("proxy") };
}

// Only inspect authoritative error envelopes. Never forward raw upstream
// strings: they can contain endpoints, request bodies or credentials.
export function networkIssue(error: any): NetworkIssue | undefined {
  if (!error || typeof error !== "object") return;
  const info = error.codexErrorInfo;
  const kind = transport.find(
    (key) => info && typeof info === "object" && Object.hasOwn(info, key),
  );
  const status = kind ? info[kind]?.httpStatusCode : undefined;
  const text = [error.message, error.additionalDetails]
    .filter((m) => typeof m === "string")
    .map((m) => m.slice(0, 4096))
    .join("\n");
  if (
    status === 407 ||
    /proxy authentication required|proxy authentication failed|proxy (?:returned|responded with) (?:http )?407\b/i.test(
      text,
    )
  )
    return issue("proxyAuth");
  if (
    /proxy (?:connection refused|connect refused)|(?:failed to connect to (?:the )?proxy|proxy connect error)[^\n]*connection refused/i.test(
      text,
    )
  )
    return issue("proxyRefused");
  if (
    /failed to connect to (?:the )?proxy|proxy connect(?:ion)? (?:error|failed)|error tunneling (?:through|to) (?:the )?proxy/i.test(
      text,
    )
  )
    return issue("proxy");
  if (info === "unauthorized" || status === 401 || status === 403)
    return issue("unauthorized");
  if (
    status === 429 ||
    ["rateLimitExceeded", "usageLimitExceeded"].includes(info)
  )
    return issue("rateLimit");
  if (info === "serverOverloaded" || status === 503) return issue("overloaded");
  if (info === "modelNotFound") return issue("model");
  if (info === "contextWindowExceeded") return issue("context");
  if (info === "sandboxError") return issue("sandbox");
  if (/timed out|\btimeout\b/i.test(text)) return issue("timeout");
  if (
    kind ||
    /stream disconnected|connection reset|connection refused|error sending request/i.test(
      text,
    )
  )
    return issue("disconnected");
}
export function publicTurnError(error: unknown) {
  return error ? (networkIssue(error) ?? issue("failed")) : undefined;
}
