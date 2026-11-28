import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createDatabase } from './backend/database/db.ts';
import { LocalStorageService } from './backend/core/storage.ts';
import { createApiRouter } from './backend/api/router.ts';

export async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT || 3000);

  const storage = new LocalStorageService();
  const db = createDatabase();

  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db, storage));

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (isProd && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return { app, httpServer, port, db, storage };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectRun) {
  createServer()
    .then(({ httpServer, port }) => {
      httpServer.listen(port, '0.0.0.0', () => {
        console.log(`SAFFRON server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start SAFFRON server:', err);
      process.exit(1);
    });
}
