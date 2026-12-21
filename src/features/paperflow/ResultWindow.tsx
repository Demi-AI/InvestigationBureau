// ResultWindow.tsx — 資料室電腦視窗：檔案管理員在旁，顯示「詳細」採證結果報告。
// 總覽：等級＋答錯率＋漏選／誤選統計；逐段明細：漏選的錯誤、誤選的敘述、
// 該段所有錯誤（正確答案）、解説。等级依答錯率（A 0–25%、B 26–50%、C 51–75%、D 76–100%）。

import {
  gradeOf,
  wrongCountOf,
  GRADE_LABELS,
} from './flow.ts';
import type { CheckResult, PaperSection } from './flow.ts';
import './paperflow.css';

interface Props {
  sections: PaperSection[];
  results: CheckResult[];
  onClose: () => void;
}

/** 資料室電腦結果視窗（詳細版）。 */
export default function ResultWindow({ sections, results, onClose }: Props) {
  const wrongCount = wrongCountOf(results);
  const grade = gradeOf(wrongCount);
  const byId = new Map(results.map((r) => [r.sectionId, r]));
  // 總計：漏選／誤選／錯誤總數／勾選總數
  let missedTotal = 0;
  let extraTotal = 0;
  let errorsTotal = 0;
  let chosenTotal = 0;
  for (const r of results) {
    missedTotal += r.missed.length;
    extraTotal += r.extra.length;
    chosenTotal += r.chosenIds.length;
  }
  for (const s of sections) errorsTotal += s.evidence.options.filter((o) => o.correct).length;
  const textOf = (s: PaperSection, id: string) => s.evidence.options.find((o) => o.id === id)?.text || '';

  return (
    <div className="ibpf-overlay">
      <div className="ibpf-mask" onClick={onClose} />
      <div className="ibpf-stage">
        {/* 檔案管理員：站在視窗旁（圖庫暫無 archivist.webp，沿用 3D 場景的替代圖） */}
        <aside className="ibpf-archivist" aria-label="檔案管理員">
          <span className="ibpf-portrait-stage">
            <img className="ibpf-portrait-img" src="/assets/characters/instructor.webp" alt="檔案管理員" />
          </span>
          <div className="ibpf-teacher-card">
            <strong>檔案管理員</strong>
          <p>「電腦不會替你說謊，但會幫你記著錯在哪。」</p>
          </div>
        </aside>

        <section className="ibpf-window ibpf-window-result" role="dialog" aria-modal="true" aria-label="採證結果">
          <header className="ibpf-head">
            <div>
              <small className="ibpf-kicker">資料室 · 電腦終端</small>
              <strong className="ibpf-title">採證結果報告</strong>
            </div>
            <button type="button" className="ibpf-close" aria-label="關閉" onClick={onClose}>×</button>
          </header>

          <div className="ibpf-grade-row">
            <span className={`ibpf-grade ibpf-grade-${grade}`}>{grade}</span>
            <div>
              <p className="ibpf-grade-stat">答錯 {missedTotal + extraTotal} 處（漏選 {missedTotal} ／ 誤選 {extraTotal} ／ 錯誤總數 {errorsTotal} ／ 勾選總數 {chosenTotal}）</p>
              <p className="ibpf-grade-note">{GRADE_LABELS[grade]}</p>
            </div>
          </div>

          <ol className="ibpf-report-list">
            {sections.map((s) => {
              const r = byId.get(s.id);
              const ok = !!r && r.correct;
              const missedTexts = r ? r.missed.map((id) => textOf(s, id)) : [];
              const extraTexts = r ? r.extra.map((id) => textOf(s, id)) : [];
              const correctTexts = s.evidence.options.filter((o) => o.correct).map((o) => o.text);
              return (
                <li key={s.id} className={`ibpf-report-row ${ok ? 'ibpf-report-row-ok' : 'ibpf-report-row-bad'}`}>
                  <div className="ibpf-report-row-head">
                    <span>{ok ? '✓' : '✗'}</span>
                    <strong>第 {s.index + 1} 段 「{s.title}」</strong>
                    <span className="ibpf-hallu-badge">{s.hallucinationType}</span>
                  </div>
                  {!ok && missedTexts.length > 0 && (
                    <p className="ibpf-report-detail">漏選的錯誤：{missedTexts.join('；')}</p>
                  )}
                  {!ok && extraTexts.length > 0 && (
                    <p className="ibpf-report-detail">誤選的敘述：{extraTexts.join('；')}</p>
                  )}
                  <p className="ibpf-report-detail">該段錯誤（正確答案）：{correctTexts.join('；')}</p>
                  <p className="ibpf-report-detail">解説：{s.evidence.explain}</p>
                </li>
              );
            })}
          </ol>

          <div className="ibpf-primary ibpf-hint-static" aria-disabled="true">
            返回調查室 →（看完請按 × 關閉，再點上方「調查局本部」頁簽）
          </div>
        </section>
      </div>
    </div>
  );
}