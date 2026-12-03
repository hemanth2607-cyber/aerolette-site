/* ============================================================
   egress-proxy.mjs — Aerolette tooling helper
   The sandbox VM reaches the public internet only through an
   authenticated egress proxy (HTTPS_PROXY in the environment).
   curl sends Proxy-Authorization pre-emptively, so it works;
   Chromium only answers a 407 challenge, and this proxy drops
   the connection instead of challenging, so Chromium can never
   authenticate and every CDN/font request fails with
   ERR_TUNNEL_CONNECTION_FAILED. Work around it with a tiny
   local forward proxy on 127.0.0.1: Chromium talks to it with
   no auth, and it re-issues each request to the egress proxy
   with the Authorization header attached. No TLS is terminated
   here — CONNECT tunnels are piped byte-for-byte, so the
   browser still sees the origin's (proxy-MITM'd) certificate.
   The credentials are read from the environment and never
   logged. If no proxy is configured, startLocalProxy resolves
   to null and callers launch Chromium directly.
   ============================================================ */

import http from "node:http";
import net from "node:net";

export function egressProxy() {
  const raw = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const auth = u.username
      ? "Basic " + Buffer.from(
          decodeURIComponent(u.username) + ":" + decodeURIComponent(u.password || "")
        ).toString("base64")
      : null;
    return { host: u.hostname, port: Number(u.port) || 3128, auth };
  } catch {
    return null;
  }
}

/* Start the local forward proxy. Returns { server, port, proxyForChromium }
   or null when no egress proxy is configured. */
export async function startLocalProxy() {
  const egress = egressProxy();
  if (!egress) return null;

  const server = http.createServer((clientReq, clientRes) => {
    /* Plain-HTTP request via a proxy arrives with an absolute URL. */
    let target;
    try {
      target = new URL(clientReq.url);
    } catch {
      clientRes.writeHead(400);
      clientRes.end("bad url");
      return;
    }
    const headers = { ...clientReq.headers, host: target.host };
    if (egress.auth) headers["proxy-authorization"] = egress.auth;
    delete headers["proxy-connection"];
    const proxyReq = http.request({
      host: egress.host,
      port: egress.port,
      method: clientReq.method,
      path: clientReq.url, // absolute URL: the egress proxy routes it
      headers,
    }, (proxyRes) => {
      clientRes.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(clientRes);
    });
    proxyReq.on("error", (err) => {
      if (!clientRes.headersSent) clientRes.writeHead(502);
      clientRes.end("proxy error: " + err.message);
    });
    clientReq.pipe(proxyReq);
  });

  /* HTTPS: CONNECT target:443 — open a tunnel to the egress proxy,
     authenticate the CONNECT, then pipe bytes both ways. */
  server.on("connect", (req, socket, head) => {
    const upstream = net.connect(egress.port, egress.host, () => {
      const lines = [
        `CONNECT ${req.url} HTTP/1.1`,
        `Host: ${req.url}`,
        "Proxy-Connection: keep-alive",
      ];
      if (egress.auth) lines.push(`Proxy-Authorization: ${egress.auth}`);
      lines.push("", "");
      upstream.write(lines.join("\r\n"));
    });
    let established = false;
    let buf = Buffer.alloc(0);
    upstream.on("data", (chunk) => {
      if (established) return;
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) return;
      const status = buf.subarray(0, end).toString();
      if (!/^HTTP\/\d\.\d 200/.test(status)) {
        socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        upstream.destroy();
        return;
      }
      established = true;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      /* Bytes after the 200 headers in this chunk are the origin's
         first TLS bytes — they go to the client, not back upstream. */
      const rest = buf.subarray(end + 4);
      if (rest.length) socket.write(rest);
      if (head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", () => { if (!socket.destroyed) socket.destroy(); });
    socket.on("error", () => upstream.destroy());
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    server,
    port,
    /* What Chromium gets: a plain local proxy, no auth, localhost
       bypassed so the site's own static server is reached directly. */
    proxy: { server: `http://127.0.0.1:${port}`, bypass: "localhost,127.0.0.1,::1" },
    args: ["--ignore-certificate-errors"], // egress proxy MITMs TLS with its own CA
  };
}
