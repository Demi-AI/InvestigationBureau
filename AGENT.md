# AGENT.md — 論文核對資料夾運作規則書

這個資料夾承載《幻覺調查局》的「玩家上傳論文→AI 產出幻覺報告→玩家核對→圓桌追問」流程。

## 資料結構

- 契約與 fallback：[src/data/paper-flow.tsx](src/data/paper-flow.tsx)（型別、`gradeOf` 計分、三個 fallback 模板）
- 後端端點：[server/server.tsx](server/server.tsx)（`/api/paper-sections`、`/api/paper-hallucinate`、`/api/paper-evidence`、`/api/interview-wrong`）
- **工具庫：[Skill/reference/](Skill/reference/)**——五個 LLM 提示詞工具（`.md`），server 以 `fs.readFile` 讀入，當作對應端點的 system prompt。工具索引與用法見下方。

## Skill/reference 五個工具：什麼時候用、怎麼用

server 的 `loadTool(name)` 會讀 `Skill/reference/<name>.md` 當 system prompt。每個工具綁定一個端點、對應流程的一步：

| # | 工具檔 | 什麼時候用 | 怎麼用 |
| --- | --- | --- | --- |
| 1 | [paper-reader.md](Skill/reference/paper-reader.md) 論文精讀員 | **玩家上傳論文後**（流程第一步） | 前端送 `POST /api/paper-sections`（body `{text}`）→ server 讀此檔當 system prompt，請模型依論文**實際章節結構**切分（中英文皆可），回 `{title, lang, sections}`。失敗走 `segmentFallback`。 |
| 2 | [hallucinator.md](Skill/reference/hallucinator.md) AI 幻覺製造機 | **切分完成後** | 前端送 `POST /api/paper-hallucinate`（body `{sections}`）→ 模型對每段產生「看似有據但埋了一處幻覺」的 `aiText`，並標註 `hallucinationType`（六種之一）。失敗走 `hallucinateFallback`。 |
| 3 | [evidence-maker.md](Skill/reference/evidence-maker.md) 證物袋管理員 | **幻覺報告產出後** | 前端送 `POST /api/paper-evidence`（body `{sections}`）→ 模型為每段出一題核對題：**4 選項、恰好 1 個 `correct`**、附 `explain`。失敗走 `evidenceFallback`。 |
| 4 | [wrong-summarizer.md](Skill/reference/wrong-summarizer.md) 錯題整理員 | **玩家完成核對、進入圓桌訪談前** | 把玩家的勾選結果（哪些段、選錯什麼、正確答案）整理成結構化摘要，供圓桌訪談的追問引用。 |
| 5 | [interviewer.md](Skill/reference/interviewer.md) 圓桌追問主持員 | **圓桌訪談每一輪** | 前端送 `POST /api/interview-wrong`（body `{paperTitle, wrongItems, speaker, history}`）→ 鑑識教官／教師／檔案管理員**輪流**追問玩家答錯的題，每輪給重新判讀選項；全部通過後輸出恭喜（`done: true`）。失敗走本地備援追問。 |

**使用順序**：上傳 → 切分（工具一）→ 幻覺（工具二）→ 證物（工具三）→ 玩家核對 → 計分（`gradeOf`，固定規則）→ 錯題整理（工具四）→ 圓桌追問（工具五）→ 恭喜。

## 什麼不能做

- **標準答案與計分固定**：`correct` 旗標、`gradeOf` 的分級規則（A 錯 0–2、B 錯 3–4、C 錯 5–7、D 錯 8+）都在 `src/data/paper-flow.tsx`，是契約的一部分，不可由模型動態改寫。
- **LLM 不碰計分**：模型只負責切分、生成幻覺版本、出題、整理錯題與追問；判定對錯與等級一律由前端用固定規則計算。
- **原文零修改**：工具一與 fallback 都不得改寫 `originalText`；幻覺只允許出現在 `aiText`。
- **fallback 是底線不是例外**：任何端點在模型未設定、逾時或輸出無效時都必須能靠模板完成回應，維持 `correct` 恰好 1 個、類型 key 合法等不變量。
- **契約不可改**：`PaperSection`、`SectionEvidence`、`CheckResult`、`Grade` 等型別與六種 `hallucinationType` key（`fake_source`／`unsupported`／`outdated`／`leap`／`cherry`／`sound`）固定，異動前先改主代理契約。
- 全部文字輸出使用**繁體中文**。