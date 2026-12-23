import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { initSocketServer } from './src/server/socket';
import { assertAuthConfiguration } from './src/lib/auth';
import { syncPlayerPhotos } from './src/modules/players/photo-sync';

// Fail fast on insecure or missing authentication configuration (never prints the secret).
try {
  assertAuthConfiguration();
} catch (err: any) {
  console.error(`> FATAL: ${err?.message || 'Invalid authentication configuration.'}`);
  process.exit(1);
}

const dev = process.env.NODE_ENV !== 'production';
const hostname = 'localhost';
const port = parseInt(process.env.PORT || '3000', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url!, true);
    handle(req, res, parsedUrl);
  });

  // Attach Socket.IO
  initSocketServer(httpServer);

  httpServer.listen(port, () => {
    console.log(`> Ready on http://${hostname}:${port}`);
    console.log(`> Football Auction Arena Server initialized successfully`);

    // A deployed database is seeded once by hand, so photos added to the list later never reach
    // it. Bring them in line on every production start (only changed rows are written; a
    // failure is logged and the site keeps running).
    if (!dev) {
      syncPlayerPhotos()
        .then((updated) => console.log(`> Player photos: ${updated} updated`))
        .catch((err: any) => console.error(`> Player photo sync failed: ${err?.message || err}`));
    }
  });
});
