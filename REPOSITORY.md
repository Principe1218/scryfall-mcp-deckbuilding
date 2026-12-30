# Scryfall Deckbuilder MCP

TypeScript (strict, NodeNext ESM), npm, MCP SDK, Zod, Pino and Vitest. Use Node 24 to match CI.
See `package.json` for supported versions and scripts. Run commands from the repository root.

## Development

- Install with `npm ci`. Optional local overrides go in `.env` using `.env.example`. Never overwrite existing secrets.
- Run `npm run dev` for stdio or `npm run dev:http:local` for local HTTP.
- CI runs `npm run type-check`, `npm run lint` and `npm run test:coverage`.
  Use `npm test` for Vitest alone. `npm run build` compiles to `dist/` and runs tests.
- Keep Vitest cases in `tests/**/*.test.ts`. Cover success and failure for tool contracts.

## Code map and constraints

- Entry points are `src/index.ts` (stdio), `src/http.ts` (HTTP) and `src/gateway.ts` (OAuth gateway).
  Follow registration and dispatch in `src/server.ts`. Check `src/tools/`, `src/types/`, prompts and resources together.
- Use relative `.js` imports in TypeScript, avoid `any` and log via Pino. Keep stdout clear for stdio MCP.
- Reuse ScryfallClient, rate limiting and caching in `src/services/`. Read `SCRYFALL_COMPLIANCE.md` before
  changing upstream behavior. Include all result-affecting inputs in cache keys. Keep retry scheduling in one place.
- Follow `CONTRIBUTING.md` for performance characterization tests, bundled rules updates and PR expectations.
  Update `README.md` for setup, usage or capability changes. Consult `NORTHFLANK.md` for deployment.
  Contributors can work entirely from the shared repository guidance without access to private notes.
