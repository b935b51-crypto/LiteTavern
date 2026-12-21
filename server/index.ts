import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';

export interface EmbeddedAsset {
  mime: string;
  base64: string;
}

export type EmbeddedAssetMap = Record<string, EmbeddedAsset>;

interface ProxyRequestPayload {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  stream?: boolean;
}

const HOP_BY_HOP_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function guessMime(pathname: string): string {
  const dot = pathname.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_BY_EXT[pathname.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

function decodeBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(base64, 'base64');
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
}

function sanitizeHeaders(raw?: Record<string, string>): Headers {
  const out = new Headers();
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue;
    if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
    out.set(key, value);
  }
  return out;
}

async function handleProxyRequest(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ error: '僅支援 POST /api/proxy' }, { status: 405 });
  }

  let payload: ProxyRequestPayload;
  try {
    payload = (await req.json()) as ProxyRequestPayload;
  } catch {
    return Response.json({ error: '代理請求 JSON 格式無效' }, { status: 400 });
  }

  const targetUrlStr = typeof payload.url === 'string' ? payload.url.trim() : '';
  let targetUrl: URL;
  try {
    targetUrl = new URL(targetUrlStr);
    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    return Response.json({ error: '目標 URL 格式無效，僅允許 http/https' }, { status: 400 });
  }

  const method = (payload.method || 'POST').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return Response.json({ error: `不支援的代理 HTTP 方法：${method}` }, { status: 405 });
  }

  const headers = sanitizeHeaders(payload.headers);
  let body: BodyInit | undefined;
  if (method !== 'GET' && payload.body !== undefined) {
    body = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
  }

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method,
      headers,
      body,
      signal: req.signal,
    });

    const respHeaders = new Headers();
    const contentType = upstream.headers.get('content-type');
    if (contentType) {
      respHeaders.set('Content-Type', contentType);
    } else if (payload.stream) {
      respHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
    }

    if (payload.stream) {
      respHeaders.set('Cache-Control', 'no-cache, no-transform');
      respHeaders.set('X-Accel-Buffering', 'no');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return new Response(null, { status: 499 });
    }
    // 嚴格禁止印出請求標頭或 API Key，僅回傳安全摘要
    const msg = err instanceof Error ? err.message : '無法連線至目標 AI 服務';
    return Response.json({ error: `本機代理連線失敗：${msg}` }, { status: 502 });
  }
}

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      Bun.spawn(['cmd', '/c', 'start', '', url], { stdout: 'ignore', stderr: 'ignore' });
    } else if (process.platform === 'darwin') {
      Bun.spawn(['open', url], { stdout: 'ignore', stderr: 'ignore' });
    } else {
      Bun.spawn(['xdg-open', url], { stdout: 'ignore', stderr: 'ignore' });
    }
  } catch {
    // 若系統環境無法自動開啟瀏覽器，靜默略過並由終端機顯示網址
  }
}

export interface StartServerOptions {
  embeddedAssets?: EmbeddedAssetMap;
  initialPort?: number;
  autoOpen?: boolean;
  distDir?: string;
}

export async function isExistingLiteTavernInstance(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { app?: string; ok?: boolean };
    return data.ok === true && data.app === 'LiteTavern';
  } catch {
    return false;
  }
}

export async function startServer(options: StartServerOptions = {}) {
  const embeddedMap = new Map<string, { mime: string; bytes: Uint8Array<ArrayBuffer> }>();
  if (options.embeddedAssets) {
    for (const [routePath, asset] of Object.entries(options.embeddedAssets)) {
      embeddedMap.set(routePath, {
        mime: asset.mime,
        bytes: decodeBase64ToUint8Array(asset.base64),
      });
    }
  }

  const distDir = options.distDir ?? join(process.cwd(), 'dist');
  const hasDiskDist = embeddedMap.size === 0 && existsSync(join(distDir, 'index.html'));
  const startPort = options.initialPort ?? Number(process.env.PORT || 3847);
  const noOpenFlag =
    process.argv.includes('--no-open') || process.env.LITETAVERN_NO_OPEN === '1';
  const shouldAutoOpen = options.autoOpen ?? !noOpenFlag;

  const fetchHandler = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/api/health') {
      return Response.json({
        app: 'LiteTavern',
        ok: true,
        embedded: embeddedMap.size > 0,
        hasDiskDist,
      });
    }

    if (pathname === '/api/proxy') {
      return handleProxyRequest(req);
    }

    // 1. 優先提供內嵌靜態資源（單檔 exe 模式）
    if (embeddedMap.size > 0) {
      const normalizedPath = pathname === '/' ? '/index.html' : pathname;
      const asset = embeddedMap.get(normalizedPath) ?? embeddedMap.get('/index.html');
      if (asset) {
        return new Response(asset.bytes, {
          headers: {
            'Content-Type': asset.mime,
            'Cache-Control': normalizedPath.startsWith('/assets/')
              ? 'public, max-age=31536000, immutable'
              : 'no-cache',
          },
        });
      }
    }

    // 2. 次優先提供 dist/ 靜態檔案（build 後本機啟動模式）
    if (hasDiskDist) {
      const safeRel = normalize(pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
      if (!safeRel.startsWith('..')) {
        const filePath = join(distDir, safeRel);
        const file = Bun.file(filePath);
        if (await file.exists()) {
          return new Response(file, {
            headers: { 'Content-Type': guessMime(filePath) },
          });
        }
      }
      const fallback = Bun.file(join(distDir, 'index.html'));
      if (await fallback.exists()) {
        return new Response(fallback, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
    }

    return new Response(
      'LiteTavern 本機代理伺服器運行中（API 模式）。請由 Vite 開發伺服器存取前端，或先執行建置。',
      { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    );
  };

  let server: ReturnType<typeof Bun.serve> | null = null;
  let boundPort = startPort;

  // 先嘗試綁定預設埠號；若已被佔用，先檢查是否為執行中的 LiteTavern 實例
  try {
    server = Bun.serve({
      // 嚴格僅綁定 127.0.0.1，絕不對區域網路開放
      hostname: '127.0.0.1',
      port: startPort,
      fetch: fetchHandler,
      idleTimeout: 255,
    });
    boundPort = startPort;
  } catch {
    if (await isExistingLiteTavernInstance(startPort)) {
      const existingUrl = `http://127.0.0.1:${startPort}`;
      console.log(
        `[LiteTavern] 偵測到既有實例正在 ${existingUrl} 運行，直接開啟瀏覽器視窗並結束重複程序。`,
      );
      if (shouldAutoOpen) {
        openBrowser(existingUrl);
      }
      return null;
    }

    // 僅於預設埠號被非 LiteTavern 程式佔用時遞增換埠
    for (let offset = 1; offset < 50; offset += 1) {
      const candidatePort = startPort + offset;
      try {
        server = Bun.serve({
          hostname: '127.0.0.1',
          port: candidatePort,
          fetch: fetchHandler,
          idleTimeout: 255,
        });
        boundPort = candidatePort;
        break;
      } catch {
        continue;
      }
    }
  }

  if (!server) {
    throw new Error(`無法在 127.0.0.1:${startPort}-${startPort + 49} 之間找到可用埠號`);
  }

  const localUrl = `http://127.0.0.1:${boundPort}`;
  console.log(`[LiteTavern] 本機伺服器已啟動於 ${localUrl}（僅限本機 127.0.0.1 存取）`);

  if (shouldAutoOpen) {
    openBrowser(localUrl);
  }

  return server;
}

if (import.meta.main) {
  void startServer();
}
