// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/history.test.tsx — 歷史紀錄瀏覽區（純邏輯，無 DOM）
// 涵蓋：紀錄格式歸一／等級換算／recordSession 存取與上限／損壞存檔容錯／
//       彙總統計／明細組裝／日期格式／enterFirstPerson 事件與 fallback／簡體字檢查
// 執行：npx tsx --test tests/history.test.tsx
import assert from 'node:assert/strict';
import fs from 'node:fs';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const {
  HISTORY_KEY,
  MAX_SESSIONS,
  makeId,
  gradeFromScore,
  normalizeSession,
  loadSessions,
  saveSessions,
  recordSession,
  summarize,
  buildDetail,
  formatDate,
  enterFirstPerson,
} = await import('../src/features/history/history.tsx');

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

/** 記憶體版 store（取代 localStorage）。 */
function memStore(): { getItem(k: string): string | null; setItem(k: string, v: string): void; dump: Record<string, string> } {
  const dump: Record<string, string> = {};
  return {
    getItem: (k) => (k in dump ? dump[k] : null),
    setItem: (k, v) => { dump[k] = String(v); },
    dump,
  };
}

const SIMPLIFIED = /[请学说买满们为这个证过还进结记关时题显数点击视档级报观简历录读隐复游戏历]/;

// ---------- 等級換算 ----------

await test('gradeFromScore：3/3→A、2/3→B、1/3→C、0/3→D', () => {
  assert.equal(gradeFromScore(3, 3), 'A');
  assert.equal(gradeFromScore(2, 3), 'B');
  assert.equal(gradeFromScore(1, 3), 'C');
  assert.equal(gradeFromScore(0, 3), 'D');
  // 邊界與例外
  assert.equal(gradeFromScore(9, 10), 'A'); // 90% → A
  assert.equal(gradeFromScore(6, 10), 'B'); // 60% → B
  assert.equal(gradeFromScore(3, 10), 'C'); // 30% → C
  assert.equal(gradeFromScore(0, 0), 'D'); // 滿分 0 視為 D
});

// ---------- 紀錄歸一 ----------

await test('normalizeSession：補齊 id／finishedAt／grade，分數截斷在 0..total', () => {
  const now = new Date('2026-05-01T08:30:00Z');
  const s = normalizeSession({ title: '失真的報告', caseIndex: 0, score: 3, total: 3 }, now);
  assert.ok(s.id, 'id 自動產生');
  assert.equal(s.finishedAt, now.toISOString());
  assert.equal(s.grade, 'A');
  assert.equal(s.kind, 'case');
  assert.equal(s.title, '失真的報告');
  // 超界分數截斷
  const bad = normalizeSession({ title: 'x', score: 99, total: 3 }, now);
  assert.equal(bad.score, 3);
  const neg = normalizeSession({ title: 'x', score: -5, total: 3 }, now);
  assert.equal(neg.score, 0);
  // 空輸入也不爆
  const empty = normalizeSession(null, now);
  assert.equal(empty.title, '未命名案件');
  assert.equal(empty.total, 3);
  // kind='paper' 保留
  assert.equal(normalizeSession({ kind: 'paper', title: '論文', score: 1, total: 2 }, now).kind, 'paper');
});

await test('makeId：產生唯一且不重複的識別碼', () => {
  const ids = new Set(Array.from({ length: 200 }, () => makeId()));
  assert.ok(ids.size >= 190, '200 次產生應大致不重複');
});

// ---------- recordSession 存取 ----------

await test('recordSession：寫入 hbi-history、回傳完整紀錄、loadSessions 新到舊', () => {
  const store = memStore();
  const t0 = new Date('2026-05-01T08:00:00Z').getTime();
  const a = recordSession({ title: '案件一', score: 3, total: 3, finishedAt: new Date(t0).toISOString() }, store);
  const b = recordSession({ title: '案件二', score: 2, total: 3, finishedAt: new Date(t0 + 1000).toISOString() }, store);
  assert.equal(a.grade, 'A');
  assert.equal(b.grade, 'B');
  assert.ok(store.getItem(HISTORY_KEY), '存入 hbi-history 鍵');
  const list = loadSessions(store);
  assert.equal(list.length, 2);
  assert.equal(list[0].title, '案件二', '新的排前面');
  assert.equal(list[1].title, '案件一');
});

await test('recordSession：超過上限時只保留最新 MAX_SESSIONS 筆', () => {
  const store = memStore();
  const base = new Date('2026-01-01T00:00:00Z').getTime();
  for (let i = 0; i < MAX_SESSIONS + 10; i++) {
    recordSession({ title: `案件${i}`, score: 1, total: 3, finishedAt: new Date(base + i * 1000).toISOString() }, store);
  }
  const list = loadSessions(store);
  assert.equal(list.length, MAX_SESSIONS);
  assert.equal(list[0].title, `案件${MAX_SESSIONS + 9}`, '最新一筆在最前面');
});

await test('loadSessions：存檔損壞或非陣列時回傳空陣列', () => {
  const store = memStore();
  store.setItem(HISTORY_KEY, '{不是 JSON');
  assert.deepEqual(loadSessions(store), []);
  store.setItem(HISTORY_KEY, JSON.stringify({ foo: 1 }));
  assert.deepEqual(loadSessions(store), []);
  store.setItem(HISTORY_KEY, null as any);
  assert.deepEqual(loadSessions(store), []);
  assert.deepEqual(loadSessions(null), [], 'store 為 null 時降級空陣列');
});

await test('saveSessions：直接寫回並套上限', () => {
  const store = memStore();
  const base = new Date('2026-01-01T00:00:00Z').getTime();
  const many = Array.from({ length: MAX_SESSIONS + 5 }, (_, i) =>
    normalizeSession({ title: `t${i}`, score: 0, total: 1, finishedAt: new Date(base + i * 1000).toISOString() }));
  saveSessions(many, store);
  assert.equal(loadSessions(store).length, MAX_SESSIONS);
});

// ---------- 彙總統計 ----------

await test('summarize：筆數、最佳等級、各等級次數、平均分數', () => {
  const store = memStore();
  recordSession({ title: 'a', score: 3, total: 3 }, store); // A
  recordSession({ title: 'b', score: 2, total: 3 }, store); // B
  recordSession({ title: 'c', score: 2, total: 3 }, store); // B
  const sum = summarize(loadSessions(store));
  assert.equal(sum.count, 3);
  assert.equal(sum.best, 'A');
  assert.equal(sum.grades.A, 1);
  assert.equal(sum.grades.B, 2);
  assert.equal(sum.totalPoints, 7);
  assert.equal(sum.avgScore, 2.3); // 7/3 四捨五入到一位小數
  // 空清單
  const empty = summarize([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.best, null);
  assert.equal(empty.avgScore, 0);
});

// ---------- 明細組裝 ----------

await test('buildDetail：有 details 時逐項組裝（標籤、對錯、判斷、證據）', () => {
  const rows = buildDetail({
    id: 'x', kind: 'case', caseIndex: 0, title: '失真的報告', score: 2, total: 3, grade: 'B',
    finishedAt: new Date().toISOString(),
    details: [
      { text: '使用 AI 一學期成績提升 40%。', correct: false, verdict: '來源不支持', evidence: '校內試辦紀錄', explain: '試辦只有四週。' },
      { text: '白皮書證實所有學生更喜歡 AI。', correct: false, verdict: '引用無法核實', evidence: '出版清單', explain: '' },
      { text: '32 位學生完成問卷。', correct: true, verdict: '來源支持', evidence: '校內試辦紀錄', explain: '紀錄明確記載。' },
    ],
  } as any);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].label, '主張 1');
  assert.equal(rows[0].ok, false);
  assert.equal(rows[0].verdict, '來源不支持');
  assert.equal(rows[2].ok, true);
  assert.equal(rows[1].explain, '無附帶說明。', '空 explain 補預設文字');
  assert.equal(rows[1].evidence, '出版清單');
});

await test('buildDetail：缺少 details 時以 score/total 組出等量基本列', () => {
  const rows = buildDetail({
    id: 'y', kind: 'case', caseIndex: 1, title: '片面的結論', score: 2, total: 3, grade: 'B',
    finishedAt: new Date().toISOString(), details: [],
  } as any);
  assert.equal(rows.length, 3);
  assert.equal(rows.filter((r: any) => r.ok).length, 2);
  assert.equal(rows.filter((r: any) => !r.ok).length, 1);
});

// ---------- 日期格式 ----------

await test('formatDate：輸出 YYYY/MM/DD HH:MM；無效字串原樣回傳', () => {
  const out = formatDate('2026-05-01T08:05:00');
  assert.match(out, /^2026\/05\/01 \d{2}:\d{2}$/);
  assert.equal(formatDate('壞掉的日期'), '壞掉的日期');
});

// ---------- 第一人稱切換 ----------

await test('enterFirstPerson：派發 ib:firstperson 事件；監聽端接手（preventDefault）即成功', () => {
  let received: any = null;
  let clicked = false;
  const win = {
    CustomEvent: class { type: string; detail: any; defaultPrevented = false;
      constructor(t: string, init?: any) { this.type = t; this.detail = init?.detail; }
      preventDefault() { this.defaultPrevented = true; } },
    dispatchEvent(e: any) {
      received = e;
      if (e.type === 'ib:firstperson') e.preventDefault(); // 場景引擎接手
      return true;
    },
    document: { querySelector: () => ({ click: () => { clicked = true; } }) },
  };
  const ok = enterFirstPerson(win);
  assert.equal(ok, true);
  assert.equal(received.type, 'ib:firstperson');
  assert.equal(received.detail.source, 'history');
  assert.equal(received.detail.enter, true);
  assert.equal(clicked, false, '已被接手時不再點 fallback 按鈕');
});

await test('enterFirstPerson：無人接手時 fallback 點擊 .ib3d-mode 按鈕', () => {
  let clicked = false;
  const win = {
    CustomEvent: class { type: string; detail: any; defaultPrevented = false;
      constructor(t: string, init?: any) { this.type = t; this.detail = init?.detail; }
      preventDefault() { this.defaultPrevented = true; } },
    dispatchEvent: () => true,
    document: { querySelector: (sel: string) => (sel === '.ib3d-mode' ? { click: () => { clicked = true; } } : null) },
  };
  const ok = enterFirstPerson(win);
  assert.equal(ok, true);
  assert.equal(clicked, true);
});

await test('enterFirstPerson：無事件also 無按鈕時回傳 false（降級不爆）', () => {
  const win = { document: { querySelector: () => null } };
  // 無 CustomEvent constructor → 走 catch 再走 fallback
  assert.equal(enterFirstPerson(win), false);
  assert.equal(enterFirstPerson(null), false);
});

// ---------- HistoryPanel 模組可載入（含 default export 與 recordSession 轉出） ----------

await test('HistoryPanel.tsx：可載入、default export 為元件、轉出 recordSession', async () => {
  const mod: any = await import('../src/features/history/HistoryPanel.tsx');
  assert.equal(typeof mod.default, 'function', 'default export 為元件函式');
  assert.equal(typeof mod.recordSession, 'function', '轉出 recordSession 供主流程呼叫');
  assert.equal(mod.recordSession, recordSession, '與 history.tsx 的 recordSession 相同');
});

// ---------- 簡體字檢查 ----------

await test('原始碼（history.tsx／HistoryPanel.tsx／history.css）無簡體字', () => {
  const files = [
    'src/features/history/history.tsx',
    'src/features/history/HistoryPanel.tsx',
    'src/features/history/history.css',
  ];
  for (const f of files) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    const m = text.match(SIMPLIFIED);
    assert.equal(m, null, `${f} 含簡體字：${m?.[0]}`);
  }
});

console.log(`\n${passed} tests passed`);