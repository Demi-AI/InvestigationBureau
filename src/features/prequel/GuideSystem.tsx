// GuideSystem.tsx — 手指指標＋小提醒視窗的指引系統（React 元件版）
// 掛載後註冊 window.IBGuide = { pointAt, hint, hide, next }，供主流程（PaperFlow 等）呼叫：
//   window.IBGuide.pointAt('#upload-btn')          // 手指指向某元素（CSS selector）
//   window.IBGuide.pointAt(buttonEl)               // 手指指向某個 DOM 元素
//   window.IBGuide.pointAt({ x: 400, y: 300 })     // 手指指向螢幕座標
//   window.IBGuide.pointAt(sel, { placement: 'top', hint: '請點擊電腦上傳論文' })
//   window.IBGuide.hint('請點擊電腦上傳論文')      // 只顯示小提醒視窗
//   window.IBGuide.next('證據收齊了，回到桌面')    // 清掉舊指向、顯示新一步提醒
//   window.IBGuide.hide()                          // 全部隱藏
// 另匯出 useGuide() hook：元件內直接拿同一組 API（未掛載 GuideSystem 時退回獨立引擎）。

import { useEffect, useMemo, useRef, useState } from 'react';
import { createGuideEngine, type GuideEngine, type GuideState, type IBGuideApi } from './guide-logic.ts';
import './prequel.css';

/** 手指定位結果（viewport 座標）。 */
interface FingerPos {
  x: number;
  y: number;
  placement: string;
  pulse: boolean;
}

/** 依目標與 placement 算手指在 viewport 的位置。 */
function computeFingerPos(target: NonNullable<GuideState['target']>): FingerPos {
  const OFFSET = 14; // 手指與目標的間距（px）
  if (target.kind === 'point') {
    return { x: target.x ?? 0, y: target.y ?? 0, placement: target.placement, pulse: target.pulse };
  }
  let rect: DOMRect | null = null;
  if (target.kind === 'element' && target.element && typeof (target.element as Element).getBoundingClientRect === 'function') {
    rect = (target.element as Element).getBoundingClientRect();
  } else if (target.kind === 'selector' && typeof document !== 'undefined') {
    const el = document.querySelector(target.selector || 'body');
    if (el) rect = el.getBoundingClientRect();
  }
  if (!rect) {
    // 找不到目標：退回右下預設位置，避免手指消失在畫面外。
    return { x: window.innerWidth - 90, y: window.innerHeight - 90, placement: target.placement, pulse: target.pulse };
  }
  const cx = rect.left + rect.width / 2;
  switch (target.placement) {
    case 'top':
      return { x: cx, y: rect.top - OFFSET, placement: target.placement, pulse: target.pulse };
    case 'left':
      return { x: rect.left - OFFSET, y: rect.top + rect.height / 2, placement: target.placement, pulse: target.pulse };
    case 'right':
      return { x: rect.right + OFFSET, y: rect.top + rect.height / 2, placement: target.placement, pulse: target.pulse };
    default:
      return { x: cx, y: rect.bottom + OFFSET, placement: target.placement, pulse: target.pulse };
  }
}

/**
 * 指引系統元件：渲染手指指標（👆 點按脈動）與角落小提醒視窗。
 * 狀態機在 guide-logic.ts（純邏輯）；這裡只做訂閱渲染與 DOM 定位。
 */
export default function GuideSystem() {
  const engine = useMemo(() => createGuideEngine(), []);
  const [state, setState] = useState<GuideState>(() => engine.getState());
  const [fingerPos, setFingerPos] = useState<FingerPos | null>(null);

  // 按 × 後 15 秒內不再重彈提示盒（手指仍顯示）——跟隨 interval 不會让 × 失效
  const suppressUntil = useRef(0);
  const suppressed = () => Date.now() < suppressUntil.current;
  // 「點到目標就收手指」：記錄最近指向目標 id＋座標；點擊命中後抑制手指直到新目標
  const lastIdRef = useRef<string | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const clickSuppressedRef = useRef(false);

  // 訂閱狀態機 + 註冊 window.IBGuide。
  useEffect(() => {
    const unsubscribe = engine.subscribe(setState);
    const api: IBGuideApi = {
      pointAt: (input, opts) => {
        const id = (opts && opts.id) || (typeof input === 'string' ? input : '__coord');
        if (id !== lastIdRef.current) {
          lastIdRef.current = id;
          clickSuppressedRef.current = false; // 新步驟指新目標：手指重新出來
        }
        if (typeof input !== 'string' && (input as any).x !== undefined) {
          lastPointRef.current = { x: (input as any).x, y: (input as any).y };
        }
        if (clickSuppressedRef.current) return false; // 已點到：手指保持隱藏
        if (opts && opts.hint && suppressed()) return engine.pointAt(input, { ...opts, hint: undefined });
        return engine.pointAt(input, opts);
      },
      hint: (text) => (suppressed() ? false : engine.hint(text)),
      hide: () => engine.hide(),
      clearFinger: () => engine.clearFinger(),
      next: (text) => (suppressed() ? false : engine.next(text))
    };
    window.IBGuide = api;
    // 玩家點到被指的目标 → 手指消失（直到下一步指新目標才再出現）
    const hideNow = () => {
      if (!clickSuppressedRef.current) {
        clickSuppressedRef.current = true;
        engine.clearFinger();
      }
    };
    const onClick = (ev: MouseEvent) => {
      const id = lastIdRef.current;
      if (!id) return;
      if (id === '__coord') {
        const p = lastPointRef.current;
        if (p && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 70) hideNow();
        return;
      }
      const el = document.querySelector(id);
      if (el && (el === (ev.target as Node) || el.contains(ev.target as Node))) hideNow();
    };
    const onSpot = () => hideNow();
    document.addEventListener('click', onClick, true);
    window.addEventListener('scene:item', onSpot);
    window.addEventListener('ib:board', onSpot);
    window.addEventListener('ib:roundtable', onSpot);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('scene:item', onSpot);
      window.removeEventListener('ib:board', onSpot);
      window.removeEventListener('ib:roundtable', onSpot);
    };
    return () => {
      unsubscribe();
      if (window.IBGuide === api) delete window.IBGuide;
    };
  }, [engine]);

  // 手指定位：狀態變化時重算；可見期間跟著捲動／縮放更新。
  useEffect(() => {
    if (!state.fingerVisible || !state.target) {
      setFingerPos(null);
      return;
    }
    const update = () => setFingerPos(computeFingerPos(state.target!));
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [state.fingerVisible, state.target]);

  return (
    <>
      {state.fingerVisible && fingerPos && (
        <div
          className={`ibguide-finger${fingerPos.pulse ? ' ibguide-finger--pulse' : ''}`}
          style={{ left: `${fingerPos.x}px`, top: `${fingerPos.y}px` }}
          data-placement={fingerPos.placement}
          aria-hidden="true"
        >
          <span className="ibguide-finger-ring" />
          <span className="ibguide-finger-icon">👆</span>
        </div>
      )}
      {state.hintVisible && state.hintText && (
        <div className="ibguide-hint" role="status">
          <span className="ibguide-hint-badge">教官提醒</span>
          <p className="ibguide-hint-text">{state.hintText}</p>
          <button type="button" className="ibguide-hint-close" onClick={() => { suppressUntil.current = Date.now() + 15000; engine.hide(); }} aria-label="關閉提醒">
            ✕
          </button>
        </div>
      )}
    </>
  );
}

/**
 * useGuide：在元件內取得指引 API（pointAt／hint／hide／next）。
 * GuideSystem 已掛載時直接用 window.IBGuide（單一來源）；
 * 否則退回一個獨立引擎（不渲染指標，只記錄狀態，方便測試與漸進整合）。
 */
export function useGuide(): GuideEngine {
  const fallback = useMemo(() => createGuideEngine(), []);
  return {
    pointAt: (input, opts) => (window.IBGuide ? window.IBGuide.pointAt(input, opts) : fallback.pointAt(input, opts)),
    hint: (text) => (window.IBGuide ? window.IBGuide.hint(text) : fallback.hint(text)),
    hide: () => (window.IBGuide ? window.IBGuide.hide() : fallback.hide()),
    clearFinger: () => (window.IBGuide && window.IBGuide.clearFinger ? window.IBGuide.clearFinger() : fallback.clearFinger()),
    next: (text) => (window.IBGuide ? window.IBGuide.next(text) : fallback.next(text)),
    // getState／subscribe 一律走本地引擎（window.IBGuide 對外契約不含這兩項）。
    getState: () => fallback.getState(),
    subscribe: (listener) => fallback.subscribe(listener)
  };
}