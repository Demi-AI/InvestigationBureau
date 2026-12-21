// ResultWindow.tsx — 圖書館電腦視窗：檔案管理員在旁，顯示全部採證結果。
// 每一段列出：勾錯什麼（玩家選的）、正確答案、解釋；最後以 gradeOf 給總分等級 A／B／C／D。

import {
  buildWrongItems,
  countWrong,
  gradeOf,
  GRADE_LABELS,
} from './flow.ts';
import type { CheckResult, PaperSection } from './flow.ts';
import './paperflow.css';

interface Props {
  sections: PaperSection[];
  results: CheckResult[];
  onClose: () => void;
}

/** 圖書館電腦結果視窗。 */
export default function ResultWindow({ sections, results, onClose }: Props) {
  const wrong = countWrong(results, sections);
  const grade = gradeOf(wrong);
  const wrongItems = buildWrongItems(sections, results);
  const byId = new Map(results.map((r) => [r.sectionId, r]));

  return (
    <div className="ibpf-overlay">
      <div className="ibpf-mask" onClick={onClose} />
      <div className="ibpf-stage">
        {/* 檔案管理員：站在視窗旁（圖庫暫無 archivist.webp，沿用 3D 場景的替代圖） */}
        <aside className="ibpf-archivist" aria-label="檔案管理員">
          <img className="ibpf-portrait-img" src="/assets/characters/instructor.webp" alt="檔案管理員" />
          <strong>檔案管理員</strong>
          <p>「電腦不會替你說謊，但會幫你記著錯在哪。」</p>
        </aside>

        <section className="ibpf-window ibpf-window-result" role="dialog" aria-modal="true" aria-label="採證結果">
          <header className="ibpf-head">
            <div>
              <small className="ibpf-kicker">圖書館 · 電腦終端</small>
              <strong className="ibpf-title">採證結果報告</strong>
            </div>
            <button type="button" className="ibpf-close" aria-label="關閉" onClick={onClose}>×</button>
          </header>

          <div className="ibpf-grade-row">
            <span className={`ibpf-grade ibpf-grade-${grade}`}>{grade}</span>
            <div>
              <p className="ibpf-grade-stat">答錯 {wrong} ／ {sections.length} 段</p>
              <p className="ibpf-grade-note">{GRADE_LABELS[grade]}</p>
            </div>
          </div>

          <ol className="ibpf-result-list">
            {sections.map((s) => {
              const r = byId.get(s.id);
              const chosen = s.evidence.options.find((o) => o.id === r?.chosenId);
              const right = s.evidence.options.find((o) => o.correct);
              const ok = !!r && r.correct;
              return (
                <li key={s.id} className={`ibpf-result-item ${ok ? 'ibpf-result-ok' : 'ibpf-result-bad'}`}>
                  <div className="ibpf-result-head">
                    <strong>第 {s.index + 1} 段 「{s.title}」</strong>
                    <span className="ibpf-hallu-badge">{s.hallucinationType}</span>
                    <span className="ibpf-result-mark">{ok ? '✓' : '✗'}</span>
                  </div>
                  {ok ? (
                    <p>判讀正確：{right ? right.text : ''}</p>
                  ) : (
                    <>
                      <p className="ibpf-result-chosen">你勾了：{chosen ? chosen.text : '（未作答）'}</p>
                      <p className="ibpf-result-correct">正確答案：{right ? right.text : '（資料缺失）'}</p>
                    </>
                  )}
                  <p className="ibpf-result-explain">{s.evidence.explain}</p>
                </li>
              );
            })}
          </ol>

          {wrongItems.length > 0 && (
            <p className="ibpf-result-lead">
              這 {wrongItems.length} 段錯得可惜——回調查室的圓桌，他們會親自跟你「聊聊」。
            </p>
          )}
          <button type="button" className="ibpf-primary" onClick={onClose}>返回 →</button>
        </section>
      </div>
    </div>
  );
}