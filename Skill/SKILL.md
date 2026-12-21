# Skill.md — 論文核對流程的五個工具

《幻覺調查局》「玩家上傳論文→AI 產出幻覺報告→玩家核對→圓桌追問」流程使用五個 LLM 提示詞工具。每個 `.md` 由 `server/server.tsx` 以 `fs.readFile` 讀入，當作對應端點的 system prompt。

## 工具清單

| 工具 | 路徑 | 用途 | 何時呼叫 |
| --- | --- | --- | --- |
| 論文精讀員 | [reference/paper-reader.md](reference/paper-reader.md) | 精讀玩家上傳的論文，依實際章節結構切分（中英文論文皆可） | 玩家上傳論文後，`POST /api/paper-sections` |
| AI 幻覺製造機 | [reference/hallucinator.md](reference/hallucinator.md) | 對每個章節產出「看似有據但埋了一處幻覺」的報告版本，並標註幻覺類型 | 切分完成後，`POST /api/paper-hallucinate` |
| 證物袋管理員 | [reference/evidence-maker.md](reference/evidence-maker.md) | 為每個章節出一題核對題：4 選項、恰好 1 個正確，正確答案可從原文核實 | 幻覺報告產出後，`POST /api/paper-evidence` |
| 錯題整理員 | [reference/wrong-summarizer.md](reference/wrong-summarizer.md) | 整理玩家勾選錯誤（哪些部分、哪些選項、正確答案、弱點歸納），供圓桌訪談 LLM 引用 | 玩家完成核對、進入圓桌訪談前 |
| 圓桌追問主持員 | [reference/interviewer.md](reference/interviewer.md) | 鑑識教官／教師／檔案管理員輪流追問答錯的題目、給重新判讀選項，全數通過後恭喜玩家 | 圓桌訪談每一輪，`POST /api/interview-wrong` |

## 使用順序

上傳 → 切分（工具一）→ 幻覺（工具二）→ 證物（工具三）→ 玩家核對 → 計分（`gradeOf`，固定規則）→ 錯題整理（工具四）→ 圓桌追問（工具五）。

## 注意

- 標準答案與計分規則固定在 [src/data/paper-flow.tsx](src/data/paper-flow.tsx)，**LLM 不碰計分**。
- 任何工具的 LLM 呼叫失敗一律走 fallback 模板（同檔案內的 `segmentFallback`／`hallucinateFallback`／`evidenceFallback`），流程不中斷。