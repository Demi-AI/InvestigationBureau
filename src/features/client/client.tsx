// client.ts — 委託人角色（幻覺調查局）：純資料與邏輯
// 學務組張組長：案件開始時交報告、用自然語言提出需求；結案時依分數給個別化總結。
// UI 已改寫為 React 元件 ClientDialog.tsx（import 本檔的 IB_CLIENT / CLIENT_INTROS /
// introFor / readLevel / summarize），DOM 前綴 ibc-，不 import dialog.ts。
// API：window.IBClient = { startIntro(level?), summary(result), isOpen() }
// 事件：監聽 'ib:case-start'（detail={level}）自動開場；監聽 'ib:board-done'（detail={total,max}）觸發結案總結。

// ---------- 純資料與邏輯（可在 node 測試） ----------

export const IB_CLIENT = {
  id: 'client-zhang',
  name: '張組長',
  title: '學務組組長',
  char: '張', // 文字徽章用字
  portrait: null, // 無立繪，一律走文字徽章
};

// 每案開場白不同：一句自然語言需求（request）＋案件背景（brief）。
// 鍵為案件索引：0＝案件一『失真的報告』、1＝案件二『片面的結論』。
export const CLIENT_INTROS = {
  0: {
    request:
      '這份 AI 整理的採購評估報告，我要拿去決定要不要全校採用。有人說裡面的數字對不上——你幫我把關，告訴我哪些能信、哪些不能。',
    brief:
      '學伴 AI 在校內試辦了一段時間，這份報告是 AI 根據試辦資料自動整理出來的。我只要三樣東西：每項主張背後的原始資料、核對的結果，還有你的判斷。',
  },
  1: {
    request:
      'AI 幫學校擬了一份新菜單的餐飲建議，我要據此決定要不要全面改版。有人說它只揀好聽的講——你幫我把關，哪些結論其實站不住腳。',
    brief:
      '這份建議書是 AI 依問卷和試辦紀錄整理的，資料本身都是真的，但結論是 AI 自己下的。我要知道：它有沒有漏掉不利的部分。',
  },
};

export const DEFAULT_LEVEL = 0;

// 從 localStorage 'hbi-v3' 讀目前案件索引（無瀏覽器環境時回傳 0）
export function readLevel(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_LEVEL;
  try {
    const raw = JSON.parse(localStorage.getItem('hbi-v3'));
    const lv = raw && typeof raw.level === 'number' ? raw.level : DEFAULT_LEVEL;
    return lv === 1 ? 1 : DEFAULT_LEVEL;
  } catch {
    return DEFAULT_LEVEL;
  }
}

// 取某案件的開場白內容（越界時退回案件一）
export function introFor(level?: number | string): { level: number; client: typeof IB_CLIENT; request: string; brief: string } {
  const lv = Number(level) === 1 ? 1 : DEFAULT_LEVEL;
  return { level: lv, client: IB_CLIENT, ...CLIENT_INTROS[lv] };
}

export const TOTAL_DEFAULT = 3;

// 結案分數正規化：接受 {score|total|correct, max}，score 視為答對數
export function normalizeResult(result: any): { score: number; max: number } {
  const r = result && typeof result === 'object' ? result : {};
  const max = Number.isFinite(+r.max) && +r.max > 0 ? Math.floor(+r.max) : TOTAL_DEFAULT;
  const candidates = [r.score, r.total, r.correct]
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const raw = candidates.length ? candidates[0] : 0;
  const score = Math.max(0, Math.min(max, Math.floor(raw)));
  return { score, max };
}

/** 三檔總結輸出：tier＝full/partial/low，分數入文 */
export interface SummaryResult {
  tier: 'full' | 'partial' | 'low';
  score: number;
  max: number;
  text: string;
}

// 三檔總結：全對 full／部分 partial／低分 low（分數入文，口語化、委託人口吻）
export function summarize(result: any): SummaryResult {
  const { score, max } = normalizeResult(result);
  if (score >= max) {
    return {
      tier: 'full',
      score,
      max,
      text: `核對結果 ${score} / ${max}，每項判斷都有證據撐腰——看來這份報告可以放心送出去了，多虧你。`,
    };
  }
  if (score * 2 >= max) {
    return {
      tier: 'partial',
      score,
      max,
      text: `${score} / ${max}，有幾項我還不放心。你標出來的那幾處我去追問，其餘的先照你的判斷處理。`,
    };
  }
  return {
    tier: 'low',
    score,
    max,
    text: `唉，這報告要是直接採納就麻煩了……目前只核對到 ${score} / ${max}，我還是請你再把證據看一遍。`,
  };
}