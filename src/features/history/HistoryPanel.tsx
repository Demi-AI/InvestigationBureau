// HistoryPanel.tsx — 幻覺調查局：歷史紀錄瀏覽區（React 元件版）
// 功能：
//   1. 讀取 localStorage 'hbi-history' 的過去遊戲紀錄（案件／論文核對成績），
//      列表顯示標題、等級、得分、日期；點選展開明細（各段核對結果）。
//   2. 提供「進入第一人稱觀看」按鈕：派發 window CustomEvent 'ib:firstperson'，
//      無人接手時退回點擊 3D 場景的 .ib3d-mode 切換按鈕（見 history.tsx）。
//   3. 掛載時註冊 window.IBHistory = { open, close, isOpen, record }。
//      record 即 recordSession(session)，主流程結案時呼叫：
//        import HistoryPanel, { recordSession } from '.../HistoryPanel.tsx';
//        recordSession({ kind:'case', caseIndex:0, title:'失真的報告', score:3, total:3, details });
//   4. 亦監聽 window 事件 'ib:history'（detail 可帶 session，直接存入並開啟）。
// 純邏輯全部在 history.tsx（可獨立測試）；樣式見 history.css（ibh- 前綴）。
// 不修改 App.tsx；由整合層於 main.tsx 掛載 <HistoryPanel /> 並集中載入樣式
// （與其它面板相同：import './features/history/history.css';）。

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildDetail,
  clearSessions,
  enterFirstPerson,
  formatDate,
  loadSessions,
  recordSession,
  removeSession,
  summarize,
} from './history.tsx';
import Prequel from '../prequel/Prequel.tsx';
import type { HistorySession } from './history.tsx';

// 對主流程暴露的紀錄寫入 API（結案時呼叫）。
export { recordSession };

const GRADE_DESC: Record<string, string> = {
  A: '全部判斷都有據',
  B: '大致正確，仍有精進空間',
  C: '部分主張尚未核對清楚',
  D: '本次核對結果不理想',
};

/** 歷史紀錄瀏覽面板（預設收起）。 */
export default function HistoryPanel() {
  const [open, setOpen] = useState(false);
  const [showTeach, setShowTeach] = useState(false);
  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setSessions(loadSessions());
  }, []);

  const openPanel = useCallback(() => {
    refresh();
    setOpen(true);
  }, [refresh]);

  const closePanel = useCallback(() => {
    setOpen(false);
    setSelectedId(null);
  }, []);

  const isOpen = useCallback(() => open, [open]);

  // 主流程結案時呼叫：record(session) → 寫入 'hbi-history' 並回傳完整紀錄。
  const record = useCallback((session: any) => {
    const saved = recordSession(session);
    refresh();
    return saved;
  }, [refresh]);

  // 'ib:history' 事件：detail 可帶 session（存入後開啟）或直接觸發開啟。
  useEffect(() => {
    const onHistoryEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail === 'object' && (detail.title || detail.score !== undefined)) {
        record(detail);
      }
      openPanel();
    };
    window.addEventListener('ib:history', onHistoryEvent);
    return () => window.removeEventListener('ib:history', onHistoryEvent);
  }, [record, openPanel]);

  // 註冊 window.IBHistory = { open, close, isOpen, record }
  const apiRef = useRef({ openPanel, closePanel, isOpen, record });
  apiRef.current = { openPanel, closePanel, isOpen, record };
  useEffect(() => {
    (window as any).IBHistory = {
      open: () => apiRef.current.openPanel(),
      close: () => apiRef.current.closePanel(),
      isOpen: () => apiRef.current.isOpen(),
      record: (session: any) => apiRef.current.record(session),
    };
    return () => {
      delete (window as any).IBHistory;
    };
  }, []);

  const sum = summarize(sessions);
  const selected = sessions.find((s) => s.id === selectedId) || null;

  if (showTeach) {
    return <Prequel onExit={() => setShowTeach(false)} onFinish={() => setShowTeach(false)} />;
  }

  if (!open) return null;

  return (
    <div className="ibh-overlay" role="dialog" aria-modal="true" aria-label="歷史紀錄">
      <div className="ibh-shade" onClick={closePanel} />
      <section className="ibh-window">
        <div className="ibh-top">
          <div>
            <small className="ibh-kicker">CASE ARCHIVE</small>
            <h2 className="ibh-title">歷史紀錄</h2>
          </div>
          <button className="ibh-close" aria-label="關閉" onClick={closePanel}>×</button>
        </div>
        <div className="ibh-body">
          <div className="ibh-toolbar">
            <p className="ibh-summary">
              共 {sum.count} 筆紀錄
              {sum.best ? <>・最佳等級 {sum.best}</> : null}
            </p>
            <div className="ibh-toolbar-actions">
              <button className="ibh-fp" onClick={() => enterFirstPerson()}>
                ◉ 進入第一人稱觀看
              </button>
              <button className="ibh-fp ibh-teach" onClick={() => setShowTeach(true)}>
                📖 觀看：什麼是 AI 幻覺
              </button>
              {sum.count ? (
                <button className="ibh-clear" onClick={() => { clearSessions(); setSessions(loadSessions()); }}>
                  🗑 清空全部
                </button>
              ) : null}
            </div>
          </div>

          {!sessions.length ? (
            <p className="ibh-empty">還沒有完成的紀錄。結案後成績會自動存放在這裡。</p>
          ) : (
            <ul className="ibh-list">
              {sessions.map((s) => (
                <li key={s.id} className={`ibh-item${selectedId === s.id ? ' is-selected' : ''}`}>
                  <button className="ibh-item-btn" onClick={() => setSelectedId(selectedId === s.id ? null : s.id)}>
                    <span className={`ibh-grade ibh-grade-${s.grade}`}>{s.grade}</span>
                    <span className="ibh-item-main">
                      <strong>{s.title}</strong>
                      <small>
                        {s.kind === 'paper' ? '論文核對' : `案件 0${s.caseIndex + 1}`}・{formatDate(s.finishedAt)}
                      </small>
                    </span>
                    <span className="ibh-score">{s.score} / {s.total}</span>
                  </button>
                  <button
                    className="ibh-remove"
                    aria-label={`移除紀錄 ${s.title}`}
                    title="移除這筆紀錄"
                    onClick={() => { removeSession(s.id); setSessions(loadSessions()); }}
                  >
                    ✕
                  </button>
                  {selectedId === s.id ? (
                    <div className="ibh-detail">
                      <p className="ibh-detail-note">{GRADE_DESC[s.grade]}</p>
                      {buildDetail(s).map((row, i) => (
                        <div className="ibh-row" key={i}>
                          <small>{row.label} {row.ok ? '✓' : '×'}</small>
                          <p className="ibh-row-claim">{row.claim}</p>
                          <p className="ibh-row-meta">判斷：{row.verdict}・證據：{row.evidence}</p>
                          <p className="ibh-row-explain">{row.explain}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}