// FeedbackCard.tsx — 幻覺調查局：個人化結案回饋卡（React 元件版）
// 由 casefeedback.ts 的命令式 DOM 改寫而來：監聽 'ib:board-done'
// （detail={total,max,perClaim:[{id,score,correctType}]}），延遲 800ms
// （讓委託人總結先出現）後從右下角彈出回饋卡。DOM 結構與 class 前綴 ibcf-*
// 與原版本完全一致；CSS（casefeedback.css）不在本檔 import，由 main.tsx 集中載入。
//
// 純函式 buildFeedback 保留在 casefeedback.ts，本元件 import 使用。
// 依賴：window.IBBoard.answered——讀不到時降級寬容。
// 相容舊 API：掛載時註冊 window.IBCaseFeedback = { show(result), hide() }。

import { useEffect, useRef, useState } from 'react';
import { buildFeedback } from './casefeedback.tsx';

type FeedbackResult = ReturnType<typeof buildFeedback>;

// 安全讀取 IBBoard.answered（讀不到時回傳空物件，降級寬容）
function safeAnswered(): any {
  try {
    return window.IBBoard?.answered || {};
  } catch {
    return {};
  }
}

export default function FeedbackCard() {
  const [fb, setFb] = useState<FeedbackResult | null>(null);

  // 顯示回饋卡：result 可傳 buildFeedback 的輸出，或原始
  // { detail, answered }（會自動補呼叫 buildFeedback）。
  function show(result: any): FeedbackResult {
    const computed: FeedbackResult =
      result && result.summary && result.learning
        ? result
        : buildFeedback(
            (result && result.detail) || result,
            result && result.answered ? result.answered : safeAnswered()
          );
    setFb(computed);
    return computed;
  }

  function hide() {
    setFb(null);
  }

  // 'ib:board-done' 自動彈出（延遲 800ms）；卸載時清掉所有排定的計時器
  const timersRef = useRef<number[]>([]);
  useEffect(() => {
    const onBoardDone = (e: Event) => {
      const detail = (e && (e as CustomEvent).detail) || {};
      // 延遲 800ms：讓委託人總結（ibc- 對話框）先出現，回饋卡再從右下角補上
      const timer = window.setTimeout(
        () => show({ detail, answered: safeAnswered() }),
        800
      );
      timersRef.current.push(timer);
    };
    window.addEventListener('ib:board-done', onBoardDone);
    const timers = timersRef.current;
    return () => {
      window.removeEventListener('ib:board-done', onBoardDone);
      timers.forEach((t) => window.clearTimeout(t));
      timers.length = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 相容舊 API：window.IBCaseFeedback = { show, hide }
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    window.IBCaseFeedback = {
      show: (result: any) => showRef.current(result),
      hide,
    };
    return () => {
      delete window.IBCaseFeedback;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!fb) return null;

  return (
    <aside className="ibcf-root" role="dialog" aria-label="結案回饋卡">
      <div className="ibcf-top">
        <small className="ibcf-kicker">案件結案</small>
        <h2>調查員個人化回饋</h2>
        <button type="button" className="ibcf-close" aria-label="關閉回饋卡" onClick={hide}>×</button>
      </div>
      <div className="ibcf-body">
        {/* 核對摘要 */}
        <section className="ibcf-section">
          <h3 className="ibcf-section-kicker">核對摘要</h3>
          <p className="ibcf-headline">{fb.summary.headline}</p>
          <ul className="ibcf-claims">
            {fb.summary.rows.map((row) => (
              <li
                key={`${row.index}-${row.id}`}
                className={`ibcf-claim-row${row.pass ? ' ibcf-claim-pass' : ' ibcf-claim-fail'}`}
              >
                <span className="ibcf-claim-mark">{row.pass ? '✓' : '✗'}</span>
                <span className="ibcf-claim-label">{`主張 ${row.index}`}</span>
                <span className="ibcf-claim-score">{`${row.score} / ${row.max}`}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 學習點：相同結論、不同證據，分數不同 */}
        <section className="ibcf-section">
          <h3 className="ibcf-section-kicker">學習點</h3>
          <p className="ibcf-learning-title">{fb.learning.title}</p>
          <ul className="ibcf-list">
            {fb.learning.points.map((text, i) => (
              <li key={i} className="ibcf-list-item ibcf-list-learn">{text}</li>
            ))}
          </ul>
        </section>

        {/* 理由品質 */}
        <section className="ibcf-section">
          <h3 className="ibcf-section-kicker">理由品質</h3>
          <p className="ibcf-reason">{fb.reasonQuality.suggestion}</p>
        </section>

        {/* 下一步建議 */}
        <section className="ibcf-section">
          <h3 className="ibcf-section-kicker">下一步</h3>
          <ul className="ibcf-list">
            {fb.nextSteps.map((text, i) => (
              <li key={i} className="ibcf-list-item ibcf-list-next">{text}</li>
            ))}
          </ul>
        </section>
      </div>
    </aside>
  );
}