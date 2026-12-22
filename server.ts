import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

import authRoutes from './src/server/routes/auth.routes.ts';
import customersRoutes from './src/server/routes/customers.routes.ts';
import billingRoutes from './src/server/routes/billing.routes.ts';
import paymentsRoutes from './src/server/routes/payments.routes.ts';
import importAndSystemRoutes from './src/server/routes/import-and-system.routes.ts';
import assistantRoutes from './src/server/routes/assistant.routes.ts';
import { isDatabaseConfigured } from './src/server/prisma.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      databaseConfigured: isDatabaseConfigured(),
      timezone: 'Asia/Kolkata',
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/customers', customersRoutes);
  app.use('/api/bills', billingRoutes);
  app.use('/api/payments', paymentsRoutes);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api', importAndSystemRoutes);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cablenet Manager server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
