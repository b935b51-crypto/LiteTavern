import { Capacitor, registerPlugin } from '@capacitor/core';

export interface TransportRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  stream?: boolean;
}

export class TransportError extends Error {
  readonly status: number;
  readonly rawBody: string;

  constructor(status: number, message: string, rawBody = '') {
    super(message);
    this.name = 'TransportError';
    this.status = status;
    this.rawBody = rawBody;
  }
}

export interface NativeStreamChunkEvent {
  requestId: string;
  chunk: string;
}

export interface NativeStreamEndEvent {
  requestId: string;
}

export interface NativeStreamErrorEvent {
  requestId: string;
  status?: number;
  message: string;
  body?: string;
}

export interface NativePluginListenerHandle {
  remove: () => Promise<void>;
}

export interface NativeStreamHttpPluginInterface {
  request(options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<{
    status: number;
    headers?: Record<string, string>;
    body: string;
  }>;
  startStream(options: {
    requestId: string;
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<void>;
  cancelStream(options: { requestId: string }): Promise<void>;
  addListener(
    eventName: 'streamChunk',
    listener: (event: NativeStreamChunkEvent) => void,
  ): Promise<NativePluginListenerHandle>;
  addListener(
    eventName: 'streamEnd',
    listener: (event: NativeStreamEndEvent) => void,
  ): Promise<NativePluginListenerHandle>;
  addListener(
    eventName: 'streamError',
    listener: (event: NativeStreamErrorEvent) => void,
  ): Promise<NativePluginListenerHandle>;
}

const NativeStreamHttp = registerPlugin<NativeStreamHttpPluginInterface>('NativeStreamHttp');

let nativeOverrideForTest: boolean | null = null;
let pluginOverrideForTest: NativeStreamHttpPluginInterface | null = null;

/** 僅供單元測試注入平台與外掛模擬 */
export function __setTransportTestHooks(hooks: {
  isAndroidNative?: boolean | null;
  nativePlugin?: NativeStreamHttpPluginInterface | null;
}): void {
  if ('isAndroidNative' in hooks) {
    nativeOverrideForTest = hooks.isAndroidNative ?? null;
  }
  if ('nativePlugin' in hooks) {
    pluginOverrideForTest = hooks.nativePlugin ?? null;
  }
}

function getNativePlugin(): NativeStreamHttpPluginInterface {
  return pluginOverrideForTest ?? NativeStreamHttp;
}

/**
 * 偵測目前是否運行於 Capacitor Android 原生環境。
 * Android 原生環境會自動隱藏「本地 LLM」選項並改走 NativeStreamHttp 真串流外掛。
 */
export function isAndroidNative(): boolean {
  if (nativeOverrideForTest !== null) {
    return nativeOverrideForTest;
  }
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function extractReadableError(status: number, rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return `HTTP ${status} 請求失敗`;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string; status?: string };
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return parsed.error.message;
    }
    if (parsed.message) return parsed.message;
  } catch {
    // 非 JSON 錯誤回應，直接截斷顯示
  }
  return trimmed.length > 320 ? `${trimmed.slice(0, 320)}...` : trimmed;
}

async function androidNativeTransportFetch(req: TransportRequest): Promise<Response> {
  const plugin = getNativePlugin();
  const method = req.method ?? 'POST';
  const bodyStr =
    method === 'GET' || req.body === undefined
      ? undefined
      : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body);

  if (req.signal?.aborted) {
    throw new DOMException('已中斷生成', 'AbortError');
  }

  // 非串流請求（模型清單、測試連線、背景記憶提取）
  if (!req.stream) {
    const res = await plugin.request({
      url: req.url,
      method,
      headers: req.headers ?? {},
      body: bodyStr,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new TransportError(
        res.status,
        extractReadableError(res.status, res.body ?? ''),
        res.body ?? '',
      );
    }
    const headers = new Headers();
    if (res.headers) {
      for (const [k, v] of Object.entries(res.headers)) {
        if (v) headers.set(k, v);
      }
    }
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json; charset=utf-8');
    }
    return new Response(res.body ?? '', { status: res.status, headers });
  }

  // 真串流請求：將 NativeStreamHttp 事件即時轉接為標準 ReadableStream<Uint8Array>
  const requestId = crypto.randomUUID();
  const encoder = new TextEncoder();

  let chunkHandle: NativePluginListenerHandle | null = null;
  let endHandle: NativePluginListenerHandle | null = null;
  let errorHandle: NativePluginListenerHandle | null = null;
  let cleanedUp = false;

  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await Promise.all([
      chunkHandle?.remove().catch(() => {}),
      endHandle?.remove().catch(() => {}),
      errorHandle?.remove().catch(() => {}),
    ]);
  };

  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
    },
    async cancel() {
      await plugin.cancelStream({ requestId }).catch(() => {});
      await cleanup();
    },
  });

  const onAbort = () => {
    void plugin.cancelStream({ requestId }).catch(() => {});
    if (controllerRef) {
      try {
        controllerRef.error(new DOMException('已中斷生成', 'AbortError'));
      } catch {
        // stream 可能已關閉
      }
    }
    void cleanup();
  };

  req.signal?.addEventListener('abort', onAbort, { once: true });

  chunkHandle = await plugin.addListener('streamChunk', (ev) => {
    if (ev.requestId !== requestId || !controllerRef) return;
    try {
      controllerRef.enqueue(encoder.encode(ev.chunk));
    } catch {
      // stream 已結束
    }
  });

  endHandle = await plugin.addListener('streamEnd', (ev) => {
    if (ev.requestId !== requestId) return;
    req.signal?.removeEventListener('abort', onAbort);
    if (controllerRef) {
      try {
        controllerRef.close();
      } catch {
        // stream 已關閉
      }
    }
    void cleanup();
  });

  errorHandle = await plugin.addListener('streamError', (ev) => {
    if (ev.requestId !== requestId) return;
    req.signal?.removeEventListener('abort', onAbort);
    const status = ev.status ?? 502;
    const err = new TransportError(
      status,
      extractReadableError(status, ev.body || ev.message || ''),
      ev.body || '',
    );
    if (controllerRef) {
      try {
        controllerRef.error(err);
      } catch {
        // stream 已關閉
      }
    }
    void cleanup();
  });

  try {
    await plugin.startStream({
      requestId,
      url: req.url,
      method,
      headers: req.headers ?? {},
      body: bodyStr,
    });
  } catch (err) {
    req.signal?.removeEventListener('abort', onAbort);
    await cleanup();
    throw err;
  }

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

/**
 * 統一傳輸抽象層：
 * - 桌機網頁環境：走本機代理 POST /api/proxy（完整透傳 SSE / ReadableStream）
 * - Android 原生環境：自動切換至 NativeStreamHttp 原生外掛，無 CORS 且支援真串流與取消
 */
export async function transportFetch(req: TransportRequest): Promise<Response> {
  if (isAndroidNative()) {
    return androidNativeTransportFetch(req);
  }

  const method = req.method ?? 'POST';
  const proxyPayload = {
    url: req.url,
    method,
    headers: req.headers ?? {},
    body: req.body,
    stream: Boolean(req.stream),
  };

  const response = await fetch('/api/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(proxyPayload),
    signal: req.signal,
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw new TransportError(
      response.status,
      extractReadableError(response.status, rawBody),
      rawBody,
    );
  }

  return response;
}

/**
 * 解析標準 SSE（text/event-stream）串流並逐筆回呼 data payload。
 */
export async function readSseStream(
  response: Response,
  onData: (data: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.body) {
    throw new Error('伺服器未回傳可讀取的串流內容');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let eventDataLines: string[] = [];

  const flushEvent = () => {
    if (eventDataLines.length === 0) return;
    const payload = eventDataLines.join('\n').trim();
    eventDataLines = [];
    if (payload && payload !== '[DONE]') {
      onData(payload);
    }
  };

  const processLines = (lines: string[]) => {
    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') {
        flushEvent();
      } else if (line.startsWith('data:')) {
        eventDataLines.push(line.slice(5).trimStart());
      }
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException('已中斷生成', 'AbortError');
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      processLines(lines);
    }
    buffer += decoder.decode();
    if (buffer) {
      processLines(buffer.split('\n'));
    }
    flushEvent();
  } finally {
    reader.releaseLock();
  }
}
