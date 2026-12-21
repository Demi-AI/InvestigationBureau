// board.ts — 幻覺調查局：報告主張核對＋證據板（純計分邏輯）
// 玩法：點報告中的主張 → 配對原始資料 → 標記問題類型 → 寫理由 → 三軸計分
// 計分：證據選對 +1、類型標對 +1、理由含關鍵字 +1（每項主張 0-3 分）
// 說明：UI 已改寫為 React 元件 BoardPanel.tsx（import 本檔的 scoreClaim）；
//       本檔只保留可測試的純函式，不做任何 DOM 操作、不註冊 window.IBBoard。

import type { ClaimScore } from '../../types.tsx';

// ---------------------------------------------------------------------------
// 純函式：計分（測試直接使用，不碰 DOM）
// ---------------------------------------------------------------------------

// 核對反饋組字：只描述三個面向的對錯，不透露正確類型或正確證據
function buildFeedback({ evidenceOk, typeOk, reasonOk }: { evidenceOk: boolean; typeOk: boolean; reasonOk: boolean }): string {
  if (!evidenceOk && !typeOk && !reasonOk) {
    return '三個面向都還對不上。先回到報告原句，逐份打開原始資料，注意每份資料實際測量了什麼、沒有測量什麼。';
  }
  const parts: string[] = [];
  parts.push(
    evidenceOk
      ? '證據選對了，這份原始資料正是核對這句話該看的材料。'
      : '證據再想想——換一份原始資料交叉比對，確認它的內容涵蓋範圍與測量方式。'
  );
  parts.push(
    typeOk
      ? '問題類型標得準。'
      : '類型再想想——這句話錯在引用核實不了，還是內容對不上、範圍被擴大？'
  );
  parts.push(
    reasonOk
      ? '理由寫到了關鍵處，讓核對結果站得住腳。'
      : '理由裡試著點出原始資料的具體內容，例如數字、範圍或引用對象。'
  );
  return parts.join('');
}

// answer: { evidence, type, reason }；claim: { id, type, evidenceId, keywords:[...] }
// 回傳 { evidenceOk, typeOk, reasonOk, score, feedback }
export function scoreClaim(answer: any, claim: any): ClaimScore {
  const a = answer || {};
  const c = claim || {};
  const reason = String(a.reason ?? '').trim();
  const keywords: string[] = Array.isArray(c.keywords) ? c.keywords : [];

  const evidenceOk = !!a.evidence && a.evidence === c.evidenceId;
  const typeOk = !!a.type && a.type === c.type;
  const reasonOk =
    reason.length > 0 &&
    keywords.some((k) => typeof k === 'string' && k.length > 0 && reason.includes(k));

  const score = (evidenceOk ? 1 : 0) + (typeOk ? 1 : 0) + (reasonOk ? 1 : 0);
  return { evidenceOk, typeOk, reasonOk, score, feedback: buildFeedback({ evidenceOk, typeOk, reasonOk }) };
}