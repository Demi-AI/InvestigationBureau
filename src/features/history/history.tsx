// history.tsx — 幻覺調查局：歷史紀錄瀏覽區（純邏輯，無 DOM 依賴）
// 紀錄存於 localStorage 的 'hbi-history' 鍵：JSON 陣列，每筆為一則結案紀錄。
// 本檔不 import React、不碰 window（除 enterFirstPerson 明确以參數注入），
// 全部函式可獨立以 node --test 測試（store 參數注入取代 localStorage）。
//
// 紀錄格式（HistorySession）：
//   id         唯一識別（自動產生，可省略）
//   kind       'case'（案件）或 'paper'（論文核對）
//   caseIndex  案件索引（0 起算）
//   title      案件／論文標題
//   score      得分
//   total      滿分
//   grade      等級 A-D（可省略，自動依 score/total 換算）
//   finishedAt 完成時間 ISO 字串（可省略，自動補當前時間）
//   details    各段（主張）核對明細
//
// 主流程呼叫方式：import { recordSession } from '.../HistoryPanel.tsx';
// 於結案時 recordSession({ kind:'case', caseIndex, title, score, total, details })。

/** 紀錄等級。 */
export type HistoryGrade = 'A' | 'B' | 'C' | 'D';

/** 單一段落（主張）核對明細。 */
export interface ClaimDetail {
  /** 主張原文。 */
  text: string;
  /** 是否核對正確。 */
  correct: boolean;
  /** 玩家選擇的判斷（來源支持／不支持／無法核實等，可空）。 */
  verdict?: string;
  /** 玩家選擇的證據名稱（可空）。 */
  evidence?: string;
  /** 教官解說或結案說明（可空）。 */
  explain?: string;
}

/** 一則歷史紀錄。 */
export interface HistorySession {
  id: string;
  kind: 'case' | 'paper';
  caseIndex: number;
  title: string;
  score: number;
  total: number;
  grade: HistoryGrade;
  finishedAt: string;
  details: ClaimDetail[];
}

/** localStorage 鍵名。 */
export const HISTORY_KEY = 'hbi-history';

/** 紀錄上限（超出時丟棄最舊的）。 */
export const MAX_SESSIONS = 50;

/** 最小儲存介面（與 localStorage.Storage 同形，測試可注入記憶體版）。 */
export interface SessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 取得瀏覽器 localStorage；Node 測試環境回傳 null。 */
function defaultStore(): SessionStore | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* 隱私模式等環境讀不到時降級 */
  }
  return null;
}

/** 產生唯一識別碼（時間戳＋隨機碼，無依賴 crypto）。 */
export function makeId(): string {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `h-${t}-${r}`;
}

/**
 * 依得分比例換算等級：
 *   ≥90% → A；≥60% → B；≥30% → C；其餘 → D。
 * 以 3 題案件為例：3/3→A、2/3→B、1/3→C、0/3→D。
 */
export function gradeFromScore(score: number, total: number): HistoryGrade {
  if (!Number.isFinite(total) || total <= 0) return 'D';
  const r = score / total;
  if (r >= 0.9) return 'A';
  if (r >= 0.6) return 'B';
  if (r >= 0.3) return 'C';
  return 'D';
}

function clampScore(v: unknown, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

/** 明細單項歸一（缺欄位補空值，correct 轉布林）。 */
function normalizeDetail(d: any): ClaimDetail {
  return {
    text: typeof d?.text === 'string' ? d.text : '',
    correct: !!d?.correct,
    verdict: typeof d?.verdict === 'string' ? d.verdict : '',
    evidence: typeof d?.evidence === 'string' ? d.evidence : '',
    explain: typeof d?.explain === 'string' ? d.explain : '',
  };
}

/**
 * 紀錄歸一：補齊 id／finishedAt／grade，限制分數範圍，
 * 回傳完整且型別安全的 HistorySession。
 */
export function normalizeSession(input: any, now: Date = new Date()): HistorySession {
  const raw = input && typeof input === 'object' ? input : {};
  const kind: 'case' | 'paper' = raw.kind === 'paper' ? 'paper' : 'case';
  const total = Number.isFinite(Number(raw.total)) && Number(raw.total) > 0 ? Math.round(Number(raw.total)) : 3;
  const score = clampScore(raw.score, total);
  const caseIndex = Number.isFinite(Number(raw.caseIndex)) ? Math.max(0, Math.round(Number(raw.caseIndex))) : 0;
  const finishedAt =
    typeof raw.finishedAt === 'string' && raw.finishedAt ? raw.finishedAt : now.toISOString();
  const grades: HistoryGrade[] = ['A', 'B', 'C', 'D'];
  const grade: HistoryGrade = grades.includes(raw.grade) ? raw.grade : gradeFromScore(score, total);
  const details: ClaimDetail[] = Array.isArray(raw.details) ? raw.details.map(normalizeDetail) : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
    kind,
    caseIndex,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '未命名案件',
    score,
    total,
    grade,
    finishedAt,
    details,
  };
}

/**
 * 讀取全部歷史紀錄（新到舊排序）。存檔損壞或格式不符時回傳空陣列，
 * 並嘗試清掉壞掉的存檔避免反復出錯。
 */
export function loadSessions(store: SessionStore | null = defaultStore()): HistorySession[] {
  if (!store) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(store.getItem(HISTORY_KEY) || 'null');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const list = parsed
    .filter((x) => x && typeof x === 'object')
    .map((x) => normalizeSession(x))
    .sort((a, b) => (a.finishedAt < b.finishedAt ? 1 : -1));
  return list;
}

/** 寫回全部紀錄（超出上限時保留最新 MAX_SESSIONS 筆）。 */
export function saveSessions(list: HistorySession[], store: SessionStore | null = defaultStore()): void {
  if (!store) return;
  const trimmed = list.slice(-MAX_SESSIONS);
  store.setItem(HISTORY_KEY, JSON.stringify(trimmed));
}

/**
 * 新增一則歷史紀錄（供主流程於結案時呼叫）。
 * 回傳存入後的完整紀錄（含自動補齊的 id／grade／finishedAt）。
 */
/** 移除一筆歷史紀錄。 */
export function removeSession(id: string, store: SessionStore | null = defaultStore()): HistorySession[] {
  const list = loadSessions(store).filter((s) => s.id !== id);
  saveSessions(list, store);
  return list;
}

/** 清空所有歷史紀錄。 */
export function clearSessions(store: SessionStore | null = defaultStore()): HistorySession[] {
  saveSessions([], store);
  return [];
}

export function recordSession(session: any, store: SessionStore | null = defaultStore()): HistorySession {
  const entry = normalizeSession(session);
  const list = loadSessions(store);
  list.push(entry);
  saveSessions(list, store);
  return entry;
}

/** 彙總統計：筆數、最高等級、各等級次數、總分（不計算平均）。 */
export function summarize(sessions: HistorySession[]): {
  count: number;
  best: HistoryGrade | null;
  grades: Record<HistoryGrade, number>;
  totalPoints: number;
} {
  const grades: Record<HistoryGrade, number> = { A: 0, B: 0, C: 0, D: 0 };
  let totalPoints = 0;
  for (const s of sessions) {
    grades[s.grade] = (grades[s.grade] || 0) + 1;
    totalPoints += s.score;
  }
  const order: HistoryGrade[] = ['A', 'B', 'C', 'D'];
  const best = order.find((g) => grades[g] > 0) || null;
  return {
    count: sessions.length,
    best,
    grades,
    totalPoints,
  };
}

/** 明細組裝後的顯示列。 */
export interface DetailRow {
  label: string;
  ok: boolean;
  claim: string;
  verdict: string;
  evidence: string;
  explain: string;
}

/**
 * 將一則紀錄組裝成明细顯示列（各段核對結果）。
 * 缺少 details 時以 score/total 組出基本列，確保明細面板永不空白。
 */
export function buildDetail(session: HistorySession): DetailRow[] {
  const s = normalizeSession(session);
  if (s.details.length) {
    return s.details.map((d, i) => ({
      label: `主張 ${i + 1}`,
      ok: d.correct,
      claim: d.text || `主張 ${i + 1}`,
      verdict: d.verdict || '未填',
      evidence: d.evidence || '未選',
      explain: d.explain || '無附帶說明。',
    }));
  }
  const correct = s.score;
  return Array.from({ length: s.total }, (_, i) => {
    const ok = i < correct;
    return {
      label: `主張 ${i + 1}`,
      ok,
      claim: `第 ${i + 1} 段核對（無逐項明細）`,
      verdict: ok ? '來源支持' : '未判定',
      evidence: '—',
      explain: ok ? '本次結案未保留逐項明細，僅記錄總分。' : '本次結案未保留逐項明細，僅記錄總分。',
    };
  });
}

/** ISO 時間轉「YYYY/MM/DD HH:MM」顯示格式（本機時區）。 */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 進入第一人稱觀看。
 * 1. 派發 window CustomEvent 'ib:firstperson'（detail={source:'history',enter:true}）
 *    供主代理／場景引擎接聽；監聽端呼叫 evt.preventDefault() 表示已接手。
 * 2. 若無人接手（事件未被 preventDefault），退回直接點擊 3D 場景既有的
 *    「進入第一人稱」按鈕（.ib3d-mode，scene3d.tsx 的模式切換按鈕）。
 * 回傳是否成功觸發任一途徑。win 參數供測試注入 stub。
 */
export function enterFirstPerson(win?: any): boolean {
  const w = win ?? (typeof window !== 'undefined' ? window : undefined);
  if (!w) return false;
  try {
    const evt = new w.CustomEvent('ib:firstperson', {
      detail: { source: 'history', enter: true },
    });
    w.dispatchEvent(evt);
    if (evt.defaultPrevented) return true;
  } catch {
    /* 不支援 CustomEvent 的環境直接走 fallback */
  }
  try {
    const btn = w.document && typeof w.document.querySelector === 'function'
      ? w.document.querySelector('.ib3d-mode')
      : null;
    if (btn && typeof btn.click === 'function') {
      btn.click();
      return true;
    }
  } catch {
    /* fallback 失敗 */
  }
  return false;
}