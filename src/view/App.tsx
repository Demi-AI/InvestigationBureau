// App.tsx — 遊戲主體（精簡版）：只保留「論文核對」主線。
// 流程：前導畫面（AI 幻覺教學）→ 調查局主画面（3D 場景＋兩個入口）→ 論文核對流程
// （上傳→教室黑板→證物袋→資料室計分→圓桌追問→恭喜）→ 歷史紀錄瀏覽區。
// 指引系統（手指指標＋教官提醒小視窗）常駐，各步驟由 PaperFlow 呼叫 window.IBGuide。
import { useEffect, useRef, useState } from 'react';
import SceneMount from '../scene/SceneMount.tsx';
import Prequel from '../features/prequel/Prequel.tsx';
import GuideSystem from '../features/prequel/GuideSystem.tsx';
import PaperFlow from '../features/paperflow/PaperFlow.tsx';
import HistoryPanel, { recordSession } from '../features/history/HistoryPanel.tsx';
import type { FlowStep } from '../features/paperflow/flow.ts';

export default function App() {
  // 圓桌追問：提問者切換時 dock 立繪跟著換（2026-12-22 用户要求）
  const [interviewNpc, setInterviewNpc] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setInterviewNpc(((e as CustomEvent).detail || {}).npc || null);
    window.addEventListener('ib:interview-speaker', on);
    return () => window.removeEventListener('ib:interview-speaker', on);
  }, []);
  const interviewPortraitSrc =
    interviewNpc === 'teacher' ? '/assets/characters/teacher.webp'
    : interviewNpc === 'archivist' ? '/assets/characters/instructor.webp'
    : '/assets/characters/instructor-full.webp';
  // 前導畫面：第一次進入先看 AI 幻覺教學（看過的存 localStorage，下次直接進遊戲）
  const [phase, setPhase] = useState<'prequel' | 'game'>(() =>
    localStorage.getItem('hbi-prequel-done') ? 'game' : 'prequel',
  );
  const [paperMode, setPaperMode] = useState(false);
  // 教材檢視模式（3D 桌面「什麼是 AI 幻覺」按钮點開）
  const [showTeach, setShowTeach] = useState(false);
  // 入口兩段：先指「什麼是 AI 幻覺」教材，讀完才指電腦上傳（2026-12-22 用户要求）
  const [entryStage, setEntryStage] = useState<'teach' | 'computer'>('teach');
  const teachOpenedRef = useRef(false);
  useEffect(() => {
    if (showTeach) teachOpenedRef.current = true;
    else if (teachOpenedRef.current) setEntryStage('computer');
  }, [showTeach]);
  // 3D 熱點入口：點電腦／黑板／圓桌／資料室電腦 → 開啟論文流程對應步驟
  const [paperEntry, setPaperEntry] = useState<{ step: FlowStep; nonce: number } | null>(null);
  // 論文流程進度暫存（× 卸載期間保存，重掛接回）
  const [flowResume, setFlowResume] = useState<{ step: FlowStep; data: any; results: any } | null>(null);

  useEffect(() => {
    const onState = (e: Event) => setFlowResume((e as CustomEvent).detail || null);
    window.addEventListener('ib:flow-state', onState);
    return () => window.removeEventListener('ib:flow-state', onState);
  }, []);

  useEffect(() => {
    const open = (step: FlowStep) => { setPaperMode(true); setPaperEntry({ step, nonce: Date.now() }); };
    const onItem = (e: Event) => {
      const d = String((e as CustomEvent).detail || '');
      if (d === 'report') open('upload');
      else if (d === 'library-result') open('library');
    };
    const onBoard = () => open('blackboard');
    const onRound = () => open('interview');
    const onClosePaper = () => setPaperMode(false);
    window.addEventListener('scene:item', onItem);
    window.addEventListener('ib:board', onBoard);
    window.addEventListener('ib:roundtable', onRound);
    window.addEventListener('ib:close-paper', onClosePaper);
    return () => {
      window.removeEventListener('scene:item', onItem);
      window.removeEventListener('ib:board', onBoard);
      window.removeEventListener('ib:roundtable', onRound);
      window.removeEventListener('ib:close-paper', onClosePaper);
    };
  }, []);

  useEffect(() => {
    const onShowTeach = () => setShowTeach(true);
    window.addEventListener('ib:show-teach', onShowTeach);
    return () => window.removeEventListener('ib:show-teach', onShowTeach);
  }, []);

  // 前導畫面看完 → 進入遊戲
  useEffect(() => {
    const onPrequelDone = () => {
      localStorage.setItem('hbi-prequel-done', '1');
      setPhase('game');
    };
    window.addEventListener('ib:prequel-done', onPrequelDone);
    return () => window.removeEventListener('ib:prequel-done', onPrequelDone);
  }, []);

  // 論文核對完成（BlackboardWindow 派發 'ib:flow-grade'，detail {grade, wrong, total}）→ 記進歷史紀錄區
  useEffect(() => {
    const onGrade = (e: Event) => {
      const d: any = (e as CustomEvent).detail || {};
      const total = Number(d.total) || 0;
      const correct = Number(d.correct) || 0;
      try {
        recordSession({
          kind: 'paper',
          caseIndex: 0,
          title: '論文核對任務',
          score: correct,
          total,
          grade: d.grade,
          details: Array.isArray(d.items) ? d.items : [],
        });
      } catch {
        /* 記錄失敗不影響主流程 */
      }
    };
    window.addEventListener('ib:flow-grade', onGrade);
    return () => window.removeEventListener('ib:flow-grade', onGrade);
  }, []);

  // 進入遊戲後：指引手指指向「開始論文調查」
  useEffect(() => {
    if (phase !== 'game' || paperMode || showTeach) return;
    // 腳本：進調查局後手指指「場景裡的電腦」，請玩家點它上傳論文；
    // 引擎未就緒時重試幾次，最後退回選單按钮。
    // 手指持續跟隨：每 500ms 重算電腦熱點投影；換場景／走動後不會停在舊位置
    let timer = 0;
    const tick = () => {
      const g = (window as any).IBGuide;
      const eng = (window as any).IBScene3D;
      if (showTeach) {
        // 讀教材中：手指收起，別打斷閱讀
        g?.hide();
      } else if (entryStage === 'teach' && !paperMode) {
        // 第一時間：先引導玩家了解什麼是 AI 幻覺
        g?.pointAt('.ib3d-teach', { hint: '先點這裡，了解什麼是 AI 幻覺，再回來上傳論文', placement: 'bottom', pulse: true, id: 'teach' });
      } else {
        let p: any = null;
        try { p = eng?.hotspotScreenPos?.('report'); } catch { p = null; }
        if (p && p.visible) {
          g?.pointAt({ x: p.x, y: p.y }, { hint: '點擊這台電腦，上傳你的第一篇論文', placement: 'bottom', pulse: true, id: 'report' });
        } else {
          // 電腦不在當前場景：收手指＋文字提示（入口在場景電腦，换场景自然找不到）
          g?.hide();
        }
      }
      timer = window.setTimeout(tick, 500);
    };
    timer = window.setTimeout(tick, 500);
    return () => window.clearTimeout(timer);
  }, [phase, paperMode, showTeach, entryStage]);

  return (
    <div id="game">
      <SceneMount />
      <div className="vignette" />
      <header className="hud">
        <div className="brand">◈ 幻覺調查局</div>
        <div className="level">論文核對任務</div>
      </header>
      <div className="actions">
        {/* 開始論文調查入口＝場景裡的電腦熱點；此處只留歷史紀錄 */}
        <button onClick={() => (window as any).IBHistory?.open()}>🗀 歷史紀錄</button>
      </div>
      {/* 指引系統（手指＋教官提醒小視窗）常駐；歷史紀錄區常駐（自帶開關） */}
      <GuideSystem />
      <HistoryPanel />
      {/* 論文核對流程（全畫面視窗） */}
      {paperMode && (
        <div className="ibpf-mode-wrap">
          <PaperFlow entry={paperEntry} resume={flowResume} />
          {/* 視窗右側的鑑識教官 3D 立繪 */}
          <span className={'ibpf-portrait-stage' + (interviewNpc === 'teacher' ? ' ibpf-flip' : '')}>
            <img className="ibpf-teach-portrait" src={interviewPortraitSrc} alt="鑑識教官" />
          </span>
          <button className="ibpf-mode-close" aria-label="關閉論文核對" onClick={() => setPaperMode(false)}>×</button>
        </div>
      )}
      {/* 前導畫面：第一次進入先看 AI 幻覺教學 */}
      {phase === 'prequel' && <Prequel onFinish={() => setPhase('game')} />}
      {/* 教材檢視模式：3D 桌面「什麼是 AI 幻覺」按钮點開，可離開返回 */}
      {showTeach && <Prequel onExit={() => setShowTeach(false)} onFinish={() => setShowTeach(false)} />}
    </div>
  );
}