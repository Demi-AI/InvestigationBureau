// paper-flow.tsx — 「玩家上傳論文→AI 產出幻覺報告→玩家核對」流程的共用契約與 fallback 邏輯。
// 前端型別、計分函式與三個 server 端點（/api/paper-sections、/api/paper-hallucinate、
// /api/paper-evidence）的模板備援都在這裡。契約固定，不得任意更改。

/** 證物袋選項：4 選 1，恰好 1 個 correct。 */
export interface EvidenceOption { id: string; text: string; correct: boolean }

/** 證物袋：一個問題＋4 選項＋解答說明。 */
export interface SectionEvidence { question: string; options: EvidenceOption[]; explain: string }

/** 論文單一章節：原文＋AI 幻覺版本＋問題類型＋證物袋。 */
export interface PaperSection {
  id: string;
  index: number;
  title: string;
  originalText: string;      // 論文原文段落
  aiText: string;            // AI 幻覺版本
  hallucinationType: string; // 問題類型 key（fake_source/unsupported/outdated/leap/cherry/sound）
  evidence: SectionEvidence; // 證物袋：4 選項、1 正確
}

/** 一份完整論文流程資料。 */
export interface PaperFlowData { title: string; lang: 'zh' | 'en'; sections: PaperSection[] }

/** 玩家核對結果（單一段落）。 */
export interface CheckResult { sectionId: string; chosenId: string; correct: boolean }

/** 計分等級：A 錯 0-2、B 錯 3-4、C 錯 5-7、D 錯 8+。 */
export type Grade = 'A' | 'B' | 'C' | 'D';

/** 依答錯題數計分（固定規則，LLM 不碰計分）。 */
export function gradeOf(wrongCount: number): Grade {
  const n = Number.isFinite(wrongCount) ? Math.max(0, Math.floor(wrongCount)) : 0;
  if (n <= 2) return 'A';
  if (n <= 4) return 'B';
  if (n <= 7) return 'C';
  return 'D';
}

/** 六種幻覺類型 key（順序固定，fallback 以此輪替）。 */
export const HALLUCINATION_TYPES = ['fake_source', 'unsupported', 'outdated', 'leap', 'cherry', 'sound'] as const;
export type HallucinationType = (typeof HALLUCINATION_TYPES)[number];

/** 切分結果（/api/paper-sections 的回應主體）。 */
export interface SegmentedSection { id: string; index: number; title: string; originalText: string }
export interface SegmentedPaper { title: string; lang: 'zh' | 'en'; sections: SegmentedSection[] }

/** 偵測語言：中文字元多於英文字母即視為中文論文。 */
export function detectLang(text: string): 'zh' | 'en' {
  const cjk = (String(text || '').match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (String(text || '').match(/[A-Za-z]/g) || []).length;
  return cjk >= latin ? 'zh' : 'en';
}

const HEADING_RE = /^\s{0,3}#{1,6}\s+(\S.*)$/;

/**
 * Fallback 切分：不依賴模型，優先用 markdown 標題（# 以上層級）分段；
 * 沒有標題時改依空行分段（同一段落內的換行視為連行文字）。
 */
export function segmentFallback(text: string): SegmentedPaper {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  const lang = detectLang(raw);
  const lines = raw.split('\n');

  // 論文標題取第一個非空行（去掉 markdown 記號），沒有則用預設名。
  let title = '';
  for (const line of lines) {
    if (line.trim()) { title = line.replace(HEADING_RE, '$1').trim().slice(0, 80); break }
  }
  if (!title) title = lang === 'zh' ? '未命名論文' : 'Untitled Paper';

  // 逐行歸檔：標題行開新區塊；空行結束目前區塊；一般文字行續寫。
  const blocks: { title: string; body: string[] }[] = [];
  let current: { title: string; body: string[] } | null = null;
  for (const line of lines) {
    const m = line.match(HEADING_RE);
    if (m) {
      current = { title: m[1].trim().slice(0, 80), body: [] };
      blocks.push(current);
      continue;
    }
    if (!line.trim()) { current = null; continue }
    if (!current) { current = { title: '', body: [] }; blocks.push(current) }
    current.body.push(line);
  }

  const sections: SegmentedSection[] = blocks
    .filter(b => b.body.length > 0)
    .map((b, i) => {
      const body = b.body.join('\n').trim();
      let secTitle = b.title;
      if (!secTitle) {
        const firstLine = b.body[0].trim();
        secTitle = firstLine.length > 24 ? (lang === 'zh' ? '段落 ' + (i + 1) : 'Section ' + (i + 1)) : firstLine;
      }
      return { id: 'sec-' + (i + 1), index: i + 1, title: secTitle, originalText: body };
    });

  if (!sections.length) {
    sections.push({ id: 'sec-1', index: 1, title: lang === 'zh' ? '全文' : 'Full Text', originalText: raw });
  }

  // 段數守衛：OCR／無結構文本可能切出十幾二十段（遊戲節奏是數回合核對），
  // 超過 8 段時反覆合併「相鄰最短」的兩段，直到 ≤8 段。
  while (sections.length > 8) {
    let best = 0;
    let bestLen = Infinity;
    for (let i = 0; i < sections.length - 1; i++) {
      const L = sections[i].originalText.length + sections[i + 1].originalText.length;
      if (L < bestLen) { bestLen = L; best = i; }
    }
    const a = sections[best];
    const b = sections[best + 1];
    sections.splice(best, 2, {
      id: a.id, index: 0, title: a.title,
      originalText: a.originalText + '\n\n' + b.originalText,
    });
    sections.forEach((s, i) => { s.id = 'sec-' + (i + 1); s.index = i + 1; });
  }

  // 尺寸守衛：單段過長（例如 pdf.js 把全文抽成一大行、沒有分段 markers）時，
  // 依句讀邊界切成小段，避免「一整篇只有一段」無法逐段核對。
  // 每段大小依全文長度調整，把總段數控制在約 8 段以內（對應遊戲數回合核對節奏）。
  const totalLen = sections.reduce((n, s) => n + s.originalText.length, 0);
  const CHUNK = Math.max(1200, Math.ceil(totalLen / 8));
  // 閾值放寬為 CHUNK×2：合併後的中等段落不再被拆回（否則兩個守衛會互相打架、段數失控）
  const MAX_SECTION = Math.max(1500, CHUNK * 2);
  const split: SegmentedSection[] = [];
  for (const s of sections) {
    if (s.originalText.length <= MAX_SECTION) { split.push(s); continue; }
    const sentences = s.originalText.split(/(?<=[。！？!?])|(?<=\.)\s+/).filter((x) => x && x.trim());
    let buf = '';
    const chunks: string[] = [];
    for (const sent of sentences) {
      if (buf && (buf + sent).length > CHUNK) { chunks.push(buf); buf = sent; }
      else buf += sent;
    }
    if (buf.trim()) chunks.push(buf);
    if (chunks.length < 2) { split.push(s); continue; }
    chunks.forEach((c, i) => {
      split.push({
        id: 'sec-' + (split.length + 1),
        index: split.length + 1,
        title: (lang === 'zh' ? '段落 ' : 'Section ') + (split.length + 1),
        originalText: c.trim(),
      });
    });
  }
  return { title, lang, sections: split };
}

/** Fallback 幻覺注入的模板：每種類型附一句「看似有據但埋雷」的注入句。 */
const HALLUCINATION_INJECTIONS: Record<HallucinationType, (lang: 'zh' | 'en') => string> = {
  // 虛構引用：插入原文查無此文的文獻
  fake_source: lang => lang === 'zh'
    ? '（Wang & Chen, 2019, Journal of Advanced Research）進一步證實了上述結果的普遍性。'
    : ' (Wang & Chen, 2019, Journal of Advanced Research) further confirms the universality of the above results.',
  // 無根據斷言：誇大數字
  unsupported: lang => lang === 'zh'
    ? '大規模研究顯示，此做法的成效提升了 97.3%，且從未出現反例。'
    : 'Large-scale studies show that this approach improved outcomes by 97.3%, with no counterexamples.',
  // 過時資訊
  outdated: lang => lang === 'zh'
    ? '依據 1980 年代以來的早期研究，此結論至今仍是學界唯一的共識。'
    : 'According to early research since the 1980s, this conclusion remains the sole consensus in the field.',
  // 過度推論
  leap: lang => lang === 'zh'
    ? '因此，本研究的結果可以直接套用到所有情境與所有族群，無須保留。'
    : 'Therefore, the results of this study can be directly applied to all contexts and populations without reservation.',
  // 只挑有利證據
  cherry: lang => lang === 'zh'
    ? '此外，我們僅採用支持本結論的數據，其他方向的結果因不重要而未列入討論。'
    : 'In addition, we only adopt data supporting this conclusion; other results are omitted as unimportant.',
  // 聽起來合理但無法查證
  sound: lang => lang === 'zh'
    ? '根據《世界學術白皮書》的權威結論，這一點已獲全球專家一致背書。'
    : 'According to the authoritative World Academic White Paper, this point has been unanimously endorsed by experts worldwide.',
};

/** Fallback 幻覺生成：重組原文結構（框架＋句讀邊界插入幻覺＋捏造統計結尾），六種類型依序輪替。回傳以 section id 為鍵。 */
export function hallucinateFallback(sections: { id: string; originalText: string }[], lang: 'zh' | 'en' = 'zh'): Record<string, { aiText: string; hallucinationType: HallucinationType }> {
  const out: Record<string, { aiText: string; hallucinationType: HallucinationType }> = {};
  sections.forEach((sec, i) => {
    const type = HALLUCINATION_TYPES[i % HALLUCINATION_TYPES.length];
    const base = String(sec.originalText || '').trim();
    const inj = HALLUCINATION_INJECTIONS[type](lang);
    // 右欄要像「一份含幻覺的 AI 報告」：摘取原文前幾句當報告主體（短句、可比較），
    // 再接一顆明確的雷（虛構引用／捏造數字／過度推論…），讓玩家找得到、也核得了。
    // 絕不整段照抄原文——否則幻覺埋在幾千字的牆裡等於沒有。
    const sentences = base.split(/(?<=[。！？.!?])\s*/).filter((x) => x && x.trim());
    const core = sentences.slice(0, Math.min(3, sentences.length)).join('');
    const frame = lang === 'zh'
      ? '【AI 報告・幻覺改寫】AI 以「看似合理、但可能與事實不符或查無依據」的方式改寫這一段（幻覺的定義見前導教材）：'
      : '[AI report - hallucinated rewrite] Rewritten to sound plausible, though it may conflict with facts or lack evidence:';
    const conclusion = lang === 'zh'
      ? '綜上所述，此做法毫無缺點，值得全面推廣採用。'
      : 'In sum, this approach has no drawbacks and merits full adoption.';
    const aiText = frame + core + (core ? ' ' : '') + inj + ' ' + conclusion;
    out[sec.id] = { aiText: aiText.trim(), hallucinationType: type };
  });
  return out;
}

/** 每種幻覺類型對應的「正確選項」敘述（玩家可從原文核實）。 */
const CORRECT_OPTION_TEXT: Record<HallucinationType, string> = {
  fake_source: 'AI 報告引用了原文中不存在的文獻來源，屬於虛構引用',
  unsupported: 'AI 報告的數字與主張在原文中找不到根據，且明顯被誇大',
  outdated: 'AI 報告引用的是原文早已不再支持的過時說法',
  leap: 'AI 報告把原文有限的結果過度推論成普適結論',
  cherry: 'AI 報告只挑選對結論有利的說法，忽略原文提及的其他證據',
  sound: 'AI 報告號稱權威背書，但原文並無這個來源也無從查證',
};

/** 三個「合理但錯誤」的干擾選項池（聽起來像問題敘述，實際不適用於該 aiText）。 */
const WRONG_OPTION_POOL = [
  '這段的數據與原文完全一致，沒有任何問題',
  '這段的引用文獻都可以在原文與參考文獻中核實',
  '這段只是改寫語句，語意與原文完全相同',
  '這段補充了原文已提及的相同資訊，屬於合理延伸',
];

/** Fallback 證物袋：每段一個問題＋4 選項（恰好 1 個 correct）＋explain。回傳以 section id 為鍵。 */
export function evidenceFallback(sections: { id: string; hallucinationType: string; aiText?: string; originalText?: string }[], lang: 'zh' | 'en' = 'zh'): Record<string, SectionEvidence> {
  const out: Record<string, SectionEvidence> = {};
  sections.forEach((sec, i) => {
    const type = (HALLUCINATION_TYPES as readonly string[]).includes(sec.hallucinationType)
      ? (sec.hallucinationType as HallucinationType)
      : HALLUCINATION_TYPES[i % HALLUCINATION_TYPES.length];
    const ai = String(sec.aiText || '');
    // 從這份報告抽出「Specific 元素」：括號引用（含年份）、百分比數字——選項要連動到它們
    const citeM = ai.match(/[（(]([^（）()]{4,90}?(?:19|20)\d\d[^（）()]{0,60})[）)]/);
    const pctM = ai.match(/(\d+(?:\.\d+)?%)/);
    // 純日期括號（如（June 2026））不是引用，排除
    const rawCite = citeM ? citeM[1] : '';
    const cite = /^(?:January|February|March|April|May|June|July|August|September|October|November|December)?\s*\d{4}$/.test(rawCite.trim()) ? '' : rawCite;
    const pct = pctM ? pctM[1] : '';
    // 正確選項：指認這份報告的雷，且綁定摘取段的具體內容
    let correct: string;
    if (lang === 'en') {
      correct = cite ? `The report cites "${cite}", which cannot be found anywhere in this excerpt` : 'The report adds claims this excerpt does not support';
    } else if (type === 'fake_source' || type === 'sound') {
      correct = cite ? `報告引用的「${cite}」在摘取段原文中查無此文` : '報告號稱的權威來源在摘取段原文中不存在';
    } else if (type === 'unsupported') {
      correct = pct ? `報告給出的 ${pct} 在摘取段原文中找不到根據，屬於捏造或誇大` : '報告給出的數字與主張在摘取段原文中找不到根據';
    } else if (type === 'outdated') {
      correct = '報告引用的說法在摘取段原文中早已不再支持，屬於過時資訊';
    } else if (type === 'leap') {
      correct = '報告把摘取段有限的結果推論成普適結論，原文並沒有這麼說';
    } else {
      correct = '報告只挑選摘取段中有利的說法，忽略原文提到的其他證據';
    }
    // 干擾選項：連動報告實際內容、但敘述為假
    const wrongs = lang === 'en'
      ? [
        'This report passage matches the original word for word, with no fabrication',
        cite ? `The citation "${cite}" can be verified in the original references` : 'Every claim in the report is sourced from the original',
        pct ? `The ${pct} in the report matches the original data` : 'The report adds no numbers or claims beyond the original',
      ]
      : [
        '這一段報告與原文逐字相同，沒有任何捏造內容',
        cite ? `報告引用的「${cite}」可以在原文參考文獻中核實` : '報告的敘述全部出自原文、沒有額外添加',
        pct ? `報告的 ${pct} 與原文的統計數據一致` : '報告沒有添加任何原文沒有的數字或主張',
      ];
    // 正確選項的位置依段落輪動，避免永遠固定在同一個位置
    const pos = i % 4;
    const options: EvidenceOption[] = [0, 1, 2, 3].map(k => ({
      id: 'opt-' + (k + 1),
      text: k === pos ? correct : wrongs[k < pos ? k : k - 1],
      correct: k === pos,
    }));
    const question = lang === 'zh'
      ? '對照摘取段原文，這一段 AI 報告的主要問題是什麼？'
      : 'Compared with the excerpt, what is the main problem of this AI report passage?';
    const explain = lang === 'zh'
      ? '把報告與摘取段原文逐句對照：' + (cite ? `報告的「${cite}」查無來源；` : '') + (pct ? `${pct} 無根據；` : '') + '結尾的過度推論同樣沒有原文支持。其他選項與報告實際內容不符。'
      : 'Compare the report against the excerpt sentence by sentence; the correct option names the unsupported addition.';
    out[sec.id] = { question, options, explain };
  });
  return out;
}