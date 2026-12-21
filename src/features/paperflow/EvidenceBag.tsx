// EvidenceBag.tsx — 證物袋：論文某一段的判讀提問＋選項（**複選**）＋「送出」按鈕。
// 純顯示＋本地勾選狀態；判定結果由 parent 處理（BlackboardWindow 累計 CheckResult）。
// 選項语义：correct＝該敘述是報告的錯誤（幻覺）；玩家要把錯誤敘述全部勾出來。
// class 前綴 ibpf-；樣式見 paperflow.css。

import { useState } from 'react';
import type { Evidence } from './flow.ts';

interface Props {
  /** 該段的證物袋資料 */
  evidence: Evidence;
  /** 已答過時回顯用的既有勾選（無則無回顯） */
  initialChosenIds?: string[];
  /** 是否已送出（鎖定不可再改） */
  locked?: boolean;
  /** 送出按鈕：回傳勾選的選項 id 陣列（可為空＝玩家認為沒有錯誤） */
  onSubmit: (chosenIds: string[]) => void;
}

/** 證物袋（單段判讀、複選）。 */
export default function EvidenceBag({ evidence, initialChosenIds = [], locked = false, onSubmit }: Props) {
  const [chosen, setChosen] = useState<string[]>(initialChosenIds);

  const toggle = (id: string) => {
    setChosen((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  return (
    <div className="ibpf-bag">
      <div className="ibpf-bag-head">
        <span className="ibpf-bag-icon" aria-hidden>🧰</span>
        <strong>證物袋</strong>
        <small>可複選：勾出報告裡所有與原文不符的敘述</small>
      </div>
      <p className="ibpf-bag-question">{evidence.question}</p>
      <p className="ibpf-bag-multi-hint">☑ 本題為複選——AI 改寫的段落可能有很多處錯誤，請把有錯的地方都選出來。</p>
      <div className="ibpf-bag-options" role="group" aria-label="判讀選項（複選）">
        {evidence.options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="checkbox"
            aria-checked={chosen.includes(o.id)}
            className={`ibpf-option ${chosen.includes(o.id) ? 'ibpf-option-selected' : ''}`}
            disabled={locked}
            onClick={() => toggle(o.id)}
          >
            <span className="ibpf-option-id">{chosen.includes(o.id) ? '☑' : '☐'} {o.id}</span>
            <span className="ibpf-option-text">{o.text}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="ibpf-send"
        disabled={locked}
        onClick={() => onSubmit(chosen)}
      >
        送出（已勾 {chosen.length} 項）
      </button>
    </div>
  );
}