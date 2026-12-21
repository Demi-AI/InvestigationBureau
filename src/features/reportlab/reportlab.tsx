// reportlab.ts — AI 報告模擬 Lab 面板
// 教學展示用：玩家輸入主題、按「生成報告」，看一份「看似有據但暗藏幻覺」的報告被 LLM 生出來。
// 反向體驗：幻覺是怎麼被埋進一份看起來很專業的報告裡的。
//
// API 契約（server.mjs 已上線）：
//   POST /api/report-generate  body {topic:string(≤200), level:0|1}
//   回傳 {topic, text, source:'model'|'fallback'}
//   上游模型慢，前端最多等 70 秒，期間顯示「生成中…」載入狀態。
//
// 免責：生成內容不進證據板、不影響計分；面板只負責展示與派發 'ib:board' 事件。
// 上次結果暫存於模組層變數（重開面板還在），不寫 localStorage。
//
// 對外：window.IBReportLab = { open(), close(), isOpen() }
// 開啟入口已場景化：監聽 window 事件 'ib:reportlab'（由 3D 場景的 CRT 終端機熱點派發）→ open()。
// 純邏輯（示範主題、輸入正規化、請求組裝、徽章對應、生成函式）皆 export，供 node 測試。


// ---------- 純邏輯（無 DOM，可測） ----------

// 主題長度上限（與伺服器契約一致）
export const TOPIC_MAX = 200;

// 上游模型最慢，前端等待上限 70 秒
export const REQUEST_TIMEOUT_MS = 70000;

// 固定免責聲明文字
export const DISCLAIMER =
  '本報告由 AI 生成，僅供教學展示——它看起來可能有據，但正是你要查證的對象。' +
  '生成內容不進證據板、不影響計分。';

// 示範主題按鈕（案件一、案件二各一組）
export const DEMO_TOPICS = [
  { id: 'case1', label: '案件一：學校要不要採用學伴 AI', topic: '學校要不要採用學伴 AI' },
  { id: 'case2', label: '案件二：校園餐廳新菜單要不要全面改版', topic: '校園餐廳新菜單要不要全面改版' },
];

// 正規化主題：去頭尾空白、截取上限；空字串回傳錯誤訊息
export function normalizeTopic(raw: any): { ok: boolean; topic: string; error: string } {
  const topic = String(raw ?? '').trim().slice(0, TOPIC_MAX);
  if (!topic) return { ok: false, topic: '', error: '請先輸入報告主題，或點一個示範主題。' };
  return { ok: true, topic, error: '' };
}

// 組請求 body：level 只收 0 或 1，其餘一律視為 0
export function buildRequestBody(topic: any, level: any = 0) {
  return {
    topic: String(topic ?? '').trim().slice(0, TOPIC_MAX),
    level: Number(level) === 1 ? 1 : 0,
  };
}

/** 生成結果的來源徽章資訊 */
interface BadgeInfo {
  key: 'model' | 'fallback';
  label: string;
  className: string;
}

// 來源徽章對應：model→「模型回覆」青綠；其餘（含 fallback）→「⚠ 備援」暖色
export function sourceBadge(source: any): BadgeInfo {
  return source === 'model'
    ? { key: 'model', label: '模型回覆', className: 'ibrl-badge ibrl-badge-model' }
    : { key: 'fallback', label: '⚠ 備援', className: 'ibrl-badge ibrl-badge-fallback' };
}

/** generateReport 的輸入參數（fetchImpl 可注入測試 stub） */
interface GenerateOptions {
  topic?: any;
  level?: any;
  fetchImpl?: any;
  timeoutMs?: number;
}

// 呼叫 /api/report-generate。fetchImpl 可注入（測試用 stub）；逾時以 AbortController 中斷。
export async function generateReport({ topic, level = 0, fetchImpl, timeoutMs = REQUEST_TIMEOUT_MS }: GenerateOptions = {}) {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) throw new Error('目前環境不支援 fetch，無法生成報告。');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch('/api/report-generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequestBody(topic, level)),
      signal: controller.signal,
    });
    if (!response.ok) {
      let message = '';
      try {
        const data = await response.json();
        message = data && data.error ? String(data.error) : '';
      } catch { /* 回應不是 JSON，忽略 */ }
      throw new Error(message || `伺服器回應失敗（HTTP ${response.status}）`);
    }
    const data = await response.json();
    return {
      topic: String((data && data.topic) || topic || ''),
      text: String((data && data.text) || ''),
      source: data && data.source === 'model' ? 'model' : 'fallback',
    };
  } finally {
    clearTimeout(timer);
  }
}

// 從 localStorage 'hbi-v3' 讀目前案件索引（無瀏覽器環境時回傳 0）。
export function currentLevel(): number {
  try {
    const saved = JSON.parse(localStorage.getItem('hbi-v3') || '{}');
    return Number(saved.level) === 1 ? 1 : 0;
  } catch {
    return 0;
  }
}

// ---------- UI（DOM，class 前綴 ibrl-） ----------

let lastResult: { topic: string; text: string; source: string } | null = null; // 上次生成結果，暫存模組層：重開面板還在，不存 localStorage
let busy = false;      // 是否正在生成中

// 樣式改由檔頭 import './reportlab.css' 靜態載入（原為 ensureStyles() 動態注入 <link>）

export function createReportLab() {
  let root = null;

  function buildDom() {
    if (root) return;

    root = document.createElement('div');
    root.className = 'ibrl-root';
    root.hidden = true;

    const shade = document.createElement('div');
    shade.className = 'ibrl-shade';
    shade.addEventListener('click', () => close());

    const win = document.createElement('section');
    win.className = 'ibrl-window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-label', 'AI 報告模擬 Lab');

    // 標題列
    const top = document.createElement('div');
    top.className = 'ibrl-top';
    const heading = document.createElement('div');
    const kicker = document.createElement('span');
    kicker.className = 'ibrl-kicker';
    kicker.textContent = '教學展示・幻覺怎麼被埋進報告';
    const h2 = document.createElement('h2');
    h2.textContent = 'AI 報告模擬 Lab';
    heading.append(kicker, h2);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ibrl-close';
    closeBtn.setAttribute('aria-label', '關閉面板');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => close());
    top.append(heading, closeBtn);

    // 內容區
    const body = document.createElement('div');
    body.className = 'ibrl-body';

    const lead = document.createElement('p');
    lead.className = 'ibrl-lead';
    lead.textContent = '輸入一個主題，看 LLM 生成一份「看似有據」的報告。注意：裡面可能藏著無法核實的引用與過度推論——那正是你要練習抓出的幻覺。';

    const topicLabel = document.createElement('label');
    topicLabel.className = 'ibrl-field';
    topicLabel.textContent = '報告主題';
    topicLabel.setAttribute('for', 'ibrl-topic');

    const input = document.createElement('input');
    input.id = 'ibrl-topic';
    input.className = 'ibrl-topic';
    input.type = 'text';
    input.maxLength = TOPIC_MAX;
    input.placeholder = '例如：學校要不要採用學伴 AI';

    const demos = document.createElement('div');
    demos.className = 'ibrl-demo-row';
    for (const demo of DEMO_TOPICS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ibrl-demo-btn';
      btn.textContent = demo.label;
      btn.addEventListener('click', () => {
        input.value = demo.topic;
        input.focus();
      });
      demos.appendChild(btn);
    }

    const generateBtn = document.createElement('button');
    generateBtn.type = 'button';
    generateBtn.className = 'ibrl-generate';
    generateBtn.textContent = '生成報告';

    const status = document.createElement('p');
    status.className = 'ibrl-status';
    status.hidden = true;

    const result = document.createElement('div');
    result.className = 'ibrl-result';
    result.hidden = true;

    const resultHead = document.createElement('div');
    resultHead.className = 'ibrl-result-head';
    const badge = document.createElement('span');
    const resultTopic = document.createElement('strong');
    resultTopic.className = 'ibrl-result-topic';
    resultHead.append(badge, resultTopic);

    const reportText = document.createElement('div');
    reportText.className = 'ibrl-report-text';

    const disclaimer = document.createElement('p');
    disclaimer.className = 'ibrl-disclaimer';
    disclaimer.textContent = DISCLAIMER;

    const toBoard = document.createElement('button');
    toBoard.type = 'button';
    toBoard.className = 'ibrl-to-board';
    toBoard.textContent = '📋 到證據板核對';
    toBoard.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('ib:board'));
      close();
    });

    result.append(resultHead, reportText, disclaimer, toBoard);
    body.append(lead, topicLabel, input, demos, generateBtn, status, result);
    win.append(top, body);
    root.append(shade, win);

    function renderResult() {
      if (!lastResult) {
        result.hidden = true;
        return;
      }
      const info = sourceBadge(lastResult.source);
      badge.className = info.className;
      badge.textContent = info.label;
      resultTopic.textContent = lastResult.topic ? `主題：${lastResult.topic}` : '';
      reportText.textContent = lastResult.text; // textContent 渲染，避免注入
      result.hidden = false;
    }

    generateBtn.addEventListener('click', async () => {
      if (busy) return;
      const check = normalizeTopic(input.value);
      if (!check.ok) {
        status.hidden = false;
        status.className = 'ibrl-status ibrl-status-error';
        status.textContent = check.error;
        return;
      }
      busy = true;
      generateBtn.disabled = true;
      status.hidden = false;
      status.className = 'ibrl-status ibrl-status-loading';
      status.textContent = '生成中…模型正在撰寫一份看似有據的報告（最長等待 70 秒）';
      try {
        lastResult = await generateReport({ topic: check.topic, level: currentLevel() });
        renderResult();
        status.hidden = true;
      } catch (err) {
        status.className = 'ibrl-status ibrl-status-error';
        status.textContent = err && err.name === 'AbortError'
          ? '生成逾時（超過 70 秒），請再試一次。'
          : `生成失敗：${err && err.message ? err.message : '未知錯誤'}`;
      } finally {
        busy = false;
        generateBtn.disabled = false;
      }
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') generateBtn.click();
    });

    document.body.append(root);
  }

  function open() {
    buildDom();
    root.hidden = false;
    const input = root.querySelector('.ibrl-topic') as HTMLInputElement | null;
    if (lastResult) {
      // 重開面板：直接呈現上次結果（暫存於模組層）
      (root.querySelector('.ibrl-status') as HTMLElement).hidden = true;
    }
    if (input) input.focus();
  }

  function close() {
    if (!root) return;
    root.hidden = true;
  }

  function isOpen() {
    return !!root && !root.hidden;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) close();
  });

  if (typeof document !== 'undefined' && document.body) buildDom();
  return { open, close, isOpen };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const lab = createReportLab();
  window.IBReportLab = lab;
  // 場景化入口：3D 場景的 CRT 終端機熱點（或第一人稱按 E）派發 'ib:reportlab' 即開啟面板。
  window.addEventListener('ib:reportlab', () => lab.open());
}