// 林教官 LLM 追問卡（InstructorFollowUp.tsx，React 元件）
// 由 llm.ts 的命令式 DOM 版本改寫而來：監聽 'ib:claim-answered' 觸發追問，
// 彈出教官追問卡（右下、30 秒自動收合）。DOM 結構與 class（ibllm-*）與原實作完全一致；
// CSS 由主入口集中 import，本元件不載入樣式。
// 提示詞組合與 fetch 邏輯保留在 llm.ts（SYSTEM_PROMPT／askInstructor）。

import { useEffect, useRef, useState } from 'react';
import { askInstructor, setDisplayHandler } from './llm.tsx';

/** 追問卡自動收合時間（毫秒） */
const AUTO_HIDE_MS = 30000;

/** 教官追問卡（預設輸出） */
export default function InstructorFollowUp() {
  // 追問文字（null＝卡片隱藏）
  const [text, setText] = useState<string | null>(null);
  // 每次顯示遞增，用來重新播放 pop 動畫（對應原本 classList 移除＋重排＋加回）
  const [popKey, setPopKey] = useState(0);
  const [popped, setPopped] = useState(false);

  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    // 註冊追問文字的顯示回呼（llm.ts 取得回應後呼叫）
    setDisplayHandler((t: string) => {
      clearTimeout(hideTimer.current);
      setText(t);
      // 重播 pop 動畫：先移除 class，強制重排，再加回（與原實作相同手法，用 state 分兩步）
      setPopped(false);
      setPopKey((k) => k + 1);
      hideTimer.current = setTimeout(() => {
        setText(null);
      }, AUTO_HIDE_MS);
    });

    // 監聽玩家提交核對結果，觸發教官追問
    const onClaimAnswered = (e: Event) => {
      askInstructor((e as CustomEvent).detail);
    };
    window.addEventListener('ib:claim-answered', onClaimAnswered);

    return () => {
      window.removeEventListener('ib:claim-answered', onClaimAnswered);
      setDisplayHandler(null);
      clearTimeout(hideTimer.current);
    };
  }, []);

  // pop 動畫：文字更新後下一影格補上 ibllm-pop class
  useEffect(() => {
    if (!text) return;
    const id = requestAnimationFrame(() => setPopped(true));
    return () => cancelAnimationFrame(id);
  }, [popKey, text]);

  return (
    <div id="ibllm-wrap">
      <div
        id="ibllm-card"
        key={popKey}
        className={'ibllm-card' + (popped ? ' ibllm-pop' : '')}
        hidden={text === null}
      >
        <div className="ibllm-head">
          <span className="ibllm-badge">林</span>
          <strong>林教官的追問</strong>
          <button
            id="ibllm-close"
            className="ibllm-close"
            aria-label="關閉"
            onClick={() => setText(null)}
          >
            ×
          </button>
        </div>
        <p id="ibllm-text" className="ibllm-text">
          {text}
        </p>
        <small className="ibllm-note">
          由 LLM 依你的核對內容即時生成；計分標準答案不受影響。
        </small>
      </div>
    </div>
  );
}