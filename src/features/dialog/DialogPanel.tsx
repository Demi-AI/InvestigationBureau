// 幻覺調查局 — NPC 訪談對話面板（DialogPanel.tsx，React 元件）
// 由 dialog.ts 的命令式 DOM 版本改寫而來：立繪＋名牌＋對話文字＋問題選單。
// DOM 結構與 class（ibd-*）與原實作完全一致；CSS 由主入口集中 import，本元件不載入樣式。
// API：window.IBDialog = { open(npcId), close(), isOpen() }
// 事件：監聽 'ib:talk'（detail={npc}）自動開啟；監聽 'ib:case-start'（detail={level}）同步案件；
//       派發 'ib:interview'（detail={npc, questionId}）於首次答完一題時。
// Esc／點擊遮罩關閉。

import { useCallback, useEffect, useRef, useState } from 'react';
import { IB_SCRIPTS } from './dialog.tsx';
import type { NpcScript, ScriptItem } from './dialog.tsx';

const STORE_ANSWERS = 'hbi-interviews-v1';
const STORE_STATE = 'hbi-v3';

/** 預設對話泡泡文字（尚未選題時） */
const DEFAULT_BUBBLE = '有什麼想問的？問吧。';

function readJSON(key: string): any {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

/** 從 localStorage 讀目前案件索引（0 或 1） */
function currentLevel(): number {
  const s = readJSON(STORE_STATE);
  const lv = s && typeof s.level === 'number' ? s.level : 0;
  return lv === 1 ? 1 : 0;
}

/** 讀取各角色已回答題目記錄 */
function loadAnswers(): Record<string, Record<string, boolean>> {
  const a = readJSON(STORE_ANSWERS);
  return a && typeof a === 'object' ? a : {};
}

function saveAnswers(data: Record<string, Record<string, boolean>>) {
  try {
    localStorage.setItem(STORE_ANSWERS, JSON.stringify(data));
  } catch {
    /* 儲存失敗不影響對話 */
  }
}

/** 立繪：依序嘗試 full／head 路徑，全部失敗或無路徑時改用角色字徽章 */
function Portrait({ npc }: { npc: NpcScript }) {
  const candidates: string[] = [];
  if (npc.portrait) {
    if (npc.portrait.full) candidates.push(npc.portrait.full);
    if (npc.portrait.head) candidates.push(npc.portrait.head);
  }
  const [idx, setIdx] = useState(0);
  // 換角色時重設圖片索引
  useEffect(() => {
    setIdx(0);
  }, [npc]);

  if (idx >= candidates.length) {
    return (
      <div className="ibd-portrait">
        <div className="ibd-portrait-fallback">{npc.char}</div>
        <small className="ibd-portrait-title">{npc.title}</small>
      </div>
    );
  }
  return (
    <div className="ibd-portrait">
      <img
        className="ibd-portrait-img"
        alt={npc.name}
        src={candidates[idx]}
        onError={() => setIdx((i) => i + 1)}
      />
    </div>
  );
}

/** 訪談對話面板（預設輸出） */
export default function DialogPanel() {
  // 目前開啟的角色 id（null＝關閉）
  const [npcId, setNpcId] = useState<string | null>(null);
  // 目前選中的題目 id（null＝尚未提問）
  const [activeQ, setActiveQ] = useState<string | null>(null);
  // 案件索引（'ib:case-start' 時從 localStorage 同步）
  const [level, setLevel] = useState<number>(0);
  // 已回答題目快照（觸發重新渲染；實際儲存仍在 localStorage）
  const [answers, setAnswers] = useState<Record<string, Record<string, boolean>>>({});

  // 給事件回呼與 window.IBDialog.isOpen() 讀取最新狀態
  const npcIdRef = useRef<string | null>(null);
  npcIdRef.current = npcId;

  /** 開啟某角色的訪談（無此腳本則忽略；重設提問進度，與原 open() 行為一致） */
  const open = useCallback((id: string) => {
    if (!IB_SCRIPTS[id]) return;
    setNpcId(id);
    setActiveQ(null);
    setLevel(currentLevel());
  }, []);

  /** 關閉面板並重設狀態 */
  const close = useCallback(() => {
    setNpcId(null);
    setActiveQ(null);
  }, []);

  /** 是否開啟中 */
  const isOpen = useCallback(() => npcIdRef.current !== null, []);

  // 事件監聽與全域 API 註冊（卸載時全部清理）
  useEffect(() => {
    window.IBDialog = { open, close, isOpen };

    const onTalk = (e: Event) => {
      const npc = e && (e as CustomEvent).detail && (e as CustomEvent).detail.npc;
      if (npc && IB_SCRIPTS[npc]) open(npc);
    };
    const onCaseStart = (e: Event) => {
      const lv = e && (e as CustomEvent).detail && (e as CustomEvent).detail.level;
      if (typeof lv !== 'number') return;
      // 面板開啟中才同步：重選題目並讀最新案件索引（與原實作一致）
      if (npcIdRef.current) {
        setActiveQ(null);
        setLevel(currentLevel());
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen()) close();
    };

    window.addEventListener('ib:talk', onTalk);
    window.addEventListener('ib:case-start', onCaseStart);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('ib:talk', onTalk);
      window.removeEventListener('ib:case-start', onCaseStart);
      document.removeEventListener('keydown', onKey);
      delete window.IBDialog;
    };
  }, [open, close, isOpen]);

  const npc: NpcScript | undefined = npcId ? IB_SCRIPTS[npcId] : undefined;
  if (!npcId || !npc) return null;

  const questions: ScriptItem[] = npc.levels[level] || [];
  const answeredMap = answers[npcId] || {};

  // 對話泡泡：有選題時顯示該題回答，否則顯示預設文字
  const currentItem = activeQ ? questions.find((x) => x.id === activeQ) : undefined;
  const bubbleText = currentItem ? currentItem.a : DEFAULT_BUBBLE;

  /** 點題目：更新提問進度、寫入 localStorage、首次回答派發 'ib:interview' */
  const askQuestion = (item: ScriptItem) => {
    setActiveQ(item.id);
    const all = loadAnswers();
    if (!all[npcId]) all[npcId] = {};
    const firstTime = !all[npcId][item.id];
    all[npcId][item.id] = true;
    saveAnswers(all);
    setAnswers({ ...all });
    if (firstTime) {
      window.dispatchEvent(
        new CustomEvent('ib:interview', { detail: { npc: npcId, questionId: item.id } }),
      );
    }
  };

  return (
    <div
      className="ibd-root"
      role="dialog"
      aria-modal="true"
      aria-label={`${npc.name}的訪談`}
    >
      <div className="ibd-shade" onClick={close} />
      <section className="ibd-panel">
        {/* 頂部：角色名＋關閉 */}
        <div className="ibd-top">
          <div>
            <small>{npc.title}</small>
            <h2 className="ibd-name">{npc.name}</h2>
          </div>
          <button className="ibd-close" aria-label="關閉對話" onClick={close}>
            ×
          </button>
        </div>

        {/* 主體：立繪＋對話 */}
        <div className={'ibd-body' + (npcId === 'archivist' ? ' ibd-archivist' : '')}>
          <Portrait npc={npc} />
          <div className="ibd-text">
            <p className="ibd-bubble">{bubbleText}</p>
          </div>
        </div>

        {/* 問題選單 */}
        <div className="ibd-questions">
          <div className="ibd-q-label">{activeQ ? '繼續提問' : '選擇一個問題'}</div>
          {questions.map((item) => {
            const done = answeredMap[item.id] || item.id === activeQ;
            const cls =
              'ibd-q' +
              (item.id === activeQ ? ' ibd-q-active' : '') +
              (done ? ' ibd-q-done' : '');
            return (
              <button key={item.id} className={cls} onClick={() => askQuestion(item)}>
                {item.q}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}