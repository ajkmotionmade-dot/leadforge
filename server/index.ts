import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApp } from './app.js';
import { config } from './config.js';
import { ensureToken } from './services/token.js';
import { startBackgroundWork } from './services/background.js';
import { hunter } from './services/hunt.js';

const app = createApp();
const server = http.createServer(app);

if (config.isProd) {
  if (!fs.existsSync(path.join(config.distDir, 'index.html'))) {
    console.error('No production build found. Run `npm run build` first.');
    process.exit(1);
  }
  app.use(express.static(config.distDir, { index: false }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(config.distDir, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: path.join(config.webRoot, '..', 'vite.config.ts'),
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

ensureToken();

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.error(
    `\n  LeadForge is already running → ${config.publicUrl}\n` +
      `  (Port ${config.port} is in use. Open that link, or stop the other copy with Ctrl+C first.)\n`,
  );
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  // Only the copy that actually got the port does background work (checks, Autopilot, search recovery).
  startBackgroundWork();
  console.log(`\n  LeadForge is running →  ${config.publicUrl}\n`);
});

const shutdown = () => {
  hunter.cancel(); // don't leave Hermes running on its own
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
