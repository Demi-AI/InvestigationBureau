// ReportLabPanel.tsx — AI 報告模擬 Lab 面板（React 元件版）
// 教學展示用：玩家輸入主題、按「生成報告」，看一份「看似有據但暗藏幻覺」的報告被 LLM 生出來。
// 反向體驗：幻覺是怎麼被埋進一份看起來很專業的報告裡的。
//
// API 契約（server 已上線，由 reportlab.ts 的 generateReport 承接，零改變）：
//   POST /api/report-generate  body {topic:string(≤200), level:0|1}
//   回傳 {topic, text, source:'model'|'fallback'}
//
// DOM 結構與 class（ibrl-*）與原命令式版本完全一致；CSS 不在此 import
// （由整合層於 main 入口集中載入 reportlab.css）。
// 純邏輯（示範主題、輸入正規化、請求組裝、徽章對應、生成函式）保留在 reportlab.ts 並 export。
//
// 免責：生成內容不進證據板、不影響計分；面板只負責展示與派發 'ib:board' 事件。
// 上次結果暫存於模組層變數（重開面板還在），不寫 localStorage。
//
// 開啟入口已場景化：監聽 window 事件 'ib:reportlab'（由 3D 場景的 CRT 終端機熱點派發）→ 開啟面板。
// 掛載時註冊 window.IBReportLab = { open, close, isOpen }，供整合層呼叫。

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TOPIC_MAX,
  DISCLAIMER,
  DEMO_TOPICS,
  normalizeTopic,
  sourceBadge,
  generateReport,
  currentLevel,
} from './reportlab.tsx';

/** 生成結果形態（與 generateReport 回傳一致）。 */
interface LabResult {
  topic: string;
  text: string;
  source: string;
}

/** 狀態列（錯誤／載入）形態；null 表示隱藏。 */
interface StatusLine {
  cls: string;
  text: string;
}

// 上次生成結果，暫存模組層：重開面板還在（元件卸載重掛也保留），不存 localStorage。
let lastResultCache: LabResult | null = null;

/**
 * AI 報告模擬 Lab 面板。
 * 預設收起（root 帶 hidden）；收到 'ib:reportlab' 事件或外部呼叫
 * window.IBReportLab.open() 時開啟。
 */
export default function ReportLabPanel() {
  const [open, setOpen] = useState(false);          // 面板是否開啟
  const [topic, setTopic] = useState('');           // 主題輸入框內容
  const [busy, setBusy] = useState(false);          // 是否正在生成中
  const [result, setResult] = useState<LabResult | null>(lastResultCache); // 結果紙卡
  const [status, setStatus] = useState<StatusLine | null>(null);           // 狀態列

  const openRef = useRef(false);                    // 供 window.IBReportLab.isOpen() 讀取
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  /** 生成報告：主題正規化 → 呼叫 API → 呈現結果紙卡或錯誤狀態。 */
  const generate = useCallback(async () => {
    if (busy) return;
    const check = normalizeTopic(topic);
    if (!check.ok) {
      setStatus({ cls: 'ibrl-status ibrl-status-error', text: check.error });
      return;
    }
    setBusy(true);
    setStatus({
      cls: 'ibrl-status ibrl-status-loading',
      text: '生成中…模型正在撰寫一份看似有據的報告（最長等待 70 秒）',
    });
    try {
      const res = await generateReport({ topic: check.topic, level: currentLevel() });
      lastResultCache = res;
      setResult(res);
      setStatus(null);
    } catch (err: any) {
      setStatus({
        cls: 'ibrl-status ibrl-status-error',
        text: err && err.name === 'AbortError'
          ? '生成逾時（超過 70 秒），請再試一次。'
          : `生成失敗：${err && err.message ? err.message : '未知錯誤'}`,
      });
    } finally {
      setBusy(false);
    }
  }, [busy, topic]);

  const openPanel = useCallback(() => {
    setOpen(true);
    if (lastResultCache) {
      // 重開面板：直接呈現上次結果（暫存於模組層），隱藏狀態列。
      setStatus(null);
    }
  }, []);

  const closePanel = useCallback(() => {
    setOpen(false);
  }, []);

  /** 到證據板核對：派發 'ib:board' 事件後關閉面板。 */
  const goBoard = useCallback(() => {
    window.dispatchEvent(new CustomEvent('ib:board'));
    closePanel();
  }, [closePanel]);

  // 註冊全域 API 與事件入口；卸載時清掉所有監聽，不殘留。
  useEffect(() => {
    window.IBReportLab = {
      open: openPanel,
      close: closePanel,
      isOpen: () => openRef.current,
    };
    // 場景化入口：3D 場景的 CRT 終端機熱點（或第一人稱按 E）派發 'ib:reportlab' 即開啟面板。
    const onReportLab = () => openPanel();
    window.addEventListener('ib:reportlab', onReportLab);
    // Esc 關閉面板（僅在開啟狀態下生效）。
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openRef.current) closePanel();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('ib:reportlab', onReportLab);
      document.removeEventListener('keydown', onKey);
    };
  }, [openPanel, closePanel]);

  // 開啟時把焦點移到主題輸入框（與原版本一致）。
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const badge = result ? sourceBadge(result.source) : null;

  return (
    <div className="ibrl-root" hidden={!open}>
      <div className="ibrl-shade" onClick={closePanel} />
      <section className="ibrl-window" role="dialog" aria-label="AI 報告模擬 Lab">
        <div className="ibrl-top">
          <div>
            <span className="ibrl-kicker">教學展示・幻覺怎麼被埋進報告</span>
            <h2>AI 報告模擬 Lab</h2>
          </div>
          <button type="button" className="ibrl-close" aria-label="關閉面板" onClick={closePanel}>×</button>
        </div>
        <div className="ibrl-body">
          <p className="ibrl-lead">輸入一個主題，看 LLM 生成一份「看似有據」的報告。注意：裡面可能藏著無法核實的引用與過度推論——那正是你要練習抓出的幻覺。</p>
          <label className="ibrl-field" htmlFor="ibrl-topic">報告主題</label>
          <input
            id="ibrl-topic"
            className="ibrl-topic"
            type="text"
            maxLength={TOPIC_MAX}
            placeholder="例如：學校要不要採用學伴 AI"
            value={topic}
            ref={inputRef}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') generate();
            }}
          />
          <div className="ibrl-demo-row">
            {DEMO_TOPICS.map((demo) => (
              <button
                key={demo.id}
                type="button"
                className="ibrl-demo-btn"
                onClick={() => {
                  setTopic(demo.topic);
                  inputRef.current?.focus();
                }}
              >
                {demo.label}
              </button>
            ))}
          </div>
          <button type="button" className="ibrl-generate" disabled={busy} onClick={generate}>生成報告</button>
          {status ? <p className={status.cls}>{status.text}</p> : null}
          {result && badge ? (
            <div className="ibrl-result">
              <div className="ibrl-result-head">
                <span className={badge.className}>{badge.label}</span>
                <strong className="ibrl-result-topic">{result.topic ? `主題：${result.topic}` : ''}</strong>
              </div>
              <div className="ibrl-report-text">{result.text}</div>
              <p className="ibrl-disclaimer">{DISCLAIMER}</p>
              <button type="button" className="ibrl-to-board" onClick={goBoard}>📋 到證據板核對</button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}