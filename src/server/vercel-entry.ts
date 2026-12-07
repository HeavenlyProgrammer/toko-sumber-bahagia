import type { IncomingMessage, ServerResponse } from 'http';

let cachedApp: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    if (!cachedApp) {
      const mod = await import('../../server');
      cachedApp = mod.app as unknown as (req: IncomingMessage, res: ServerResponse) => void;
    }
    return cachedApp(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memulai server API.';
    console.error('Vercel API boot error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: {
          code: 'SERVER_BOOT_ERROR',
          message: `Server API gagal dijalankan: ${message}`,
        },
      }),
    );
  }
}
