# AGENT.md — 論文核對資料夾運作規則書

這個資料夾承載《幻覺調查局》的「玩家上傳論文→AI 產出幻覺報告→玩家核對」流程。核心程式碼與工具如下：

- 契約與 fallback：[src/data/paper-flow.tsx](src/data/paper-flow.tsx)（型別、`gradeOf` 計分、三個 fallback 模板）
- 後端端點：[server/server.tsx](server/server.tsx)（`/api/paper-sections`、`/api/paper-hallucinate`、`/api/paper-evidence`）
- LLM 提示詞：[Skill/reference/](Skill/reference/)（五個工具的 `.md`，server 讀入當 system prompt）
- 工具索引：[Skill.md](Skill.md)

## 流程與四個工具的運用時機

1. **上傳後**：玩家貼上論文全文，前端送 `POST /api/paper-sections` → **工具一（paper-reader）** 依論文實際章節結構切分。
2. **切分**：拿到 `{title, lang, sections}` 後，送 `POST /api/paper-hallucinate` → **工具二（hallucinator）** 對每段產出埋了幻覺的 `aiText` 並標註 `hallucinationType`。
3. **幻覺**：接著送 `POST /api/paper-evidence` → **工具三（evidence-maker）** 為每段產生證物袋（4 選項、恰好 1 個 `correct`、附 `explain`）。
4. **核對**：玩家逐段比對原文與 AI 報告、選出問題選項；前端用 `evidence.options` 的 `correct` 旗標判定對錯，產生 `CheckResult[]`。
5. **計分**：以答錯題數呼叫 `gradeOf`（A 錯 0-2、B 錯 3-4、C 錯 5-7、D 錯 8+）。
6. **訪談**：核對結果交給 **工具四（wrong-summarizer）** 整理錯題摘要，供圓桌訪談 LLM 生成追問。

## 什麼不能做

- **標準答案與計分固定**：`correct` 旗標、`gradeOf` 的分級規則都在 `src/data/paper-flow.tsx`，是契約的一部分，不可由模型動態改寫。
- **LLM 不碰計分**：模型只負責切分、生成幻覺版本、出題與整理錯題；判定對錯與等級一律由前端用固定規則計算。
- **原文零修改**：工具一與 fallback 都不得改寫 `originalText`；幻覺只允許出現在 `aiText`。
- **fallback 是底線不是例外**：任何端點在模型未設定、逾時或輸出無效時都必須能靠模板完成回應，維持 `correct` 恰好 1 個、類型 key 合法等不變量。
- **契約不可改**：`PaperSection`、`SectionEvidence`、`CheckResult`、`Grade` 等型別與六種 `hallucinationType` key（`fake_source`/`unsupported`/`outdated`/`leap`/`cherry`/`sound`）固定，異動前先改主代理契約。
- **現有端點不動**：`/api/chat`、`/api/interview-round` 等既有行為維持原樣。
- 全部文字輸出使用**繁體中文**。