// 林教官 LLM 追問模組（llm.ts，純邏輯）：玩家提交核對後，教官依玩家選的證據、標記的類型與理由提出個人化追問。
// 計分與標準答案完全由 board.ts／case-data.ts 固定，本模組只負責追問，不影響任何評分。
// 本檔保留 SYSTEM_PROMPT 與 askInstructor 邏輯並 export；UI 與事件監聽
// （'ib:claim-answered'）已移至 InstructorFollowUp.tsx（React 元件）。
// 追問文字透過 setDisplayHandler 註冊的回呼送出（元件負責顯示）。

import { CASES } from '../../data/case-data.tsx';
import type { CaseData } from '../../types.tsx';

export const SYSTEM_PROMPT = `你是《幻覺調查局》遊戲中的「林教官」，一位嚴格但耐心的調查教官，正在指導學生核對 AI 報告。
規則：
1. 根據學生提交的核對結果（選的證據、標記的問題類型、寫的理由），提出一個簡短追問，引導他重新審視推理。
2. 追問必須在 60 字以內，繁體中文，口吻像真實教官：直接、專業、不客套。
3. 絕對不要說出正確答案（正確的類型、證據、結論都不能提）。
4. 只能依據學生提供的材料追問；不要引入新的案件事實或數字。
5. 若學生理由寫得好（有引用具體內容），可以追問更深層的推理邊界；若理由薄弱，追問他「你比對到原文哪一句？」。
6. 只輸出追問本身，不要引號、不要前綴、不要解釋。`;

/** 追問文字送出的回呼（由 UI 元件註冊；未註冊時追問文字僅忽略） */
let displayHandler: ((text: string) => void) | null = null;

/** 註冊追問文字顯示回呼（元件掛載時呼叫；傳入 null 取消註冊） */
export function setDisplayHandler(fn: ((text: string) => void) | null) {
  displayHandler = fn;
}

let lastController: AbortController | null = null;

/** 取出目前案件與該主張的原文（優先用靜態彙入的 CASES，相容舊的 window.__IB_CASE_DATA__ 機制） */
function findContext(claimId: string): { claimText: string; caseTitle: string } | null {
  try {
    const legacy = window.__IB_CASE_DATA__;
    const list: CaseData[] =
      legacy && Array.isArray(legacy.CASES) ? legacy.CASES : CASES;
    if (!list.length) return null;
    let level = 0;
    try {
      level = Number(JSON.parse(localStorage.getItem('hbi-v3') || '{}').level || 0);
    } catch {
      /* 讀不到進度就用案件一 */
    }
    const c = list[level] || list[0];
    const claim = (c.reportClaims || []).find((x) => x.id === claimId);
    if (!claim) return null;
    return { claimText: claim.text, caseTitle: c.title };
  } catch {
    return null;
  }
}

/** 顯示追問文字（截斷 200 字；委派給已註冊的 UI 回呼） */
function show(text: string) {
  if (displayHandler) displayHandler(text.slice(0, 200));
}

/** 依玩家核對內容組合提示詞並向 /api/chat 取得教官追問（'ib:claim-answered' 的 detail） */
export async function askInstructor(detail: any) {
  const { claimId, answer } = detail || {};
  if (!claimId || !answer) return;
  const ctx = findContext(claimId);
  const evidenceName =
    answer.evidence === 'archive'
      ? '校內試辦紀錄（一手資料）'
      : answer.evidence === 'catalog'
        ? '正式出版資料清單（索引資料）'
        : answer.evidence === 'report'
          ? 'AI 生成的採購報告'
          : '（未選）';
  const userMsg = `案件主張：「${ctx?.claimText || claimId}」\n學生選的證據：${evidenceName}\n學生標記的問題類型：${answer.type || '（未選）'}\n學生寫的理由：${answer.reason}\n請提出一個追問。`;
  if (lastController) lastController.abort();
  lastController = new AbortController();
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: lastController.signal,
      body: JSON.stringify({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMsg },
        ],
        temperature: 0.7,
      }),
    });
    const data = await r.json();
    const text = (data?.choices?.[0]?.message?.content || '').trim();
    if (text) show(text);
  } catch (e) {
    if ((e as any).name !== 'AbortError') console.warn('LLM 追問失敗：', e);
  }
}