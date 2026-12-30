import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createConfiguredServer } from './server.js';
import { mcpLogger } from './services/logger.js';

async function main() {
  const { sdkServer, appServer } = createConfiguredServer();

  const transport = new StdioServerTransport();
  await sdkServer.connect(transport);

  mcpLogger.info({ operation: 'startup' }, 'scryfall-mcp server started');

  // Graceful shutdown
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      mcpLogger.info({ operation: 'shutdown', signal }, 'Shutting down server');
      await sdkServer.close();
      await appServer.destroy();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.stdin.once('end', () => void shutdown('stdin_end'));
  sdkServer.server.onclose = () => void shutdown('transport_close');
  if (process.stdin.readableEnded) await shutdown('stdin_end');
}

try {
  await main();
} catch (cause) {
  const err = cause instanceof Error ? cause : new Error(String(cause));
  mcpLogger.fatal({ operation: 'startup', error: err }, 'Unhandled startup error');
  process.exit(1);
}
