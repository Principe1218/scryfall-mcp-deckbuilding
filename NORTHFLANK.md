# Deploy Scryfall MCP on Northflank

Use a single replica and the repository root as the Docker build context.
Select `Dockerfile.northflank` and leave the image command unchanged. It runs
Node.js 24 as the unprivileged `node` user. The gateway supervises the MCP
child process on `127.0.0.1:3000`. Only publish HTTP port **8080** through
Northflank's HTTPS ingress. Require TLS for external clients. Preserve
Authorization, MCP and Last-Event-ID headers, disable response buffering,
allow long-lived SSE responses and disable credential logging at the ingress.

## First deployment

1. Set the readiness check to HTTP GET `/healthz` on port 8080. Leave
   `PUBLIC_MCP_URL` unset while obtaining the public hostname. This starts only
   the gateway's health endpoint. MCP and discovery return 404.
2. In [WorkOS Connect](https://workos.com/docs/authkit/mcp), enable MCP
   registration compatible with your clients (CIMD or DCR). Add the exact
   public URL including `/mcp` as a Resource Indicator. Configure clients for
   authorization code with PKCE. Clients should request that resource.
   If necessary, set it as the default resource for clients that omit it.
3. Configure a permission such as `cards:read` as a default scope for dynamic
   clients. Review the environment-wide effect in the
   [WorkOS scope documentation](https://workos.com/docs/authkit/connect/token-claims).
   Reauthorize existing grants after changing scopes. The gateway separately
   checks the user allowlist.
4. Set the following **runtime** variables and redeploy. Store the private
   bearer credential as a Northflank secret. No WorkOS API key, client secret
   or database is needed.

| Variable | Example or instructions |
| --- | --- |
| GATEWAY_PORT | `8080` (default) |
| PUBLIC_MCP_URL | `https://cards.example.com/mcp`, exact JWT audience |
| WORKOS_ISSUER | `https://your-domain.authkit.app`, exact issuer without trailing slash |
| WORKOS_JWKS_URL | `https://your-domain.authkit.app/oauth2/jwks`, verify against the issuer's published jwks_uri |
| OAUTH_REQUIRED_SCOPE | `cards:read`, one scope |
| ALLOWED_USER_IDS | Comma-separated WorkOS IDs such as `user_01ABC,user_01DEF`. Missing or empty denies everyone |
| HTTP_AUTH_TOKEN | Generate privately with `openssl rand -hex 32`. Never give it to MCP clients |

The gateway accepts absent Origin or the exact public origin. Browser clients
on other origins are blocked. Public access requires an RS256 WorkOS Connect
user access token with valid signature, issuer, audience, expiration, scope,
`sub` and `client_id`. Keep the issuer and key URL under trusted operator
control. Key retrieval or verification failures deny the request. The gateway
replaces the bearer credential and supplies a hash of the verified user and
client to the private listener. Session ownership persists across token
refreshes for that pair. An open stream closes at token expiry.

## Operations

The gateway allows 120 requests per minute per approved user across clients
and up to 512 connections. The existing `HTTP_MAX_BODY_BYTES` (1 MiB),
`HTTP_MAX_SESSIONS` (100 including pending sessions), session idle cleanup
and Scryfall throttling still apply. Sessions and rate counters are in memory.
After a restart or redeploy clients must initialize again. Allow at least
15 seconds for shutdown. The parent stops accepting traffic, drains requests
for up to five seconds, then stops the child and enforces a ten-second deadline.
Unexpected child exit stops the gateway with a failure status.

Run `npm ci`, `npm run lint`, `npm run type-check` and `npm run build`
(includes tests) on Node 24. For a release build, pull the current Node 24
Bookworm base and bypass the layer cache so Debian checks for package updates
again. The runtime stage applies available upgrades without removing packages.

`docker build --pull --no-cache -f Dockerfile.northflank -t scryfall-northflank .`

Run locally with
`docker run --rm --env-file .env -p 127.0.0.1:8080:8080 scryfall-northflank`.
For a local non-container run, use `npm run start:gateway` after building
on a trusted network since it binds all interfaces.

After configuring OAuth, check these paths on the public HTTPS origin.

- GET `/healthz` returns an empty 200 once the private listener is ready.
  It does not verify WorkOS connectivity or user grants. GET `/health` returns 404.
- GET `/.well-known/oauth-protected-resource/mcp` and the root
  `/.well-known/oauth-protected-resource` return the intended resource,
  issuer and scope. See [MCP authorization discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
- GET `/mcp` without credentials returns 401 with a Bearer challenge.
  Connect an allowlisted user through an OAuth-capable MCP client and verify
  initialization and tool discovery. A signed-in user outside the list gets 403.
