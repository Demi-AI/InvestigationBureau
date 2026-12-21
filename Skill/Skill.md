# Skill：幻覺調查局的 LLM 工具索引

本資料夾的 `reference/` 放了五個工具 prompt（.md 檔）。server（`server/server.tsx`）
用 `loadTool('<name>')` 讀取對應檔案當 system prompt；前端不直接讀。
每個工具的輸出契約固定（見各 .md 與 `src/data/paper-flow.tsx`），**計分與標準答案由
前端固定規則管理，LLM 不碰評分**。

## reference/ 工具清單

| 工具 | 檔 | 什麼時候用、做什麼 |
|---|---|---|
| 論文精讀與章節區分 | `reference/paper-reader.md` | 玩家上傳論文後**第一個**跑：先把整篇論文精讀細讀過一遍，再按論文自身的章節結構區分成若干部分（常見為緒論／簡介、文獻回顧、研究方法、討論與限制、結論、參考文獻，**但不固定**——中英文論文都要能讀能分析，以論文實際結構為準）。區分結果呈現在黑板視窗**左半邊**：論文有幾個部分，玩家就要核對幾次。 |
| AI 幻覺報告生成 | `reference/hallucinator.md` | 照 paper-reader 的**同一套區分範圍**，把每個部分改寫成「看起來像真的一樣、但含幻覺」的 AI 報告，呈現在黑板視窗**右半邊**（左右相對應、逐段核對）。每段埋 2–3 處幻覺並回傳 `errors`（幻覺敘述原文）。風格規範內嵌真實 AI 幻覺報告特徵（假引用掛真期刊、假統計整套自洽、泛化結尾、不寫 limitation）。 |
| 證物袋選項生成 | `reference/evidence-maker.md` | 從 AI 幻覺報告裡找出**哪些地方是錯的、正確答案是什麼**，做成證物袋的複選選項（正確項＝報告的錯誤敘述、干擾項＝原文支持敘述）。論文分成五部分就做五次；玩家勾出所有錯誤後按送出。 |
| 錯題摘要 | `reference/wrong-summarizer.md` | 整理玩家答錯的段落脈絡（漏選／誤選／正確答案），供圓桌追問的主持員引用。 |
| 圓桌追問 | `reference/interviewer.md` | 鑑識教官／教師／檔案管理員三人輪流追問答錯段落的台詞生成；附原文與 AI 報告再核一次。 |

## 使用順序（一局遊戲）

1. 上傳論文 → `paper-reader` 區分章節（左半邊）
2. → `hallucinator` 產幻覺報告（右半邊，與左相對應）
3. → `evidence-maker` 產證物袋複選選項（每部分一題）
4. 玩家逐段核對＋勾錯＋送出 → 前端計分（答錯率分級 A–D）
5. → `wrong-summarizer`＋`interviewer` 圓桌追問答錯段
6. 歷史紀錄存逐段明細

## 備註

- 工具 .md 只負責 prompt 與輸出契約；模型熔斷／逾時時 server 走 `src/data/paper-flow.tsx`
  的 fallback 模板（結構與工具契約一致）。
- 幻覺類型六鍵：`fake_source`／`unsupported`／`outdated`／`leap`／`cherry`／`sound`；
  模型自創的 type 會被歸位到六鍵。