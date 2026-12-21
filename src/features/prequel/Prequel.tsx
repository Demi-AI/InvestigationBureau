// Prequel.tsx — 前導畫面（幻覺調查局）：AI 幻覺入門教學
// 玩家進入遊戲先看到「你知道 AI 幻覺是什麼嗎？」：鑑識教官（鄭教官）在 3D 感舞台旁說明，
// 內容來自 HALLUCINATION_INTRO（feat/research 研究資料，見 hallucination-intro.ts），
// 分頁呈現、一頁一個重點；底部「下一步」逐頁推進，最後一頁「進入調查局 →」。
// 完成時派發 window CustomEvent 'ib:prequel-done'（主流程監聽後接進主畫面）。
//
// 用法（整合層）：<Prequel onFinish={() => setShowPrequel(false)} />
// 不動 App.tsx：本元件自己只管分頁；完成後派事件＋呼叫 onFinish，並自行收起。

import { useMemo, useState } from 'react';
import HALLUCINATION_INTRO from './hallucination-intro.ts';
import { buildPrequelPages, nextPageIndex, prevPageIndex, PREQUEL_DONE_EVENT } from './prequel-logic.ts';

interface PrequelProps {
  /** 完成（按下「進入調查局」）時呼叫，整合層可借此收起前導畫面。 */
  onFinish?: () => void;  /** 檢視模式（從歷史區進入）：提供離開按钮回原頁面 */
  onExit?: () => void;
}

/** 渲染頁內區塊（list／cards／sources 各有樣式）。 */
function BlockView({ block }: { block: ReturnType<typeof buildPrequelPages>[number]['blocks'][number] }) {
  if (block.kind === 'text') {
    return <p className="ibpq-text">{block.text}</p>;
  }
  if (block.kind === 'list') {
    return (
      <ol className="ibpq-list">
        {block.items.map((item, i) => (
          <li key={i} className="ibpq-list-item">
            <strong>{item.title}</strong>
            <span>{item.text}</span>
          </li>
        ))}
      </ol>
    );
  }
  if (block.kind === 'cards') {
    return (
      <div className="ibpq-cards">
        {block.items.map((item, i) => (
          <div key={i} className="ibpq-card">
            <strong className="ibpq-card-name">{item.name}</strong>
            <p className="ibpq-card-example">{item.example}</p>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="ibpq-sources">
      <span className="ibpq-sources-label">研究資料來源</span>
      {block.items.map((s, i) => (
        <a key={i} className="ibpq-source" href={s.url} target="_blank" rel="noreferrer">
          {s.title}
        </a>
      ))}
    </div>
  );
}

/**
 * 前導畫面：全畫面覆蓋層，左側鑑識教官立繪（聚光燈＋浮動光影做 3D 感），
 * 右側教材卡（教官台詞＋本頁重點），底部進度圓點與「下一步」按鈕。
 */
export default function Prequel({ onFinish, onExit }: PrequelProps) {
  const pages = useMemo(() => buildPrequelPages(HALLUCINATION_INTRO), []);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(false);

  const page = pages[index];
  const last = index === pages.length - 1;

  const goNext = () => {
    if (last) {
      // 完成：派發全域事件給主流程，並收起前導畫面。
      setDone(true);
      window.dispatchEvent(
        new CustomEvent(PREQUEL_DONE_EVENT, {
          detail: { finishedAt: new Date().toISOString(), pages: pages.length }
        })
      );
      if (onFinish) onFinish();
      return;
    }
    setIndex(nextPageIndex(index, pages.length));
  };

  const goPrev = () => setIndex(prevPageIndex(index));

  if (done) return null;

  return (
    <div className="ibpq-overlay" role="dialog" aria-label="前導教學：AI 幻覺是什麼">
      <div className="ibpq-stage">
        {/* 左側：鑑識教官立繪（聚光燈＋光影浮動，3D 舞台感） */}
        <aside className="ibpq-instructor">
          <div className="ibpq-spotlight" aria-hidden="true" />
          <img
            className="ibpq-instructor-img"
            src="/assets/characters/instructor-full.webp"
            alt="鑑識教官 鄭教官"
            draggable={false}
          />
          <div className="ibpq-nameplate">
            <strong>鑑識教官・鄭教官</strong>
            <span>幻覺調查局 訓練主任</span>
          </div>
          <p className="ibpq-speech" key={page.id}>
            {page.instructorLine}
          </p>
        </aside>

        {/* 右側：教材卡（一頁一個重點） */}
        <section className="ibpq-panel">
          <header className="ibpq-panel-top">
            <span className="ibpq-eyebrow">{page.eyebrow}</span>
            <span className="ibpq-step">
              {index + 1} / {pages.length}
            </span>
          </header>
          <h1 className="ibpq-title">{page.title}</h1>
          <div className="ibpq-body">
            {page.blocks.map((block, i) => (
              <BlockView key={i} block={block} />
            ))}
          </div>

          <footer className="ibpq-footer">
            <div className="ibpq-dots" aria-hidden="true">
              {pages.map((p, i) => (
                <span key={p.id} className={`ibpq-dot${i === index ? ' ibpq-dot--on' : ''}`} />
              ))}
            </div>
            <div className="ibpq-actions">
              {onExit ? (
                <button type="button" className="ibpq-back" onClick={onExit}>
                  ✕ 離開／返回
                </button>
              ) : null}
              <button type="button" className="ibpq-back" onClick={goPrev} disabled={index === 0}>
                ← 上一頁
              </button>
              <button
                type="button"
                className={last ? 'ibpq-enter' : 'ibpq-next'}
                onClick={goNext}
                data-testid="prequel-next"
              >
                {last ? '進入調查局 →' : '下一步'}
              </button>
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}