// BoardPanel.tsx — 幻覺調查局：報告主張核對＋證據板（React 元件版）
// 由 board.ts 的命令式 DOM 改寫而來：主張列表、證據選擇、六類型按鈕、理由 textarea、
// 提交核對、分數徽章與反饋。DOM 結構與 class 前綴（ib-board-*、ib-claim-* 等）
// 與原版本完全一致（board.css 依賴這些名字）；CSS 不在此 import，由 main.tsx 集中載入。
//
// 計分純函式 scoreClaim 保留在 board.ts，本元件 import 使用。
// 相容舊 API：掛載時註冊 window.IBBoard = { open, close, isOpen, answered, reset }。
// 事件契約（名稱與 detail 形狀零改變）：
//   監聽 'scene:item' —— 收集狀態變化時重整可選證物
//   派發 'ib:claim-answered'（detail={claimId, score, max, answer}）
//   派發 'ib:board-done'（detail={total, max, perClaim}）

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import type { ClaimAnswer, ClaimScore, ReportClaim } from '../../types.tsx';
import { scoreClaim } from './board.tsx';
import { CASES, PROBLEM_TYPES } from '../../data/case-data.tsx';

// 每項主張的作答草稿
type Draft = { evidence: string; type: string; reason: string };
type AnswerRecord = { answer: ClaimAnswer; result: ClaimScore };

export default function BoardPanel() {
  const [open, setOpen] = useState(false);
  const [caseIndex, setCaseIndex] = useState(0);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerRecord>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [warn, setWarn] = useState<string | null>(null);
  // 'scene:item' 外部狀態變化時用 tick 強制重整（可選證物來自 window.IBState / localStorage）
  const [, setTick] = useState(0);

  // 讓只註冊一次的 window.IBBoard 能讀到最新狀態
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const openRef = useRef(open);
  openRef.current = open;

  const currentCase: any = CASES[caseIndex] || CASES[0] || null;
  const caseClaims: ReportClaim[] = currentCase?.reportClaims || [];

  // --- 純計算（與原命令式版邏輯一致） ---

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
    if (collected === null) return { items: Object.keys(caseObj?.sources || {}), lenient: true };
    return { items: collected.filter((id) => id !== 'report'), lenient: false };
  }

  function draftFor(claimId: string): Draft {
    return drafts[claimId] || { evidence: '', type: '', reason: '' };
  }

  // 嘗試把每項主張定位到 report.text；回傳 [{claim, start, end}] 或 null（降級為列表）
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

  // --- 生命週期 API（相容 window.IBBoard） ---

  async function openBoard(opts: Record<string, any> = {}) {
    const cases = CASES;
    let idx = opts.caseIndex;
    if (idx === undefined) {
      try {
        const st = JSON.parse(localStorage.getItem('hbi-v3') || 'null');
        idx = Number.isInteger(st?.level) ? st.level : 0;
      } catch { idx = 0; }
    }
    setCaseIndex(Math.max(0, Math.min(Number(idx) || 0, cases.length - 1)));
    setSelectedClaimId(null);
    setAnswers({});
    setDrafts({});
    setWarn(null);
    setOpen(true);
  }

  function closeBoard() {
    setOpen(false);
  }

  function isOpen() {
    return openRef.current;
  }

  function resetBoard() {
    setAnswers({});
    setDrafts({});
    setSelectedClaimId(null);
  }

  // 註冊相容舊 API：window.IBBoard = { open, close, isOpen, answered, reset }
  useEffect(() => {
    window.IBBoard = {
      open: openBoard,
      close: closeBoard,
      isOpen,
      get answered() {
        const out: Record<string, AnswerRecord> = {};
        for (const [id, rec] of Object.entries(answersRef.current)) {
          out[id] = { answer: { ...rec.answer }, result: { ...rec.result } };
        }
        return out;
      },
      reset: resetBoard,
    };
    return () => {
      delete window.IBBoard;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 開啟期間：監聽 'scene:item' 重整可選證物；Escape 關閉
  useEffect(() => {
    if (!open) return;
    const onSceneItem = () => setTick((t) => t + 1);
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeBoard();
    };
    window.addEventListener('scene:item', onSceneItem);
    document.addEventListener('keydown', onKeydown);
    return () => {
      window.removeEventListener('scene:item', onSceneItem);
      document.removeEventListener('keydown', onKeydown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // --- 互動 ---

  function updateDraft(claimId: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [claimId]: { ...(prev[claimId] || { evidence: '', type: '', reason: '' }), ...patch } }));
  }

  function submitClaim(claim: ReportClaim, answer: any) {
    const result = scoreClaim(answer, claim);
    const nextAnswers: Record<string, AnswerRecord> = { ...answers, [claim.id]: { answer, result } };
    setAnswers(nextAnswers);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[claim.id];
      return next;
    });
    window.dispatchEvent(new CustomEvent('ib:claim-answered', {
      detail: { claimId: claim.id, score: result.score, max: 3, answer },
    }));
    if (caseClaims.length > 0 && caseClaims.every((c) => nextAnswers[c.id])) {
      const perClaim = caseClaims.map((c) => {
        const rec = nextAnswers[c.id];
        return { id: c.id, score: rec.result.score, correctType: rec.answer.type === c.type };
      });
      const total = perClaim.reduce((s, x) => s + x.score, 0);
      window.dispatchEvent(new CustomEvent('ib:board-done', {
        detail: { total, max: caseClaims.length * 3, perClaim },
      }));
    }
  }

  function onRootClick(e: ReactMouseEvent) {
    const target = (e.target as HTMLElement).closest?.('[data-claim]');
    if (target) {
      setSelectedClaimId(target.getAttribute('data-claim'));
      return;
    }
    if ((e.target as HTMLElement).closest?.('[data-close]')) closeBoard();
  }

  function onSubmit(claim: ReportClaim, lenient: boolean) {
    const draft = draftFor(claim.id);
    const answer = { evidence: draft.evidence, type: draft.type, reason: draft.reason.trim() };
    if (!answer.evidence && !lenient) { setWarn('請先選擇一份已收集的原始資料。'); return; }
    if (!answer.type) { setWarn('請為這句話標一個問題類型。'); return; }
    if (answer.reason.length < 10) { setWarn('理由至少需要十字，寫出你比對到的具體內容。'); return; }
    setWarn(null);
    submitClaim(claim, answer);
  }

  // --- 視圖片段 ---

  // 主張列表（報告降級視圖與面板提示共用）
  function renderClaimsList() {
    return (
      <div className="ib-claims-list">
        {caseClaims.map((claim, i) => {
          const done = answers[claim.id];
          return (
            <button key={claim.id} className="ib-claim-item" data-claim={claim.id}>
              <strong>{`${i + 1}. ${claim.text}`}</strong>
              <small>{done ? `已核對　${done.result.score} / 3` : '待核對'}</small>
            </button>
          );
        })}
      </div>
    );
  }

  // 報告原文（主張可定位時高亮成可點擊的 span）
  function renderReportPane(caseObj: any): ReactNode {
    const report = caseObj.sources?.report || {};
    const hits = locateClaims(report.text || '', caseClaims);
    let textNode: ReactNode;
    if (hits && hits.length) {
      const nodes: ReactNode[] = [];
      let cursor = 0;
      hits.forEach((h, i) => {
        if (h.start > cursor) nodes.push(report.text.slice(cursor, h.start));
        nodes.push(
          <span
            key={`${h.claim.id}-${i}`}
            className={`ib-claim-hit${answers[h.claim.id] ? ' ib-claim-done' : ''}`}
            data-claim={h.claim.id}
            role="button"
            tabIndex={0}
            title="點擊核對這張主張"
          >
            {h.claim.text}
          </span>
        );
        cursor = h.end;
      });
      if (cursor < report.text.length) nodes.push(report.text.slice(cursor));
      textNode = <p className="ib-report-text">{nodes}</p>;
    } else {
      textNode = <p className="ib-report-text">{report.text || ''}</p>;
    }
    return (
      <div className="ib-report-pane">
        <small className="ib-kicker">{`${report.type || '待查文件'}　／　報告原文`}</small>
        <h3 className="ib-report-title">{report.name || '報告'}</h3>
        {textNode}
        {hits && hits.length
          ? <p className="ib-report-hint">提示：底線高亮的句子是報告中的主張，點擊即可送上證據板核對。</p>
          : <>
              <p className="ib-report-hint">以下列出報告中的主張，點擊開始核對。</p>
              {renderClaimsList()}
            </>}
      </div>
    );
  }

  // 主張卡片（未核對：表單；已核對：分數徽章＋反饋）
  function renderClaimCard(caseObj: any, claim: ReportClaim): ReactNode {
    const done = answers[claim.id];
    return (
      <div className="ib-claim-card">
        <small className="ib-kicker">主張卡片</small>
        <blockquote className="ib-claim-quote">{claim.text}</blockquote>
        {done
          ? renderAnsweredSummary(caseObj, claim, done)
          : renderClaimForm(caseObj, claim)}
      </div>
    );
  }

  function renderAnsweredSummary(caseObj: any, claim: ReportClaim, done: AnswerRecord): ReactNode {
    const summaryTexts: string[] = [];
    if (done.answer.evidence) summaryTexts.push(`證據：${caseObj.sources?.[done.answer.evidence]?.name || done.answer.evidence}`);
    if (done.answer.type) summaryTexts.push(`類型：${PROBLEM_TYPES[done.answer.type] || done.answer.type}`);
    return (
      <>
        <div className="ib-answered-row">
          <strong>已核對</strong>
          <span className={`ib-score-badge ib-score-${done.result.score}`}>{`${done.result.score} / 3`}</span>
        </div>
        <div className="ib-feedback">{done.result.feedback}</div>
        {summaryTexts.length > 0 && <p className="ib-answer-summary">{summaryTexts.join('　')}</p>}
        <p className="ib-answer-summary">{`你的理由：${done.answer.reason}`}</p>
      </>
    );
  }

  function renderClaimForm(caseObj: any, claim: ReportClaim): ReactNode {
    const draft = draftFor(claim.id);
    const { items, lenient } = evidenceOptions(caseObj);
    return (
      <>
        {/* ① 配對原始資料 */}
        <label className="ib-field">① 配對原始資料</label>
        {!lenient && items.length === 0 ? (
          <p className="ib-warn">尚未收集證物——請先到資料室收集報告以外的原始資料，再回來核對。</p>
        ) : (
          <>
            <select
              className="ib-evidence-select"
              value={draft.evidence}
              onChange={(e) => updateDraft(claim.id, { evidence: e.target.value })}
            >
              <option value="">選擇已收集的原始資料</option>
              {items.map((id) => {
                const s = caseObj.sources[id];
                return <option key={id} value={id}>{`${s.name}（${s.type}）`}</option>;
              })}
            </select>
            {lenient && <p className="ib-answer-summary">（讀不到收集狀態，已開放全部資料供核對。）</p>}
          </>
        )}

        {/* ② 問題類型 */}
        <label className="ib-field">② 標記問題類型</label>
        <div className="ib-type-row">
          {Object.entries(PROBLEM_TYPES).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`ib-type-btn${draft.type === key ? ' ib-type-selected' : ''}`}
              data-type={key}
              onClick={() => updateDraft(claim.id, { type: draft.type === key ? '' : key })}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ③ 核對理由 */}
        <label className="ib-field">③ 核對理由（至少十字）</label>
        <textarea
          className="ib-reason"
          rows={4}
          placeholder="引用原始資料中的具體內容：它記錄了什麼、沒記錄什麼？"
          value={draft.reason}
          onChange={(e) => updateDraft(claim.id, { reason: e.target.value })}
        />

        <p className="ib-warn" hidden={!warn}>{warn || ''}</p>

        <button type="button" className="ib-submit" onClick={() => onSubmit(claim, lenient)}>提交核對</button>
      </>
    );
  }

  // 證據板面板（左側報告之外的右欄）
  function renderPanelPane(caseObj: any): ReactNode {
    const total = caseClaims.length;
    const claim = caseClaims.find((c) => c.id === selectedClaimId) || null;
    return (
      <div className="ib-panel-pane">
        <small className="ib-kicker">{`證據板　／　已核對 ${Object.keys(answers).length} / ${total}`}</small>
        {claim ? (
          renderClaimCard(caseObj, claim)
        ) : (
          <>
            <p className="ib-panel-lead">從左側報告點一句可疑的主張，這裡會張開核對卡片：配對原始資料、標記問題類型、寫下你的理由。</p>
            {renderClaimsList()}
          </>
        )}
      </div>
    );
  }

  // --- 總装 ---

  if (!open || !currentCase) return null;

  return (
    <div className="ib-board-root" onClick={onRootClick}>
      <div className="ib-board-shade" data-close="" />
      <div className="ib-board-window" role="dialog" aria-label="證據板：報告主張核對">
        <div className="ib-board-top">
          <div>
            <small className="ib-board-kicker">證據板</small>
            <h2>{currentCase.title || '報告主張核對'}</h2>
          </div>
          <div className="ib-board-top-right">
            <span className="ib-board-count">{`已核對 ${Object.keys(answers).length} / ${caseClaims.length}`}</span>
            <button type="button" className="ib-board-close" data-close="" aria-label="關閉">×</button>
          </div>
        </div>
        <div className="ib-board-body">
          {renderReportPane(currentCase)}
          {renderPanelPane(currentCase)}
        </div>
      </div>
    </div>
  );
}