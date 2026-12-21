// HintsBar.tsx — 情境式提示系統 UI（幻覺調查局，React 元件）
// 由 hints.ts 的命令式 DOM 版本改寫而來：頂部目標徽章＋底部提示列（可收合、淡入動畫）。
// DOM 結構與 class（ibh-*）與原實作完全一致；CSS 由主入口集中 import，本元件不載入樣式。
// 步驟引擎純邏輯保留在 hints.ts（createEngine／runSequence 等，測試依賴）；
// 本元件用 useState 承接引擎輸出，並註冊 window.IBHints = { setObjective, prompt, feedback, clear, reset }
//（其他模組呼叫這個 API，形狀零改變）。
// 進度事件：'scene:item'、'ib:scene-change'、'ib:claim-answered'、'ib:board-done'；
// 舊事件 'ib:verdict'、'ib:interview' 仍相容。

import { useEffect, useRef, useState } from 'react';
import { createEngine, FEEDBACK_OK, FEEDBACK_RETRY, pick } from './hints.tsx';

/** 提示輪播間隔（毫秒） */
const ROTATE_MS = 9000;
/** 反饋顯示時間（毫秒） */
const FEEDBACK_MS = 7000;

/** 提示列 UI（預設輸出） */
export default function HintsBar() {
  // 步驟引擎（純邏輯，掛在 ref 上跨渲染共享）
  const engineRef = useRef(createEngine());
  // 引擎推導結果快照（事件改變狀態後同步）
  const [view, setView] = useState(() => engineRef.current.derive());
  // setObjective() 的手動覆蓋，reset 或 null 時改用推導
  const [manualObjective, setManualObjective] = useState<string | null>(null);
  // 目前輪播到的提示索引
  const [hintIndex, setHintIndex] = useState(0);
  // prompt() 直接顯示的自訂提示（含樣式與遞增鍵，用來重播淡入動畫）
  const [customHint, setCustomHint] = useState<{ text: string; style?: string; key: number } | null>(null);
  // 目前顯示的反饋（null＝隱藏）
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; key: number } | null>(null);
  // 提示列收合狀態
  const [collapsed, setCollapsed] = useState(false);
  // clear() 後隱藏徽章與提示列
  const [visible, setVisible] = useState(true);
  // 每次提示／反饋更新遞增，讓 React 重建節點以重播淡入動畫
  const [fadeKey, setFadeKey] = useState(0);

  const rotateTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);

  // ---------- 渲染同步 ----------

  /** 重新推導引擎輸出並重播淡入（對應原 render()） */
  const sync = () => {
    setView(engineRef.current.derive());
    seqRef.current += 1;
    setFadeKey(seqRef.current);
  };

  /** 下一則輪播提示（清掉自訂提示，對應原 nextHint()） */
  const nextHint = () => {
    setCustomHint(null);
    setHintIndex((i) => i + 1);
    seqRef.current += 1;
    setFadeKey(seqRef.current);
  };

  const stopRotation = () => {
    if (rotateTimer.current) clearInterval(rotateTimer.current);
    rotateTimer.current = null;
  };
  const startRotation = () => {
    stopRotation();
    rotateTimer.current = setInterval(nextHint, ROTATE_MS);
  };

  /** 鼓勵性反饋：正確＝「核對有據」風格；錯誤＝「再核對一次原文」風格，絕不直接給答案 */
  const showFeedback = (ok: boolean, msg?: string) => {
    const base = ok ? pick(FEEDBACK_OK) : pick(FEEDBACK_RETRY);
    seqRef.current += 1;
    setFeedback({
      ok,
      text: (ok ? '◆ 核對有據｜' : '◇ 再核對一次｜') + (msg || base),
      key: seqRef.current,
    });
    setFadeKey(seqRef.current);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => {
      setFeedback(null);
    }, FEEDBACK_MS);
  };

  /** 吃進一個事件：狀態有變時重設手動目標、重新推導並同步 UI（對應原各 onXxx 回呼） */
  const applyEvent = (event: string, detail: any, after?: () => void) => {
    if (engineRef.current.apply(event, detail)) {
      setManualObjective(null);
      sync();
      if (after) after();
    }
  };

  // ---------- 掛載：事件監聽、全域 API、輪播 ----------
  useEffect(() => {
    // 動態載入委託人角色（原 hints.ts 於 UI 初始化時載入；失敗不影響提示系統）
    import('../client/client.tsx').catch(() => {
      /* 委託人模組載入失敗不影響提示系統 */
    });

    const onSceneItem = (e: Event) =>
      applyEvent('scene:item', (e as CustomEvent).detail, startRotation);
    const onSceneChange = (e: Event) =>
      applyEvent('ib:scene-change', (e as CustomEvent).detail || {});
    const onInterview = (e: Event) => {
      engineRef.current.apply('ib:interview', (e as CustomEvent).detail || {}); // 相容保留
    };
    const onClaimAnswered = (e: Event) => {
      if (engineRef.current.apply('ib:claim-answered', (e as CustomEvent).detail || {})) {
        setManualObjective(null);
        sync();
        showFeedback(true, '');
      }
    };
    const onVerdict = (e: Event) => {
      // 舊事件相容：計入核對進度並給正面反饋
      if (engineRef.current.apply('ib:verdict', (e as CustomEvent).detail || {})) {
        setManualObjective(null);
        sync();
        showFeedback(true, '');
      }
    };
    const onBoardDone = (e: Event) =>
      applyEvent('ib:board-done', (e as CustomEvent).detail || {});

    window.addEventListener('scene:item', onSceneItem);
    window.addEventListener('ib:scene-change', onSceneChange);
    window.addEventListener('ib:interview', onInterview);
    window.addEventListener('ib:claim-answered', onClaimAnswered);
    window.addEventListener('ib:verdict', onVerdict);
    window.addEventListener('ib:board-done', onBoardDone);

    // ---------- 公開 API（維持原有簽名與形狀） ----------
    window.IBHints = {
      // 手動設定目前目標（覆蓋推導結果，下一次狀態變更時還原）
      setObjective(text: string) {
        setManualObjective(text ? String(text) : null);
      },
      // 直接顯示一句提示；opts = { duration, style: 'info'|'ok'|'warn', objective }
      prompt(text: string, opts: Record<string, any> = {}) {
        seqRef.current += 1;
        setCustomHint({
          text: String(text || ''),
          style: opts.style && opts.style !== 'info' ? String(opts.style) : undefined,
          key: seqRef.current,
        });
        setFadeKey(seqRef.current); // 重播淡入動畫（與原 replayFade 相同）
        if (opts.objective) setManualObjective(String(opts.objective));
        if (opts.duration) {
          setTimeout(() => {
            setCustomHint(null);
          }, opts.duration);
        }
        startRotation();
      },
      // 鼓勵性反饋（正確／錯誤兩種口吻，絕不直接給答案）
      feedback(ok: boolean, msg?: string) {
        showFeedback(Boolean(ok), msg ? String(msg) : undefined);
      },
      // 隱藏提示列與徽章
      clear() {
        stopRotation();
        setVisible(false);
      },
      // 清空狀態機並重新開始
      reset() {
        engineRef.current.reset();
        setManualObjective(null);
        setHintIndex(0);
        setCustomHint(null);
        setFeedback(null);
        setVisible(true);
        sync();
        startRotation();
      },
    };

    sync();
    startRotation();

    return () => {
      window.removeEventListener('scene:item', onSceneItem);
      window.removeEventListener('ib:scene-change', onSceneChange);
      window.removeEventListener('ib:interview', onInterview);
      window.removeEventListener('ib:claim-answered', onClaimAnswered);
      window.removeEventListener('ib:verdict', onVerdict);
      window.removeEventListener('ib:board-done', onBoardDone);
      stopRotation();
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
      delete window.IBHints;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 顯示內容 ----------

  const hints = view.hints;
  const rotated = hints.length ? hints[hintIndex % hints.length] : '';
  const hintText = customHint ? customHint.text : rotated;
  const hintClass =
    'ibh-hint ibh-fade' + (customHint && customHint.style ? ' ibh-' + customHint.style : '');

  /** 收合／展開提示列 */
  const toggleBar = () => {
    setCollapsed((c) => !c);
  };

  return (
    <>
      {/* 頂部目標徽章 */}
      <div id="ibh-badge" hidden={!visible}>
        <div className="ibh-badge-label">調查目標</div>
        <div className="ibh-badge-objective" id="ibhObjective">
          {manualObjective || view.objective}
        </div>
        <div className="ibh-badge-progress" id="ibhProgress">
          {view.boardDone
            ? `已結案｜核對 ${view.claimsCount} / ${view.totalClaims}`
            : `主張核對 ${view.claimsCount} / ${view.totalClaims}｜證物 ${view.evidenceCount} / ${view.totalEvidence}`}
        </div>
      </div>

      {/* 底部提示列（可收合） */}
      <div id="ibh-bar" className={collapsed ? 'ibh-collapsed' : ''} hidden={!visible}>
        <div
          className="ibh-bar-head"
          id="ibhBarHead"
          role="button"
          tabIndex={0}
          aria-expanded={!collapsed}
          onClick={toggleBar}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleBar();
            }
          }}
        >
          <span className="ibh-icon">🔍</span>
          <span className="ibh-title">調查提示</span>
          <span className="ibh-toggle" id="ibhToggle">
            {collapsed ? '▸' : '▾'}
          </span>
        </div>
        <div className="ibh-bar-body" id="ibhBody" hidden={collapsed}>
          <p className={hintClass} id="ibhHint" key={fadeKey}>
            {hintText}
          </p>
          {feedback && (
            <p
              className={'ibh-feedback ibh-fade ' + (feedback.ok ? 'ibh-ok' : 'ibh-retry')}
              id="ibhFeedback"
              key={feedback.key}
            >
              {feedback.text}
            </p>
          )}
        </div>
      </div>
    </>
  );
}