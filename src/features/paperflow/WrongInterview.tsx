// WrongInterview.tsx — 圓桌追問：把玩家答錯的段落整理成上下文，呼叫
// POST /api/interview-wrong 讓鑑識教官／教師／檔案管理員輪流追問。
// 每輪附上「論文原文摘取段」與「AI 幻覺版報告」並排，玩家看著內容重新複選；
// 回答後給正確答案（該段所有錯誤敘述）＋解說。全數通過後恭喜玩家讀完一篇論文。
// 掛載時派發 'ib:interview-wrong'（detail：答錯段摘要），供其他系統記錄。

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildInterviewTurns,
  evaluateRetry,
  requestWrongRound,
  EVT_INTERVIEW_WRONG,
} from './flow.ts';
import type { CheckResult, PaperSection } from './flow.ts';
import './paperflow.css';

/** 追問角色（三人輪流，對應圓桌訪談的 npc id）。 */
const INTERVIEWERS = [
  { npc: 'instructor', name: '鑑識教官', avatar: '🕵️' },
  { npc: 'teacher', name: '指導教授', avatar: '🧑‍🏫' },
  { npc: 'archivist', name: '檔案管理員', avatar: '🗂️' },
] as const;

interface Props {
  paperTitle: string;
  sections: PaperSection[];
  results: CheckResult[];
  /** 追問全部結束（或全對免問）後回呼 */
  onDone: () => void;
}

/** 圓桌追問元件：逐段追問答錯的判讀（複選＋原文／AI 報告並排＋解答解說）。 */
export default function WrongInterview({ paperTitle, sections, results, onDone }: Props) {
  const turns = useMemo(() => buildInterviewTurns(sections, results), [sections, results]);
  const [turn, setTurn] = useState(0);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [resolved, setResolved] = useState<boolean | null>(null); // null=未回答
  const [npcReply, setNpcReply] = useState('');
  const [busy, setBusy] = useState(false);
  // 自由提問：玩家打字問 NPC（2026-12-22）
  const [askText, setAskText] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [askLog, setAskLog] = useState<{ q: string; a: string; name: string }[]>([]);

  const current = turns[turn];
  const currentSection = useMemo(
    () => sections.find((x) => x.id === current?.sectionId) || null,
    [sections, current],
  );
  const interviewer = INTERVIEWERS[turn % INTERVIEWERS.length];
  // 提問者切換時通知外層（dock 立繪跟著換）
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ib:interview-speaker', { detail: { npc: interviewer.npc } }));
  }, [interviewer]);

  // 掛載時通報答錯摘要（'ib:interview-wrong'）
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ib:interview-speaker', { detail: { npc: null } }));
    window.dispatchEvent(
      new CustomEvent(EVT_INTERVIEW_WRONG, {
        detail: { paperTitle, wrongCount: turns.length, sections: turns.map((t) => t.sectionId) },
      }),
    );
  }, [paperTitle, turns]);

  // 每一輪提問出場時，把上下文送到 /api/interview-wrong 取角色台詞（失敗時用本地備援）
  const askNpc = useCallback(async () => {
    if (!current) return;
    setBusy(true);
    setNpcReply('');
    try {
      const wrongItem = {
        sectionId: current.sectionId,
        index: current.index,
        title: current.title,
        hallucinationType: current.hallucinationType,
        missedTexts: current.missedTexts,
        extraTexts: current.extraTexts,
        correctTexts: currentSection ? currentSection.evidence.options.filter((o) => o.correct).map((o) => o.text) : [],
        explain: current.explain,
      };
      const data = await requestWrongRound({ paperTitle, wrongItem, speaker: interviewer.npc, history: [] });
      const q = data && typeof data.question === 'string' ? data.question.trim() : '';
      setNpcReply(q || current.question);
    } catch {
      // 離線／伺服器未啟動：直接用本地追問文案
      setNpcReply(current.question);
    } finally {
      setBusy(false);
    }
  }, [current, currentSection, paperTitle, interviewer.npc]);

  useEffect(() => {
    if (current) askNpc();
  }, [current, askNpc]);

  // ---- 全對：免問，直接恭喜 ----
  if (!turns.length) {
    return (
      <section className="ibpf-window ibpf-window-interview" role="dialog" aria-modal="true" aria-label="圓桌追問">
        <header className="ibpf-head">
          <div>
            <small className="ibpf-kicker">調查室 · 圓桌</small>
            <strong className="ibpf-title">無人要追問你</strong>
          </div>
        </header>
        <p className="ibpf-interview-lead">
          教官把你的核對紀錄翻了一遍，難得地沒有挑毛病：「全對。這篇論文沒能騙過你。」
        </p>
        <button type="button" className="ibpf-primary" onClick={onDone}>結束訪談 →</button>
      </section>
    );
  }

  const togglePick = (id: string) => {
    if (resolved !== null) return;
    setPickedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const handleConfirm = () => {
    if (!current || resolved !== null) return;
    const ok = evaluateRetry(pickedIds, current.correctIds);
    setResolved(ok);
  };

  const handleNext = () => {
    setPickedIds([]);
    setResolved(null);
    setAskLog([]);
    setAskText('');
    if (turn + 1 >= turns.length) {
      onDone();
    } else {
      setTurn((t) => t + 1);
    }
  };

  const correctTexts = currentSection ? currentSection.evidence.options.filter((o) => o.correct).map((o) => o.text) : [];

  const submitAsk = async () => {
    const q = askText.trim();
    if (!q || askBusy || !current) return;
    setAskBusy(true);
    const r = results.find((x) => x.sectionId === current.sectionId);
    const textOf = (id: string) => currentSection?.evidence.options.find((o) => o.id === id)?.text || id;
    try {
      const resp = await fetch('/api/interview-ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          paperTitle,
          speaker: interviewer.npc,
          question: q,
          context: {
            sectionTitle: currentSection?.title || '',
            missed: (r?.missed || []).map(textOf),
            extra: (r?.extra || []).map(textOf),
            correctTexts,
            explain: current.explain || '',
          },
          history: askLog.map((l) => ({ q: l.q, a: l.a })),
        }),
      });
      const data = await resp.json();
      setAskLog((cur) => [...cur, { q, a: String(data.answer || ''), name: interviewer.name }]);
      setAskText('');
    } catch {
      setAskLog((cur) => [...cur, { q, a: '（問話中断——稍後再試一次。）', name: interviewer.name }]);
      setAskText('');
    }
    setAskBusy(false);
  };

  return (
    <section className="ibpf-window ibpf-window-interview" role="dialog" aria-modal="true" aria-label="圓桌追問">
      <header className="ibpf-head">
        <div>
          <small className="ibpf-kicker">調查室 · 圓桌追問</small>
          <strong className="ibpf-title">追問 {turn + 1} ／ {turns.length}</strong>
        </div>
      </header>

      <div className="ibpf-interviewer">
        <span className="ibpf-avatar" aria-hidden>{interviewer.avatar}</span>
        <strong>{interviewer.name}</strong>
        {busy && <small className="ibpf-thinking">正在翻你的筆錄……</small>}
      </div>

      {npcReply && <p className="ibpf-interview-q">{npcReply}</p>}

      {/* 原文與 AI 報告並排：玩家看著內容再核一次 */}
      <div className="ibpf-interview-docs">
        <div className="ibpf-interview-doc">
          <small className="ibpf-doc-tag">論文原文（摘取段）</small>
          <p>{currentSection ? currentSection.originalText : ''}</p>
        </div>
        <div className="ibpf-interview-doc ibpf-interview-doc-ai">
          <small className="ibpf-doc-tag">AI 產出（含幻覺）</small>
          <p>{currentSection ? currentSection.aiText : ''}</p>
        </div>
      </div>

      <div className="ibpf-bag-options" role="group" aria-label="重答選項（複選）">
        {current.options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="checkbox"
            aria-checked={pickedIds.includes(o.id)}
            className={`ibpf-option ${pickedIds.includes(o.id) ? 'ibpf-option-selected' : ''} ${
              resolved !== null && o.correct ? 'ibpf-option-right' : ''
            } ${resolved !== null && pickedIds.includes(o.id) && !o.correct ? 'ibpf-option-wrong' : ''}`}
            disabled={resolved !== null}
            onClick={() => togglePick(o.id)}
          >
            <span className="ibpf-option-id">{pickedIds.includes(o.id) ? '☑' : '☐'} {o.id}</span>
            <span className="ibpf-option-text">{o.text}</span>
          </button>
        ))}
      </div>

      {/* 自由提問：玩家打字問 NPC */}
      <div className="ibpf-ask-box">
        <input
          className="ibpf-ask-input"
          value={askText}
          maxLength={120}
          placeholder={`想問什麼？例如：為什麼 ${current.options[2]?.id || 'opt-3'} 是錯的？`}
          onChange={(e) => setAskText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submitAsk(); }}
        />
        <button type="button" className="ibpf-ask-btn" disabled={askBusy || !askText.trim()} onClick={submitAsk}>
          {askBusy ? '提問中……' : `問${interviewer.name}`}
        </button>
      </div>
      {askLog.length > 0 && (
        <div className="ibpf-ask-log">
          {askLog.map((l, i) => (
            <div className="ibpf-ask-item" key={i}>
              <p className="ibpf-ask-q">玩家：{l.q}</p>
              <p className="ibpf-ask-a"><strong>{l.name}：</strong>{l.a}</p>
            </div>
          ))}
        </div>
      )}

      {resolved === null ? (
        <button type="button" className="ibpf-primary" onClick={handleConfirm}>
          送出重答（已勾 {pickedIds.length} 項）
        </button>
      ) : (
        <div className={`ibpf-interview-feedback ${resolved ? 'ibpf-interview-ok' : 'ibpf-interview-bad'}`}>
          <strong>{resolved ? '這次全勾對了。' : '還沒勾齊——但至少你再看過一次原文與報告。'}</strong>
          <p className="ibpf-interview-answer">
            正確答案（該段所有錯誤敘述）：{correctTexts.map((t, i) => `${i + 1}. ${t}`).join('；')}
          </p>
          <p>{current.explain}</p>
          <button type="button" className="ibpf-primary" onClick={handleNext}>
            {turn + 1 >= turns.length ? '完成訪談 →' : '下一題 →'}
          </button>
        </div>
      )}
    </section>
  );
}