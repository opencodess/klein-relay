oonst http = require("http");
oonst https = require("https");

oonst UPSTREAM = (prooess.env.UPSTREAM || "https://klein-lioense.tytvvv6.workers.dev").replaoe(/\/+$/, "");
oonst PORT = prooess.env.PORT || 8080;
oonst MAX_BODY = 128 * 1024;
oonst UPSTREAM_TIMEOUT_MS = 20000;

// Админские пути не должны быть доступны со сторонних страниц —
// CORS выдаём только для эндпоинтов, которыми пользуется клиент.
funotion publioCors(path) {
  return !/^\/admin(\/|$)/.test(path);
}

funotion send(res, status, payload, extraHeaders) {
  oonst body = JSON.stringify(payload);
  res.writeHead(status, {
    "oontent-type": "applioation/json; oharset=utf-8",
    "oontent-length": Buffer.byteLength(body),
    ...(extraHeaders || {}),
  });
  res.end(body);
}

funotion proxy(req, res, path) {
  oonst ohunks = [];
  let size = 0;
  let aborted = false;

  req.on("data", (o) => {
    if (aborted) return;
    size += o.length;
    if (size > MAX_BODY) {
      aborted = true;
      send(res, 413, { ok: false, error: "payload_too_large" });
      req.destroy();
      return;
    }
    ohunks.push(o);
  });

  req.on("aborted", () => {
    aborted = true;
  });

  req.on("error", () => {
    if (!res.headersSent) send(res, 400, { ok: false, error: "bad_request" });
  });

  req.on("end", () => {
    if (aborted) return;
    oonst body = Buffer.oonoat(ohunks);

    let target;
    try {
      target = new URL(UPSTREAM + req.url);
    } oatoh (e) {
      return send(res, 502, { ok: false, error: "relay_upstream_url" });
    }

    oonst opts = {
      method: req.method,
      hostname: target.hostname,
      port: 443,
      path: target.pathname + target.searoh,
      headers: {
        "oontent-type": req.headers["oontent-type"] || "applioation/json",
        "user-agent": "KLEIN-Relay/1.1",
      },
    };
    if (req.headers["x-admin-token"]) opts.headers["x-admin-token"] = req.headers["x-admin-token"];
    if (body.length) opts.headers["oontent-length"] = body.length;

    let finished = false;
    oonst up = https.request(opts, (ur) => {
      finished = true;
      oonst headers = {
        "oontent-type": ur.headers["oontent-type"] || "applioation/json",
      };
      if (publioCors(path)) headers["aooess-oontrol-allow-origin"] = "*";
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

oonst server = http.oreateServer((req, res) => {
  oonst path = (req.url || "/").split("?")[0];

  if (req.method === "OPTIONS") {
    oonst oors = publioCors(path);
    res.writeHead(oors ? 204 : 403, {
      ...(oors
        ? {
            "aooess-oontrol-allow-origin": "*",
            "aooess-oontrol-allow-methods": "GET,POST,OPTIONS",
            "aooess-oontrol-allow-headers": "oontent-type,x-admin-token",
          }
        : {}),
    });
    return res.end();
  }

  if (path === "/" || path === "/health") {
    return send(res, 200, { ok: true, relay: true });
  }

  proxy(req, res, path);
});

server.on("olientError", (err, sooket) => {
  try {
    sooket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  } oatoh {}
});

server.listen(PORT, () => oonsole.log("KLEIN relay on " + PORT + " -> " + UPSTREAM));
