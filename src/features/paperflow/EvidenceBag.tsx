// EvidenceBag.tsx — 證物袋：論文某一段的判讀提問＋4 選項＋「送出」按鈕。
// 純顯示＋本地勾選狀態；判定結果由 parent 處理（BlackboardWindow 累計 CheckResult）。
// class 前綴 ibpf-；樣式見 paperflow.css。

import { useState } from 'react';
import type { Evidence } from './flow.ts';

interface Props {
  /** 該段的證物袋資料 */
  evidence: Evidence;
  /** 已答過時回顯用的既有選擇（無則無回顯） */
  initialChosenId?: string;
  /** 是否已送出（鎖定不可再改） */
  locked?: boolean;
  /** 送出按鈕：回傳勾選的選項 id */
  onSubmit: (chosenId: string) => void;
}

/** 證物袋（單段判讀）。 */
export default function EvidenceBag({ evidence, initialChosenId = '', locked = false, onSubmit }: Props) {
  const [chosen, setChosen] = useState(initialChosenId);

  return (
    <div className="ibpf-bag">
      <div className="ibpf-bag-head">
        <span className="ibpf-bag-icon" aria-hidden>🧰</span>
        <strong>證物袋</strong>
        <small>從下面的判讀中選出正確的一項</small>
      </div>
      <p className="ibpf-bag-question">{evidence.question}</p>
      <div className="ibpf-bag-options" role="radiogroup" aria-label="判讀選項">
        {evidence.options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={chosen === o.id}
            className={`ibpf-option ${chosen === o.id ? 'ibpf-option-selected' : ''}`}
            disabled={locked}
            onClick={() => setChosen(o.id)}
          >
            <span className="ibpf-option-id">{o.id}</span>
            <span className="ibpf-option-text">{o.text}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="ibpf-send"
        disabled={locked || !chosen}
        onClick={() => onSubmit(chosen)}
      >
        送出
      </button>
    </div>
  );
}