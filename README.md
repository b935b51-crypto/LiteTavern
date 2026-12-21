# LiteTavern

**LiteTavern** 是一款專為沉浸式中文角色扮演打造的**純本地優先（Local-First）**、**零雲端上傳**、支援 **Windows 單檔執行檔（`.exe`）** 與 **Android 原生 App（`.apk`）** 的輕量現代化 AI 酒館。

所有角色卡、對話紀錄、動態記憶快照、世界書與 API 金鑰皆完全儲存在使用者的本機裝置中，無需註冊帳號，也不經過任何第三方中繼伺服器。

---

## 核心特色

### 1. 隱私優先的跨平台架構
- **金鑰只留本機**：所有引擎的 API Key、Project ID 與端點皆只儲存於本機 IndexedDB。
- **桌機安全代理**：透過內建 Bun 本機伺服器（嚴格綁定 `127.0.0.1`，絕不對區網開放）轉發請求與 SSE 串流，嚴格不記錄任何認證標頭。
- **Android 原生無 CORS 真串流**：內建零第三方相依的 Capacitor 原生外掛 `NativeStreamHttpPlugin`，直接透過 `HttpURLConnection` 逐行派發 SSE 事件，解決 WebView CORS 與官方 HTTP 外掛緩衝無法即時逐字顯示的痛點，且嚴禁將請求標頭寫入 Logcat。
- **嚴格排除金鑰的跨裝置備份**：匯出 JSON 備份採用白名單與深層鍵名剝離雙重防護，絕不含任何 API Key、Project ID 或自訂 Base URL；匯入（合併或覆蓋）時也完整保留目標裝置既有的本機金鑰。

### 2. 完整支援 6 大 AI 引擎
在主對話、群組劇場、背景動態記憶更新與 AI 語意智慧挑卡中，全面統一支援：
- **Gemini API**（Google AI Studio）
- **Vertex AI**（支援 Express Mode、GCP Project + `global` 或區域端點）
- **OpenAI**（支援自訂相容端點、推理模型參數自動防呆）
- **Claude (Anthropic)**（原生 Messages API、`cache_control: ephemeral` Prompt Caching、自適應/預算思考與拒答診斷）
- **Grok (xAI)**（標準 Bearer 認證、支援 `reasoning_effort` 與思考內容分離）
- **本地 LLM**（Ollama / LM Studio / llama.cpp 等 OpenAI 相容端點；Android 原生端自動隱藏此選項，保留其餘 5 種雲端引擎）

### 3. 三層覆蓋式動態長期記憶 ＋ 關鍵事實卡 ＋ AI 語意智慧挑卡
- **三層分流架構**：
  1. 即時現況（`currentScene`、`characters` 動態性格/情緒/關係演化、`activeArcs` 進行中劇情線）
  2. 已結案里程碑（`resolvedMilestones`，附防重複約束語防止 AI 反覆重演舊橋段）
  3. 關鍵事實與歸檔庫（`archive`，主動記錄對外藉口、人物資訊差、秘密與重要約定，附口語/同義關鍵字防吃書）
- **AI 語意智慧挑卡**：送出主對話前可選由記憶模型依語意挑出最相關的事實卡（與釘選、關鍵字命中融合排序），無卡片時零成本跳過，逾時或異常時無縫降級不阻塞主對話。
- **時間線一致與完全開放自訂**：支援 Swipe（重骰）、截斷、使用者訊息「編輯並重新發出」與對話分支（Branch）時的記憶快照同步倒帶；三段記憶提示詞皆可於設定中檢視與自由覆寫。

### 4. 群組劇場（Group Chat）
- 支援從既有角色卡建立 **2～4 人**群組，內建「**女主 ＋ 女二**」、「**雙女主**」、「**自訂**」快速定位範本（`核心女主` / `女二` / `配角`），並支援單一成員「暫離場（靜音）」。
- **兩種演出模式即時切換**：
  - **獨立氣泡**：鎖定本回合單一發言角色防搶話，並顯示對應頭像與定位徽章。
  - **同台合演**：在單一回合內自然描寫所有在場角色的互動與對話。
- **三種回覆節奏**：`單人智慧回`、`雙人接力`（中斷時立即取消後續排隊角色，整組完成後才統一更新記憶）、`全手動點名`（點擊輸入框上方角色列即可隨時指定任意角色接話）。
- 自動聚合全域與所有群組成員綁定的世界書，並於動態記憶中獨立追蹤角色間的 `relationshipsWithOthers` 關係演變。

### 5. 專為長時間閱讀打磨的精簡工具
- **相容 SillyTavern 生態**：支援 PNG V2/V3 角色卡（含 `chara` / `ccv3` chunk 與多開場白）及標準 Lorebook JSON 匯入匯出。
- **4 區塊 Prompt Caching 友善管線**：將靜態前綴（Main Prompt、角色卡/群組陣容、人設、常駐世界書）置於區域 1，動態記憶與觸發世界書置於區域 2，歷史對話置於區域 3，PHI 置於區域 4，並提供「檢視最終 Prompt」即時檢查。
- **離線閱讀主題與排版引擎**：內建「經典深灰」、「暖墨書卷」、「純黑省電（OLED）」三套深色主題與完全離線的繁體中文無襯線/書卷明體堆疊，頂部 `Aa` 面板可即時微調字號、行距、段落間距與版心寬度（最高 1440px 或滿寬）。
- **無痛角色扮演輸入與排版**：支援 `()` / `（）` 動作神態與 `""` / `“”` / `〝〞` 話中強調雙色語意著色與「自動隱藏外框符號」（僅影響渲染，絕不改動原文）；輸入框上方內建可收合的快捷標點符號列（成對符號支援游標置中與反白包覆）。
- **精簡脫敏錯誤診斷與安全還原**：主對話或背景記憶失敗／遭安全過濾攔截時，可一鍵複製或匯出僅含本次請求片段的 `.md` 診斷報告（嚴格剝離金鑰與圖片 Base64）；設定內提供兩段式防呆「一鍵初始化全部設定與提示詞」（預設完整保留 API 金鑰與所有創作資料）。

---

## 快速開始

### 一般玩家使用

#### Windows 桌機（單檔執行檔）
1. 取得編譯完成的 `dist-bin/LiteTavern.exe`（不需安裝 Node.js 或其他相依套件）。
2. 直接雙擊 `LiteTavern.exe`，程式會啟動本機 `127.0.0.1:3847` 並自動開啟瀏覽器（若已有實例在執行，會直接開啟既有視窗而不重複啟動）。
3. 點擊右上角「設定」→「AI 引擎」，選擇任一引擎並填入 API Key（或本地 LLM Base URL），點擊「測試連線」確認後即可開始對話。

#### Android 手機（APK）
1. 將 `dist-bin/LiteTavern-debug.apk` 傳送至 Android 手機並安裝（允許安裝未知來源應用程式）。
2. 開啟 App 後至「設定」→「AI 引擎」，從 5 種雲端引擎（Gemini / Vertex AI / OpenAI / Claude / Grok）中擇一填入 API Key 即可使用。

#### 桌機 ↔ Android 跨裝置無金鑰同步
1. 在來源裝置開啟「設定」→「資料備份」→ 點擊「**匯出無金鑰備份檔（JSON）**」（Android 端會透過系統分享匯出）。
2. 將 `LiteTavern-backup-YYYYMMDD-HHMM.json` 傳至另一台裝置（此檔案不含任何 API Key 或連線端點）。
3. 在目標裝置開啟「設定」→「資料備份」→ 選擇該 JSON 檔，確認摘要後選擇「**安全合併匯入**」或「**完整覆蓋匯入**」即可完成同步（目標裝置原有的 API Key 均完整保留）。

---

### 開發者建置與執行

#### 環境需求
- **Node.js**：v20 以上
- **Bun**：v1.2 以上（用於本機代理伺服器與編譯單檔 `LiteTavern.exe`）
- **選配（僅編譯 Android APK 需要）**：JDK 21（`JAVA_HOME`）與 Android SDK（`ANDROID_HOME` / `ANDROID_SDK_ROOT`）

#### 常用指令
```bash
# 安裝相依套件
npm install

# 同時啟動 Vite 前端開發伺服器與 Bun 本機代理（127.0.0.1）
npm run dev

# 執行 TypeScript 型別檢查
npm run typecheck

# 執行 Vitest 單元測試
npm test

# 建置前端靜態資源（dist/）
npm run build

# 打包單檔執行檔（輸出至 dist-bin/LiteTavern.exe）
npm run build:exe

# 同步前端至 Capacitor Android 專案
npm run android:sync

# 以 Android Studio 開啟原生專案（選用）
npm run android:open

# 一鍵建置並透過 Gradle 編譯 Debug APK（輸出至 dist-bin/LiteTavern-debug.apk）
npm run build:apk
```

---

## 各 AI 引擎設定與注意事項

| 引擎 | 認證方式 / 必要欄位 | 預設端點 / 備註 |
| :--- | :--- | :--- |
| **Gemini API** | `API Key`（`x-goog-api-key`） | `https://generativelanguage.googleapis.com/v1beta`。支援一鍵分頁抓取支援 `generateContent` 的模型；支援 `BLOCK_NONE` / `OFF` 安全過濾與自動區分 Gemini 2.5（`thinkingBudget`）與 3/4（`thinkingLevel`）思考設定。 |
| **Vertex AI** | `API Key`、選填 `Project ID`、`Region` | `Project ID` 留空走 **Express Mode**；填寫 `Project ID` 且 `Region` 為 `global` 時使用 `https://aiplatform.googleapis.com`（不會誤拼為 `global-aiplatform`），其餘區域自動帶入 `{region}-aiplatform.googleapis.com`。 |
| **OpenAI** | `API Key`（`Bearer`）、可自訂 `Base URL` | 預設 `https://api.openai.com/v1`。統一送出 `max_completion_tokens`；推理模型（`o1` / `o3` / `o4` / `gpt-5` / `gpt-6`）自動省略 `temperature` 與 `top_p` 避免 400 錯誤，`reasoning_effort` 為 `default` 時完全省略。 |
| **Claude (Anthropic)** | `API Key`（`x-api-key`）、可自訂 `Base URL` | 預設 `https://api.anthropic.com`（自動處理結尾 `/` 或 `/v1`）。強制帶入 `anthropic-version: 2023-06-01` 與原生 `cache_control: ephemeral`；Claude 4.7+/5+ 或啟用思考模式時自動省略 `temperature` 與 `top_p`，舊版模型僅送 `temperature`；完整解析 `thinking_delta` 與 `stop_reason: refusal` 診斷。 |
| **Grok (xAI)** | `API Key`（`Bearer`）、可自訂 `Base URL` | 預設 `https://api.x.ai/v1`（可改為 `https://api.grok.com/v1` 等端點）。支援 `reasoning_effort` 與自動將 `delta.reasoning_content` 分離至折疊思考區。 |
| **本地 LLM** | `Base URL`、選填 `API Key` | 預設 `http://127.0.0.1:11434/v1`（Ollama / LM Studio / llama.cpp）。預設僅於 `index 0` 放唯一 `system` 並將 PHI 併入最後 `user` 尾端；另提供「允許尾端 system 傳送 PHI」與「嚴格角色交替（相容 Gemma / Mistral）」兩組 Jinja 模板相容開關。僅桌機／網頁版顯示，Android 端自動隱藏。 |

---

## 專案架構與安全隱私說明

### 目錄結構
```text
LiteTavern/
├── src/
│   ├── components/         # React UI（聊天室、群組劇場、記憶抽屜、世界書、設定、排版面板等）
│   ├── db/                 # Dexie.js IndexedDB v3 資料庫與預設設定正規化
│   ├── services/
│   │   ├── providers/      # 6 大 AI 引擎實作（googleShared / openaiCompatibleShared / openai / claude / grok / local）
│   │   ├── promptBuilder.ts        # 4 區塊 Prompt Caching 友善管線（單人 + 群組）
│   │   ├── groupChatService.ts     # 群組選角、陣容前綴與本回合導演指令
│   │   ├── memoryService.ts        # 三層記憶快照解析、倒帶、鎖定保護與歸檔融合
│   │   ├── memoryUpdater.ts        # 背景差分記憶更新器
│   │   ├── memoryArchiveSelector.ts # AI 語意智慧挑卡與逾時降級
│   │   ├── lorebookService.ts      # 世界書過濾與 SillyTavern JSON 匯入匯出
│   │   ├── backupService.ts        # 白名單無金鑰備份與還原
│   │   ├── errorDiagnostic.ts      # 精簡脫敏 .md 錯誤診斷報告
│   │   └── transport.ts            # 統一傳輸抽象層（本機 /api/proxy ↔ Android NativeStreamHttp）
│   ├── store/              # Zustand 全域狀態管理（useTavernStore）
│   └── types/              # TypeScript 核心型別定義
├── server/                 # Bun 本機靜態資源與 127.0.0.1 /api/proxy 代理伺服器
├── android/                # Capacitor Android 原生專案與 NativeStreamHttpPlugin.java
├── scripts/                # 開發啟動與 .exe / .apk 一鍵打包腳本
└── tests/                  # Vitest 單元測試套件
```

### 資料流向與安全保證
1. **資料落地**：所有創作資料、記憶快照與設定均存放於本機瀏覽器／WebView 的 IndexedDB，專案本身沒有任何遠端後端或遙測分析。
2. **請求路徑**：
   - 桌機版：前端 → `http://127.0.0.1:{port}/api/proxy` → 使用者選擇的官方 AI API 或本機推論伺服器。
   - Android 版：前端 → `NativeStreamHttpPlugin.java`（原生 `HttpURLConnection`）→ 使用者選擇的官方雲端 AI API。
3. **敏感資訊隔離**：備份檔匯出與錯誤診斷 `.md` 皆通過白名單與正規表示式雙重剝離，防止 API Key、Project ID、Base URL、Authorization Header 與圖片 Base64 外洩。

---

## 免責聲明與授權條款

- LiteTavern 僅為純本機前端客戶端工具，使用者須自行準備並妥善保管各 AI 服務供應商之 API 金鑰，並遵守對應服務商之使用條款與當地法規。
- 本專案採用 **[MIT License](./LICENSE)** 開源授權，詳情請參閱根目錄 `LICENSE` 檔案。
