import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { Transform } from "node:stream";
import { pathToFileURL } from "node:url";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { EnvValidators } from "./utils/env-parser.js";

const metadata = "/.well-known/oauth-protected-resource";
const loopback = "127.0.0.1";

function httpsUrl(value = "") {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
      /[?#\s\\]/.test(value) || (url.href !== value && url.origin !== value)) {
    throw new Error("Invalid HTTPS URL");
  }
  return url;
}

export function gatewayConfig(env: NodeJS.ProcessEnv) {
  const port = env.GATEWAY_PORT ?? "8080";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535 || port === "3000") {
    throw new Error("Invalid gateway port");
  }
  if (!env.PUBLIC_MCP_URL) return { port: Number(port), auth: undefined };

  const resource = httpsUrl(env.PUBLIC_MCP_URL);
  const issuer = httpsUrl(env.WORKOS_ISSUER);
  const jwks = httpsUrl(env.WORKOS_JWKS_URL);
  const scope = env.OAUTH_REQUIRED_SCOPE;
  const secret = env.HTTP_AUTH_TOKEN;
  const users = new Set(env.ALLOWED_USER_IDS?.split(",").map(id => id.trim()).filter(Boolean));
  if (resource.pathname !== "/mcp" || issuer.origin !== env.WORKOS_ISSUER ||
      !scope || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope) ||
      !secret || !/^[A-Za-z0-9._~+/-]{32,512}={0,2}$/.test(secret) ||
      users.size > 10000 || [...users].some(id => !/^user_[\w-]+$/.test(id))) {
    throw new Error("Invalid gateway configuration");
  }
  return {
    port: Number(port),
    auth: { resource, issuer: issuer.origin, jwks, scope, secret, users,
      maxBytes: EnvValidators.httpMaxBodyBytes(env.HTTP_MAX_BODY_BYTES) },
  };
}

type Auth = NonNullable<ReturnType<typeof gatewayConfig>["auth"]>;

function reply(res: ServerResponse, status: number, headers = {}) {
  res.writeHead(status, headers);
  res.end();
}

function proxy(req: IncomingMessage, res: ServerResponse, auth: Auth, owner: string, port: number) {
  // Construct both header sets from scratch. Never relay cookies, forwarding
  // headers, caller credentials or a caller-supplied session owner.
  const headers: Record<string, string> = {
    authorization: 'Bearer ' + auth.secret,
    "x-mcp-owner": owner,
  };
  for (const name of ["accept", "content-type", "mcp-session-id", "mcp-protocol-version",
    "last-event-id", "mcp-method", "mcp-name"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  const upstream = request({ host: loopback, port, path: "/mcp", method: req.method, headers }, response => {
    response.on("error", () => res.destroy());
    for (const name of ["content-type", "mcp-session-id", "mcp-protocol-version", "retry-after", "allow"]) {
      const value = response.headers[name];
      if (value !== undefined) res.setHeader(name, value);
    }
    res.setHeader("X-Accel-Buffering", "no");
    res.writeHead(response.statusCode ?? 502);
    res.flushHeaders();
    response.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) reply(res, 502);
    else if (!res.writableEnded) res.destroy();
  });
  res.once("close", () => upstream.destroy());
  if (req.method !== "POST") {
    upstream.end();
    return;
  }

  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _, callback) {
      bytes += chunk.length;
      if (bytes > auth.maxBytes) callback(new Error("Request too large"));
      else callback(null, chunk);
    },
  });
  limit.once("error", () => {
    reply(res, 413, { Connection: "close" });
    upstream.destroy();
  });
  req.pipe(limit).pipe(upstream);
}

export function createGateway(auth?: Auth, privatePort = 3000,
  keys: JWTVerifyGetKey | undefined = auth && createRemoteJWKSet(auth.jwks)) {
  // Only allowlisted subjects can allocate a bucket, regardless of client count.
  const buckets = new Map<string, { reset: number; count: number }>();
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.origin !== undefined && req.headers.origin !== auth?.resource.origin) {
      return reply(res, 403);
    }
    if (req.method === "GET" && req.url === "/healthz") return reply(res, 200);
    if (!auth || !keys) return reply(res, 404);
    if (req.method === "GET" && (req.url === metadata || req.url === metadata + "/mcp")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        resource: auth.resource.href, authorization_servers: [auth.issuer],
        scopes_supported: [auth.scope], bearer_methods_supported: ["header"],
      }));
      return;
    }
    if (req.url !== "/mcp") return reply(res, 404);
    if (!["POST", "GET", "DELETE"].includes(req.method ?? "")) {
      return reply(res, 405, { Allow: "POST, GET, DELETE" });
    }
    if (Number(req.headers["content-length"]) > auth.maxBytes) return reply(res, 413);
    if (req.method !== "POST" && (req.headers["transfer-encoding"] || Number(req.headers["content-length"]))) {
      return reply(res, 400);
    }
    const challenge = (status: number, error?: string) => reply(res, status, {
      "WWW-Authenticate": 'Bearer resource_metadata="' + auth.resource.origin + metadata +
        '/mcp", scope="' + auth.scope + '"' + (error ? ', error="' + error + '"' : ""),
    });
    const authorization = req.headersDistinct.authorization;
    if (!authorization) return challenge(401);
    const token = authorization.length === 1 && /^Bearer +([^\s]+)$/i.exec(authorization[0])?.[1];
    if (!token) return challenge(401, "invalid_token");
    const verified = await jwtVerify(token, keys, {
      algorithms: ["RS256"], issuer: auth.issuer, audience: auth.resource.href,
      requiredClaims: ["exp", "sub", "client_id"],
    }).catch(() => null);
    if (!verified) return challenge(401, "invalid_token");
    const { sub, client_id: client, scope, exp, sub_profile } = verified.payload;
    if (typeof sub !== "string" || typeof client !== "string" || !client.trim() ||
        !exp || !Number.isFinite(exp) || sub_profile === "ai_agent") return challenge(401, "invalid_token");
    if (!auth.users.has(sub)) return reply(res, 403);
    if (typeof scope !== "string" || !scope.split(" ").includes(auth.scope)) {
      return challenge(403, "insufficient_scope");
    }
    const now = Date.now();
    let bucket = buckets.get(sub);
    if (!bucket || now >= bucket.reset) {
      bucket = { reset: now + 60000, count: 0 };
      buckets.set(sub, bucket);
    }
    if (bucket.count >= 120) return reply(res, 429, { "Retry-After": Math.ceil((bucket.reset - now) / 1000) });
    bucket.count++;
    if (res.destroyed) return;
    const expiry = setTimeout(() => res.destroy(), Math.min(exp * 1000 - now, 2147483647));
    res.once("close", () => clearTimeout(expiry));
    const owner = createHash("sha256").update(JSON.stringify([sub, client])).digest("hex");
    proxy(req, res, auth, owner, privatePort);
  }

  const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, (req, res) => {
    void handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else reply(res, 500);
    });
  });
  server.maxConnections = 512;
  return server;
}

function main() {
  const { port, auth } = gatewayConfig(process.env);
  const server = createGateway(auth);
  const child = auth && fork(new URL("./http.js", import.meta.url), ["--gateway-private"]);
  let stopping = false;
  function shutdown(code: number) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    const stopChild = () => child?.kill("SIGTERM");
    server.close(stopChild);
    setTimeout(() => {
      server.closeAllConnections();
      stopChild();
    }, 5000).unref();
    setTimeout(() => child?.kill("SIGKILL"), 10000).unref();
  }
  process.once("SIGTERM", () => shutdown(0));
  process.once("SIGINT", () => shutdown(0));
  server.on("error", () => shutdown(1));
  const listen = () => {
    if (!stopping) server.listen(port, "0.0.0.0");
  };
  if (!child) return listen();
  child.once("error", () => shutdown(1));
  child.once("exit", () => shutdown(1));
  child.once("message", message => {
    if (message === "ready") listen();
    else shutdown(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    console.error("Gateway startup failed. Check deployment configuration.");
    process.exitCode = 1;
  }
}
