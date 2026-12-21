// roundtable.ts — 四人圓桌訪談面板（幻覺調查局）
// 移植自 hallu-squad 的四人訪談概念：玩家提問，學生、教師、檔案管理員、林教官
// 四位角色依序由後端 LLM 接話，每則發言附「模型回覆」或「⚠ 備援」來源徽章。
// API 契約：POST /api/interview-round，body {question, level, history:[{npc,text}]}，
// 回 {question, replies:[{npc,name,role,avatar,text,source}]}。
// 自建 DOM，class 前綴 ibrt-；暴露 window.IBRoundtable = { open(), close(), isOpen() }。
// 開啟入口已場景化：監聽 window 事件 'ib:roundtable'（由 3D 場景的圓桌熱點派發）→ open()。
// 純邏輯段落可在 node 測試（無 DOM 環境時自動跳過 UI 組裝）。

import type { NpcId } from '../../types.ts';
import './roundtable.css';

// ---------- 純資料與邏輯（可在 node 測試） ----------

/** 四位角色 id，與後端 INTERVIEW_ORDER 一致。 */
export const VALID_NPCS: NpcId[] = ['student', 'teacher', 'archivist', 'instructor'];

/** history 上限，與後端 slice(-40) 對齊。 */
export const MAX_HISTORY = 40;

/** 訪談 history 中的單則發言 */
interface HistoryEntry {
  npc: string;
  text: string;
}

/** 每案示範問題（繁體中文），點了即送出。鍵為案件索引。 */
export const DEMO_QUESTIONS: Record<number, string[]> = {
  0: [
    '報告說成績提升 40%，這個數字是怎麼來的？',
    '《校園數位學習白皮書》這份文獻你們誰見過？',
  ],
  1: [
    '新菜單的滿意度是怎麼算的？',
    '如果漲價，學生還會買嗎？',
  ],
};

/** 依來源回傳徽章標記：model→「模型回覆」（青綠）、fallback→「⚠ 備援」（暖色）。 */
export function badgeMeta(source?: string): { label: string; kind: 'fallback' | 'model' } {
  return source === 'fallback'
    ? { label: '⚠ 備援', kind: 'fallback' }
    : { label: '模型回覆', kind: 'model' };
}

/** level 只收 0 或 1，其餘一律歸 0。 */
export function normalizeLevel(level: any): number {
  return Number(level) === 1 ? 1 : 0;
}

/** history 清洗：過濾非法 npc 與空字串、截斷長度、只留最後 40 筆。 */
export function normalizeHistory(history: any): HistoryEntry[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((h: any) => h && VALID_NPCS.includes(h.npc) && typeof h.text === 'string' && h.text.trim())
    .slice(-MAX_HISTORY)
    .map((h: any) => ({ npc: h.npc, text: h.text.slice(0, 600) }));
}

/** 把一輪四位角色的發言併入 history（同樣受限於 40 筆上限）。 */
export function appendHistory(history: any, replies: any): HistoryEntry[] {
  const base = normalizeHistory(history);
  const extra: HistoryEntry[] = [];
  if (Array.isArray(replies)) {
    for (const r of replies) {
      if (r && VALID_NPCS.includes(r.npc) && typeof r.text === 'string' && r.text.trim()) {
        extra.push({ npc: r.npc, text: String(r.text).slice(0, 600) });
      }
    }
  }
  return [...base, ...extra].slice(-MAX_HISTORY);
}

/** 組請求 body：question 去空白、截 500 字，level 歸一，history 清洗。 */
export function buildRequestBody(question: any, level: any, history: any) {
  return {
    question: String(question || '').trim().slice(0, 500),
    level: normalizeLevel(level),
    history: normalizeHistory(history),
  };
}

/** 從 localStorage 'hbi-v3' 讀目前案件索引（無瀏覽器環境時回傳 0）。 */
export function readLevel(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    return normalizeLevel(JSON.parse(localStorage.getItem('hbi-v3') || '{}').level || 0);
  } catch {
    return 0;
  }
}

/**
 * 送出一輪訪談請求。fetchFn 可注入（測試用 stub）。
 * 成功回傳 {question, replies}；HTTP 失敗或格式錯誤時 throw。
 */
export async function requestRound(question: any, level: any, history: any, fetchFn?: (url: string, opts: any) => Promise<any>) {
  const doFetch = fetchFn || fetch;
  const body = buildRequestBody(question, level, history);
  const res = await doFetch('/api/interview-round', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res || !res.ok) throw new Error('訪談請求失敗，請稍後再試');
  const data = await res.json();
  if (!data || !Array.isArray(data.replies)) throw new Error('訪談回應格式錯誤');
  return data;
}

// ---------- UI（僅瀏覽器環境組裝） ----------

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const state: { history: HistoryEntry[]; busy: boolean; lastQuestion: string } = {
    history: [],       // [{npc, text}]，上限 40
    busy: false,       // 是否正在等待回覆
    lastQuestion: '',  // 送出失敗時保留輸入用
  };

  function caseLabel(level: number): string {
    return level === 1 ? '目前案件：案件 02「片面的結論」' : '目前案件：案件 01「失真的報告」';
  }

  function el(tag: string, cls?: string, text?: string): HTMLElement {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /** 面板 DOM 引用集合 */
  interface UiRefs {
    overlay: HTMLElement;
    thread: HTMLElement;
    chips: HTMLElement;
    input: HTMLInputElement;
    sendBtn: HTMLButtonElement;
    clearBtn: HTMLButtonElement;
    caseEl: HTMLElement;
  }

  let ui: UiRefs | null = null; // { overlay, thread, chips, input, sendBtn, clearBtn, caseEl }

  function ensureUI(): UiRefs {
    if (ui) return ui;
    const overlay = el('div', 'ibrt-overlay');
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="ibrt-mask" data-ibrt-close></div>
      <section class="ibrt-panel" role="dialog" aria-modal="true" aria-label="四人圓桌訪談">
        <header class="ibrt-head">
          <div>
            <small class="ibrt-kicker">四人圓桌訪談</small>
            <strong class="ibrt-title">向四位關係人提問</strong>
          </div>
          <button class="ibrt-close" type="button" data-ibrt-close aria-label="關閉">×</button>
        </header>
        <div class="ibrt-case"></div>
        <div class="ibrt-chips" role="group" aria-label="示範問題"></div>
        <div class="ibrt-thread" aria-live="polite"></div>
        <footer class="ibrt-foot">
          <input class="ibrt-input" type="text" maxlength="500" placeholder="追問任何問題……（Enter 送出）">
          <button class="ibrt-send" type="button">送出</button>
          <button class="ibrt-clear" type="button">清空對話</button>
        </footer>
      </section>`;
    document.body.appendChild(overlay);

    ui = {
      overlay,
      caseEl: overlay.querySelector('.ibrt-case') as HTMLElement,
      chips: overlay.querySelector('.ibrt-chips') as HTMLElement,
      thread: overlay.querySelector('.ibrt-thread') as HTMLElement,
      input: overlay.querySelector('.ibrt-input') as HTMLInputElement,
      sendBtn: overlay.querySelector('.ibrt-send') as HTMLButtonElement,
      clearBtn: overlay.querySelector('.ibrt-clear') as HTMLButtonElement,
    };

    overlay.addEventListener('click', (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('[data-ibrt-close]')) close();
    });
    ui.sendBtn.addEventListener('click', () => submit(ui.input.value));
    ui.input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(ui.input.value); }
    });
    ui.clearBtn.addEventListener('click', clearThread);
    document.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen()) close();
    });
    return ui;
  }

  function renderCase(): void {
    const level = readLevel();
    ui.caseEl.textContent = caseLabel(level);
    ui.chips.innerHTML = '';
    const list = DEMO_QUESTIONS[level] || [];
    for (const q of list) {
      const chip = el('button', 'ibrt-chip', q) as HTMLButtonElement;
      chip.type = 'button';
      chip.addEventListener('click', () => submit(q));
      ui.chips.appendChild(chip);
    }
  }

  function scrollToEnd() {
    ui.thread.scrollTop = ui.thread.scrollHeight;
  }

  function appendQuestion(text: string) {
    const row = el('div', 'ibrt-row ibrt-row-question');
    row.appendChild(el('span', 'ibrt-avatar', '🕵️'));
    const bubble = el('div', 'ibrt-bubble');
    const head = el('div', 'ibrt-msg-head');
    head.appendChild(el('strong', 'ibrt-name', '調查員（你）'));
    bubble.appendChild(head);
    bubble.appendChild(el('p', 'ibrt-text', text));
    row.appendChild(bubble);
    ui.thread.appendChild(row);
    scrollToEnd();
  }

  function appendReply(reply: any) {
    const meta = badgeMeta(reply.source);
    const row = el('div', 'ibrt-row ibrt-row-npc');
    row.appendChild(el('span', 'ibrt-avatar', reply.avatar || '🗣️'));
    const bubble = el('div', 'ibrt-bubble');
    const head = el('div', 'ibrt-msg-head');
    head.appendChild(el('strong', 'ibrt-name', reply.name || ''));
    if (reply.role) head.appendChild(el('small', 'ibrt-role', reply.role));
    const badge = el('span', `ibrt-badge ibrt-badge-${meta.kind}`, meta.label);
    head.appendChild(badge);
    bubble.appendChild(head);
    bubble.appendChild(el('p', 'ibrt-text', reply.text));
    row.appendChild(bubble);
    ui.thread.appendChild(row);
    scrollToEnd();
  }

  function appendLoading() {
    const row = el('div', 'ibrt-row ibrt-row-loading');
    row.appendChild(el('span', 'ibrt-avatar', '💬'));
    const bubble = el('div', 'ibrt-bubble ibrt-bubble-loading');
    const heads = el('div', 'ibrt-loading-heads');
    for (const em of ['🧑‍🎓', '🧑‍🏫', '🗂️', '🕵️']) {
      heads.appendChild(el('span', 'ibrt-loading-face', em));
    }
    bubble.appendChild(heads);
    bubble.appendChild(el('p', 'ibrt-loading-text', '四人討論中'));
    row.appendChild(bubble);
    ui.thread.appendChild(row);
    scrollToEnd();
    return row;
  }

  function appendError(text: string) {
    const note = el('div', 'ibrt-error', text);
    ui.thread.appendChild(note);
    scrollToEnd();
  }

  function clearThread() {
    if (state.busy) return;
    state.history = [];
    if (!ui) return;
    ui.thread.innerHTML = '';
    const hint = el('div', 'ibrt-empty', '還沒有對話。點上面的示範問題，或直接在下方輸入你的提問。');
    ui.thread.appendChild(hint);
  }

  async function submit(question: string) {
    const q = String(question || '').trim();
    if (!q || state.busy) return;
    if (!ui) return;
    const empty = ui.thread.querySelector('.ibrt-empty');
    if (empty) empty.remove();
    state.busy = true;
    state.lastQuestion = q;
    ui.sendBtn.disabled = true;
    ui.input.value = '';
    appendQuestion(q);
    const loading = appendLoading();
    try {
      const data = await requestRound(q, readLevel(), state.history);
      loading.remove();
      for (const reply of (data.replies || [])) appendReply(reply);
      state.history = appendHistory(state.history, data.replies);
    } catch {
      loading.remove();
      appendError('這輪訪談沒有成功（連線逾時或伺服器忙碌）。你的問題已保留在輸入框，請稍後再送出。');
      ui.input.value = state.lastQuestion;
    } finally {
      state.busy = false;
      state.lastQuestion = '';
      ui.sendBtn.disabled = false;
      scrollToEnd();
    }
  }

  function open() {
    const u = ensureUI();
    renderCase();
    if (!u.thread.children.length) clearThread();
    u.overlay.hidden = false;
    u.input.focus();
  }

  function close() {
    if (!ui) return;
    ui.overlay.hidden = true;
  }

  function isOpen() {
    return Boolean(ui && !ui.overlay.hidden);
  }

  ensureUI();
  window.IBRoundtable = { open, close, isOpen };
  // 場景化入口：3D 場景的圓桌熱點（或第一人稱按 E）派發 'ib:roundtable' 即開啟面板。
  window.addEventListener('ib:roundtable', () => open());
}