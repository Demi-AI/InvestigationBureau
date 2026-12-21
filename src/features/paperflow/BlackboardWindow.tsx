// BlackboardWindow.tsx — 教室黑板視窗：左欄論文原文、右欄 AI 幻覺版，逐段對應；
// 右欄標 hallucinationType 徽章；下方證物袋（EvidenceBag）逐段核對。
// 事件：每段送出派發 'ib:section-checked'；全部核完派發 'ib:flow-grade'（含等級）。
// 教師立繪以文字徽章呈現（沿用對話列 .portrait 的暖木風格）。

import { useMemo, useState } from 'react';
import EvidenceBag from './EvidenceBag.tsx';
import {
  appendCheck,
  checkedCount,
  countWrong,
  gradeOf,
  wrongRateOf,
  EVT_FLOW_GRADE,
  EVT_SECTION_CHECKED,
  GRADE_LABELS,
} from './flow.ts';
import type { CheckResult, PaperSection } from './flow.ts';
import './paperflow.css';

interface Props {
  sections: PaperSection[];
  /** 全部段落核完後回呼（PaperFlow 用來推導下一步） */
  onFinish: (results: CheckResult[]) => void;
  /** 關閉視窗（未完成時可先離開，進度保留在 parent） */
  onClose: () => void;
}

/** 黑板雙欄核對視窗。 */
export default function BlackboardWindow({ sections, onFinish, onClose }: Props) {
  const [results, setResults] = useState<CheckResult[]>([]);
  // 指標：目前核對到第幾段；全部完成後停在最後一段供覆盤
  const [cursor, setCursor] = useState(0);

  const total = sections.length;
  const idx = Math.min(cursor, Math.max(total - 1, 0));
  const section = sections[idx];
  const done = useMemo(() => total > 0 && checkedCount(results, sections) >= total, [results, sections, total]);
  const wrong = countWrong(results, sections);

  const handleSend = (chosenIds: string[]) => {
    if (!section) return;
    // 複選判定：漏選＝correct 選項沒勾到；誤選＝勾了非 correct 選項
    const missed = section.evidence.options.filter((o) => o.correct && !chosenIds.includes(o.id)).map((o) => o.id);
    const extra = chosenIds.filter((id) => { const o = section.evidence.options.find((x) => x.id === id); return !!o && !o.correct; });
    const correct = missed.length === 0 && extra.length === 0;
    const result: CheckResult = { sectionId: section.id, chosenIds, missed, extra, correct };
    const next = appendCheck(results, result);
    setResults(next);
    window.dispatchEvent(
      new CustomEvent(EVT_SECTION_CHECKED, { detail: { sectionId: section.id, correct, index: section.index } }),
    );
    if (checkedCount(next, sections) >= total) {
      // 全部核完：結算並派發 'ib:flow-grade'（答錯率分級）
      const rate = wrongRateOf(next, sections);
      const grade = gradeOf(rate);
      const correctN = next.filter((r) => r.correct).length;
      // 逐段明細：記進歷史紀錄，別讓玩家只看到一個分數
      const textOf = (s: any, id: string) => (s.evidence.options.find((o: any) => o.id === id)?.text) || '';
      const items = sections.map((s: any, i: number) => {
        const r = next.find((x) => x.sectionId === s.id);
        const missed = r ? r.missed.map((id: string) => textOf(s, id)) : [];
        const extra = r ? r.extra.map((id: string) => textOf(s, id)) : [];
        const correctTexts = s.evidence.options.filter((o: any) => o.correct).map((o: any) => o.text);
        return {
          correct: !!r?.correct,
          text: `第 ${i + 1} 段「${s.title}」（${s.hallucinationType}）`,
          verdict: r?.correct ? '錯誤敘述全數勾出' : `漏選 ${missed.length} 項、誤選 ${extra.length} 項`,
          evidence: `${missed.length || extra.length ? `漏選：${missed.join('；') || '無'}；誤選：${extra.join('；') || '無'}；` : ''}正確答案：${correctTexts.join('；')}`,
          explain: s.evidence.explain,
        };
      });
      window.dispatchEvent(new CustomEvent(EVT_FLOW_GRADE, { detail: { grade, rate, total, correct: correctN, items } }));
      onFinish(next);
    } else {
      setCursor((c) => Math.min(c + 1, total - 1));
    }
  };

  if (!section) return null;

  return (
    <div className="ibpf-overlay">
      <div className="ibpf-mask" onClick={onClose} />
      <div className="ibpf-stage">
        {/* 視窗左側的指導教官 3D 立繪（本人面向右＝面向視窗內容） */}
        <aside className="ibpf-archivist" aria-label="指導教官">
          <img className="ibpf-portrait-img" src="/assets/characters/instructor-full.webp" alt="鄭教官" />
          <strong>鄭教官</strong>
          <p>「左邊是論文原文、右邊是 AI 改寫版——逐段核對，勾出所有錯誤。」</p>
        </aside>

        <section className="ibpf-window ibpf-window-board" role="dialog" aria-modal="true" aria-label="黑板核對">
          <header className="ibpf-head">
            <div>
              <small className="ibpf-kicker">教室黑板 · 逐段核對</small>
              <strong className="ibpf-title">第 {idx + 1} ／ {total} 段</strong>
            </div>
            <button type="button" className="ibpf-close" aria-label="關閉" onClick={onClose}>×</button>
          </header>

          <div className="ibpf-cols">
            <article className="ibpf-col ibpf-col-original">
              <small>論文原文</small>
              <h3>{section.title}</h3>
              <p>{section.originalText}</p>
            </article>
            <article className="ibpf-col ibpf-col-ai">
              <small>
                AI 改寫版
                <span className="ibpf-hallu-badge">{section.hallucinationType}</span>
              </small>
              <h3>{section.title}</h3>
              <p>{section.aiText}</p>
            </article>
          </div>

          {done && (
            <div className="ibpf-board-done">
              <strong>全部 {total} 段核對完畢</strong>
              <p>答錯 {wrong} 段，總分等級 {gradeOf(wrong)}。{GRADE_LABELS[gradeOf(wrong)]}</p>
              <button type="button" className="ibpf-primary" onClick={onClose}>前往圖書館 →</button>
            </div>
          )}
        </section>
        {/* 教師立繪：站在視窗旁 */}
        <aside className="ibpf-teacher" aria-label="指導教授">
          <img className="ibpf-portrait-img" src="/assets/characters/teacher.webp" alt="指導教授" />
          <strong>指導教授</strong>
          <p>「把兩欄並排看——AI 最會在細節動手腳。」</p>
        </aside>

        {/* 證物袋：視窗外的右側獨立面板 */}
        {!done && (
          <aside className="ibpf-evidence-side" aria-label="證物袋">
            <EvidenceBag
              key={section.id}
              evidence={section.evidence}
              onSubmit={handleSend}
            />
          </aside>
        )}
      </div>
    </div>
  );
}