const http = require("http");
const https = require("https");

const UPSTREAM = String(process.env.UPSTREAM || "https://klein-license.tytvvv6.workers.dev").trim().replace(/\/+$/, "");
const PORT = process.env.PORT || 8080;
const MAX_BODY = 128 * 1024;
const UPSTREAM_TIMEOUT_MS = 20000;

// Ключ держим в переменной окружения UPSTREAM: смена аккаунта не требует правки кода.
// Админские пути не должны быть доступны со сторонних страниц —
// CORS выдаём только для эндпоинтов, которыми пользуется клиент.
function publicCors(path) {
  return !/^\/admin(\/|$)/.test(path);
}

function send(res, status, payload, extraHeaders) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...(extraHeaders || {}),
  });
  res.end(body);
}

async function geoHeaders(ip) {
  if (!ip || !/^[0-9a-fA-F:.]{3,45}$/.test(ip)) return null;
  try {
    const r = await fetch("https://freeipapi.com/api/json/" + encodeURIComponent(ip), { signal: AbortSignal.timeout(2000) });
    const j = await r.json();
    if (j && j.countryName) {
      return {
        "x-geo-country": encodeURIComponent(String(j.countryName || "")),
        "x-geo-city": encodeURIComponent(String(j.cityName || "")),
        "x-geo-region": encodeURIComponent(String(j.regionName || "")),
        "x-geo-tz": encodeURIComponent(String(j.timeZone || "")),
      };
    }
  } catch {}
  return null;
}

async function proxy(req, res, path) {
  const chunks = [];
  let size = 0;
  let aborted = false;

  req.on("data", (c) => {
    if (aborted) return;
    size += c.length;
    if (size > MAX_BODY) {
      aborted = true;
      send(res, 413, { ok: false, error: "payload_too_large" });
      req.destroy();
      return;
    }
    chunks.push(c);
  });

  req.on("aborted", () => {
    aborted = true;
  });

  req.on("error", () => {
    if (!res.headersSent) send(res, 400, { ok: false, error: "bad_request" });
  });

  req.on("end", async () => {
    if (aborted) return;
    const body = Buffer.concat(chunks);

    let target;
    try {
      target = new URL(UPSTREAM + req.url);
    } catch (e) {
      return send(res, 502, { ok: false, error: "relay_upstream_url" });
    }

    const opts = {
      method: req.method,
      hostname: target.hostname,
      port: 443,
      path: target.pathname + target.search,
      headers: {
        "content-type": req.headers["content-type"] || "application/json",
        "user-agent": "KLEIN-Relay/1.1",
      },
    };
    if (req.headers["x-admin-token"]) opts.headers["x-admin-token"] = req.headers["x-admin-token"];
    if (req.headers["x-forwarded-for"]) opts.headers["x-forwarded-for"] = req.headers["x-forwarded-for"];
    const clientIp = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "";
    const geo = await geoHeaders(clientIp);
    if (geo) Object.assign(opts.headers, geo);
    if (req.socket && req.socket.remoteAddress) opts.headers["x-real-ip"] = req.socket.remoteAddress;
    if (body.length) opts.headers["content-length"] = body.length;

    let finished = false;
    const up = https.request(opts, (ur) => {
      finished = true;
      const headers = {
        "content-type": ur.headers["content-type"] || "application/json",
      };
      if (publicCors(path)) headers["access-control-allow-origin"] = "*";
      res.writeHead(ur.statusCode || 502, headers);
      ur.pipe(res);
      ur.on("error", () => {
        if (!res.writableEnded) res.end();
      });
    });

    up.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
      up.destroy(new Error("upstream timeout"));
    });

    up.on("error", (e) => {
      if (res.headersSent || finished) {
        if (!res.writableEnded) res.end();
        return;
      }
      send(res, 502, { ok: false, error: "relay_upstream", detail: String(e.message || e) });
    });

    up.end(body);
  });
}

const server = http.createServer((req, res) => {
  const path = (req.url || "/").split("?")[0];

  if (req.method === "OPTIONS") {
    const cors = publicCors(path);
    res.writeHead(cors ? 204 : 403, {
      ...(cors
        ? {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET,POST,OPTIONS",
            "access-control-allow-headers": "content-type,x-admin-token",
          }
        : {}),
    });
    return res.end();
  }

  if (path === "/" || path === "/health") {
    return send(res, 200, { ok: true, relay: true, geo: 1 });
  }

  proxy(req, res, path);
});

server.on("clientError", (err, socket) => {
  try {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  } catch {}
});

server.listen(PORT, () => console.log("KLEIN relay on " + PORT + " -> " + UPSTREAM));
