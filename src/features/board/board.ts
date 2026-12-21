// board.ts — 幻覺調查局：報告主張核對＋證據板
// 玩法：點報告中的主張 → 配對原始資料 → 標記問題類型 → 寫理由 → 三軸計分
// 計分：證據選對 +1、類型標對 +1、理由含關鍵字 +1（每項主張 0-3 分）
// 依賴契約：case-data.js 需匯出 PROBLEM_TYPES 與 CASES（以 dynamic import 載入，測試不依賴）

import type { ClaimAnswer, ClaimScore, ReportClaim } from '../../types.ts';
import './board.css';

const CASE_DATA_PATH = '/case-data.js';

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

// ---------------------------------------------------------------------------
// UI（僅在瀏覽器環境註冊）
// ---------------------------------------------------------------------------

function el(tag: string, attrs: Record<string, any> = {}, children: any[] = []): HTMLElement {
  const node = document.createElement(tag) as any;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const child of [].concat(children)) {
    if (child) node.appendChild(child);
  }
  return node;
}

export function createBoard() {
  let caseData: any = null;      // { PROBLEM_TYPES, CASES }
  let root: HTMLElement | null = null;          // overlay 根節點
  let caseIndex = 0;
  let selectedClaimId: string | null = null;
  const answers = new Map<string, { answer: ClaimAnswer; result: ClaimScore }>();  // claimId -> { answer, result }
  const drafts = new Map<string, { evidence: string; type: string; reason: string }>();   // claimId -> { evidence, type, reason }

  function currentCase(): any {
    const cases = caseData?.CASES || [];
    return cases[caseIndex] || cases[0] || null;
  }

  function problemTypes(): Record<string, string> {
    return caseData?.PROBLEM_TYPES || {};
  }

  // 已收集證物：優先 window.IBState.found，其次 localStorage 'hbi-v3'；讀不到回傳 null（降級寬容）
  function getCollected(caseObj: any): string[] | null {
    const valid = (arr: any) => (Array.isArray(arr) ? arr.filter((id: string) => caseObj?.sources?.[id]) : null);
    try {
      if (typeof window !== 'undefined' && (window as any).IBState) {
        const r = valid((window as any).IBState.found);
        if (r) return r;
      }
    } catch { /* 忽略 */ }
    try {
      const raw = localStorage.getItem('hbi-v3');
      if (raw) {
        const st = JSON.parse(raw);
        const r = valid(st?.found);
        if (r) return r;
      }
    } catch { /* 忽略 */ }
    return null;
  }

  // 可選證據清單：已收集（排除報告本身）；讀不到收集狀態時允許全部三份（降級寬容）
  function evidenceOptions(caseObj: any): { items: string[]; lenient: boolean } {
    const collected = getCollected(caseObj);
    if (collected === null) return { items: Object.keys(caseObj.sources || {}), lenient: true };
    return { items: collected.filter((id) => id !== 'report'), lenient: false };
  }

  function draftFor(claimId: string) {
    if (!drafts.has(claimId)) drafts.set(claimId, { evidence: '', type: '', reason: '' });
    return drafts.get(claimId)!;
  }

  function answeredAll(caseObj: any): boolean {
    return (caseObj.reportClaims || []).every((c: ReportClaim) => answers.has(c.id));
  }

  // --- 報告視圖 ---

  // 嘗試把每項主張定位到 report.text；回傳 [{claim, start, end}] 或 null（降级為列表）
  function locateClaims(reportText: string, claims: ReportClaim[]) {
    const hits: { claim: ReportClaim; start: number; end: number }[] = [];
    for (const claim of claims) {
      if (typeof claim.text !== 'string' || !claim.text) return null;
      const start = reportText.indexOf(claim.text);
      if (start < 0) return null;
      hits.push({ claim, start, end: start + claim.text.length });
    }
    hits.sort((a, b) => a.start - b.start);
    for (let i = 1; i < hits.length; i++) {
      if (hits[i].start < hits[i - 1].end) return null; // 重疊則降級
    }
    return hits;
  }

  function buildReportPane(caseObj: any): HTMLElement {
    const report = caseObj.sources?.report || {};
    const pane = el('div', { class: 'ib-report-pane' });
    pane.appendChild(el('small', { class: 'ib-kicker', text: `${report.type || '待查文件'}　／　報告原文` }));
    pane.appendChild(el('h3', { class: 'ib-report-title', text: report.name || '報告' }));

    const claims: ReportClaim[] = caseObj.reportClaims || [];
    const hits = locateClaims(report.text || '', claims);
    const textNode = el('p', { class: 'ib-report-text' }) as any;

    if (hits && hits.length) {
      let cursor = 0;
      for (const h of hits) {
        if (h.start > cursor) textNode.appendChild(document.createTextNode(report.text.slice(cursor, h.start)));
        const span = el('span', {
          class: 'ib-claim-hit',
          'data-claim': h.claim.id,
          role: 'button',
          tabindex: '0',
          title: '點擊核對這張主張',
        }, [h.claim.text]);
        if (answers.has(h.claim.id)) span.classList.add('ib-claim-done');
        textNode.appendChild(span);
        cursor = h.end;
      }
      if (cursor < report.text.length) textNode.appendChild(document.createTextNode(report.text.slice(cursor)));
      pane.appendChild(textNode);
      pane.appendChild(el('p', { class: 'ib-report-hint', text: '提示：底線高亮的句子是報告中的主張，點擊即可送上證據板核對。' }));
    } else {
      textNode.textContent = report.text || '';
      pane.appendChild(textNode);
      pane.appendChild(el('p', { class: 'ib-report-hint', text: '以下列出報告中的主張，點擊開始核對。' }));
      pane.appendChild(buildClaimsList(caseObj));
    }
    return pane;
  }

  function buildClaimsList(caseObj: any): HTMLElement {
    const list = el('div', { class: 'ib-claims-list' });
    (caseObj.reportClaims || []).forEach((claim: ReportClaim, i: number) => {
      const btn = el('button', { class: 'ib-claim-item', 'data-claim': claim.id }, [
        el('strong', { text: `${i + 1}. ${claim.text}` }),
        el('small', { text: answers.has(claim.id) ? `已核對　${answers.get(claim.id)!.result.score} / 3` : '待核對' }),
      ]);
      list.appendChild(btn);
    });
    return list;
  }

  // --- 主張卡片與證據板 ---

  function buildPanelPane(caseObj: any): HTMLElement {
    const pane = el('div', { class: 'ib-panel-pane' });
    const total = (caseObj.reportClaims || []).length;
    pane.appendChild(el('small', { class: 'ib-kicker', text: `證據板　／　已核對 ${answers.size} / ${total}` }));

    const claim: ReportClaim | null = (caseObj.reportClaims || []).find((c: ReportClaim) => c.id === selectedClaimId) || null;
    if (!claim) {
      pane.appendChild(el('p', { class: 'ib-panel-lead', text: '從左側報告點一句可疑的主張，這裡會張開核對卡片：配對原始資料、標記問題類型、寫下你的理由。' }));
      pane.appendChild(buildClaimsList(caseObj));
      return pane;
    }
    pane.appendChild(buildClaimCard(caseObj, claim));
    return pane;
  }

  function buildClaimCard(caseObj: any, claim: ReportClaim): HTMLElement {
    const card = el('div', { class: 'ib-claim-card' });
    card.appendChild(el('small', { class: 'ib-kicker', text: '主張卡片' }));
    card.appendChild(el('blockquote', { class: 'ib-claim-quote', text: claim.text }));

    const done = answers.get(claim.id);
    if (done) {
      const badge = el('span', { class: `ib-score-badge ib-score-${done.result.score}`, text: `${done.result.score} / 3` });
      card.appendChild(el('div', { class: 'ib-answered-row' }, [
        el('strong', { text: '已核對' }),
        badge,
      ]));
      card.appendChild(el('div', { class: 'ib-feedback', text: done.result.feedback }));
      const summary: string[] = [];
      const opt = evidenceOptions(caseObj);
      if (done.answer.evidence) summary.push(`證據：${caseObj.sources?.[done.answer.evidence]?.name || done.answer.evidence}`);
      if (done.answer.type) summary.push(`類型：${problemTypes()[done.answer.type] || done.answer.type}`);
      if (summary.length) card.appendChild(el('p', { class: 'ib-answer-summary', text: summary.join('　') }));
      card.appendChild(el('p', { class: 'ib-answer-summary', text: `你的理由：${done.answer.reason}` }));
      return card;
    }

    const draft = draftFor(claim.id);
    const { items, lenient } = evidenceOptions(caseObj);

    // (a) 原始資料
    card.appendChild(el('label', { class: 'ib-field', text: '① 配對原始資料' }));
    if (!lenient && items.length === 0) {
      card.appendChild(el('p', { class: 'ib-warn', text: '尚未收集證物——請先到資料室收集報告以外的原始資料，再回來核對。' }));
    } else {
      const sel = el('select', { class: 'ib-evidence-select' }) as any;
      sel.appendChild(el('option', { value: '', text: '選擇已收集的原始資料' }));
      for (const id of items) {
        const s = caseObj.sources[id];
        sel.appendChild(el('option', { value: id, text: `${s.name}（${s.type}）`, selected: draft.evidence === id }));
      }
      sel.addEventListener('change', () => { draft.evidence = sel.value; });
      card.appendChild(sel);
      if (lenient) card.appendChild(el('p', { class: 'ib-answer-summary', text: '（讀不到收集狀態，已開放全部資料供核對。）' }));
    }

    // (b) 問題類型
    card.appendChild(el('label', { class: 'ib-field', text: '② 標記問題類型' }));
    const typeRow = el('div', { class: 'ib-type-row' }) as any;
    for (const [key, label] of Object.entries(problemTypes())) {
      const btn = el('button', {
        class: `ib-type-btn${draft.type === key ? ' ib-type-selected' : ''}`,
        'data-type': key,
        text: label,
      });
      btn.addEventListener('click', () => {
        draft.type = draft.type === key ? '' : key;
        typeRow.querySelectorAll('.ib-type-btn').forEach((b: HTMLElement) => {
          b.classList.toggle('ib-type-selected', b.getAttribute('data-type') === draft.type);
        });
      });
      typeRow.appendChild(btn);
    }
    card.appendChild(typeRow);

    // (c) 理由
    card.appendChild(el('label', { class: 'ib-field', text: '③ 核對理由（至少十字）' }));
    const ta = el('textarea', { class: 'ib-reason', rows: '4', placeholder: '引用原始資料中的具體內容：它記錄了什麼、沒記錄什麼？' }) as any;
    ta.value = draft.reason;
    ta.addEventListener('input', () => { draft.reason = ta.value; });
    card.appendChild(ta);

    const warn = el('p', { class: 'ib-warn', hidden: true }) as any;
    card.appendChild(warn);

    const submit = el('button', { class: 'ib-submit', text: '提交核對' });
    submit.addEventListener('click', () => {
      const answer = { evidence: draft.evidence, type: draft.type, reason: draft.reason.trim() };
      if (!answer.evidence && !lenient) { warn.textContent = '請先選擇一份已收集的原始資料。'; warn.hidden = false; return; }
      if (!answer.type) { warn.textContent = '請為這句話標一個問題類型。'; warn.hidden = false; return; }
      if (answer.reason.length < 10) { warn.textContent = '理由至少需要十字，寫出你比對到的具體內容。'; warn.hidden = false; return; }
      submitClaim(caseObj, claim, answer);
    });
    card.appendChild(submit);
    return card;
  }

  function submitClaim(caseObj: any, claim: ReportClaim, answer: any) {
    const result = scoreClaim(answer, claim);
    answers.set(claim.id, { answer, result });
    drafts.delete(claim.id);
    window.dispatchEvent(new CustomEvent('ib:claim-answered', { detail: { claimId: claim.id, score: result.score, max: 3, answer } }));
    renderAll();
    if (answeredAll(caseObj)) {
      const perClaim = (caseObj.reportClaims || []).map((c: ReportClaim) => {
        const rec = answers.get(c.id)!;
        return { id: c.id, score: rec.result.score, correctType: rec.answer.type === c.type };
      });
      const total = perClaim.reduce((s, x) => s + x.score, 0);
      window.dispatchEvent(new CustomEvent('ib:board-done', {
        detail: { total, max: (caseObj.reportClaims || []).length * 3, perClaim },
      }));
    }
  }

  // --- 組裝與生命週期 ---

  function renderAll() {
    if (!root) return;
    const caseObj = currentCase();
    if (!caseObj) return;
    const body = root.querySelector('.ib-board-body') as HTMLElement;
    body.textContent = '';
    body.appendChild(buildReportPane(caseObj));
    body.appendChild(buildPanelPane(caseObj));
    const count = root.querySelector('.ib-board-count');
    if (count) count.textContent = `已核對 ${answers.size} / ${(caseObj.reportClaims || []).length}`;
  }

  function onSceneItem() {
    // 收集狀態變化時，重新整理可選證物（保留玩家已填草稿）
    renderAll();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') close();
  }

  function onRootClick(e: MouseEvent) {
    const target = (e.target as HTMLElement).closest?.('[data-claim]');
    if (target) {
      selectedClaimId = target.getAttribute('data-claim');
      renderAll();
      return;
    }
    if ((e.target as HTMLElement).closest?.('[data-close]')) close();
  }

  function buildShell() {
    const caseObj = currentCase();
    root = el('div', { class: 'ib-board-root' });
    const shade = el('div', { class: 'ib-board-shade', 'data-close': true });
    const win = el('div', { class: 'ib-board-window', role: 'dialog', 'aria-label': '證據板：報告主張核對' });
    const top = el('div', { class: 'ib-board-top' }, [
      el('div', {}, [
        el('small', { class: 'ib-board-kicker', text: '證據板' }),
        el('h2', { text: caseObj.title || '報告主張核對' }),
      ]),
      el('div', { class: 'ib-board-top-right' }, [
        el('span', { class: 'ib-board-count' }),
        el('button', { class: 'ib-board-close', 'data-close': true, 'aria-label': '關閉', text: '×' }),
      ]),
    ]);
    const body = el('div', { class: 'ib-board-body' });
    win.appendChild(top);
    win.appendChild(body);
    root.appendChild(shade);
    root.appendChild(win);
    root.addEventListener('click', onRootClick);
    document.body.appendChild(root);
    renderAll();
  }

  async function loadCaseData() {
    if (caseData) return caseData;
    const mod = await import(CASE_DATA_PATH);
    if (!mod?.CASES || !mod?.PROBLEM_TYPES) throw new Error('case-data.js 缺少 CASES 或 PROBLEM_TYPES');
    caseData = mod;
    return caseData;
  }

  async function open(opts: Record<string, any> = {}) {
    if (root) close();
    await loadCaseData();
    const cases = caseData.CASES;
    let idx = opts.caseIndex;
    if (idx === undefined) {
      try {
        const st = JSON.parse(localStorage.getItem('hbi-v3') || 'null');
        idx = Number.isInteger(st?.level) ? st.level : 0;
      } catch { idx = 0; }
    }
    caseIndex = Math.max(0, Math.min(Number(idx) || 0, cases.length - 1));
    selectedClaimId = null;
    answers.clear();
    drafts.clear();
    buildShell();
    window.addEventListener('scene:item', onSceneItem);
    document.addEventListener('keydown', onKeydown);
  }

  function close() {
    if (!root) return;
    window.removeEventListener('scene:item', onSceneItem);
    document.removeEventListener('keydown', onKeydown);
    root.remove();
    root = null;
  }

  function isOpen() {
    return !!root;
  }

  function reset() {
    answers.clear();
    drafts.clear();
    selectedClaimId = null;
    renderAll();
  }

  return {
    open,
    close,
    isOpen,
    get answered() {
      const out: Record<string, { answer: ClaimAnswer; result: ClaimScore }> = {};
      for (const [id, rec] of answers) out[id] = { answer: { ...rec.answer }, result: { ...rec.result } };
      return out;
    },
    reset,
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.IBBoard = createBoard();
}