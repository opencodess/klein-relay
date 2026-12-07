const http = require("http");
const https = require("https");

const UPSTREAM = process.env.UPSTREAM || "https://klein-license.tytvvv6.workers.dev";
const PORT = process.env.PORT || 8080;

function proxy(req, res) {
  const target = new URL(UPSTREAM + req.url);
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const opts = {
      method: req.method,
      hostname: target.hostname,
      port: 443,
      path: target.pathname + target.search,
      headers: {
        "content-type": req.headers["content-type"] || "application/json",
        "user-agent": "KLEIN-Relay/1.0",
      },
    };
    if (req.headers["x-admin-token"]) opts.headers["x-admin-token"] = req.headers["x-admin-token"];
    if (body.length) opts.headers["content-length"] = body.length;

    const up = https.request(opts, (ur) => {
      res.writeHead(ur.statusCode || 502, {
        "content-type": ur.headers["content-type"] || "application/json",
        "access-control-allow-origin": "*",
      });
      ur.pipe(res);
    });
    up.on("error", (e) => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "relay_upstream", detail: String(e.message || e) }));
    });
    up.end(body);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,x-admin-token",
    });
    return res.end();
  }
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, relay: true, upstream: UPSTREAM }));
  }
  proxy(req, res);
});

server.listen(PORT, () => console.log("KLEIN relay on " + PORT + " -> " + UPSTREAM));
