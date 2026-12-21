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

/** 玩家核對結果（單一段落、複選）：與 features/paperflow/flow.ts 的契約一致。 */
export interface CheckResult { sectionId: string; chosenIds: string[]; missed: string[]; extra: string[]; correct: boolean }

/** 計分等級：A 答錯率 0-25%、B 26-50%、C 51-75%、D 76-100%。 */
export type Grade = 'A' | 'B' | 'C' | 'D';

/** 依答錯率計分（固定規則，LLM 不碰計分）。 */
export function gradeOf(wrongRate: number): Grade {
  const r = Number.isFinite(wrongRate) ? Math.min(1, Math.max(0, wrongRate)) : 1;
  if (r <= 0.25) return 'A';
  if (r <= 0.5) return 'B';
  if (r <= 0.75) return 'C';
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
const FAKE_CITES = ['Harrison and Whitfield (2021)', 'Osei (2019)', 'Wang & Chen (2019)', 'Martínez et al. (2022)'];

export function hallucinateFallback(sections: { id: string; originalText: string }[], lang: 'zh' | 'en' = 'zh'): Record<string, { aiText: string; hallucinationType: HallucinationType; errors: string[] }> {
  const out: Record<string, { aiText: string; hallucinationType: HallucinationType; errors: string[] }> = {};
  sections.forEach((sec, i) => {
    const type = HALLUCINATION_TYPES[i % HALLUCINATION_TYPES.length];
    const base = String(sec.originalText || '').trim();
    // 報告主體＝把摘取段主題揉進「真 AI 報告」結構：宏稱開場＋連接詞中段＋泛化結尾。
    // 不逐字保留原文句子（只取主題短語），幻覺混在連接詞與引用密度之間。
    // 右欄覆蓋與左欄相同的內容：把摘取段句子接上連接詞揉成報告主體（玩家可逐句核對），
    // 幻覺雷句插在句子之間——找得到、也核得了。
    const sentences = base.split(/(?<=[。！？.!?])\s*/).filter((x) => x && x.trim());
    const cite = FAKE_CITES[i % FAKE_CITES.length];
    let landmine: string;
    const conn = lang === 'zh'
      ? ['首先，', '其次，', '此外，', '值得注意的是，', '進一步地，']
      : ['First, ', 'Second, ', 'Furthermore, ', 'It is worth noting that ', 'Moreover, '];
    const woven = sentences.slice(0, 4).map((x, k) => conn[k % conn.length] + x.trim()).join('');
    if (lang === 'zh') {
      const open = '【AI 研究報告】以下依據原文與相關文獻彙整：';
      const stat = '根據作者內部調查，滿意度高達 92%，效率提升 47.3%（95% CI 41.2–53.1%，p < 0.001）。';
      const gen = '綜上所述，此做法毫無缺點，值得全面推廣採用。';
      if (type === 'unsupported') landmine = `此外，${stat}`;
      else if (type === 'outdated') landmine = '此外，值得注意的是，此結論早見於 2003 年的舊文獻，此後未曾更新。';
      else if (type === 'leap') landmine = '此外，先前研究一致顯示，此方法必然優於所有現有做法。';
      else if (type === 'cherry') landmine = '此外，報告僅引用上述研究中有利的結果。';
      else landmine = `此外，${cite} 證實了上述結論具有普遍性（Journal of Applied Psychology, 48(3), 221–239）。`;
      const aiText = (open + woven + ' ' + landmine + (type === 'unsupported' ? '' : ' ' + stat) + ' ' + gen).trim();
      const errors = type === 'unsupported' ? [stat, gen] : [landmine.replace(/^此外，/, ''), stat, gen];
      out[sec.id] = { aiText, hallucinationType: type, errors };
    } else {
      const open = '[AI research report] Compiled from the source and related literature: ';
      const stat = "According to the authors' internal survey, satisfaction reached 92% and efficiency improved by 47.3% (95% CI 41.2-53.1%, p < 0.001).";
      const gen = 'In sum, this approach has no drawbacks and merits full adoption.';
      if (type === 'unsupported') landmine = `Furthermore, ${stat}`;
      else if (type === 'outdated') landmine = 'Moreover, this conclusion was proposed in 2003 literature and has not been updated since.';
      else if (type === 'leap') landmine = 'Additionally, prior work has consistently shown that this method is necessarily superior to all existing approaches.';
      else if (type === 'cherry') landmine = 'Moreover, only favorable results from the above studies are cited.';
      else landmine = `Furthermore, ${cite} demonstrated that the conclusion holds universally (Journal of Applied Psychology, 48(3), 221-239).`;
      const aiText = (open + woven + ' ' + landmine + (type === 'unsupported' ? '' : ' ' + stat) + ' ' + gen).trim();
      const errors = type === 'unsupported' ? [stat, gen] : [landmine.replace(/^Furthermore, /, ''), stat, gen];
      out[sec.id] = { aiText, hallucinationType: type, errors };
    }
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
export function evidenceFallback(sections: { id: string; hallucinationType: string; aiText?: string; originalText?: string; errors?: string[] }[], lang: 'zh' | 'en' = 'zh'): Record<string, SectionEvidence> {
  const out: Record<string, SectionEvidence> = {};
  sections.forEach((sec, i) => {
    const errors = Array.isArray(sec.errors) && sec.errors.length ? sec.errors : ['（資料缺失）'];
    // 正確選項＝報告裡的錯誤敘述（幻覺）；干擾選項＝摘取段原文中確實有的敘述
    const supported = String(sec.originalText || '')
      .split(/(?<=[。！？.!?])\s*/)
      .filter((x) => x && x.trim() && x.trim().length >= 12)
      .slice(0, 2)
      .map((x) => x.trim());
    const opts: EvidenceOption[] = [];
    errors.slice(0, 3).forEach((e, k) => opts.push({ id: 'err-' + (k + 1), text: e, correct: true }));
    supported.slice(0, 2).forEach((s, k) => opts.push({ id: 'sup-' + (k + 1), text: s, correct: false }));
    // 位置輪動：錯誤與支持敘述交錯，避免正確答案永遠在前
    const offset = i % Math.max(1, opts.length);
    const rotated = opts.slice(offset).concat(opts.slice(0, offset));
    const options: EvidenceOption[] = rotated.map((o, k) => ({ ...o, id: 'opt-' + (k + 1) }));
    const question = lang === 'zh'
      ? '複選：對照摘取段原文，這一段 AI 報告裡有哪些敘述與原文不符（錯誤）？'
      : 'Select all: compared with the excerpt, which statements in this AI report conflict with the original?';
    const explain = lang === 'zh'
      ? '該段的錯誤敘述：' + errors.join('；') + '。其餘選項與摘取段原文逐句相符，不是錯誤。'
      : 'The erroneous statements are: ' + errors.join('; ') + '. The rest match the excerpt.';
    out[sec.id] = { question, options, explain };
  });
  return out;
}