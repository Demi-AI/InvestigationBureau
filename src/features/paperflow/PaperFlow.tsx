// PaperFlow.tsx — 論文核對主流程狀態機元件（幻覺調查局）。
// 步驟：upload → classroom → blackboard → library → interview → done。
// 每一步的情境提示文案由本元件管理（FLOW_HINTS／FLOW_SUBHINTS，不依賴 HintsBar）。
// 事件：上傳完成派發 'ib:paper-uploaded'；黑板與結算事件由 BlackboardWindow 派發；
//       'ib:interview-wrong' 由 WrongInterview 派發。整合階段由主代理在 App.tsx 掛載本元件。
// class 前綴 ibpf-；樣式見 paperflow.css。

import { useCallback, useEffect, useRef, useState } from 'react';
import BlackboardWindow from './BlackboardWindow.tsx';
import ResultWindow from './ResultWindow.tsx';
import WrongInterview from './WrongInterview.tsx';
import {
  EVT_UPLOADED,
  FLOW_HINTS,
  FLOW_SUBHINTS,
  extractPdfTextDeep,
  extractPdfWithPdfJs,
  isReadableText,
  nextStep,
  requestPdfOcr,
  requestPaperUpload,
} from './flow.ts';
import type { CheckResult, FlowStep, PaperFlowData } from './flow.ts';
import './paperflow.css';

/** 上傳步驟的忙碌文案 */
const UPLOAD_BUSY = '三間實驗室同時動工：分段、植入比對基準、打包證物袋……';

/** 依檔名判斷是否為可讀文字檔 */
function isTextFile(name: string): boolean {
  return /\.(txt|md)$/i.test(name);
}

/** PaperFlow：論文核對主流程（default export，整合階段由 App.tsx 接線）。
 *  entry：3D 熱點入口（App 監聽熱點事件後带入 {step,nonce}），nonce 變化觸發一次跳步。 */
export default function PaperFlow({ entry, resume }: { entry?: { step: FlowStep; nonce: number } | null; resume?: { step: FlowStep; data: PaperFlowData | null; results: CheckResult[] } | null } = {}) {
  // resume：× 卸載期間 App 暫存的進度（重掛時接回，進度不遺失）
  const [step, setStep] = useState<FlowStep>(resume?.step ?? 'upload');
  const [data, setData] = useState<PaperFlowData | null>(resume?.data ?? null);
  const [results, setResults] = useState<CheckResult[]>(resume?.results ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // classroom／library：玩家是否已「走到定點」（監聽場景事件或按按钮模擬）
  const [atBoard, setAtBoard] = useState(false);
  const [atComputer, setAtComputer] = useState(false);
  // 當前場景 id：手指指引要隨場景切換重算投影
  const [sceneId, setSceneId] = useState('hub');
  // 圓桌追問：玩家點圓桌後才開追問視窗（2026-12-22 用户要求两段引导）
  const [atRound, setAtRound] = useState(false);
  // 視窗開關
  const [showBoard, setShowBoard] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // 守衛提示文案（熱點入口没論文時用）：step effect 的 pointAt 會讀它，避免互相蓋掉
  const guardRef = useRef<string>('');

  // 監聽 'ib:scene-change'（3D 場景引擎派發，detail {scene}）：
  // 到 classroom 視為抵達教室；到 archive（圖書館）視為抵達圖書館。
  useEffect(() => {
    const onRT = () => setAtRound(true);
    window.addEventListener('ib:roundtable', onRT);
    return () => window.removeEventListener('ib:roundtable', onRT);
  }, []);

  useEffect(() => {
    const onScene = (e: Event) => {
      const scene = String((e as CustomEvent).detail?.scene || '');
      if (scene === 'classroom' || scene === 'school') setAtBoard(true);
      if (scene === 'archive') setAtComputer(true);
      setSceneId(scene);
    };
    window.addEventListener('ib:scene-change', onScene);
    return () => window.removeEventListener('ib:scene-change', onScene);
  }, []);

  // 3D 熱點入口：點電腦／黑板／圓桌／圖書館電腦時跳到對應步驟（未上傳論文則提示）。
  useEffect(() => {
    if (!entry) return;
    if (entry.step === 'upload') { setStep('upload'); return; }
    if (!data) {
      // 守衛：沒論文就點黑板／圓桌／結果 → 送回上傳步驟＋自訂提示（由 step effect 讀 guardRef 顯示）
      guardRef.current = '請先上傳一篇論文，才能開啟這個步驟。';
      setStep('upload');
      return;
    }
    if (entry.step === 'blackboard') { setShowBoard(true); setStep('blackboard'); }
    else if (entry.step === 'library') { setShowResult(true); setStep('library'); }
    else if (entry.step === 'interview') { setStep('interview'); }
  }, [entry]);

  // 流程里程碑 → 自動切場景（goTo）＋桌面提示列文案（腳本指引）。
  useEffect(() => {
    const eng = (window as any).IBScene3D;
    const go = (id: string) => {
      try {
        // current 是 getter 屬性（字串），不是函數
        if (eng && eng.current === id) return;
        eng?.goTo?.(id);
      } catch { /* 引擎未就緒時跳過 */ }
    };
    const hint = (text: string) => window.dispatchEvent(new CustomEvent('ib:scene-hint', { detail: { text } }));
    if (step === 'classroom') {
      // 2026-12-22 用户：不自動切場景；引導玩家自己點上方「教室」頁簽
      hint(atBoard ? '請點擊面前的黑板，開始逐段核對' : '請點上方「教室」頁簽，走到教室黑板前');
    } else if (step === 'interview') {
      // 2026-12-22 用户：先引導點「調查局本部」頁簽回調查室，再到圓桌點下去才開追問視窗
      if (step !== 'interview') setAtRound(false);
      hint(atRound ? '追問訪談進行中……' : sceneId === 'hub' ? '請點擊圓桌，開始追問訪談' : '請點上方「調查局本部」頁簽，回到調查室');
    } else if (step === 'blackboard') {
      hint('比對黑板左右兩欄：左邊原文、右邊 AI 幻覺版；證物袋請勾出所有錯誤敘述');
    } else if (step === 'library') {
      hint(atComputer ? '點擊資料室電腦查看採證結果報告' : '請點上方「資料室」頁簽，到圖書館');
    }
  }, [step, atComputer, sceneId, atRound]);

  // 指引系統：每一步用手指指標指向要點的元素＋右下角小提醒視窗（文案照腳本）。
  // 手指是「持續跟隨」的：每 500ms 重算 3D 熱點投影＋場景切換時重定位，
  // 目標不可見時收起——換場景後不會再看到手停舊位置。
  useEffect(() => {
    const g = (window as any).IBGuide;
    if (!g) return;
    const apply = () => {
      const eng = (window as any).IBScene3D;
      // 3D 熱點→熒screen 座標（手指直接指在熱點上）
      const spotPt = (id: string) => {
        try {
          const p = eng?.hotspotScreenPos?.(id);
          return p && p.visible ? { x: p.x, y: p.y } : null;
        } catch {
          return null;
        }
      };
      if (step === 'upload') {
        const guardMsg = guardRef.current;
        guardRef.current = '';
        g.pointAt('#ibpf-upload-btn', { hint: guardMsg || '請上傳一篇論文（支援 .txt／.md／.pdf）', placement: 'top', pulse: true });
      } else if (step === 'classroom') {
        if (!atBoard) {
          g.pointAt('.ib3d-tab[data-scene="school"]', { hint: '請點上方「教室」頁簽，切換到教室', placement: 'bottom', pulse: true });
        } else {
          const p = spotPt('blackboard');
          if (p) g.pointAt(p, { hint: '請走到黑板前，點擊黑板開始逐段核對', placement: 'bottom', pulse: true, id: 'blackboard' });
          else if (document.querySelector('#ibpf-blackboard-btn')) g.pointAt('#ibpf-blackboard-btn', { hint: '請走到黑板前，點擊黑板開始逐段核對', placement: 'top', pulse: true });
          else g.hint('請走到黑板前，點擊黑板開始逐段核對');
        }
      } else if (step === 'blackboard') {
        g.hint('比對黑板左右兩欄：左邊原文、右邊 AI 幻覺版。證物袋為複選，勾出所有錯誤敘述後送出。');
      } else if (step === 'library') {
        if (!atComputer) {
          g.pointAt('.ib3d-tab[data-scene="archive"]', { hint: '請點上方「資料室」頁簽，到圖書館', placement: 'bottom', pulse: true });
        } else {
          const p = spotPt('libcomputer');
          if (p) g.pointAt(p, { hint: '請點擊電腦，查看你的採證結果與總分等級', placement: 'bottom', pulse: true, id: 'libcomputer' });
          else g.pointAt('#ibpf-computer-btn', { hint: '請點擊電腦，查看你的採證結果與總分等級', placement: 'top', pulse: true });
        }
      } else if (step === 'interview') {
        if (sceneId !== 'hub') {
          g.pointAt('.ib3d-tab[data-scene="hub"]', { hint: '請點上方「調查局本部」頁簽，回到調查室', placement: 'bottom', pulse: true, id: 'tab-hub' });
        } else if (!atRound) {
          const p = spotPt('roundtable');
          if (p) g.pointAt(p, { hint: '請點圓桌——教官、指導教授與檔案管理員想追問你判讀錯的段落', placement: 'bottom', pulse: true, id: 'roundtable' });
          else g.hint('請回到調查室圓桌，開始追問訪談。');
        }
      } else if (step === 'done') {
        g.hide();
      }
    };
    const t = setTimeout(apply, 90);
    const iv = window.setInterval(apply, 500);
    return () => { clearTimeout(t); clearInterval(iv); };
  }, [step, atBoard, atComputer, sceneId, atRound]);

  // 進度暫存：派發 'ib:flow-state' 供 App 在卸載期間保存
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ib:flow-state', { detail: { step, data, results } }));
  }, [step, data, results]);

  // 離開論文模式時收起指引
  useEffect(() => () => { (window as any).IBGuide?.hide(); }, []);

  /** 讀檔 → 呼叫三段管線 → 派發 'ib:paper-uploaded' → 進入 classroom。 */
  const handleFile = useCallback(async (file: File) => {
    setError('');
    setBusy(true);
    try {
      let text = '';
      if (isTextFile(file.name)) {
        text = await file.text();
      } else if (/\.pdf$/i.test(file.name)) {
        // PDF 三層讀取：① pdf.js（正常文字層）→ ② 內建深層抽取（離線備援）→
        // ③ macOS Vision OCR（文字層損壞：CID 字型缺 ToUnicode、抽不出中文的文件）。
        const bytes = new Uint8Array(await file.arrayBuffer());
        const pdfjsText = await extractPdfWithPdfJs(bytes);
        let deepText = '';
        if (!pdfjsText) deepText = await extractPdfTextDeep(bytes);
        text = pdfjsText || deepText;
        // 可疑判定：抽出的文字幾乎沒有中文 → 中文論文但文字層損壞（CID 字型缺 ToUnicode），改走 OCR。
        // （只看比例不看長度：pdf.js 可能抽出幾萬字的全英文殘片——中文內文一字都抽不到。）
        const cjkCount = (text.match(/[一-鿿]/g) || []).length;
        const suspicious = cjkCount / Math.max(1, text.length) < 0.05;
        if (suspicious) {
          setNotice('這份 PDF 的文字層可能損壞，改用 OCR 重新讀取（約十幾秒）……');
          let ocrText = '';
          try {
            ocrText = await requestPdfOcr(bytes);
          } catch (e) {
            // OCR 失敗不致命：退回 pdf.js／內建抽出的文字，流程繼續
            console.warn('[paperflow] OCR 失敗，改用既有抽取文字：', String((e as any)?.message || e));
          }
          const ocrCjk = (ocrText.match(/[一-鿿]/g) || []).length;
          if (ocrText.length > text.length && ocrCjk / Math.max(1, ocrText.length) >= 0.05) {
            text = ocrText;
          }
          setNotice('');
        }
        if (!text.trim()) {
          setError('這份 PDF 抽不出文字（可能是掃描檔或圖片型 PDF）。請改傳 .txt 或 .md 檔。');
          return;
        }
      } else {
        setError('只支援 .txt／.md／.pdf 三種檔案。');
        return;
      }
      if (!text.trim()) {
        setError('檔案內容是空的，換一篇論文試試。');
        return;
      }
      // 可讀性檢查：擋下二進位垃圾（掃描檔殘留、損壞編碼），避免把亂碼當論文
      if (!isReadableText(text)) {
        setError('這份檔案抽不出可讀的文字（可能是掃描檔、圖片型 PDF 或損壞的檔案）。請改傳 .txt 或 .md，或確認 PDF 裡可以用滑鼠選取文字。');
        return;
      }
      const flow = await requestPaperUpload(text);
      if (!flow.sections.length) {
        setError('論文沒有分段——確認內容後再上傳。');
        return;
      }
      setData(flow);
      window.dispatchEvent(
        new CustomEvent(EVT_UPLOADED, { detail: { title: flow.title, lang: flow.lang, count: flow.sections.length } }),
      );
      setStep('classroom');
    } catch (e: any) {
      setError(String((e && e.message) || '論文處理失敗，稍後再試。'));
    } finally {
      setBusy(false);
    }
  }, []);

  /** 黑板全部核完：累計結果、推進到 library。 */
  const finishBoard = useCallback((r: CheckResult[]) => {
    setResults(r);
    setStep((s) => (s === 'blackboard' ? nextStep('blackboard')! : 'library'));
  }, []);

  const hint = FLOW_HINTS[step];

  return (
    <div className="ibpf-root" data-step={step}>
      {/* 情境提示條（調查員口吻，內部文案，不依賴 HintsBar） */}
      <aside className="ibpf-hint" role="status" aria-live="polite">
        <span className="ibpf-hint-icon" aria-hidden>📋</span>
        <div>
          <small className="ibpf-hint-step">
            {step === 'upload' && '步驟一 · 收案'}
            {step === 'classroom' && '步驟二 · 教室'}
            {step === 'blackboard' && '步驟二 · 黑板核對'}
            {step === 'library' && '步驟三 · 資料室'}
            {step === 'interview' && '步驟四 · 圓桌追問'}
            {step === 'done' && '案件完成'}
          </small>
          <p>{hint}</p>
          {FLOW_SUBHINTS[step] && <p className="ibpf-hint-sub">{FLOW_SUBHINTS[step]}</p>}
        </div>
      </aside>

      {/* ---- upload：上傳論文 ---- */}
      {step === 'upload' && (
        <div className="ibpf-panel ibpf-upload">
          <h2>請上傳一篇論文</h2>
          <p>支援 .txt／.md／.pdf。上傳後系統會分段，並產生 AI 幻覺對照版與證物袋。</p>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
            hidden
            onChange={(e) => {
              const f = e.target.files && e.target.files[0];
              if (f) handleFile(f);
              e.target.value = '';
            }}
          />
          <button type="button" id="ibpf-upload-btn" className="ibpf-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '處理中……' : '選擇檔案 →'}
          </button>
          {busy && <p className="ibpf-busy">{notice || UPLOAD_BUSY}</p>}
          {error && <p className="ibpf-error">{error}</p>}
        </div>
      )}

      {/* ---- classroom：走到黑板前 ---- */}
      {step === 'classroom' && data && (
        <div className="ibpf-panel">
          <h2>教室 · 黑板</h2>
          <p>論文《{data.title}》已分成 {data.sections.length} 段貼上黑板。</p>
          {!atBoard ? (
            <button type="button" id="ibpf-to-classroom-btn" className="ibpf-primary" onClick={() => setAtBoard(true)}>
              前往教室，走到黑板前 →
            </button>
          ) : (
            <button type="button" id="ibpf-blackboard-btn" className="ibpf-primary" onClick={() => { setStep('blackboard'); setShowBoard(true); }}>
              點黑板，開始逐段核對 →
            </button>
          )}
        </div>
      )}

      {showBoard && data && (
        <BlackboardWindow
          sections={data.sections}
          onClose={() => {
            setShowBoard(false);
            // 未核完就關窗：留在 classroom，隨時可再開
            setStep((s) => (s === 'blackboard' ? 'classroom' : s));
          }}
          onFinish={(r) => {
            setShowBoard(false);
            finishBoard(r);
          }}
        />
      )}

      {/* ---- library：到圖書館看結果 ---- */}
      {step === 'library' && data && (
        <div className="ibpf-panel">
          <h2>資料室 · 電腦</h2>
          <p>請到資料室看結果——檔案管理員已把你的採證紀錄存進電腦。</p>
          {!atComputer ? (
            <button type="button" id="ibpf-to-library-btn" className="ibpf-primary" onClick={() => setAtComputer(true)}>
              前往資料室，走到電腦前 →
            </button>
          ) : (
            <button type="button" id="ibpf-computer-btn" className="ibpf-primary" onClick={() => setShowResult(true)}>
              點電腦查看採證結果 →
            </button>
          )}
        </div>
      )}

      {showResult && data && (
        <ResultWindow
          sections={data.sections}
          results={results}
          onClose={() => {
            setShowResult(false);
            setStep('interview');
          }}
        />
      )}

      {/* ---- interview：圓桌追問 ---- */}
      {step === 'interview' && data && atRound && (
        <WrongInterview
          paperTitle={data.title}
          sections={data.sections}
          results={results}
          onDone={() => setStep('done')}
        />
      )}

      {/* ---- done：恭喜 ---- */}
      {step === 'done' && data && (
        <div className="ibpf-panel ibpf-done">
          <h2>案件完成</h2>
          <p>
            恭喜——你讀完了一篇論文《{data.title}》。每一段都親眼核對過，
            AI 的幻覺沒有騙過你。
          </p>
        </div>
      )}
    </div>
  );
}