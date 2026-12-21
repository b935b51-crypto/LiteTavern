package com.litetavern.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 輕量無第三方相依之 Android 原生 HTTP 與真 SSE 串流外掛：
 * - 繞過 Android WebView CORS 限制，支援 Vertex AI / Gemini API 逐行即時串流
 * - 嚴格禁止將任何 Request Headers（如 x-goog-api-key）寫入 Logcat
 */
@CapacitorPlugin(name = "NativeStreamHttp")
public class NativeStreamHttpPlugin extends Plugin {
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, HttpURLConnection> activeConnections = new ConcurrentHashMap<>();
    private final Set<String> cancelledIds = ConcurrentHashMap.newKeySet();

    private boolean isValidHttpUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim().toLowerCase();
        return trimmed.startsWith("https://") || trimmed.startsWith("http://");
    }

    private void applyRequestHeaders(HttpURLConnection conn, JSObject headersObj) {
        if (headersObj == null) return;
        Iterator<String> keys = headersObj.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            String value = headersObj.getString(key);
            if (key != null && value != null) {
                conn.setRequestProperty(key, value);
            }
        }
    }

    private String readAllStream(InputStream stream) throws IOException {
        if (stream == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            char[] buf = new char[4096];
            int n;
            while ((n = reader.read(buf)) != -1) {
                sb.append(buf, 0, n);
            }
        }
        return sb.toString();
    }

    @PluginMethod
    public void request(PluginCall call) {
        String urlStr = call.getString("url");
        if (!isValidHttpUrl(urlStr)) {
            call.reject("無效的請求網址，僅支援 http/https");
            return;
        }
        String method = call.getString("method", "POST");
        JSObject headersObj = call.getObject("headers");
        String body = call.getString("body");

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr.trim());
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method.toUpperCase());
                conn.setConnectTimeout(30_000);
                conn.setReadTimeout(120_000);
                conn.setDoInput(true);
                applyRequestHeaders(conn, headersObj);

                if (!"GET".equalsIgnoreCase(method) && body != null) {
                    conn.setDoOutput(true);
                    byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                        os.flush();
                    }
                }

                int status = conn.getResponseCode();
                InputStream respStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String respBody = readAllStream(respStream);

                JSObject respHeaders = new JSObject();
                Map<String, List<String>> headerFields = conn.getHeaderFields();
                if (headerFields != null) {
                    for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                        if (entry.getKey() != null && entry.getValue() != null && !entry.getValue().isEmpty()) {
                            respHeaders.put(entry.getKey(), entry.getValue().get(0));
                        }
                    }
                }

                JSObject result = new JSObject();
                result.put("status", status);
                result.put("headers", respHeaders);
                result.put("body", respBody);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "原生 HTTP 請求失敗");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void startStream(PluginCall call) {
        String requestId = call.getString("requestId");
        String urlStr = call.getString("url");
        if (requestId == null || requestId.trim().isEmpty()) {
            call.reject("缺少 requestId");
            return;
        }
        if (!isValidHttpUrl(urlStr)) {
            call.reject("無效的串流網址，僅支援 http/https");
            return;
        }
        String method = call.getString("method", "POST");
        JSObject headersObj = call.getObject("headers");
        String body = call.getString("body");

        // 立即回應 startStream，後續透過 streamChunk / streamEnd / streamError 即時派發事件
        call.resolve();

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                if (cancelledIds.contains(requestId)) {
                    return;
                }
                URL url = new URL(urlStr.trim());
                conn = (HttpURLConnection) url.openConnection();
                activeConnections.put(requestId, conn);

                conn.setRequestMethod(method.toUpperCase());
                conn.setConnectTimeout(30_000);
                // 串流等待模型思考與輸出期間不設短讀取逾時
                conn.setReadTimeout(0);
                conn.setDoInput(true);
                applyRequestHeaders(conn, headersObj);

                if (!"GET".equalsIgnoreCase(method) && body != null) {
                    conn.setDoOutput(true);
                    byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                        os.flush();
                    }
                }

                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    String errBody = readAllStream(conn.getErrorStream());
                    if (!cancelledIds.contains(requestId)) {
                        JSObject errEv = new JSObject();
                        errEv.put("requestId", requestId);
                        errEv.put("status", status);
                        errEv.put("message", "HTTP " + status + " 串流請求失敗");
                        errEv.put("body", errBody);
                        notifyListeners("streamError", errEv);
                    }
                    return;
                }

                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while (!cancelledIds.contains(requestId) && (line = reader.readLine()) != null) {
                        JSObject chunkEv = new JSObject();
                        chunkEv.put("requestId", requestId);
                        chunkEv.put("chunk", line + "\n");
                        notifyListeners("streamChunk", chunkEv);
                    }
                }

                if (!cancelledIds.contains(requestId)) {
                    JSObject endEv = new JSObject();
                    endEv.put("requestId", requestId);
                    notifyListeners("streamEnd", endEv);
                }
            } catch (Exception ex) {
                if (!cancelledIds.contains(requestId)) {
                    JSObject errEv = new JSObject();
                    errEv.put("requestId", requestId);
                    errEv.put("status", 502);
                    errEv.put("message", ex.getMessage() != null ? ex.getMessage() : "原生串流連線異常");
                    errEv.put("body", "");
                    notifyListeners("streamError", errEv);
                }
            } finally {
                activeConnections.remove(requestId);
                cancelledIds.remove(requestId);
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void cancelStream(PluginCall call) {
        String requestId = call.getString("requestId");
        if (requestId != null && !requestId.trim().isEmpty()) {
            cancelledIds.add(requestId);
            HttpURLConnection conn = activeConnections.remove(requestId);
            if (conn != null) {
                executor.execute(conn::disconnect);
            }
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        for (HttpURLConnection conn : activeConnections.values()) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
                // 忽略清理階段例外
            }
        }
        activeConnections.clear();
        cancelledIds.clear();
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
