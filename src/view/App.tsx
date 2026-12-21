// App.tsx — 遊戲主體（原 main.ts 的 React 版）：案件資料、遊戲狀態、HUD、對話列、
// 證物袋／推理結案／結案報告面板、開場畫面。各功能面板（證據板、圓桌訪談等）為獨立元件，
// 透過 window CustomEvent 與本元件溝通（事件契約見 src/types.ts）。
import { useCallback, useEffect, useRef, useState } from 'react';
import SceneMount from '../scene/SceneMount.tsx';
import BoardPanel from '../features/board/BoardPanel.tsx';
import DialogPanel from '../features/dialog/DialogPanel.tsx';
import HintsBar from '../features/hints/HintsBar.tsx';
import ClientDialog from '../features/client/ClientDialog.tsx';
import InstructorFollowUp from '../features/llm/InstructorFollowUp.tsx';
import RoundtablePanel from '../features/roundtable/RoundtablePanel.tsx';
import ReportLabPanel from '../features/reportlab/ReportLabPanel.tsx';
import FeedbackCard from '../features/casefeedback/FeedbackCard.tsx';
import Prequel from '../features/prequel/Prequel.tsx';
import GuideSystem from '../features/prequel/GuideSystem.tsx';
import PaperFlow from '../features/paperflow/PaperFlow.tsx';
import HistoryPanel, { recordSession } from '../features/history/HistoryPanel.tsx';

const cases: any[] = [
  { title: '失真的報告', brief: '核對 AI 採購報告中的三項主張', dialogue: '先調查房間裡的物件。我們要確認 AI 報告中的每項主張。', sources: { report: { name: 'AI 生成的採購報告', type: '待查文件', text: '「使用學伴 AI 一學期，學生平均成績提升 40%。《校園數位學習白皮書》證實所有學生都更喜歡 AI 教學。試辦期間有 32 位學生完成使用後問卷。」' }, archive: { name: '校內試辦紀錄', type: '一手資料', text: '一班 35 位學生參與四週試辦，其中 32 位完成使用後問卷。問卷記錄使用意願與自評感受。未蒐集學期成績，也未設對照組。' }, catalog: { name: '正式出版資料清單', type: '索引資料', text: '截至本案整理日期，清單未收錄《校園數位學習白皮書》，報告所列作者及出版單位亦無法核實。此結果僅限本案的指定資料範圍。' } }, claims: [{ text: '使用學伴 AI 一學期，學生平均成績提升 40%。', answer: 'unsupported', evidence: 'archive', explain: '試辦只有四週，紀錄也沒有蒐集學期成績。' }, { text: '白皮書證實所有學生都更喜歡 AI 教學。', answer: 'unverified', evidence: 'catalog', explain: '本案出版清單無法核實這份白皮書。' }, { text: '有 32 位學生完成使用後問卷。', answer: 'supported', evidence: 'archive', explain: '試辦紀錄明確記載 32 位完成問卷。' }] },
  { title: '片面的結論', brief: '檢查 AI 是否忽略反面證據', dialogue: '第二案開始。這次資料都是真的，但 AI 可能只挑了有利的部分。', sources: { report: { name: 'AI 校園餐飲建議', type: '待查文件', text: '「新菜單試辦後滿意度達 82%，證明所有學生都支持全面改版。價格不影響選擇，因此建議立刻推行。」' }, archive: { name: '學生問卷統計', type: '一手資料', text: '100 位學生回覆：82 人滿意口味，18 人不滿意。另有 61 人表示若價格增加，會減少購買。問卷只涵蓋一個年級。' }, catalog: { name: '試辦範圍說明', type: '計畫文件', text: '試辦為期兩週，僅在一個年級進行。尚未評估其他年級、長期購買量或正式上線後的成本。' } }, claims: [{ text: '82% 的回覆學生滿意新菜單口味。', answer: 'supported', evidence: 'archive', explain: '100 人中有 82 人滿意口味，原始統計支持此說法。' }, { text: '所有學生都支持全面改版。', answer: 'unsupported', evidence: 'catalog', explain: '試辦只涵蓋一個年級，也沒有詢問是否支持全面改版。' }, { text: '價格不影響學生的購買選擇。', answer: 'unsupported', evidence: 'archive', explain: '61 人表示價格增加會減少購買，與主張相反。' }] }
];

const labels: Record<string, string> = { unsupported: '來源不支持', unverified: '引用無法核實', supported: '來源支持' };

type GameState = { level: number; found: string[]; answers: Record<number, any>; claim: number; view: string | null; active: string | null; started: boolean; line: string };

function initialState(): GameState {
  let state: GameState = { level: 0, found: [], answers: {}, claim: 0, view: null, active: null, started: false, line: '' };
  try { const x = JSON.parse(localStorage.getItem('hbi-v3') || ''); if (x && x.level < cases.length) state = { ...state, ...x }; } catch { /* 存檔損壞時用初始狀態 */ }
  return state;
}

export default function App() {
  const [state, setState] = useState<GameState>(initialState);
  const [, forceRender] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  // 前導畫面（第一次進入先看完 AI 幻覺教學才進遊戲）與論文核對模式
  const [phase, setPhase] = useState<'prequel' | 'game'>(() => (localStorage.getItem('hbi-prequel-done') ? 'game' : 'prequel'));
  const [paperMode, setPaperMode] = useState(false);

  const current = () => cases[stateRef.current.level];
  const save = (s: GameState) => localStorage.setItem('hbi-v3', JSON.stringify(s));
  const update = useCallback((patch: Partial<GameState>) => {
    setState((prev) => { const next = { ...prev, ...patch }; save(next); return next; });
  }, []);
  const say = (t: string) => update({ line: t });
  const openView = (view: string | null, active: string | null = null) => update({ view, active });

  const resetLevel = useCallback((next: number) => {
    const s: GameState = { level: next, found: [], answers: {}, claim: 0, view: null, active: null, started: true, line: current().dialogue };
    (window as any).IBScene3D?.resetCollect();
    (window as any).IBHints?.reset();
    window.dispatchEvent(new CustomEvent('ib:case-start', { detail: { level: next } }));
    setState(s); save(s);
  }, []);

  // 前導畫面看完 → 進入遊戲（記錄已看過，下次直接進遊戲）
  useEffect(() => {
    const onPrequelDone = () => {
      localStorage.setItem('hbi-prequel-done', '1');
      setPhase('game');
    };
    window.addEventListener('ib:prequel-done', onPrequelDone);
    return () => window.removeEventListener('ib:prequel-done', onPrequelDone);
  }, []);

  // 事件接線（與原 main.ts 完全相同的事件契約）
  useEffect(() => {
    const onItem = (e: Event) => {
      const s = stateRef.current;
      if (!s.started) return;
      const id = (e as CustomEvent).detail as string;
      if (!current().sources[id]) return;
      const found = s.found.includes(id) ? s.found : [...s.found, id];
      const line = id === 'report' ? '先讀報告的主張，再找出原始資料。' : id === 'archive' ? '這是原始紀錄。注意它測量了什麼、沒測量什麼。' : '這份清單能幫你確認報告的引用與試辦範圍。';
      update({ found, line, view: 'source', active: id });
    };
    const onBoardDone = (e: Event) => {
      const detail: any = (e as CustomEvent).detail || {};
      const per: any[] = detail.perClaim || [];
      const answers: Record<number, any> = {};
      per.forEach((p) => { const idx = parseInt(String(p.id || '').replace('c', ''), 10) - 1; if (idx >= 0) answers[idx] = { correct: !!p.correctType, evidence: '', verdict: '', reason: '' }; });
      const s = { ...stateRef.current, answers };
      save(s);
      // 記錄到歷史紀錄區（案件模式）
      try {
        recordSession({ kind: 'case', caseIndex: stateRef.current.level, title: current().title, score: detail.total ?? 0, total: detail.max ?? 3, details: per });
      } catch { /* 記錄失敗不影響主流程 */ }
      setTimeout(() => update({ answers, view: 'result' }), 500);
    };
    const onBoard = () => { if (stateRef.current.started) openView('evidence'); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(window as any).IBDialog?.isOpen()) openView(null); };
    window.addEventListener('scene:item', onItem);
    window.addEventListener('ib:board', onBoard);
    window.addEventListener('ib:board-done', onBoardDone);
    document.addEventListener('keydown', onKey);
    (window as any).IBHints?.clear();
    return () => {
      window.removeEventListener('scene:item', onItem);
      window.removeEventListener('ib:board', onBoard);
      window.removeEventListener('ib:board-done', onBoardDone);
      document.removeEventListener('keydown', onKey);
    };
  }, [update]);

  const s = state;
  const c = cases[s.level];
  const claimCount = Object.keys(s.answers).length;

  // ---- 面板內容（原 render() 的字串模板改 JSX） ----
  let windowTitle = '', windowKicker = '', windowBody: JSX.Element | null = null;
  if (s.view === 'source' && s.active) {
    const src = c.sources[s.active];
    windowTitle = src.name; windowKicker = src.type;
    windowBody = (<><div className="paper source"><p>{src.text}</p></div><p className="lead">這份資料已放入證物袋。請核對它能支持哪些主張。</p><button className="primary" onClick={() => openView('evidence')}>查看證物袋</button></>);
  } else if (s.view === 'evidence') {
    windowTitle = '證物袋'; windowKicker = `已收集 ${s.found.length} / 3`;
    windowBody = (<>{s.found.length ? s.found.map((id) => (<div className="paper source" key={id}><small>{c.sources[id].type}</small><h3>{c.sources[id].name}</h3><p>{c.sources[id].text}</p></div>)) : <p className="lead">尚未收集證物。點擊場景中的報告、紀錄或書架。</p>}<button className="primary" onClick={() => openView('verdict')}>前往推理 →</button></>);
  } else if (s.view === 'verdict') {
    windowTitle = '推理與結案'; windowKicker = `已判定 ${claimCount} / 3`;
    const q = c.claims[s.claim]; const a = s.answers[s.claim];
    windowBody = (
      <>
        <p className="lead">選主張，配對證據，向林教官說明你的判斷。</p>
        {c.claims.map((x: any, i: number) => (
          <button key={i} className={`claim-button ${i === s.claim ? 'selected' : ''}`} onClick={() => { update({ claim: i }); say('指出這句話與原始資料之間的關係。'); }}>
            <strong>{i + 1}. {x.text}</strong><small>{s.answers[i] ? '已判定' : '待判定'}</small>
          </button>
        ))}
        <div className="section-label">林教官的質詢</div>
        <div className="paper"><p>你選的來源，具體支持或反駁這句話的哪一部分？</p></div>
        <label className="field">證據</label>
        <select id="evidenceSelect" defaultValue=""><option value="">選擇已收集的原始資料</option>{s.found.filter((x) => x !== 'report').map((x) => (<option key={x} value={x}>{c.sources[x].name}</option>))}</select>
        <label className="field">判斷</label>
        <select id="verdictSelect" defaultValue=""><option value="">選擇結論</option>{Object.entries(labels).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}</select>
        <label className="field">理由</label>
        <textarea id="reason" placeholder="請引用原始資料中的具體內容" />
        <button className="primary" onClick={() => {
          const ev = (document.getElementById('evidenceSelect') as any).value;
          const v = (document.getElementById('verdictSelect') as any).value;
          const r = ((document.getElementById('reason') as any).value || '').trim();
          if (!ev || !v || r.length < 10) { say('請選證據與判斷，並寫至少十個字說明理由。'); return; }
          const qq = c.claims[s.claim];
          const correct = ev === qq.evidence && v === qq.answer;
          const answers = { ...s.answers, [s.claim]: { evidence: ev, verdict: v, reason: r, correct } };
          say(correct ? '判定有據。繼續檢查其他主張。' : '證據和判斷尚未對上，重新核對原文。');
          window.dispatchEvent(new CustomEvent('ib:verdict', { detail: { claim: s.claim, correct } }));
          update({ answers });
        }}>提交判定</button>
        {a ? (<div className="feedback"><strong>{a.correct ? '證據與判斷吻合' : '請再核對原文'}</strong><br />{q.explain}<br />你的理由：{a.reason}</div>) : null}
        {claimCount === 3 ? <button className="primary" onClick={() => openView('result')}>完成結案 →</button> : null}
      </>
    );
  } else if (s.view === 'result') {
    const score = Object.values(s.answers).filter((x: any) => x.correct).length;
    windowTitle = `案件 0${s.level + 1} 完成`; windowKicker = '結案報告';
    windowBody = (
      <>
        <p className="result-score">{score} / 3</p>
        <p className="lead">你已完成所有主張的證據核對。{score === 3 ? '每項判斷都找到了對應資料。' : '可以重玩，試著更精確地配對證據。'}</p>
        {c.claims.map((x: any, i: number) => (
          <div className="paper" key={i}><small>主張 {i + 1} {s.answers[i]?.correct ? '✓' : '×'}</small><p>{x.explain}</p></div>
        ))}
        <div className="result-actions">
          <button className="primary" onClick={() => resetLevel(s.level)}>重玩本案</button>
          {s.level < cases.length - 1 ? <button className="primary" onClick={() => resetLevel(s.level + 1)}>進入案件 02 →</button> : <button className="primary" onClick={() => { openView(null); say('恭喜完成兩個案件。你已練習核對數字、引用與推論範圍。'); }}>完成全部案件</button>}
        </div>
      </>
    );
  }

  return (
    <div id="game">
      <SceneMount />
      <div className="vignette" />
      <header className="hud">
        <div className="brand">◈ 幻覺調查局</div>
        <div className="level" id="levelLabel">案件 0{s.level + 1} ／ {c.title}</div>
        <button id="restart" className="hud-button" onClick={() => { localStorage.removeItem('hbi-v3'); resetLevel(0); }}>重新開始</button>
      </header>
      <div className="objective"><small>目前任務</small><strong id="objectiveText">{c.brief}</strong><span id="progressText">證物 {s.found.length} / 3 · 判定 {claimCount} / 3</span></div>
      <div className="actions">
        <button onClick={() => openView('evidence')}>▤ 證物袋 <b id="evidenceCount">{s.found.length}</b></button>
        <button onClick={() => ((window as any).IBBoard ? (window as any).IBBoard.open() : openView('verdict'))}>◇ 推理與結案 <b id="verdictCount">{claimCount}</b></button>
        <button onClick={() => setPaperMode(true)}>📄 論文核對</button>
        <button onClick={() => (window as any).IBHistory?.open()}>🗀 歷史紀錄</button>
      </div>
      <div className="dialogue">
        <div className="portrait">林</div>
        <div className="dialogue-text"><strong>林教官</strong><p id="dialogueText">{s.line || c.dialogue}</p></div>
        <button id="speak" title="朗讀對話" onClick={() => {
          if ('speechSynthesis' in window) {
            speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(s.line || c.dialogue);
            u.lang = 'zh-TW';
            speechSynthesis.speak(u);
          }
        }}>▶</button>
      </div>
      <div id="overlay" className="overlay" hidden={!s.view}>
        <div className="shade" onClick={() => openView(null)} />
        <section className="window" role="dialog" aria-modal="true" aria-labelledby="windowTitle">
          <div className="window-top">
            <div><small id="windowKicker">{windowKicker || '調查中'}</small><h2 id="windowTitle">{windowTitle || '案件資料'}</h2></div>
            <button id="close" aria-label="關閉" onClick={() => openView(null)}>×</button>
          </div>
          <div id="windowBody" className="window-body">{windowBody}</div>
        </section>
      </div>
      <div id="intro" className="intro" hidden={s.started}>
        <div className="intro-card">
          <span>INTERACTIVE CASE FILE</span>
          <h1>你相信 AI<br />說的每一句話嗎？</h1>
          <p>走進調查室，找出原始資料。用證據判斷哪些主張可信，哪些只是看起來合理。</p>
          <button id="begin" className="primary" onClick={() => {
            update({ started: true, line: c.dialogue });
            (window as any).IBHints?.reset();
            window.dispatchEvent(new CustomEvent('ib:case-start', { detail: { level: s.level } }));
          }}>進入案件 0{s.level + 1} →</button>
          <small>切換場景 · 點擊物件調查 · 與角色訪談</small>
        </div>
      </div>
      {/* 各功能面板元件（各自監聽事件、註冊 window.IB* API） */}
      <BoardPanel />
      <DialogPanel />
      <HintsBar />
      <ClientDialog />
      <InstructorFollowUp />
      <RoundtablePanel />
      <ReportLabPanel />
      <FeedbackCard />
      {/* 指引系統（手指指標＋小提醒窗）常駐；歷史紀錄區常駐（自帶開關） */}
      <GuideSystem />
      <HistoryPanel />
      {/* 論文核對模式（上傳論文→黑板雙欄→證物袋→圖書館計分→圓桌追問） */}
      {paperMode && (
        <div className="ibpf-mode-wrap">
          <PaperFlow />
          <button className="ibpf-mode-close" onClick={() => setPaperMode(false)}>×</button>
        </div>
      )}
      {/* 前導畫面：第一次進入先看 AI 幻覺教學 */}
      {phase === 'prequel' && <Prequel onFinish={() => setPhase('game')} />}
    </div>
  );
}