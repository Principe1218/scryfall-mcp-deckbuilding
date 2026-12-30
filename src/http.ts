import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer as createNodeHttpServer,
  type IncomingMessage,
  type Server as NodeHttpServer,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createSdkServer, MCP_SERVER_INFO, ScryfallMCPServer } from "./server.js";
import { mcpLogger } from "./services/logger.js";
import { isJsonStructureWithinLimit } from "./utils/request-limits.js";
import { EnvValidators, parseEnvBoolean, parseEnvInt, parseEnvString } from "./utils/env-parser.js";

type SessionTransportRecord = {
  sdkServer: ReturnType<typeof createSdkServer>;
  transport: StreamableHTTPServerTransport;
  lastAccessedAt: number;
  activeRequests: number;
  owner?: string;
};

export type HttpServerConfig = {
  host: string;
  port: number;
  mcpPath: string;
  healthPath: string;
  allowedOrigins: string[];
  authToken?: string;
  requireGatewayOwner?: boolean;
  trustProxyTls: boolean;
  maxSessions: number;
  sessionIdleMs: number;
  sessionCleanupIntervalMs: number;
};

type CreateHttpServerOverrides = Partial<HttpServerConfig>;

type HttpServerRuntime = {
  server: NodeHttpServer;
  appServer: ScryfallMCPServer;
  config: HttpServerConfig;
  close: () => Promise<void>;
};

const DEFAULT_HTTP_PORT = 3000;
const DEFAULT_HTTP_HOST = "127.0.0.1";
const DEFAULT_MCP_PATH = "/mcp";
const DEFAULT_HEALTH_PATH = "/health";
const DEFAULT_HTTP_MAX_SESSIONS = 100;

class PayloadTooLargeError extends Error {
  constructor() {
    super("Payload Too Large");
    this.name = "PayloadTooLargeError";
  }
}

function parseAllowedOrigins(envValue?: string): string[] {
  if (!envValue?.trim()) {
    return [];
  }

  return envValue
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function resolveHttpServerConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: CreateHttpServerOverrides = {}
): HttpServerConfig {
  const config: HttpServerConfig = {
    host: overrides.host ?? parseEnvString(env.HTTP_HOST, DEFAULT_HTTP_HOST, undefined, 1, 255),
    port: overrides.port ?? parseEnvInt(env.HTTP_PORT, DEFAULT_HTTP_PORT, 1, 65535),
    mcpPath: overrides.mcpPath ?? parseEnvString(env.HTTP_MCP_PATH, DEFAULT_MCP_PATH, undefined, 1, 100),
    healthPath:
      overrides.healthPath ?? parseEnvString(env.HTTP_HEALTH_PATH, DEFAULT_HEALTH_PATH, undefined, 1, 100),
    allowedOrigins: overrides.allowedOrigins ?? parseAllowedOrigins(env.HTTP_ALLOWED_ORIGINS),
    authToken: overrides.authToken ?? (env.HTTP_AUTH_TOKEN?.trim() || undefined),
    requireGatewayOwner: overrides.requireGatewayOwner,
    trustProxyTls: overrides.trustProxyTls ?? parseEnvBoolean(env.HTTP_TRUST_PROXY_TLS, false),
    maxSessions:
      overrides.maxSessions ??
      EnvValidators.httpMaxSessions(env.HTTP_MAX_SESSIONS, DEFAULT_HTTP_MAX_SESSIONS),
    sessionIdleMs: overrides.sessionIdleMs ?? EnvValidators.httpSessionIdleMs(env.HTTP_SESSION_IDLE_MS),
    sessionCleanupIntervalMs:
      overrides.sessionCleanupIntervalMs ??
      EnvValidators.httpSessionCleanupIntervalMs(env.HTTP_SESSION_CLEANUP_INTERVAL_MS),
  };

  if (config.requireGatewayOwner && !config.authToken) {
    throw new Error("Gateway mode requires HTTP_AUTH_TOKEN");
  }

  if (!isLoopbackHost(config.host) && !config.authToken) {
    throw new Error("HTTP_AUTH_TOKEN is required when HTTP_HOST is not loopback");
  }

  if (!isLoopbackHost(config.host) && !config.trustProxyTls) {
    throw new Error("HTTP_TRUST_PROXY_TLS=true is required when HTTP_HOST is not loopback");
  }
  if (config.trustProxyTls && !config.authToken) {
    throw new Error("HTTP_AUTH_TOKEN is required when HTTP_TRUST_PROXY_TLS=true");
  }

  return config;
}

function isLoopbackHost(host: string): boolean {
  return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host.toLowerCase());
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function isOriginAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  if (!origin) {
    return true;
  }

  if (allowedOrigins.length > 0) {
    return allowedOrigins.includes(origin);
  }

  return isLoopbackOrigin(origin);
}

function isAuthorized(req: IncomingMessage, authToken?: string): boolean {
  if (!authToken) {
    return true;
  }

  const authorization = req.headers.authorization;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return false;
  }

  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(authToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = EnvValidators.httpMaxBodyBytes(process.env.HTTP_MAX_BODY_BYTES)
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytesRead = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytesRead += buffer.byteLength;

    if (bytesRead > maxBytes) {
      throw new PayloadTooLargeError();
    }

    chunks.push(buffer);
  }

  const body = Buffer.concat(chunks).toString("utf-8");
  return body ? JSON.parse(body) : {};
}

function sendJsonRpcError(
  res: ServerResponse,
  statusCode: number,
  message: string,
  headers: Record<string, string> = {}
): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    ...headers,
  });
  res.end(
    JSON.stringify({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message,
      },
      id: null,
    })
  );
}

async function createSessionTransport(
  appServer: ScryfallMCPServer,
  sessionTransports: Map<string, SessionTransportRecord>,
  owner?: string
): Promise<StreamableHTTPServerTransport> {
  const sdkServer = createSdkServer(MCP_SERVER_INFO);
  appServer.setupHandlers(sdkServer);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (sessionId) => {
      sessionTransports.set(sessionId, {
        sdkServer,
        transport,
        lastAccessedAt: Date.now(),
        activeRequests: 0,
        owner,
      });
    },
  });

  transport.onclose = () => {
    if (transport.sessionId) {
      sessionTransports.delete(transport.sessionId);
    }
  };

  transport.onerror = (error) => {
    mcpLogger.error({ operation: "http_transport", error }, "HTTP transport error");
  };

  await sdkServer.connect(transport);
  return transport;
}

async function closeTransportRecord(record: SessionTransportRecord): Promise<void> {
  await record.transport.close();
}

function touchSession(record: SessionTransportRecord): void {
  record.lastAccessedAt = Date.now();
}

function createIdleSessionCleanup(
  sessionTransports: Map<string, SessionTransportRecord>,
  config: HttpServerConfig
): NodeJS.Timeout {
  const interval = setInterval(() => {
    const now = Date.now();

    for (const [sessionId, record] of sessionTransports.entries()) {
      if (record.activeRequests > 0 || now - record.lastAccessedAt <= config.sessionIdleMs) {
        continue;
      }

      sessionTransports.delete(sessionId);
      void closeTransportRecord(record).catch((error) => {
        mcpLogger.warn({ operation: "http_session_cleanup", sessionId, error }, "Failed to close idle session");
      });
    }
  }, config.sessionCleanupIntervalMs);

  interval.unref?.();
  return interval;
}

async function readMcpBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  let parsedBody: unknown;

  try {
    parsedBody = await readJsonBody(req);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      sendJsonRpcError(res, 413, "Payload Too Large");
      return;
    }

    mcpLogger.warn({ operation: "http_transport", error }, "Invalid JSON body for HTTP MCP request");
    sendJsonRpcError(res, 400, "Bad Request: Invalid JSON body");
    return;
  }

  if (!isJsonStructureWithinLimit(parsedBody)) {
    sendJsonRpcError(res, 400, "Too many JSON array elements or object keys");
    return;
  }
  return parsedBody;
}

function trackActivePost(record: SessionTransportRecord, res: ServerResponse): void {
  touchSession(record);
  record.activeRequests++;
  let released = false;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    record.activeRequests--;
    touchSession(record);
    res.off("finish", release);
    res.off("close", release);
  };
  res.once("finish", release);
  res.once("close", release);
}

async function handleSessionRequest(
  req: IncomingMessage,
  res: ServerResponse,
  record: SessionTransportRecord | undefined,
  owner: string | undefined,
  parsedBody: unknown
): Promise<void> {
  if (!record || record.owner !== owner) {
    sendJsonRpcError(res, 404, "Not Found: Session not found");
    return;
  }
  if (req.method === "POST") trackActivePost(record, res);
  else touchSession(record);
  await record.transport.handleRequest(req, res, parsedBody);
}

async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  appServer: ScryfallMCPServer,
  config: HttpServerConfig,
  sessionTransports: Map<string, SessionTransportRecord>,
  pendingSessions: { value: number }
): Promise<void> {
  const identity = config.requireGatewayOwner ? req.headers["x-mcp-owner"] : undefined;
  const owner = typeof identity === "string" ? identity : undefined;
  if (config.requireGatewayOwner && (!owner || !/^[a-f0-9]{64}$/.test(owner))) {
    sendJsonRpcError(res, 403, "Forbidden");
    return;
  }

  const isPost = req.method === "POST";
  if (!isPost && req.method !== "GET" && req.method !== "DELETE") {
    sendJsonRpcError(res, 405, "Method not allowed.", { Allow: "GET, POST, DELETE" });
    return;
  }

  const parsedBody = isPost ? await readMcpBody(req, res) : undefined;
  if (isPost && parsedBody === undefined) return;

  const sessionId = req.headers["mcp-session-id"];
  if (typeof sessionId === "string") {
    await handleSessionRequest(req, res, sessionTransports.get(sessionId), owner, parsedBody);
    return;
  }

  if (!isPost || !isInitializeRequest(parsedBody)) {
    sendJsonRpcError(res, 400, "Bad Request: No valid session ID provided");
    return;
  }

  if (sessionTransports.size + pendingSessions.value >= config.maxSessions) {
    sendJsonRpcError(res, 503, "Too many active MCP sessions", { "Retry-After": "60" });
    return;
  }

  pendingSessions.value++;
  try {
    const transport = await createSessionTransport(appServer, sessionTransports, owner);
    await transport.handleRequest(req, res, parsedBody);
  } finally {
    pendingSessions.value--;
  }
}

function resolveEndpoint(req: IncomingMessage, res: ServerResponse, config: HttpServerConfig): string | undefined {
  let url: URL;
  let host: string;
  try {
    // Validate the supplied authority, but never use it as the routing base.
    host = req.headers.host ? new URL("https://" + req.headers.host).hostname : "";
    url = new URL(req.url ?? "/", "https://localhost");
  } catch {
    sendJsonRpcError(res, 400, "Bad Request: Invalid URL or Host");
    return undefined;
  }
  if (url.pathname !== config.healthPath && url.pathname !== config.mcpPath) {
    sendJsonRpcError(res, 404, "Not Found");
    return undefined;
  }
  // A local tunnel can reach loopback. Treat proxy headers only as a
  // reason to restrict access, never as evidence of TLS or identity.
  const forwarded = Object.keys(req.headers).some(key => key === "forwarded" || key.startsWith("x-forwarded-"));
  if ((forwarded || !isLoopbackHost(host) || !isLoopbackHost(url.hostname)) &&
      !(config.authToken && config.trustProxyTls)) {
    sendJsonRpcError(res, 403, "Forbidden: Forwarded requests require an authenticated HTTPS gateway");
    return undefined;
  }
  if (!isOriginAllowed(req.headers.origin, config.allowedOrigins)) {
    sendJsonRpcError(res, 403, "Forbidden: Origin is not allowed for this MCP endpoint");
    return undefined;
  }
  if (!isAuthorized(req, config.authToken)) {
    sendJsonRpcError(res, 401, "Unauthorized", { "WWW-Authenticate": "Bearer" });
    return undefined;
  }
  return url.pathname;
}

export function createHttpAppServer(overrides: CreateHttpServerOverrides = {}): HttpServerRuntime {
  const config = resolveHttpServerConfig(process.env, overrides);
  const appServer = new ScryfallMCPServer();
  const sessionTransports = new Map<string, SessionTransportRecord>();
  const pendingSessions = { value: 0 };
  const sessionCleanupInterval = createIdleSessionCleanup(sessionTransports, config);

  const server = createNodeHttpServer(async (req, res) => {
    try {
      const path = resolveEndpoint(req, res, config);
      if (path === undefined) return;
      if (path === config.healthPath) {
        const health = await appServer.healthCheck();
        res.writeHead(health.status === "healthy" ? 200 : 503, { "Content-Type": "application/json" });
        res.end(JSON.stringify(health));
        return;
      }

      await handleMcpRequest(req, res, appServer, config, sessionTransports, pendingSessions);
    } catch (error) {
      const requestError = error instanceof Error ? error : new Error(String(error));
      mcpLogger.error({ operation: "http_request", error: requestError }, "Unhandled HTTP server error");

      if (!res.headersSent) {
        sendJsonRpcError(res, 500, "Internal server error");
      } else {
        res.end();
      }
    }
  });

  return {
    server,
    appServer,
    config,
    close: async () => {
      clearInterval(sessionCleanupInterval);

      for (const record of sessionTransports.values()) {
        await closeTransportRecord(record);
      }

      sessionTransports.clear();
      await appServer.destroy();

      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    },
  };
}

async function main() {
  const gateway = process.argv.includes("--gateway-private");
  const overrides: CreateHttpServerOverrides = {};
  if (gateway || process.argv.includes("--local")) {
    overrides.host = DEFAULT_HTTP_HOST;
    overrides.port = DEFAULT_HTTP_PORT;
  }
  if (gateway) {
    overrides.mcpPath = DEFAULT_MCP_PATH;
    overrides.healthPath = DEFAULT_HEALTH_PATH;
    overrides.requireGatewayOwner = true;
    overrides.trustProxyTls = false;
  }
  const runtime = createHttpAppServer(overrides);

  await new Promise<void>((resolve, reject) => {
    runtime.server.once("error", reject);
    runtime.server.listen(runtime.config.port, runtime.config.host, () => {
      runtime.server.off("error", reject);
      resolve();
    });
  });

  mcpLogger.info(
    {
      operation: "startup",
      transport: "streamable_http",
      host: runtime.config.host,
      port: runtime.config.port,
      mcpPath: runtime.config.mcpPath,
      healthPath: runtime.config.healthPath,
      allowedOrigins:
        runtime.config.allowedOrigins.length > 0 ? runtime.config.allowedOrigins : ["loopback-only"],
    },
    "scryfall-mcp HTTP server started"
  );

  const shutdown = async (signal: string) => {
    try {
      mcpLogger.info({ operation: "shutdown", signal, transport: "streamable_http" }, "Shutting down HTTP server");
      await runtime.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  if (gateway && process.send) {
    process.once("disconnect", () => void shutdown("disconnect"));
    process.send("ready");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    mcpLogger.fatal({ operation: "startup", transport: "streamable_http", error }, "Unhandled HTTP startup error");
    process.exit(1);
  }
}
