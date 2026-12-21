// casefeedback.ts — 幻覺調查局：個人化結案回饋卡（純前端、固定規則，不叫模型）
// 觸發：監聽 'ib:board-done'（detail={total,max,perClaim:[{id,score,correctType}]}），
//       延遲 800ms（讓委託人總結先出現）後從右下角弹出回饋卡（class 前綴 ibcf-）。
// 手動：window.IBCaseFeedback = { show(result), hide() }
// 依賴：window.IBBoard.answered（{ [claimId]: { answer:{evidence,type,reason},
//       result:{evidenceOk,typeOk,reasonOk,score,feedback} } }）——讀不到時降級寬容。
// 核心學習點：「相同結論、不同證據，分數不同」。
// 純函式 buildFeedback(boardDoneDetail, answeredMap) 可在 node 測試，不碰 DOM；
// 确定性：同輸入同輸出，無隨機、無時間、無外部狀態。

import './casefeedback.css';

// ---------------------------------------------------------------------------
// 純函式層（node 測試直接使用）
// ---------------------------------------------------------------------------

const LEARNING_TITLE = '相同結論、不同證據，分數不同';

/** 摘要區單列：某項主張的對錯與分數 */
interface ClaimRow {
  id: string;
  index: number;
  score: number;
  max: number;
  pass: boolean;
  evidenceOk: boolean | null;
  typeOk: boolean | null;
  reasonOk: boolean | null;
}

// 正規化輸入：boardDoneDetail 可能是事件 detail 或 {total,max}；answeredMap 可能是 Map 或物件
function normalizeInput(boardDoneDetail: any, answeredMap: any) {
  const d = boardDoneDetail && typeof boardDoneDetail === 'object' ? boardDoneDetail : {};
  const perClaim: any[] = Array.isArray(d.perClaim) ? d.perClaim.slice() : [];
  const total = Number.isFinite(+d.total) ? +d.total : perClaim.reduce((s, x) => s + (Number(x?.score) || 0), 0);
  const max = Number.isFinite(+d.max) && +d.max > 0 ? +d.max : Math.max(perClaim.length * 3, 1);

  let map: any = answeredMap;
  if (map instanceof Map) {
    map = Object.fromEntries(map);
  }
  const answered = map && typeof map === 'object' ? map : {};
  return { total, max, perClaim, answered };
}

// 每項主張的列（摘要區）：✓ / ✗ ＋分數。順序固定跟隨 perClaim，確保確定性。
function buildClaimRows(perClaim: any[], answered: any): ClaimRow[] {
  return perClaim.map((rec: any, i: number) => {
    const id = rec?.id != null ? String(rec.id) : `#${i + 1}`;
    const entry = answered[id] || null;
    const result = entry?.result || null;
    const score = Number.isFinite(+rec?.score) ? +rec.score : (result ? +result.score || 0 : 0);
    // 全三軸都對才算 ✓；沒有 result 時退回 correctType
    const pass = result
      ? !!(result.evidenceOk && result.typeOk && result.reasonOk)
      : !!rec?.correctType;
    return {
      id,
      index: i + 1,
      score,
      max: 3,
      pass,
      evidenceOk: result ? !!result.evidenceOk : null,
      typeOk: result ? !!result.typeOk : null,
      reasonOk: result ? !!result.reasonOk : null,
    };
  });
}

// 學習點：比較每項「類型猜對但證據選錯」與「全對項」，組合固定文案
function buildLearningPoints(rows: ClaimRow[], answered: any): string[] {
  const points: string[] = [];
  for (const row of rows) {
    if (row.typeOk === true && row.evidenceOk === false) {
      points.push(
        `主張 ${row.index}：類型標對了，但證據沒選到最直接的來源——這正是「${LEARNING_TITLE}」：` +
        '同樣看出問題在哪，來源選得準，核對結果才站得住腳。'
      );
    }
    if (row.pass) {
      points.push(
        `主張 ${row.index}：三軸全對。你的證據選擇好在小心地回到原始資料交叉比對，` +
        '確認它實際記錄的內容撐得住這句話——把這個挑料的方向維持下去。'
      );
    }
  }
  if (points.length === 0) {
    points.push(
      '這局缺少可比對的核對紀錄，下次每項主張都寫下理由，就能看到「相同結論、不同證據，分數不同」的差別。'
    );
  }
  return points;
}

// 理由品質：統計含關鍵詞的理由比例（result.reasonOk），給一句建議
function buildReasonQuality(rows: ClaimRow[]) {
  const known = rows.filter((r) => r.reasonOk !== null);
  const count = known.filter((r) => r.reasonOk).length;
  const denom = rows.length > 0 ? rows.length : 1;
  const ratio = count / denom;
  let suggestion;
  if (count > 0) {
    suggestion = `你有 ${count} 個理由引用到原始資料的具體內容（數字、範圍或引用對象）——保持這個習慣。`;
  } else {
    suggestion = '理由試著引用原始資料的具體數字或範圍，讓每一次核對都寫到關鍵處。';
  }
  return { count, total: rows.length, ratio, suggestion };
}

// 下一步建議：依弱項給方向（證據弱 / 類型弱 / 理由弱；全強則給保持建議）
function buildNextSteps(rows: ClaimRow[], reasonQuality: { count: number; total: number; ratio: number; suggestion: string }): string[] {
  const steps: string[] = [];
  const evidenceKnown = rows.filter((r) => r.evidenceOk !== null);
  const evidenceWeak = evidenceKnown.length > 0 && evidenceKnown.some((r) => !r.evidenceOk);
  const typeKnown = rows.filter((r) => r.typeOk !== null);
  const typeWeak = typeKnown.length > 0 && typeKnown.some((r) => !r.typeOk);
  const reasonWeak = rows.length > 0 && reasonQuality.count < rows.length;

  if (evidenceWeak) {
    steps.push('重玩一次，試著先找出最一手的那份資料，確認它實際測量了什麼、沒測量什麼。');
  }
  if (typeWeak) {
    steps.push('注意區分『查不到引用』與『查得到但不支持』——前者是虛構來源，後者是來源不支持主張。');
  }
  if (reasonWeak) {
    steps.push('寫理由時點出原始資料的具體內容：它記錄了哪些數字、涵蓋哪個範圍？');
  }
  if (steps.length === 0) {
    steps.push('三軸都維持住了——下一案試著把核對流程教給同學，說清楚你怎麼挑證據。');
  }
  return steps;
}

/**
 * 純函式：由 'ib:board-done' 的 detail 與 IBBoard.answered 組合出個人化回饋。
 * @param {{total:number,max:number,perClaim:Array}} boardDoneDetail
 * @param {Object|Map} answeredMap claimId -> { answer, result }
 * @returns 結構化回饋物件（四區塊：摘要、學習點、理由品質、下一步）
 */
export function buildFeedback(boardDoneDetail: any, answeredMap: any) {
  const { total, max, perClaim, answered } = normalizeInput(boardDoneDetail, answeredMap);
  const rows = buildClaimRows(perClaim, answered);
  const claimCount = rows.length;
  const summaryHeadline = `核對得分 ${total} / ${max}，共核對 ${claimCount} 項主張。`;
  const learningPoints = buildLearningPoints(rows, answered);
  const reasonQuality = buildReasonQuality(rows);
  const nextSteps = buildNextSteps(rows, reasonQuality);
  return {
    total,
    max,
    claimCount,
    learningTitle: LEARNING_TITLE,
    summary: { headline: summaryHeadline, rows },
    learning: { title: LEARNING_TITLE, points: learningPoints },
    reasonQuality,
    nextSteps,
  };
}

// ---------------------------------------------------------------------------
// UI（僅在瀏覽器環境註冊）：右下角回饋卡，class 前綴 ibcf-
// ---------------------------------------------------------------------------

function initUI() {
  // 樣式改由檔頭 import './casefeedback.css' 靜態載入（vite 處理）

  let root: HTMLElement | null = null;

  function hide() {
    if (root) {
      root.remove();
      root = null;
    }
  }

  function section(kicker: string, bodyChildren: HTMLElement[]): HTMLElement {
    const sec = document.createElement('section');
    sec.className = 'ibcf-section';
    const h3 = document.createElement('h3');
    h3.className = 'ibcf-section-kicker';
    h3.textContent = kicker;
    sec.appendChild(h3);
    for (const child of bodyChildren) sec.appendChild(child);
    return sec;
  }

  function ul(items: string[], liClass?: string): HTMLElement {
    const list = document.createElement('ul');
    list.className = 'ibcf-list';
    for (const text of items) {
      const li = document.createElement('li');
      li.className = liClass || 'ibcf-list-item';
      li.textContent = text;
      list.appendChild(li);
    }
    return list;
  }

  function buildBody(fb: any): HTMLElement {
    const body = document.createElement('div');
    body.className = 'ibcf-body';

    // (a) 摘要
    const summary = document.createElement('p');
    summary.className = 'ibcf-headline';
    summary.textContent = fb.summary.headline;
    const rowsList = document.createElement('ul');
    rowsList.className = 'ibcf-claims';
    for (const row of fb.summary.rows) {
      const li = document.createElement('li');
      li.className = 'ibcf-claim-row' + (row.pass ? ' ibcf-claim-pass' : ' ibcf-claim-fail');
      const mark = document.createElement('span');
      mark.className = 'ibcf-claim-mark';
      mark.textContent = row.pass ? '✓' : '✗';
      const label = document.createElement('span');
      label.className = 'ibcf-claim-label';
      label.textContent = `主張 ${row.index}`;
      const score = document.createElement('span');
      score.className = 'ibcf-claim-score';
      score.textContent = `${row.score} / ${row.max}`;
      li.append(mark, label, score);
      rowsList.appendChild(li);
    }
    body.appendChild(section('核對摘要', [summary, rowsList]));

    // (b) 學習點：相同結論、不同證據，分數不同
    const learnTitle = document.createElement('p');
    learnTitle.className = 'ibcf-learning-title';
    learnTitle.textContent = fb.learning.title;
    body.appendChild(section('學習點', [learnTitle, ul(fb.learning.points, 'ibcf-list-item ibcf-list-learn')]));

    // (c) 理由品質
    const reason = document.createElement('p');
    reason.className = 'ibcf-reason';
    reason.textContent = fb.reasonQuality.suggestion;
    body.appendChild(section('理由品質', [reason]));

    // (d) 下一步建議
    body.appendChild(section('下一步', [ul(fb.nextSteps, 'ibcf-list-item ibcf-list-next')]));

    return body;
  }

  /**
   * 顯示回饋卡。result 可傳 buildFeedback 的輸出，或原始
   * { detail, answered }（會自動補呼叫 buildFeedback）。
   */
  function show(result) {
    const fb = result && result.summary && result.learning
      ? result
      : buildFeedback(
          (result && result.detail) || result,
          result && result.answered ? result.answered : safeAnswered()
        );
    hide();
    root = document.createElement('aside');
    root.className = 'ibcf-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', '結案回饋卡');

    const top = document.createElement('div');
    top.className = 'ibcf-top';
    const kicker = document.createElement('small');
    kicker.className = 'ibcf-kicker';
    kicker.textContent = '案件結案';
    const h2 = document.createElement('h2');
    h2.textContent = '調查員個人化回饋';
    top.append(kicker, h2);
    const closeBtn = document.createElement('button');
    closeBtn.className = 'ibcf-close';
    closeBtn.setAttribute('aria-label', '關閉回饋卡');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', hide);
    top.appendChild(closeBtn);

    root.append(top, buildBody(fb));
    document.body.appendChild(root);
    return fb;
  }

  function safeAnswered() {
    try {
      return window.IBBoard?.answered || {};
    } catch {
      return {};
    }
  }

  window.addEventListener('ib:board-done', (e: Event) => {
    const detail = (e && (e as CustomEvent).detail) || {};
    // 延遲 800ms：讓委託人總結（ibc- 對話框）先出現，回饋卡再從右下角補上
    setTimeout(() => show({ detail, answered: safeAnswered() }), 800);
  });

  window.IBCaseFeedback = { show, hide };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initUI();
}