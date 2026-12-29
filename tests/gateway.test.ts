import { afterEach, beforeEach, expect, it } from "vitest";
import { createRemoteJWKSet, customFetch, exportJWK, generateKeyPair, SignJWT } from "jose";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createGateway, gatewayConfig } from "../src/gateway.js";
import { createHttpAppServer } from "../src/http.js";

const env = {
  PUBLIC_MCP_URL: "https://cards.example/mcp",
  WORKOS_ISSUER: "https://login.example",
  WORKOS_JWKS_URL: "https://login.example/oauth2/jwks",
  HTTP_AUTH_TOKEN: "a".repeat(48),
  ALLOWED_USER_IDS: "user_one, user_two",
  OAUTH_REQUIRED_SCOPE: "cards:read",
  HTTP_MAX_BODY_BYTES: "1024",
};
const pair = await generateKeyPair("RS256");
const jwk = await exportJWK(pair.publicKey);
const keys = createRemoteJWKSet(new URL(env.WORKOS_JWKS_URL), {
  [customFetch]: async () => Response.json({ keys: [jwk] }),
});
function sign(overrides = {}, key = pair.privateKey) {
  return new SignJWT({
    sub: "user_one", client_id: "client_one", scope: "openid cards:read",
    iss: env.WORKOS_ISSUER, aud: env.PUBLIC_MCP_URL, exp: Math.floor(Date.now()/1000) + 300,
    ...overrides,
  }).setProtectedHeader({ alg: "RS256" }).sign(key);
}

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return (server.address() as AddressInfo).port;
}

let runtime: ReturnType<typeof createHttpAppServer>;
let gateway: Server;
let base: string;
let auth: NonNullable<ReturnType<typeof gatewayConfig>["auth"]>;
beforeEach(async () => {
  auth = gatewayConfig(env).auth!;
  runtime = createHttpAppServer({ authToken: auth.secret, requireGatewayOwner: true, maxSessions: 1 });
  gateway = createGateway(auth, await listen(runtime.server), keys);
  base = "http://127.0.0.1:" + await listen(gateway);
});
afterEach(async () => {
  gateway.closeAllConnections();
  gateway.close();
  await runtime.close();
});

const initialize = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
function call(token: string, session = "", method = "POST", body = initialize) {
  return fetch(base + "/mcp", {
    method, body: method === "POST" ? body : undefined,
    headers: {
      authorization: "Bearer " + token, "content-type": "application/json",
      accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18",
      ...(session ? { "mcp-session-id": session } : {}),
    },
  });
}

it("advertises the configured resource without trusting forwarded headers", async () => {
  const response = await fetch(base + "/mcp", { headers: { "x-forwarded-host": "other.example" } });
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toBe(
    'Bearer resource_metadata="https://cards.example/.well-known/oauth-protected-resource/mcp", scope="cards:read"');
  for (const suffix of ["", "/mcp"]) {
    const meta = await fetch(base + "/.well-known/oauth-protected-resource" + suffix);
    expect(await meta.json()).toEqual({ resource: env.PUBLIC_MCP_URL, authorization_servers: [env.WORKOS_ISSUER],
      scopes_supported: ["cards:read"], bearer_methods_supported: ["header"] });
  }
  expect((await fetch(base + "/health")).status).toBe(404);
  expect(await (await fetch(base + "/healthz")).text()).toBe("");
});

it("rejects invalid signatures, claims and malformed tokens", async () => {
  const other = await generateKeyPair("RS256");
  for (const token of ["bad", await sign({}, other.privateKey), await sign({ exp: 1 }),
    await sign({ exp: undefined }), await sign({ iss: "https://other.example" }),
    await sign({ aud: "https://other.example" }), await sign({ client_id: undefined }),
    await sign({ sub_profile: "ai_agent" }), await sign({ sub: undefined })]) {
    const response = await call(token);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("invalid_token");
  }
});

it("requires scope and an explicitly allowed user", async () => {
  for (const scope of [undefined, "cards:readall"]) {
    const response = await call(await sign({ scope }));
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain("insufficient_scope");
  }
  expect((await call(await sign({ sub: "user_three" }))).status).toBe(403);
  auth.users = gatewayConfig({ ...env, ALLOWED_USER_IDS: "" }).auth!.users;
  expect((await call(await sign())).status).toBe(403);
});

it("initializes, streams, isolates session owners and releases capacity on DELETE", async () => {
  const token = await sign();
  let credential = "";
  runtime.server.once("request", req => { credential = req.headers.authorization ?? ""; });
  const response = await call(token);
  expect(response.status).toBe(200);
  expect(credential).toBe("Bearer " + auth.secret);
  const session = response.headers.get("mcp-session-id")!;
  expect(session).toBeTruthy();
  expect(await response.text()).toContain("serverInfo");
  expect((await call(token)).status).toBe(503);
  for (const other of [await sign({ sub: "user_two" }), await sign({ client_id: "client_two" })]) {
    for (const method of ["GET", "DELETE", "POST"]) {
      expect((await call(other, session, method)).status).toBe(404);
    }
  }
  const stream = await call(token, session, "GET");
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  const tools = await call(await sign(), session, "POST", JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
  expect(await tools.text()).toContain("search_cards");
  expect((await call(token, session, "DELETE")).ok).toBe(true);
  await stream.body?.cancel();
  expect((await call(token, session, "GET")).status).toBe(404);
  expect((await call(token)).status).toBe(200);
});

it("blocks untrusted origins and oversized requests", async () => {
  expect((await fetch(base + "/mcp", { headers: { origin: "null" } })).status).toBe(403);
  expect((await call(await sign(), "", "POST", "x".repeat(1025))).status).toBe(413);
});

it("counts streamed bytes when the client omits Content-Length", async () => {
  const authorization = "Bearer " + await sign();
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const upload = request(base + "/mcp", { method: "POST", headers: { authorization } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    upload.on("error", reject);
    upload.write("x".repeat(1024));
    upload.end("x");
  });
  expect(status).toBe(413);
});

it("limits requests per user across clients", async () => {
  const token = await sign();
  for (let i = 0; i < 120; i++) expect((await call(token, "absent", "GET")).status).toBe(404);
  expect((await call(await sign({ client_id: "another" }))).status).toBe(429);
  expect((await call(await sign({ sub: "user_two" }))).status).toBe(200);
});

it("fails closed on bad configuration and only exposes health during bootstrap", async () => {
  for (const invalid of [{ WORKOS_ISSUER: "" }, { WORKOS_JWKS_URL: "http://example.org" },
    { HTTP_AUTH_TOKEN: "" }, { PUBLIC_MCP_URL: "https://example.org/" }, { ALLOWED_USER_IDS: "*" },
    { GATEWAY_PORT: "3000" }, { OAUTH_REQUIRED_SCOPE: 'bad"' }]) {
    expect(() => gatewayConfig({ ...env, ...invalid })).toThrow();
  }
  const bootstrap = createGateway(gatewayConfig({}).auth);
  const url = "http://127.0.0.1:" + await listen(bootstrap);
  try {
    expect((await fetch(url + "/healthz")).status).toBe(200);
    expect((await fetch(url + "/mcp")).status).toBe(404);
    expect((await fetch(url + "/.well-known/oauth-protected-resource")).status).toBe(404);
  } finally { bootstrap.close(); }
});
