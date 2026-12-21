// src/features/prequel/guide-logic.ts — 指引系統狀態機（純邏輯，node 測試用）
// 供 GuideSystem.tsx（手指指標＋小提醒視窗）與主流程（PaperFlow 等）共用。
// 對外 API（由 GuideSystem 註冊到 window.IBGuide）：
//   window.IBGuide = { pointAt(selectorOrEl, opts), hint(text), hide(), next(text) }
//
// 設計：engine 是純狀態機（無 DOM 依賴），元素定位（querySelector／getBoundingClientRect）
// 留在 GuideSystem 的渲染層做，所以本檔可以在 Node --test 直接測。

/** 手指指標的擺放方位（相對目標元素）。 */
export type GuidePlacement = 'top' | 'bottom' | 'left' | 'right';

/** pointAt 的可選項。 */
export interface GuidePointOptions {
  /** 目標識別 id：同 id 重指不重置抑制；換 id（新步驟）才重新顯示手指。 */
  id?: string;
  /** 手指相對目標的位置，預設 'bottom'。 */
  placement?: GuidePlacement;
  /** 指向的同時顯示一句提醒文字（可選）。 */
  hint?: string;
  /** 是否播放點按脈動動畫，預設 true。 */
  pulse?: boolean;
}

/** pointAt 接受的輸入：CSS selector 字串、DOM 元素、或 {x, y} 座標。 */
export type GuideTargetInput =
  | string
  | { x: number; y: number }
  | Element
  | { selector?: string; x?: number; y?: number };

/** 正規化後的指引目標（engine 內部狀態）。 */
export interface GuideTarget {
  kind: 'selector' | 'point' | 'element';
  selector?: string;
  element?: unknown;
  x?: number;
  y?: number;
  placement: GuidePlacement;
  pulse: boolean;
}

/** 指引系統整體可見狀態。 */
export interface GuideState {
  /** 手指指標是否顯示。 */
  fingerVisible: boolean;
  /** 手指指向的目標（fingerVisible 為 true 時非 null）。 */
  target: GuideTarget | null;
  /** 小提醒視窗是否顯示。 */
  hintVisible: boolean;
  /** 小提醒視窗文字。 */
  hintText: string;
}

/** 指引引擎契約。 */
export interface GuideEngine {
  /** 指向目標並顯示手指指標；回傳是否成功（參數非法回傳 false 且狀態不變）。 */
  pointAt(input: GuideTargetInput, opts?: GuidePointOptions): boolean;
  /** 顯示小提醒視窗（一句話指令）；空字串回傳 false。 */
  hint(text: string): boolean;
  /** 只隱藏手指與目標（保留小提醒視窗）。 */
  clearFinger(): void;
  /** 隱藏手指與小提醒視窗，清空狀態。 */
  hide(): void;
  /** 推進到下一步：清掉舊指向、顯示新提醒文字。 */
  next(text: string): boolean;
  /** 當前狀態快照（複製，外部修改不影響 engine）。 */
  getState(): GuideState;
  /** 訂閱狀態變化（任何 API 變更後觸發）；回傳取消訂閱函式。 */
  subscribe(listener: (state: GuideState) => void): () => void;
}

/**
 * 把 pointAt 的輸入正規化成 GuideTarget；無法識別的輸入回傳 null。
 * 純函式：只檢查形狀，不碰 DOM。
 */
export function normalizeTarget(
  input: GuideTargetInput,
  opts: GuidePointOptions = {}
): GuideTarget | null {
  const placement: GuidePlacement =
    opts.placement === 'top' || opts.placement === 'bottom' || opts.placement === 'left' || opts.placement === 'right'
      ? opts.placement
      : 'bottom';
  const pulse = opts.pulse !== false;

  if (typeof input === 'string') {
    const selector = input.trim();
    if (!selector) return null;
    return { kind: 'selector', selector, placement, pulse };
  }
  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    // 座標：{x, y} 且皆為有限數
    if (typeof obj.x === 'number' && typeof obj.y === 'number' && Number.isFinite(obj.x) && Number.isFinite(obj.y)) {
      return { kind: 'point', x: obj.x, y: obj.y, placement, pulse };
    }
    // DOM 元素：鴨子型別判斷（不依賴 DOM 套件，Node 測試可傳假物件）
    const isElementLike =
      typeof obj.getBoundingClientRect === 'function' ||
      typeof obj.tagName === 'string' ||
      typeof obj.nodeType === 'number';
    if (isElementLike) {
      return { kind: 'element', element: input, placement, pulse };
    }
    // 描述物件：至少給 selector 或座標之一
    if (typeof obj.selector === 'string' && obj.selector.trim()) {
      return { kind: 'selector', selector: obj.selector.trim(), placement, pulse };
    }
  }
  return null;
}

/** 建立指引引擎（每個畫面一個；無 DOM 依賴）。 */
export function createGuideEngine(): GuideEngine {
  let state: GuideState = { fingerVisible: false, target: null, hintVisible: false, hintText: '' };
  const listeners = new Set<(state: GuideState) => void>();

  const publish = () => {
    const snapshot = getState();
    listeners.forEach((fn) => fn(snapshot));
  };

  function getState(): GuideState {
    return { ...state, target: state.target ? { ...state.target } : null };
  }

  return {
    pointAt(input, opts = {}) {
      const target = normalizeTarget(input, opts);
      if (!target) return false;
      state = {
        fingerVisible: true,
        target,
        hintVisible: typeof opts.hint === 'string' && opts.hint.trim() ? true : state.hintVisible,
        hintText: typeof opts.hint === 'string' && opts.hint.trim() ? opts.hint.trim() : state.hintText
      };
      publish();
      return true;
    },

    hint(text) {
      const t = typeof text === 'string' ? text.trim() : '';
      if (!t) return false;
      state = { ...state, hintVisible: true, hintText: t };
      publish();
      return true;
    },

    hide() {
      state = { fingerVisible: false, target: null, hintVisible: false, hintText: '' };
      publish();
    },

    clearFinger() {
      state = { ...state, fingerVisible: false, target: null };
      publish();
    },

    next(text) {
      const t = typeof text === 'string' ? text.trim() : '';
      if (!t) return false;
      // 推進：舊的指向清掉，只保留新的一步提醒（下一步再用 pointAt 指）。
      state = { fingerVisible: false, target: null, hintVisible: true, hintText: t };
      publish();
      return true;
    },

    getState,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

/** window.IBGuide 對外 API 的形式（GuideSystem 註冊、主流程呼叫）。 */
export interface IBGuideApi {
  pointAt(input: GuideTargetInput, opts?: GuidePointOptions): boolean;
  hint(text: string): boolean;
  hide(): void;
  clearFinger(): void;
  next(text: string): boolean;
}

declare global {
  interface Window {
    IBGuide?: IBGuideApi;
  }
}