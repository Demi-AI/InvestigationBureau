// flow.ts — 論文核對主流程（上傳→教室黑板→圖書館→圓桌追問）的純邏輯層。
// 契約（主代理固定）：
//   PaperSection { id,index,title,originalText,aiText,hallucinationType,evidence:{question,options:[{id,text,correct}],explain} }
//   PaperFlowData { title, lang, sections }
//   CheckResult { sectionId, chosenId, correct }
//   Grade 'A'|'B'|'C'|'D'（A 錯 1-2、B 錯 3-4、C 錯 5-7、D 錯 8+）
// 端點：POST /api/paper-sections {text}→{title,lang,sections}
//       POST /api/paper-hallucinate {sections}→加 aiText/hallucinationType
//       POST /api/paper-evidence {sections}→加 evidence
// 事件：'ib:paper-uploaded'、'ib:section-checked'、'ib:flow-grade'、'ib:interview-wrong'
//
// 型別說明：共用契約檔 src/data/paper-flow.tsx 由平行 agent 建立；本檔先以
// 結構相同的本地型別（stub）實作，整合階段可直接Swap 成 import（結構型別相容）。
// 純邏輯全部在此 export，供 node --test 直接測試；元件檔不含業務邏輯。

// ---------- 契約型別（本地 stub，與 src/data/paper-flow.tsx 結構一致） ----------

/** 證物袋選項 */
export interface EvidenceOption {
  id: string;
  text: string;
  correct: boolean;
}

/** 證物袋：每段一個提問＋選項＋解釋 */
export interface Evidence {
  question: string;
  options: EvidenceOption[];
  explain: string;
}

/** 論文的一段：原文／AI 幻覺版／幻覺類型／證物袋 */
export interface PaperSection {
  id: string;
  index: number;
  title: string;
  originalText: string;
  aiText: string;
  hallucinationType: string;
  evidence: Evidence;
}

/** 一篇論文的完整流程資料 */
export interface PaperFlowData {
  title: string;
  lang: string;
  sections: PaperSection[];
}

/** 玩家對某一段的採證結果（複選）：chosenIds＝勾選的選項；missed＝漏選的錯誤敘述；extra＝誤選的非錯誤敘述；correct＝全對 */
export interface CheckResult {
  sectionId: string;
  chosenIds: string[];
  missed: string[];
  extra: string[];
  correct: boolean;
}

/** 總分等級：A 錯 1-2、B 錯 3-4、C 錯 5-7、D 錯 8+（錯 0 亦為 A） */
export type Grade = 'A' | 'B' | 'C' | 'D';

/** 流程步驟狀態機 */
export type FlowStep = 'upload' | 'classroom' | 'blackboard' | 'library' | 'interview' | 'done';

// ---------- 事件名（與主代理契約一致） ----------

export const EVT_UPLOADED = 'ib:paper-uploaded';
export const EVT_SECTION_CHECKED = 'ib:section-checked';
export const EVT_FLOW_GRADE = 'ib:flow-grade';
export const EVT_INTERVIEW_WRONG = 'ib:interview-wrong';

// ---------- 情境提示文案（繁中、調查員口吻；由 PaperFlow 內部管理） ----------

export const FLOW_HINTS: Record<FlowStep, string> = {
  upload: '調查員，請上傳一篇論文（支援 .txt／.md／.pdf）。PDF 若解析失敗，請先轉存為文字檔再上傳。',
  classroom: '收到文件了。請切換到教室，走到黑板前——上面貼著原文與 AI 改寫後的版本，逐段核對。',
  blackboard: '比對黑板上的兩欄文字：左邊是原文，右邊是 AI 的幻覺版。每核對一段，就從證物袋選出正確判讀。',
  library: '核對完畢。請到圖書館，走到電腦前查看你的採證結果與總分等級。',
  interview: '請回到調查室，坐到圓桌。鑑識教官、教師與檔案管理員只想聊聊你判讀錯的那幾段。',
  done: '任務完成。你已讀完一篇論文——每一段都親眼核對過，這正是調查員的功夫。',
};

/** 各步驟的次要指引（走到定點後才顯示的操作提示）。 */
export const FLOW_SUBHINTS: Partial<Record<FlowStep, string>> = {
  classroom: '走到黑板前，點一下黑板就能開始逐段核對。',
  library: '找到那台電腦——檔案管理員把結果存在裡面了。',
  interview: '圓桌旁三個人都豎著耳朵，答錯的段落他們可不放過。',
};

// ---------- 計分 ----------

/**
 * 等級依「答錯率」（0–1）：A 錯 0–25%、B 26–50%、C 51–75%、D 76–100%。
 * 章节數與題數不同不影響分級——只看錯誤佔比。
 */
export function gradeOf(wrongRate: number): Grade {
  const r = Number.isFinite(wrongRate) ? Math.min(1, Math.max(0, wrongRate)) : 1;
  if (r <= 0.25) return 'A';
  if (r <= 0.5) return 'B';
  if (r <= 0.75) return 'C';
  return 'D';
}

/** 答錯率＝（漏選＋誤選）／（錯誤總數＋勾選總數）；分母為 0 時回 0。 */
export function wrongRateOf(results: CheckResult[], sections: PaperSection[]): number {
  const byId = new Map(sections.map((s) => [s.id, s]));
  let missed = 0;
  let extra = 0;
  let errors = 0;
  let chosen = 0;
  for (const r of results) {
    const sec = byId.get(r.sectionId);
    if (!sec) continue;
    missed += r.missed.length;
    extra += r.extra.length;
    errors += sec.evidence.options.filter((o) => o.correct).length;
    chosen += r.chosenIds.length;
  }
  const denom = errors + chosen;
  return denom <= 0 ? 0 : (missed + extra) / denom;
}

/** 等級的中文說明（結果視窗用）。 */
export const GRADE_LABELS: Record<Grade, string> = {
  A: '頂尖調查員——答錯率 0–25%，幾乎看穿所有幻覺。',
  B: '稱職調查員——答錯率 26–50%，掌握大部分陷阱，漏了幾個。',
  C: '菜鳥上路——答錯率 51–75%，過半的幻覺從眼前溜走。',
  D: '小心起義——答錯率 76–100%，你幾乎照單全收 AI 說的話。',
};

// ---------- 流程步驟推導 ----------

const ORDER: FlowStep[] = ['upload', 'classroom', 'blackboard', 'library', 'interview', 'done'];

/** 狀態機中的下一步（done 之後沒有下一步，回傳 null）。 */
export function nextStep(step: FlowStep): FlowStep | null {
  const i = ORDER.indexOf(step);
  if (i < 0 || i >= ORDER.length - 1) return null;
  return ORDER[i + 1];
}

/** 步驟在狀態機中的序號（0 起；未知步驟回傳 -1）。 */
export function stepIndex(step: FlowStep): number {
  return ORDER.indexOf(step);
}

// ---------- 採證結果累計 ----------

/**
 * 把一筆 CheckResult 併入清單：同一 sectionId 只保留最新一筆（重答時覆蓋）。
 */
export function appendCheck(results: CheckResult[], r: CheckResult): CheckResult[] {
  const rest = results.filter((x) => x.sectionId !== r.sectionId);
  return [...rest, {
    sectionId: String(r.sectionId),
    chosenIds: Array.isArray(r.chosenIds) ? r.chosenIds.map(String) : [],
    missed: Array.isArray(r.missed) ? r.missed.map(String) : [],
    extra: Array.isArray(r.extra) ? r.extra.map(String) : [],
    correct: !!r.correct,
  }];
}

/** 所有段落都已有採證結果嗎？（sections 為空時視為已完成） */
export function allChecked(results: CheckResult[], sections: PaperSection[]): boolean {
  if (!sections.length) return true;
  const done = new Set(results.map((r) => r.sectionId));
  return sections.every((s) => done.has(s.id));
}

/** 目前完成了幾段（只計sections 內、且不重複）。 */
export function checkedCount(results: CheckResult[], sections: PaperSection[]): number {
  const ids = new Set(sections.map((s) => s.id));
  return results.filter((r) => ids.has(r.sectionId)).length;
}

/** 答錯的段數。 */
export function countWrong(results: CheckResult[], sections: PaperSection[]): number {
  const ids = new Set(sections.map((s) => s.id));
  return results.filter((r) => ids.has(r.sectionId) && !r.correct).length;
}

// ---------- 答錯摘要（WrongInterview 的上下文；wrong-summarizer 概念） ----------

/** 單一段落的答錯摘要（複選制）。 */
export interface WrongItem {
  sectionId: string;
  index: number;
  title: string;
  hallucinationType: string;
  missedTexts: string[];   // 玩家漏選的錯誤敘述
  extraTexts: string[];    // 玩家誤選的非錯誤敘述
  correctTexts: string[];  // 該段的錯誤敘述（正確答案）
  explain: string;
}

/** 從段落與採證結果組出所有答錯段的摘要。 */
export function buildWrongItems(sections: PaperSection[], results: CheckResult[]): WrongItem[] {
  const byId = new Map(results.map((r) => [r.sectionId, r]));
  const items: WrongItem[] = [];
  for (const s of sections) {
    const r = byId.get(s.id);
    if (!r || r.correct) continue;
    const textOf = (id: string) => s.evidence.options.find((o) => o.id === id)?.text || '';
    items.push({
      sectionId: s.id,
      index: s.index,
      title: s.title,
      hallucinationType: s.hallucinationType,
      missedTexts: r.missed.map(textOf).filter(Boolean),
      extraTexts: r.extra.map(textOf).filter(Boolean),
      correctTexts: s.evidence.options.filter((o) => o.correct).map((o) => o.text),
      explain: s.evidence.explain,
    });
  }
  return items;
}

/**
 * 把答錯摘要組成長句，供 /api/interview-round 當提問上下文。
 * 例：「我在核對論文《X》時判讀錯了 2 段：第 1 段「方法」我選了『樣本數充足』，
 * 正確答案是『樣本僅 12 人』。……」
 */
export function buildWrongContext(paperTitle: string, wrongItems: WrongItem[]): string {
  const title = String(paperTitle || '').trim() || '未命名論文';
  if (!wrongItems.length) return `我在核對論文《${title}》時全部判讀正確，沒有要追問的錯誤。`;
  const parts = wrongItems.map(
    (w) =>
      `第 ${w.index + 1} 段「${w.title}」我漏選了${w.missedTexts.join('、') || '沒有'}、誤選了${w.extraTexts.join('、') || '沒有'}；該段的錯誤是「${w.correctTexts.join('、')}」（${w.explain}）`,
  );
  return `我在核對論文《${title}》時判讀錯了 ${wrongItems.length} 段：${parts.join('；')}。請就這些錯誤逐一提問。`;
}

/** 圓桌追問的每一輪：一個答錯段對應一輪（角色輪流問玩家；複選制）。 */
export interface InterviewTurn {
  sectionId: string;
  index: number;
  title: string;
  /** 角色的追問文案（含玩家漏選／誤選提示）。 */
  question: string;
  /** 玩家可選的選項（沿用該段證物袋選項，複選）。 */
  options: EvidenceOption[];
  correctIds: string[];
  missedTexts: string[];
  extraTexts: string[];
  hallucinationType: string;
  explain: string;
}

/** 由答錯摘要組出追問輪次。 */
export function buildInterviewTurns(sections: PaperSection[], results: CheckResult[]): InterviewTurn[] {
  return buildWrongItems(sections, results).map((w) => {
    const s = sections.find((x) => x.id === w.sectionId)!;
    return {
      sectionId: w.sectionId,
      index: w.index,
      title: w.title,
      question: `第 ${w.index + 1} 段「${w.title}」：你漏選了${w.missedTexts.join('、') || '沒有'}、誤選了${w.extraTexts.join('、') || '沒有'}。請再看著原文與 AI 報告，勾出報告裡所有與原文不符的敘述。`,
      options: s.evidence.options,
      correctIds: s.evidence.options.filter((o) => o.correct).map((o) => o.id),
      missedTexts: w.missedTexts,
      extraTexts: w.extraTexts,
      hallucinationType: w.hallucinationType,
      explain: w.explain,
    };
  });
}

/** 追問輪的回答判定（複選）：勾選集合與正確集合完全相同才過關。 */
export function evaluateRetry(chosenIds: string[], correctIds: string[]): boolean {
  const a = [...chosenIds].map(String).sort();
  const b = [...correctIds].map(String).sort();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// ---------- 端點呼叫（fetchFn 可注入，測試用 stub） ----------

/** 呼叫一個 POST 端點並回傳 JSON；HTTP 失敗時 throw。 */
async function postJson(url: string, body: unknown, fetchFn?: (url: string, opts: any) => Promise<any>): Promise<any> {
  const doFetch = fetchFn || fetch;
  const res = await doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res || !res.ok) throw new Error('論文處理請求失敗，請稍後再試');
  return res.json();
}

/**
 * 依序呼叫三個端點完成上傳管線：
 * /api/paper-sections → /api/paper-hallucinate → /api/paper-evidence。
 * 後兩步回傳的 sections 依 index 併回基準 sections（保留原始欄位）。
 */
export async function requestPaperUpload(
  text: string,
  fetchFn?: (url: string, opts: any) => Promise<any>,
): Promise<PaperFlowData> {
  const raw = String(text || '');
  const base = await postJson('/api/paper-sections', { text: raw }, fetchFn);
  if (!base || !Array.isArray(base.sections)) throw new Error('論文分段回應格式錯誤');
  const hallucinated = await postJson('/api/paper-hallucinate', { sections: base.sections }, fetchFn);
  const evidenced = await postJson('/api/paper-evidence', { sections: (hallucinated && hallucinated.sections) || [] }, fetchFn);
  // 先併 hallucinate 的 aiText／hallucinationType，再併 evidence 的證據欄位
  // （evidence 回應沒有 aiText，若只併它會把右欄洗成空字串——這是舊版的 bug）
  const withAi = mergeSections(base.sections, (hallucinated && hallucinated.sections) || []);
  const finalSections = mergeSections(withAi, (evidenced && evidenced.sections) || []);
  return {
    title: String(base.title || '未命名論文'),
    lang: String(base.lang || 'zh-TW'),
    sections: finalSections,
  };
}

/** 以 index 為鍵把增量欄位（aiText／hallucinationType／evidence）併回基準段落。 */
export function mergeSections(base: PaperSection[], extra: PaperSection[]): PaperSection[] {
  const byIndex = new Map(extra.map((s) => [Number(s.index), s]));
  return base.map((s, i) => {
    const e = byIndex.get(Number(s.index ?? i));
    return e ? { ...s, ...e, index: Number(s.index ?? i) } : s;
  });
}

/**
 * 圓桌追問一輪：送到 /api/interview-wrong（提示詞 tools/interviewer.md）。
 * body {paperTitle, wrongItems, speaker, history}；回傳 {question, retryOptions, correctOptionId, done} 或 throw。
 */
export async function requestWrongRound(
  payload: { paperTitle: string; wrongItem: any; speaker: string; history?: any[] },
  fetchFn?: (url: string, opts: any) => Promise<any>,
): Promise<any> {
  const body = {
    paperTitle: String(payload.paperTitle || ''),
    wrongItems: [payload.wrongItem],
    speaker: String(payload.speaker || 'instructor'),
    history: Array.isArray(payload.history) ? payload.history : [],
  };
  return postJson('/api/interview-wrong', body, fetchFn);
}

// ---------- 檔案讀取／PDF 簡單抽取 ----------

/**
 * 從 PDF 的二進位文字表示中做最簡單的文字抽取：
 * 抓 Tj／TJ 運算子前面的字串。抽不到（少于 20 字）時回傳空字串，
 * 由 UI 提示玩家改傳 .txt／.md。
 */
export function extractPdfText(raw: string): string {
  const src = String(raw || '');
  const found: string[] = [];
  const re = /\(((?:[^()\\]|\\.)*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const t = m[1].replace(/\\([()\\])/g, '$1');
    if (t.trim()) found.push(t);
  }
  const reTJ = /\[((?:[^\][]|\\.)*)\]\s*TJ/g;
  while ((m = reTJ.exec(src)) !== null) {
    const inner = m[1].replace(/\((?:[^()\\]|\\.)*\)/g, (s) => s.slice(1, -1)).replace(/\\([()\\])/g, '$1');
    if (inner.trim()) found.push(inner);
  }
  const text = found.join(' ').trim();
  return text.length >= 20 ? text : '';
}

// ---------- PDF 深層文字抽取（解壓縮串流＋字面／十六進位字串） ----------

/** 解開 PDF 字面字串的跳脫序列（\n \r \t \b \f \( \) \\ 與八進位 \ddd）。 */
function unescapePdfString(s: string): string {
  return s
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\([\s\S])/g, (_, c: string) => {
      switch (c) {
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        case 'b': return '\b';
        case 'f': return '\f';
        default: return c;
      }
    });
}

/** 解碼 PDF 十六進位字串（<48656C6C6F> → 位元組字串）。 */
function decodeHexPdfString(hex: string): string {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  let out = '';
  for (let i = 0; i + 1 < clean.length; i += 2) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

/** 從 PDF content stream（latin1 字串）抽出 Tj／TJ／十六進位字串的文字。 */
function extractTextFromPdfContent(s: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  const reTj = /\(((?:[^()\\]|\\[\s\S])*)\)\s*Tj/g;
  while ((m = reTj.exec(s)) !== null) out.push(unescapePdfString(m[1]));
  const reHexTj = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = reHexTj.exec(s)) !== null) out.push(decodeHexPdfString(m[1]));
  const reTJ = /\[((?:[^\[\]\\]|\\[\s\S])*)\]\s*TJ/g;
  while ((m = reTJ.exec(s)) !== null) {
    let part = '';
    const reElem = /\(((?:[^()\\]|\\[\s\S])*)\)|<([0-9A-Fa-f\s]+)>/g;
    let e: RegExpExecArray | null;
    while ((e = reElem.exec(m[1])) !== null) {
      part += e[1] !== undefined ? unescapePdfString(e[1]) : decodeHexPdfString(e[2]);
    }
    if (part.trim()) out.push(part);
  }
  return out;
}

/** 嘗試把位元組當 zlib（FlateDecode）解壓；失敗回 null。 */
async function tryInflate(slice: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined' || slice.length < 2) return null;
  try {
    const ds = new DecompressionStream('deflate');
    const ab = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
    const stream = new Blob([ab]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

// ---------- pdf.js（CDN）：完整 PDF 文字抽取 ----------

let pdfjsLoading: Promise<any> | null = null;

/** 從 CDN 動態載入 pdf.js（僅瀏覽器環境）；載入失敗或逾時回 null。 */
function loadPdfJs(timeoutMs = 8000): Promise<any> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  const w = window as any;
  if (w.pdfjsLib) return Promise.resolve(w.pdfjsLib);
  if (pdfjsLoading) return pdfjsLoading;
  pdfjsLoading = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    const timer = setTimeout(() => resolve(null), timeoutMs);
    script.onload = () => {
      clearTimeout(timer);
      try {
        w.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        resolve(w.pdfjsLib);
      } catch {
        resolve(null);
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return pdfjsLoading;
}

/**
 * 呼叫 server 的 macOS Vision OCR（/api/pdf-ocr）：文字層損壞的 PDF 的最後防線。
 * 位元組轉 base64 送 server；回傳 OCR 文字（失敗回空字串）。
 */
export async function requestPdfOcr(bytes: Uint8Array, maxPages = 25): Promise<string> {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  const r = await postJson('/api/pdf-ocr', { data: btoa(bin), maxPages });
  return String((r && r.text) || '');
}

/**
 * 用 pdf.js 抽 PDF 文字：處理 CID 字型、ToUnicode 對應、UTF-16、壓縮串流等各種情況
 * （中文論文 PDF 也能讀）。需要網路載入函式庫；失敗回空字串，由呼叫端改用內建抽取。
 */
export async function extractPdfWithPdfJs(bytes: Uint8Array): Promise<string> {
  const pdfjs = await loadPdfJs();
  if (!pdfjs) return '';
  try {
    // pdf.js 可能接管 ArrayBuffer，給它一份副本
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    let text = '';
    const maxPages = Math.min(doc.numPages, 80);
    for (let i = 1; i <= maxPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const pageText = (tc.items as any[])
        .map((it) => (it && typeof it.str === 'string' ? it.str : ''))
        .join('');
      text += pageText + '\n';
    }
    return text.replace(/\u0000/g, '').trim();
  } catch {
    return '';
  }
}

/**
 * PDF 深層文字抽取：掃描所有 stream…endstream 區塊，能解壓（FlateDecode）的就解壓，
 * 再從內容抽 Tj／TJ／十六進位字串。只保留可讀fragment（過 isReadableText）。
 * 回傳空字串代表抽不到（掃描檔／純圖片 PDF）。離線備援用。
 */
export async function extractPdfTextDeep(bytes: Uint8Array): Promise<string> {
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const collected: string[] = [];
  const re = /stream\r\n|stream\r|stream\n/g;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(latin1)) !== null && count < 300) {
    // 跳過 'endstream' 裡的 'stream'
    if (m.index >= 3 && latin1.slice(m.index - 3, m.index) === 'end') continue;
    count++;
    const dataStart = m.index + m[0].length;
    const endIdx = latin1.indexOf('endstream', dataStart);
    if (endIdx < 0) continue;
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (latin1[dataEnd - 1] === '\r' || latin1[dataEnd - 1] === '\n')) dataEnd--;
    const slice = bytes.slice(dataStart, dataEnd);
    const inflated = await tryInflate(slice);
    const content = inflated ? new TextDecoder('latin1').decode(inflated) : latin1.slice(dataStart, dataEnd);
    collected.push(...extractTextFromPdfContent(content));
  }
  const readable = collected
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 2 && isReadableText(t));
  return readable.join(' ');
}

/**
 * 判斷文字是否為「可讀內容」而非二進位垃圾（掃描檔殘留、壓縮串、損壞編碼）。
 * 計算有意義字元（中文、英文、數字、常見標點、空白）佔全文的比例；
 * 替換字元 U+FFFD 一律不算可讀。比例低於 60% 視為垃圾。
 */
export function isReadableText(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  // 只計「強字元」：英文字母、數字、中日韓文字、日文假名。
  // 標點與空白不計入分子（垃圾字串常充滿 ? . ! - 之類符號），
  // 強字元佔全文比例低于 50% 即視為不可讀（掃描檔殘留、壓縮串、損壞編碼）。
  let strong = 0;
  for (const ch of t) {
    if (/[A-Za-z0-9\u3040-\u30ff\u4e00-\u9fff]/.test(ch)) strong++;
  }
  return strong / t.length >= 0.5;
}