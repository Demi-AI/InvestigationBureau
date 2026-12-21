// 林教官 LLM 追問模組：玩家提交核對後，教官依玩家選的證據、標記的類型與理由提出個人化追問。
// 計分與標準答案完全由 board.ts／case-data.js 固定，本模組只負責追問，不影響任何評分。

import './llm.css';

const SYSTEM_PROMPT = `你是《幻覺調查局》遊戲中的「林教官」，一位嚴格但耐心的調查教官，正在指導學生核對 AI 報告。
規則：
1. 根據學生提交的核對結果（選的證據、標記的問題類型、寫的理由），提出一個簡短追問，引導他重新審視推理。
2. 追問必須在 60 字以內，繁體中文，口吻像真實教官：直接、專業、不客套。
3. 絶対不要說出正確答案（正確的類型、證據、結論都不能提）。
4. 只能依據學生提供的材料追問；不要引入新的案件事實或數字。
5. 若學生理由寫得好（有引用具體內容），可以追問更深層的推理邊界；若理由薄弱，追問他「你比對到原文哪一句？」。
6. 只輸出追問本身，不要引號、不要前綴、不要解釋。`;

let lastController = null;

function findContext(claimId: string): { claimText: string; caseTitle: string } | null {
  try {
    const data = window.__IB_CASE_DATA__;
    if (!data || !Array.isArray(data.CASES)) return null;
    let level = 0;
    try { level = Number(JSON.parse(localStorage.getItem('hbi-v3') || '{}').level || 0); } catch {}
    const c = data.CASES[level] || data.CASES[0];
    const claim = (c.reportClaims || []).find((x) => x.id === claimId);
    if (!claim) return null;
    return { claimText: claim.text, caseTitle: c.title };
  } catch { return null; }
}

function ensureUI(): HTMLElement {
  let wrap = document.getElementById('ibllm-wrap');
  if (wrap) return wrap;
  wrap = document.createElement('div');
  wrap.id = 'ibllm-wrap';
  wrap.innerHTML = `
    <div id="ibllm-card" class="ibllm-card" hidden>
      <div class="ibllm-head"><span class="ibllm-badge">林</span><strong>林教官的追問</strong><button id="ibllm-close" class="ibllm-close" aria-label="關閉">×</button></div>
      <p id="ibllm-text" class="ibllm-text"></p>
      <small class="ibllm-note">由 LLM 依你的核對內容即時生成；計分標準答案不受影響。</small>
    </div>`;
  document.body.appendChild(wrap);
  (wrap.querySelector('#ibllm-close') as HTMLElement).addEventListener('click', () => { (wrap.querySelector('#ibllm-card') as HTMLElement).hidden = true; });
  return wrap;
}

// 自動隱藏計時器（原為 show._t 掛在函式上的屬性，這裡改為模組層變數，行為相同）
let showTimer: ReturnType<typeof setTimeout> | undefined;

function show(text: string) {
  const wrap = ensureUI();
  const card = wrap.querySelector('#ibllm-card') as HTMLElement;
  (card.querySelector('#ibllm-text') as HTMLElement).textContent = text;
  card.hidden = false;
  card.classList.remove('ibllm-pop');
  void card.offsetWidth;
  card.classList.add('ibllm-pop');
  clearTimeout(showTimer);
  showTimer = setTimeout(() => { card.hidden = true; }, 30000);
}

async function askInstructor(detail: any) {
  const { claimId, answer } = detail || {};
  if (!claimId || !answer) return;
  const ctx = findContext(claimId);
  const evidenceName = answer.evidence === 'archive' ? '校內試辦紀錄（一手資料）' : answer.evidence === 'catalog' ? '正式出版資料清單（索引資料）' : answer.evidence === 'report' ? 'AI 生成的採購報告' : '（未選）';
  const userMsg = `案件主張：「${ctx?.claimText || claimId}」\n學生選的證據：${evidenceName}\\n學生標記的問題類型：${answer.type || '（未選）'}\n學生寫的理由：${answer.reason}\n請提出一個追問。`;
  if (lastController) lastController.abort();
  lastController = new AbortController();
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: lastController.signal,
      body: JSON.stringify({ messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userMsg }], temperature: 0.7 }),
    });
    const data = await r.json();
    const text = (data?.choices?.[0]?.message?.content || '').trim();
    if (text) show(text.slice(0, 200));
  } catch (e) {
    if ((e as any).name !== 'AbortError') console.warn('LLM 追問失敗：', e);
  }
}

window.addEventListener('ib:claim-answered', (e: Event) => { askInstructor((e as CustomEvent).detail); });

// 背景載入案件資料供追問組內容使用（失敗不影響遊戲）
// 路徑走變數，避免 TS 靜態解析根路徑（行為不變）
const CASE_DATA_PATH = '/case-data.js';
import(CASE_DATA_PATH).then((m) => { window.__IB_CASE_DATA__ = m; }).catch(() => {});

export { SYSTEM_PROMPT, askInstructor };