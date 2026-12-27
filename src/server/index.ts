import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { config } from './config.js';
import { getDb } from './db.js';
import { seedDatabase } from './seed.js';
import { createAuthRouter } from './routes/auth.js';
import { createCommerceRouter } from './routes/commerce.js';
import { createChatRouter } from './routes/chat.js';
import { createMcpExpressHandler } from './services/mcpServer.js';
import { startOrderSimulator } from './services/orders.js';
import { detectLlmConfig } from './services/genie/llmProvider.js';

export function createTwiggyApp(options?: { dbPath?: string; startSimulator?: boolean }) {
  const db = getDb(options?.dbPath);
  const seedInfo = seedDatabase(db);

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Clean CORS headers for external MCP clients (MCP Inspector, Cursor, local frontend dev)
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  let activePort = config.port;
  const getSelfBaseUrl = () => `http://127.0.0.1:${activePort}`;

  // Health & discovery metadata
  app.get('/api/health', (_req, res) => {
    const llm = detectLlmConfig();
    res.json({
      ok: true,
      service: 'twiggy-genie',
      restaurants: seedInfo.restaurants,
      dishes: seedInfo.dishes,
      mcp_endpoint: '/mcp',
      eval_token_endpoint: 'POST /api/eval/token',
      genie_provider: llm ? `${llm.provider}:${llm.model}` : 'twiggy-local-mcp',
      high_value_threshold_inr: config.highValueThreshold,
    });
  });

  // Mount REST routes
  app.use('/api', createAuthRouter(db));
  app.use('/api', createCommerceRouter(db));
  app.use('/api', createChatRouter(db, getSelfBaseUrl));

  // Mount remote Streamable HTTP MCP server at /mcp
  app.all('/mcp', createMcpExpressHandler(db));

  // Serve built React SPA in production
  if (fs.existsSync(config.clientDistDir)) {
    app.use(express.static(config.clientDistDir));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(config.clientDistDir, 'index.html'));
    });
  }

  let simulatorTimer: NodeJS.Timeout | null = null;
  if (options?.startSimulator !== false) {
    simulatorTimer = startOrderSimulator(db);
  }

  const start = (port = config.port): Promise<http.Server> =>
    new Promise((resolve) => {
      const server = app.listen(port, '0.0.0.0', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          activePort = addr.port;
        }
        resolve(server);
      });
    });

  return {
    app,
    db,
    start,
    setActivePort: (port: number) => {
      activePort = port;
    },
    stopSimulator: () => {
      if (simulatorTimer) clearInterval(simulatorTimer);
    },
  };
}

// Run directly when executed as entrypoint
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();

if (isMain) {
  const instance = createTwiggyApp();
  instance.start(config.port).then(() => {
    const llm = detectLlmConfig();
    console.log(`\n🍽️  Twiggy + Genie server listening on http://localhost:${config.port}`);
    console.log(`   • MCP endpoint (Streamable HTTP): http://localhost:${config.port}/mcp`);
    console.log(`   • Eval token endpoint:            POST http://localhost:${config.port}/api/eval/token`);
    console.log(`   • Genie provider:                 ${llm ? `${llm.provider} (${llm.model})` : 'local deterministic MCP planner'}`);
    console.log(`   • Demo login:                     demo@twiggy.app / twiggy123\n`);
  });
}
