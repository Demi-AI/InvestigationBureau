# 幻覺調查局（AI Hallucination Investigation Bureau）

> 一款「抓 AI 幻覺」的第一人稱 3D 教育遊戲：玩家扮演調查員，核對 **AI 生成的幻覺報告** 與 **論文原文**，
> 把報告裡所有與原文不符的敘述勾出來，最後接受圓桌訪談追問。計分與標準答案由固定規則管理，LLM 只負責切分／生成／追問，不碰評分。

---

## 一、專題動機與目標

- 課程要求：「請各組不要只做一個聊天機器人」——本專案的核心功能是**可實際操作的核對遊戲**，不是問答 bot。
- 教學目標：讓玩家親眼看見「AI 幻覺長什麼樣」（虛構引用、捏造統計、過度推論……），並練習**逐句查證**的習慣。
- 差異化：文獻上「抓 AI 幻覺」的課堂練習多以作業呈現（見 AGENT.md 附錄研究），本專案把它做成**遊戲化關卡＋圓桌追問＋歷史紀錄**的完整循環。

## 二、遊戲流程（核心功能）

1. **前導教材**（`src/features/prequel/`）：鑑識教官講解「什麼是 AI 幻覺」（定義＋五類型＋案例），分頁推進；看完才能進入遊戲。3D 桌面也有「📖 什麼是 AI 幻覺」按鈕可隨時重看（含離開／返回）。
2. **開場兩段指引**：一進遊戲手指先指「📖 什麼是 AI 幻覺」教材（先了解幻覺再辦案）；讀完關閉後才改指調查電腦（上傳）。讀教材中手指收起不打斷閱讀。
3. **3D 場景／第一人稱**（`src/scene/`）：桌面熱點（電腦＝上傳論文、黑板＝核對、圓桌＝訪談、資料室電腦＝採證結果），支援第一人稱漫遊與準星互動；**場景切換一律由玩家點上方頁簽**（調查局本部／資料室／教室），系統只出手指＋文字引導、不自動切場景。
4. **上傳論文**（`.txt`／`.md`／`.pdf`）：PDF 三層讀取（見五、PDF 管線）。
5. **教室黑板雙欄核對**（`src/features/paperflow/`）：左欄＝原文摘取段、右欄＝AI 幻覺報告（同覆蓋、可逐句核對）；**證物袋為複選**——玩家要把報告裡所有錯誤敘述勾出來；漏選或誤選都算錯。指導教授立繪站視窗旁（3D 立體舞台：聚光＋底座＋浮動）。
6. **資料室結果報告**（`ResultWindow`）：檔案管理員立繪在旁；答錯處數分級＋逐段明細（漏選／誤選／正確答案／解說）。
7. **圓桌訪談追問**（`WrongInterview`）：看完結果按 × 關閉 → 手指引導點「調查局本部」頁簽回調查室 → 再引導點圓桌 → 才跳出追問視窗；答錯段落由教官／指導教授／檔案管理員輪流追問，**左邊立繪隨提問者切換**（指導教授在左側時鏡像面向右）；追問時附上原文與 AI 報告再核一次；回答後給正確答案＋解說。**自由追問**：玩家可自己打字提問（「為什麼 opt-3 是錯的？」），NPC 用角色口吻回答、**只用繁體中文**、**必須引用原文摘取段**作為判讀依據；問答記錄顯示在視窗裡。
8. **歷史紀錄**（`src/features/history/`）：localStorage 持久化；明細可展開／收合；右下角單筆清除＋工具列清空全部；**不計算平均得分**。

**指引與提示慣例**：

- 手指**點到目標即消失**，直到下一步指新目標才再出現；提示盒按 × 後 15 秒內不重彈（跟隨間隔不會讓 × 失效）。
- 視窗內所有場景操作按鈕（前往教室／點黑板／前往資料室／點電腦／返回調查室）皆為**純提示、不可點擊**——實際操作回到 3D 頁簽與熱點。

## 三、AI 幻覺報告怎麼產生（LLM 管線）

- **模型路徑**：`server.tsx` 把 `Skill/reference/hallucinator.md`（含「真實 AI 幻覺報告」風格規範：宏稱開場＋連接詞鏈＋假引用掛真期刊＋假統計整套自洽＋泛化結尾、不寫 limitation）當 system prompt，送上游 LLM 改寫摘取段，並要求回傳 `errors`（埋入的幻覺敘述）。
- **Fallback 路徑**（模型熔斷／逾時時）：`hallucinateFallback`（`src/data/paper-flow.tsx`）用摘取段句子＋連接詞揉成報告主體，雷句（虛構引用／捏造統計／過度推論）插在句間，覆蓋與左欄相同、可核對。
- **證物袋選項**：`evidenceFallback` 以 `errors`（正確項）＋摘取段中確實存在的敘述（干擾項）生成複選選項；位置輪動避免正確答案固定在前。
- **逐段並行生成**：幻覺報告改逐段呼叫模型（並發 3）——單呼叫整批產出輸出 token 過大、推理模型耗數分鐘；並行後總時間≈最慢一波，單段失敗只走該段 fallback。
- **maxTokens 預算**：推理型模型要「先想完再寫」，token 給不夠會回空內容（曾因此觸發熔斷）。各端點：sections 6000／60s、hallucinate 逐段 6000／60s、evidence 5000／45s。
- **回應快取**：`/api/paper-hallucinate` 與 `/api/paper-evidence` 以輸入 sha256 快取——同一份檔案第二次起秒回；加上 OCR 快取，上傳速度穩定。**開機暖機請求已移除**（小 maxTokens 會被推理模型燒在內部推理回空內容、污染熔斷器）。
- **熔斷器**：**連續 2 次**模型失敗才斷路 60s 走 fallback（單次空回只讓該端點走 fallback，不封鎖整個 server）；啟動探測失敗**不計**熔斷。
- **幻覺類型六鍵**：`fake_source`／`unsupported`／`outdated`／`leap`／`cherry`／`sound`；模型自創的 type 會被歸位到六鍵（保留模型 aiText/errors）。
- **自由追問端點**（`POST /api/interview-ask`）：載入 `interviewer.md`＋自由提問契約（角色口吻、先回應問題、指出判讀錯在哪、給正確答案依據）；回覆一律過 `toTraditional()` **強制繁體**、必須引用原文摘取段；模型若回 JSON 自動拆 `question` 欄、去除 code fence；熔斷時走本地模板（同樣繁體＋引用原文）。

## 四、評分契約（固定規則，LLM 不碰）

- `CheckResult`：`{ sectionId, chosenIds[], missed[], extra[], correct }`——複選制；漏選或誤選皆不算全對。
- **答錯處數**＝各段（漏選＋誤選）總和；章節數／題數不同不影響分級。
- **等級**：A 選錯 0–2 個、B 3–4 個、C 5–7 個、D 8 個以上（A 最高）。
- 計分與標準答案全部在 `src/data/paper-flow.tsx` 與 `src/features/paperflow/flow.ts`。

## 五、PDF 三層讀取管線

1. `extractPdfWithPdfJs`（CDN 載入 pdf.js 3.11.174）：吃 CID／ToUnicode／UTF-16。
2. `extractPdfTextDeep`：解 FlateDecode＋字面／十六進位／TJ 的深層抽取。
3. CJK 比例 <5% 時 → `POST /api/pdf-ocr`（macOS Vision，`server/ocr-pdf.swift` 編譯為 `server/.ocr-pdf-bin`）；**sha256(bytes)+maxPages 快取**；平行 OCR（`DispatchQueue.concurrentPerform`＋NSLock）。
- 守衛：強字元（英數/CJK/假名）比例 ≥0.5 才算可讀；server 端 `/api/paper-sections` 有二攔截（400）。
- 限制：OCR 只取前 `maxPages`（預設 25、上限 40）頁。

## 六、目錄結構

```
src/
  main.tsx                進入點（集中 import 全部 CSS）
  view/App.tsx            HUD、對話列、證物袋、結案面板、教材檢視模式
  scene/                  3D 場景（scene3d.tsx／SceneMount／scene3d.css）
  features/
    prequel/              前導教材（Prequel、guide-logic、hallucination-intro）
    paperflow/            核心遊戲（BlackboardWindow／EvidenceBag／WrongInterview／ResultWindow／flow.ts）
    history/              歷史紀錄（HistoryPanel、history.tsx）
  data/
    paper-flow.tsx        契約＋fallback（segment／hallucinate／evidence）＋gradeOf
    ai-hallucination.tsx  前導教材資料（HALLUCINATION_INTRO）
server/
  server.tsx              所有端點＋熔斷器＋OCR 呼叫＋.env 讀取
  ocr-pdf.swift           macOS Vision OCR 原始碼
  simp2trad.tsx           簡繁轉換工具
Skill/reference/          五個 LLM 工具 prompt（server loadTool() 讀取）
  paper-reader.md         切分論文
  hallucinator.md         生成幻覺報告（含真實報告風格規範）
  evidence-maker.md       證物袋選項（複選契約）
  wrong-summarizer.md     錯題摘要
  interviewer.md          圓桌追問
scripts/
  cdp-shots.mjs           CDP 實機截圖腳本（headless Chrome 玩一遍流程逐步截圖）
assets/presentation2/     簡報用實機截圖（JPEG）
幻覺調查局_專題簡報.html  自包含專題簡報（七章節＋圖示＋14 張實機截圖，離線雙擊開）
tests/                    node --test（tsx 跑 .tsx）
AGENT.md                  協作契約與工具使用說明
```

## 七、API 端點

| 端點 | 用途 |
|---|---|
| `POST /api/paper-sections` | 切分論文（模型或 fallback）；帶 `text` 或 PDF bytes |
| `POST /api/paper-hallucinate` | 生成幻覺報告＋`errors`（模型或 fallback） |
| `POST /api/paper-evidence` | 生成證物袋複選選項（模型或 fallback） |
| `POST /api/interview-wrong` | 圓桌追問一輪（model 或本地備援） |
| `POST /api/interview-ask` | 玩家自由提問、NPC 角色口吻回答（強制繁體＋引用原文） |
| `POST /api/pdf-ocr` | macOS Vision OCR（sha256 快取） |

## 八、開發指令

```bash
npm start                 # vite build && tsx server/server.tsx（port 4277）
npx tsx server/server.tsx # 只跑 server
npx vite build            # 前端 build（會清空 dist/）
npx tsc -b --force        # 型別檢查
npx tsx --test tests/*.test.tsx   # 測試（目錄寫法會 ERR_UNSUPPORTED_DIR_IMPORT）
```

- `.env`：`LLM_ENDPOINT`／`LLM_MODEL`／`LLM_API_KEY`／`PORT`（**不入版控**）。
- 重啟前：`lsof -ti :4277 | xargs kill`。
- 改 OCR 源碼後需重編：`swiftc server/ocr-pdf.swift -o server/.ocr-pdf-bin`。

## 九、慣例與限制

- 全專案 `.ts`／`.tsx`＋`.css`；**產出文字一律繁體中文**（偵測腳本 `/tmp/simplified-scan.mjs`，`server/simp2trad.tsx` 與部分測試的偵測字集為既定例外）。
- 事件契約（window CustomEvent）：`ib:prequel-done`、`ib:scene-change`、`ib:paper-uploaded`、`ib:section-checked`、`ib:flow-grade`、`ib:interview-wrong`、`ib:interview-speaker`（提問者切換、dock 立繪跟著換）、`ib:firstperson`、`ib:show-teach`、`ib:history`、`ib:flow-state`、`ib:scene-hint`、`ib:close-paper`、`scene:item`、`ib:talk`、`ib:board`、`ib:roundtable`。
- 命名慣例：**資料室**（不寫圖書館）、**指導教授**（不寫教師）、調查局本部＝調查室（hub）。
- localStorage 鍵：`hbi-prequel-done`、`hbi-history`。
- 已知限制：`assets/characters/` 無 `archivist.webp`（3D 與結果頁沿用 `instructor.webp`）；圓桌三角色追問頭像為 emoji；上游 LLM 為推理型模型，單段約 10–35 秒（並發 3、timeout 60s）；同一檔案第二次上傳因快取約 1 秒。

## 十、附錄：研究來源（幻覺報告風格規範）

- Walters & Wilder 2023（Sci Rep）：LLM 文獻回顧 55% 引用捏造；假文章 98% 掛真期刊名；卷期頁錯占大頭。
- Gao et al. 2023（npj Digit Med）：ChatGPT 摘要「completely generated data」但數量級合理。
- Mata v. Avianca（2023）：捏造判例連同精確 reporter 引用；被追問時否認捏造。
- 教育用例：arXiv 2506.00050（僅 20% 學生抓到幻覺）、arXiv 2512.04109（課堂介入）、arXiv 2605.05472（AI 錯誤當學習夥伴）。