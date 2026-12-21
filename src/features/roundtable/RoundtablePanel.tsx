// RoundtablePanel.tsx — 四人圓桌訪談面板（幻覺調查局）React 元件版
// 移植自 hallu-squad 的四人訪談概念：玩家提問，學生、教師、檔案管理員、林教官
// 四位角色依序由後端 LLM 接話，每則發言附「模型回覆」或「⚠ 備援」來源徽章。
// API 契約（POST /api/interview-round）由 roundtable.ts 的 requestRound 承接，零改變。
//
// DOM 結構與 class（ibrt-*）與原命令式版本完全一致；CSS 不在此 import
// （由整合層於 main 入口集中載入 roundtable.css）。
// 純邏輯（buildRequestBody、appendHistory、示範問題、history 過濾與上限）
// 全部保留在 roundtable.ts 並 export，供 node 測試直接使用。
//
// 開啟入口已場景化：監聽 window 事件 'ib:roundtable'（由 3D 場景的圓桌熱點派發）→ 開啟面板。
// 掛載時註冊 window.IBRoundtable = { open, close, isOpen }，供整合層呼叫。

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEMO_QUESTIONS,
  badgeMeta,
  appendHistory,
  requestRound,
  readLevel,
} from './roundtable.tsx';
import type { HistoryEntry } from './roundtable.tsx';

/** 對話串中的單則訊息（提問／角色回覆／錯誤提示）。 */
type Message =
  | { kind: 'question'; text: string }
  | { kind: 'reply'; avatar: string; name: string; role: string; source: string; text: string }
  | { kind: 'error'; text: string };

/** 案件索引對應的案件列文字（與原命令式版本一致）。 */
function caseLabel(level: number): string {
  return level === 1 ? '目前案件：案件 02「片面的結論」' : '目前案件：案件 01「失真的報告」';
}

/** 四人討論中的骨架頭像（與原命令式版本一致）。 */
const LOADING_FACES = ['🧑‍🎓', '🧑‍🏫', '🗂️', '🕵️'];

/**
 * 四人圓桌訪談面板。
 * 預設收起（overlay 帶 hidden）；收到 'ib:roundtable' 事件或外部呼叫
 * window.IBRoundtable.open() 時開啟。
 */
export default function RoundtablePanel() {
  const [open, setOpen] = useState(false);       // 面板是否開啟
  const [level, setLevel] = useState(0);          // 目前案件索引（開啟時讀取）
  const [messages, setMessages] = useState<Message[]>([]); // 對話串
  const [busy, setBusy] = useState(false);        // 是否正在等待回覆
  const [input, setInput] = useState('');         // 輸入框內容

  const historyRef = useRef<HistoryEntry[]>([]);  // [{npc, text}]，上限 40（不需渲染，用 ref）
  const openRef = useRef(false);                  // 供 window.IBRoundtable.isOpen() 讀取
  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  /** 對話串捲到最底（新訊息／骨架列出現時）。 */
  const scrollToEnd = useCallback(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollToEnd();
  }, [messages, busy, open, scrollToEnd]);

  /** 送出一輪訪談：提問入串 → 骨架 → 四人回覆（或錯誤提示）。 */
  const submit = useCallback(async (raw: string) => {
    const q = String(raw || '').trim();
    if (!q || busy) return;
    setBusy(true);
    setInput('');
    setMessages((prev) => [...prev, { kind: 'question', text: q }]);
    try {
      const data = await requestRound(q, readLevel(), historyRef.current);
      const replies = Array.isArray(data.replies) ? data.replies : [];
      historyRef.current = appendHistory(historyRef.current, replies);
      setMessages((prev) => [
        ...prev,
        ...replies.map((r: any) => ({
          kind: 'reply' as const,
          avatar: r.avatar || '🗣️',
          name: r.name || '',
          role: r.role || '',
          source: r.source,
          text: r.text,
        })),
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          kind: 'error',
          text: '這輪訪談沒有成功（連線逾時或伺服器忙碌）。你的問題已保留在輸入框，請稍後再送出。',
        },
      ]);
      setInput(q);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const openPanel = useCallback(() => {
    setLevel(readLevel());
    setOpen(true);
  }, []);

  const closePanel = useCallback(() => {
    setOpen(false);
  }, []);

  /** 清空對話（等待回覆中不可清空，與原版本一致）。 */
  const clearThread = useCallback(() => {
    if (busy) return;
    historyRef.current = [];
    setMessages([]);
  }, [busy]);

  // 註冊全域 API 與事件入口；卸載時清掉所有監聽，不殘留。
  useEffect(() => {
    window.IBRoundtable = {
      open: openPanel,
      close: closePanel,
      isOpen: () => openRef.current,
    };
    // 場景化入口：3D 場景的圓桌熱點（或第一人稱按 E）派發 'ib:roundtable' 即開啟面板。
    const onRoundtable = () => openPanel();
    window.addEventListener('ib:roundtable', onRoundtable);
    // Esc 關閉面板（僅在開啟狀態下生效）。
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openRef.current) closePanel();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('ib:roundtable', onRoundtable);
      document.removeEventListener('keydown', onKey);
    };
  }, [openPanel, closePanel]);

  // 開啟時把焦點移到輸入框（與原版本一致）。
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const chips = DEMO_QUESTIONS[level] || [];

  return (
    <div className="ibrt-overlay" hidden={!open}>
      <div className="ibrt-mask" data-ibrt-close onClick={closePanel} />
      <section className="ibrt-panel" role="dialog" aria-modal="true" aria-label="四人圓桌訪談">
        <header className="ibrt-head">
          <div>
            <small className="ibrt-kicker">四人圓桌訪談</small>
            <strong className="ibrt-title">向四位關係人提問</strong>
          </div>
          <button className="ibrt-close" type="button" data-ibrt-close aria-label="關閉" onClick={closePanel}>×</button>
        </header>
        <div className="ibrt-case">{caseLabel(level)}</div>
        <div className="ibrt-chips" role="group" aria-label="示範問題">
          {chips.map((q) => (
            <button key={q} type="button" className="ibrt-chip" onClick={() => submit(q)}>{q}</button>
          ))}
        </div>
        <div className="ibrt-thread" aria-live="polite" ref={threadRef}>
          {messages.length === 0 && !busy && (
            <div className="ibrt-empty">還沒有對話。點上面的示範問題，或直接在下方輸入你的提問。</div>
          )}
          {messages.map((m, i) => {
            if (m.kind === 'question') {
              return (
                <div className="ibrt-row ibrt-row-question" key={i}>
                  <span className="ibrt-avatar">🕵️</span>
                  <div className="ibrt-bubble">
                    <div className="ibrt-msg-head">
                      <strong className="ibrt-name">調查員（你）</strong>
                    </div>
                    <p className="ibrt-text">{m.text}</p>
                  </div>
                </div>
              );
            }
            if (m.kind === 'error') {
              return <div className="ibrt-error" key={i}>{m.text}</div>;
            }
            const meta = badgeMeta(m.source);
            return (
              <div className="ibrt-row ibrt-row-npc" key={i}>
                <span className="ibrt-avatar">{m.avatar}</span>
                <div className="ibrt-bubble">
                  <div className="ibrt-msg-head">
                    <strong className="ibrt-name">{m.name}</strong>
                    {m.role ? <small className="ibrt-role">{m.role}</small> : null}
                    <span className={`ibrt-badge ibrt-badge-${meta.kind}`}>{meta.label}</span>
                  </div>
                  <p className="ibrt-text">{m.text}</p>
                </div>
              </div>
            );
          })}
          {busy && (
            <div className="ibrt-row ibrt-row-loading">
              <span className="ibrt-avatar">💬</span>
              <div className="ibrt-bubble ibrt-bubble-loading">
                <div className="ibrt-loading-heads">
                  {LOADING_FACES.map((em) => (
                    <span className="ibrt-loading-face" key={em}>{em}</span>
                  ))}
                </div>
                <p className="ibrt-loading-text">四人討論中</p>
              </div>
            </div>
          )}
        </div>
        <footer className="ibrt-foot">
          <input
            className="ibrt-input"
            type="text"
            maxLength={500}
            placeholder="追問任何問題……（Enter 送出）"
            value={input}
            ref={inputRef}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(input);
              }
            }}
          />
          <button className="ibrt-send" type="button" disabled={busy} onClick={() => submit(input)}>送出</button>
          <button className="ibrt-clear" type="button" onClick={clearThread}>清空對話</button>
        </footer>
      </section>
    </div>
  );
}