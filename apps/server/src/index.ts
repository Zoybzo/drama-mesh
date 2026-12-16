import cors from 'cors';
import express from 'express';
import { createServer } from 'node:http';
import type { HealthInfo } from '@drama-mesh/shared';

const PORT = Number(process.env.PORT ?? 3456);
const HOST = process.env.HOST ?? '0.0.0.0';
const VERSION = '0.1.0';

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  const body: HealthInfo = {
    ok: true,
    version: VERSION,
    ffmpegAvailable: false,
  };
  res.json(body);
});

const server = createServer(app);

server.listen(PORT, HOST, () => {
  console.log(`[drama-mesh] server scaffold listening on http://${HOST}:${PORT}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
