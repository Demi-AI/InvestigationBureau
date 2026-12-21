// ClientDialog.tsx — 委託人角色（幻覺調查局）：對話框（React 元件版）
// 由 client.ts 的命令式 DOM 改寫而來：監聽 'ib:case-start'（detail={level}）自動開場；
// 監聽 'ib:board-done'（detail={total,max}）觸發結案總結。DOM 結構與 class 前綴 ibc-*
// 與原版本完全一致；CSS（client.css）不在本檔 import，由 main.tsx 集中載入。
// 無立繪：使用文字徽章樣式（自建 DOM，不 import dialog.ts）。
//
// 純函式 IB_CLIENT / CLIENT_INTROS / introFor / readLevel / summarize 保留在 client.ts。
// 相容舊 API：掛載時註冊 window.IBClient = { startIntro(level?), summary(result), isOpen() }。

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IB_CLIENT, introFor, readLevel, summarize, type SummaryResult } from './client.tsx';

// 三檔總結標籤（原 client.ts UI 區的常數，隨 UI 一併搬來）
const TIER_LABEL: Record<string, string> = {
  full: '結案總結｜放心採用',
  partial: '結案總結｜仍有疑慮',
  low: '結案總結｜需要重查',
};

// 對話框顯示狀態：null＝關閉；intro＝開場白；summary＝結案總結
type View =
  | { mode: 'intro'; level: number }
  | { mode: 'summary'; result: SummaryResult }
  | null;

export default function ClientDialog() {
  const [view, setView] = useState<View>(null);

  const viewRef = useRef(view);
  viewRef.current = view;

  // --- 生命週期 API（相容 window.IBClient） ---

  // 開場白：交報告＋自然語言需求＋案件背景
  function startIntro(level?: number) {
    const lv = Number.isInteger(level) ? level : readLevel();
    setView({ mode: 'intro', level: lv });
  }

  // 結案總結：依分數給個別化總結（委託人口吻，分數入文）
  function summary(result: any): SummaryResult {
    const s = summarize(result);
    setView({ mode: 'summary', result: s });
    return s;
  }

  function close() {
    setView(null);
  }

  function isOpen() {
    return viewRef.current !== null;
  }

  // 註冊相容舊 API：window.IBClient = { startIntro, summary, isOpen }
  useEffect(() => {
    window.IBClient = { startIntro, summary, isOpen };
    return () => {
      delete window.IBClient;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 事件監聽：開場／結案總結／Escape 關閉
  useEffect(() => {
    const onCaseStart = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const lv = detail && typeof detail.level === 'number' ? detail.level : readLevel();
      startIntro(lv);
    };
    const onBoardDone = (e: Event) => {
      const d = ((e as CustomEvent).detail) || {};
      summary({ total: d.total, max: d.max });
    };
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen()) close();
    };
    window.addEventListener('ib:case-start', onCaseStart);
    window.addEventListener('ib:board-done', onBoardDone);
    document.addEventListener('keydown', onKeydown);
    return () => {
      window.removeEventListener('ib:case-start', onCaseStart);
      window.removeEventListener('ib:board-done', onBoardDone);
      document.removeEventListener('keydown', onKeydown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- 視圖片段 ---

  // 文字徽章（無立繪的 fallback 樣式，獨立實作）
  function renderBadge(): ReactNode {
    return (
      <div className="ibc-badge">
        <div className="ibc-badge-char">{IB_CLIENT.char}</div>
        <small className="ibc-badge-title">{IB_CLIENT.title}</small>
      </div>
    );
  }

  function renderActions(buttons: { label: string; primary?: boolean; onClick: () => void }[]): ReactNode {
    return (
      <div className="ibc-actions">
        {buttons.map(({ label, primary, onClick }) => (
          <button
            key={label}
            type="button"
            className={'ibc-btn' + (primary ? ' ibc-btn-primary' : '')}
            onClick={onClick}
          >
            {label}
          </button>
        ))}
      </div>
    );
  }

  // 對話框內容（開場白或結案總結）
  function renderContent(): ReactNode {
    if (!view) return null;
    if (view.mode === 'intro') {
      const intro = introFor(view.level);
      return (
        <>
          <p className="ibc-bubble">{intro.request}</p>
          <div className="ibc-brief-label">案件背景</div>
          <p className="ibc-brief">{intro.brief}</p>
          {renderActions([
            { label: '了解，我開始查', primary: true, onClick: close },
          ])}
        </>
      );
    }
    const s = view.result;
    return (
      <>
        <div className={`ibc-tier ibc-tier-${s.tier}`}>{TIER_LABEL[s.tier] || TIER_LABEL.partial}</div>
        <p className="ibc-bubble">{s.text}</p>
        {renderActions([
          { label: '收下了', primary: true, onClick: close },
        ])}
      </>
    );
  }

  if (!view) return null;

  const kicker = view.mode === 'intro'
    ? `案件 0${view.level + 1} 委託`
    : '案件結案';

  return (
    <div className="ibc-root" role="dialog" aria-modal="true" aria-label={`${IB_CLIENT.name}的委託對話`}>
      <div className="ibc-shade" onClick={close} />
      <section className="ibc-panel">
        <div className="ibc-top">
          <div>
            <small>{kicker}</small>
            <h2 className="ibc-name">{`${IB_CLIENT.name}｜${IB_CLIENT.title}`}</h2>
          </div>
          <button type="button" className="ibc-close" aria-label="關閉對話" onClick={close}>×</button>
        </div>
        <div className="ibc-body">
          {renderBadge()}
          <div className="ibc-text">{renderContent()}</div>
        </div>
      </section>
    </div>
  );
}