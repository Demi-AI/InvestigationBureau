// WrongInterview.tsx — 圓桌追問：把玩家答錯的段落整理成上下文（哪些段、選錯什麼、
// 正確答案），呼叫現有 POST /api/interview-round 讓鑑識教官／教師／檔案管理員
// 輪流追問；每輪給選項讓玩家重新判讀，全數通過後恭喜玩家讀完一篇論文。
// 掛載時派發 'ib:interview-wrong'（detail：答錯段摘要），供其他系統記錄。

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildInterviewTurns,
  buildWrongContext,
  evaluateRetry,
  requestWrongRound,
  EVT_INTERVIEW_WRONG,
} from './flow.ts';
import type { CheckResult, PaperSection } from './flow.ts';
import './paperflow.css';

/** 追問角色（三人輪流，對應圓桌訪談的 npc id）。 */
const INTERVIEWERS = [
  { npc: 'instructor', name: '鑑識教官', avatar: '🕵️' },
  { npc: 'teacher', name: '教師', avatar: '🧑‍🏫' },
  { npc: 'archivist', name: '檔案管理員', avatar: '🗂️' },
] as const;

interface Props {
  paperTitle: string;
  sections: PaperSection[];
  results: CheckResult[];
  /** 追問全部結束（或全對免問）後回呼 */
  onDone: () => void;
}

/** 圓桌追問元件：逐段追問答錯的判讀。 */
export default function WrongInterview({ paperTitle, sections, results, onDone }: Props) {
  const turns = useMemo(() => buildInterviewTurns(sections, results), [sections, results]);
  const [turn, setTurn] = useState(0);
  const [picked, setPicked] = useState('');
  const [resolved, setResolved] = useState<boolean | null>(null); // null=未回答
  const [npcReply, setNpcReply] = useState('');
  const [busy, setBusy] = useState(false);

  const current = turns[turn];
  const interviewer = INTERVIEWERS[turn % INTERVIEWERS.length];

  // 掛載時通報答錯摘要（'ib:interview-wrong'）
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(EVT_INTERVIEW_WRONG, {
        detail: { paperTitle, wrongCount: turns.length, sections: turns.map((t) => t.sectionId) },
      }),
    );
  }, [paperTitle, turns]);

  // 每一輪提問出場時，把上下文送到 /api/interview-round 取角色台詞（失敗時用本地備援）
  const askNpc = useCallback(async () => {
    if (!current) return;
    setBusy(true);
    setNpcReply('');
    try {
      const ctx = buildWrongContext(paperTitle, [
        {
          sectionId: current.sectionId,
          index: current.index,
          title: current.title,
          hallucinationType: '',
          chosenId: '',
          chosenText: '',
          correctId: current.correctId,
          correctText: current.options.find((o) => o.id === current.correctId)?.text || '',
          explain: current.explain,
        },
      ]);
      const data = await requestWrongRound(ctx);
      const replies = Array.isArray(data && data.replies) ? data.replies : [];
      const mine = replies.find((r: any) => r && r.npc === interviewer.npc) || replies[0];
      setNpcReply(mine && typeof mine.text === 'string' ? mine.text : current.question);
    } catch {
      // 離線／伺服器未啟動：直接用本地追問文案
      setNpcReply(current.question);
    } finally {
      setBusy(false);
    }
  }, [current, paperTitle, interviewer.npc]);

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

  const handlePick = (id: string) => {
    if (resolved !== null) return;
    setPicked(id);
  };

  const handleConfirm = () => {
    if (!current || !picked || resolved !== null) return;
    const ok = evaluateRetry(picked, current.correctId);
    setResolved(ok);
  };

  const handleNext = () => {
    setPicked('');
    setResolved(null);
    if (turn + 1 >= turns.length) {
      onDone();
    } else {
      setTurn((t) => t + 1);
    }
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
      <p className="ibpf-interview-context">
        第 {current.index + 1} 段「{current.title}」——你先前在這一段選錯了判讀。這一次，重新來。
      </p>

      <div className="ibpf-bag-options" role="radiogroup" aria-label="重答選項">
        {current.options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={picked === o.id}
            className={`ibpf-option ${picked === o.id ? 'ibpf-option-selected' : ''} ${
              resolved !== null && o.id === current.correctId ? 'ibpf-option-right' : ''
            } ${resolved !== null && picked === o.id && o.id !== current.correctId ? 'ibpf-option-wrong' : ''}`}
            disabled={resolved !== null}
            onClick={() => handlePick(o.id)}
          >
            <span className="ibpf-option-id">{o.id}</span>
            <span className="ibpf-option-text">{o.text}</span>
          </button>
        ))}
      </div>

      {resolved === null ? (
        <button type="button" className="ibpf-primary" disabled={!picked} onClick={handleConfirm}>
          回答
        </button>
      ) : (
        <div className={`ibpf-interview-feedback ${resolved ? 'ibpf-interview-ok' : 'ibpf-interview-bad'}`}>
          <strong>{resolved ? '這次答對了。' : '還是錯——但至少你再看過一次原文。'}</strong>
          <p>{current.explain}</p>
          <button type="button" className="ibpf-primary" onClick={handleNext}>
            {turn + 1 >= turns.length ? '完成訪談 →' : '下一題 →'}
          </button>
        </div>
      )}
    </section>
  );
}

