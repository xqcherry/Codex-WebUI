import http from "node:http";

const port = Number(process.env.PORT || 43101);
const request = http.get(
  {
    host: "127.0.0.1",
    port,
    path: "/",
    headers: { host: `127.0.0.1:${port}` },
  },
  (response) => {
    response.resume();
    response.on("end", () => process.exit(response.statusCode === 200 ? 0 : 1));
  },
);
request.setTimeout(4000, () => request.destroy(new Error("timeout")));
request.on("error", () => process.exit(1));
