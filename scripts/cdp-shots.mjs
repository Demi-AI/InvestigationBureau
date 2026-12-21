// cdp-shots.mjs — 用 CDP 操縱 headless Chrome 實際玩一遍流程，逐步截圖存盤。
// 用法：node scripts/cdp-shots.mjs（需先以 --remote-debugging-port=9223 啟動 Chrome）
import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = 'assets/presentation2';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
const page = list.find((t) => t.type === 'page');
if (!page) { console.log('NO PAGE TARGET'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });

let id = 0;
const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r && r.result ? r.result.value : undefined;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  if (r && r.data) { writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64')); console.log('SHOT', name); }
  else console.log('SHOT FAIL', name);
};
const clickText = async (re) => ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => ${re}.test(x.textContent || '')); if (b) { b.click(); return b.textContent.trim().slice(0, 20); } return null; })()`);
const hotspotClick = async (hid) => ev(`(() => { const p = window.IBScene3D.hotspotScreenPos('${hid}'); const c = document.querySelector('canvas'); if (p && c) { c.dispatchEvent(new MouseEvent('click', { clientX: p.x, clientY: p.y, bubbles: true })); return true; } return false; })()`);

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:4277/' });
await sleep(4500);
await shot('01-prequel');

// 前導：點到底進遊戲
for (let i = 0; i < 14; i++) {
  const t = await clickText(/下一步|看完進入|進入調查局|完成/);
  if (!t) break;
  await sleep(500);
}
await sleep(3500);
await shot('02-hub-teach-finger');

// 教材檢視模式
const teach = await ev(`(() => { const b = document.querySelector('.ib3d-teach'); if (b) { b.click(); return true; } return false; })()`);
await sleep(1800);
await shot('03-teach-view');
await clickText(/離開|返回/);
await sleep(1000);

// 上傳窗
await hotspotClick('report');
await sleep(1300);
await shot('04-upload-dock');

// 上傳檔案
await ev(`(async () => { const resp = await fetch('/test-paper.pdf'); const buf = await resp.arrayBuffer(); const f = new File([buf], '第一組Paper.pdf', { type: 'application/pdf' }); const input = document.querySelector('input[type=file]'); if (!input) return 'no-input'; const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return 'sent'; })()`);
let reached = '';
for (let i = 0; i < 100; i++) {
  await sleep(1000);
  reached = await ev(`(() => { const t = document.body.innerText; if (t.includes('請點上方「教室」頁簽')) return 'classroom-guide'; if (t.includes('處理中')) return 'busy'; return ''; })()`);
  if (reached === 'classroom-guide') break;
}
console.log('upload reached:', reached);
await shot('05-upload-done');

// 教室頁簽 → 教室場景
await ev(`(() => { const b = document.querySelector('.ib3d-tab[data-scene="school"]'); if (b) b.click(); return true; })()`);
await sleep(1600);
await shot('06-classroom');

// 點黑板 → 核對窗
await hotspotClick('blackboard');
await sleep(1300);
await shot('07-blackboard');

// 自動玩核對：每段勾前兩項→送出→看反饋→下一題
for (let s = 0; s < 12; s++) {
  const nOpts = await ev(`document.querySelectorAll('.ibpf-option').length`);
  if (!nOpts) break;
  await ev(`(() => { const opts = [...document.querySelectorAll('.ibpf-option')]; opts.slice(0, 2).forEach((o) => o.click()); return opts.length; })()`);
  await sleep(400);
  if (s === 0) await shot('08-evidence-picked');
  const hasSubmit = await ev(`!![...document.querySelectorAll('button')].find(x => /送出（/.test(x.textContent || ''))`);
  if (!hasSubmit) { console.log('no submit at', s); break; }
  await clickText(/送出（/);
  await sleep(1000);
  if (s === 0) await shot('09-evidence-midcheck');
  console.log('section', s, 'submitted');
}
await shot('10-after-checks');

// 收掉黑板窗
await ev(`(() => { const b = document.querySelector('.ibpf-close'); if (b) b.click(); return true; })()`);
await sleep(900);

// 資料室頁簽 → 面板
await ev(`(() => { const b = document.querySelector('.ib3d-tab[data-scene="archive"]'); if (b) b.click(); return true; })()`);
await sleep(1600);
await shot('11-archive');

// 點資料室電腦
await hotspotClick('libcomputer');
await sleep(1300);
let resultOpen = await ev(`(() => !!document.querySelector('.ibpf-window-result'))()`);
if (!resultOpen) { await hotspotClick('libcomputer'); await sleep(1300); resultOpen = await ev(`(() => !!document.querySelector('.ibpf-window-result'))()`); }
console.log('result open:', resultOpen);
await shot('12-result');

// 收結果窗 → 調查局本部頁簽 → 圓桌
await ev(`(() => { const b = document.querySelector('.ibpf-close'); if (b) b.click(); return true; })()`);
await sleep(900);
await ev(`(() => { const b = document.querySelector('.ib3d-tab[data-scene="hub"]'); if (b) b.click(); return true; })()`);
await sleep(1600);
await hotspotClick('roundtable');
await sleep(1500);
const interviewOpen = await ev(`(() => !!document.querySelector('.ibpf-window-interview'))()`);
console.log('interview open:', interviewOpen);
await shot('13-interview');

// 自由提問輸入框
await ev(`(() => { const i = document.querySelector('.ibpf-ask-input'); if (i) { i.value = '為什麼第三個選項是錯的？'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; } return false; })()`);
await sleep(400);
await clickText(/問/);
await sleep(6000);
await shot('14-interview-ask');

console.log('DONE');
process.exit(0);