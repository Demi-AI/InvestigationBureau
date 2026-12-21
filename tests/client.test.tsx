// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/client.test.ts — 委託人角色（client.ts）＋ hints 新步驟引擎（純邏輯，無 DOM）
// 執行：node --test tests/client.test.ts
import assert from 'node:assert/strict';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const {
  IB_CLIENT,
  CLIENT_INTROS,
  introFor,
  normalizeResult,
  summarize,
} = await import('../src/features/client/client.tsx');
const { createEngine, runSequence, STEPS } = await import('../src/features/hints/hints.tsx');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// ---------- 委託人：角色與開場白 ----------

test('委託人是學務組張組長，無立繪、有文字徽章用字', () => {
  assert.equal(IB_CLIENT.name, '張組長');
  assert.equal(IB_CLIENT.title, '學務組組長');
  assert.equal(IB_CLIENT.portrait, null);
  assert.equal(IB_CLIENT.char, '張');
});

test('兩案開場白都存在且內容不同', () => {
  const a = introFor(0);
  const b = introFor(1);
  assert.ok(a.request.length >= 20);
  assert.ok(b.request.length >= 20);
  assert.notEqual(a.request, b.request);
  assert.notEqual(a.brief, b.brief);
  // 案件一是採購報告、案件二是餐飲建議
  assert.match(a.request, /採購/);
  assert.match(b.request, /餐飲/);
  assert.equal(CLIENT_INTROS[0].request, a.request);
  assert.equal(CLIENT_INTROS[1].request, b.request);
});

test('開場白索引越界時退回案件一', () => {
  assert.equal(introFor(99).level, 0);
  assert.equal(introFor(-1).level, 0);
  assert.equal(introFor(undefined).level, 0);
});

// ---------- 委託人：結案總結三檔 ----------

test('全對（3/3）→ full 檔：放心送出，含分數', () => {
  const s = summarize({ total: 3, max: 3 });
  assert.equal(s.tier, 'full');
  assert.equal(s.score, 3);
  assert.equal(s.max, 3);
  assert.match(s.text, /3 \/ 3/);
  assert.match(s.text, /放心送出去/);
});

test('部分（2/3）→ partial 檔：有幾項不放心，含分數', () => {
  const s = summarize({ total: 2, max: 3 });
  assert.equal(s.tier, 'partial');
  assert.match(s.text, /2 \/ 3/);
  assert.match(s.text, /不放心/);
});

test('低分（1/3 與 0/3）→ low 檔：請再把證據看一遍，含分數', () => {
  const low1 = summarize({ total: 1, max: 3 });
  assert.equal(low1.tier, 'low');
  assert.match(low1.text, /1 \/ 3/);
  assert.match(low1.text, /再把證據看一遍/);
  const low0 = summarize({ total: 0, max: 3 });
  assert.equal(low0.tier, 'low');
  assert.match(low0.text, /0 \/ 3/);
});

test('分數正規化：別名欄位、缺值、越界截斷', () => {
  assert.deepEqual(normalizeResult({ score: 2, max: 3 }), { score: 2, max: 3 });
  assert.deepEqual(normalizeResult({ correct: 3 }), { score: 3, max: 3 }); // 預設 max=3
  assert.deepEqual(normalizeResult(null), { score: 0, max: 3 });
  assert.deepEqual(normalizeResult({ total: 9, max: 3 }), { score: 3, max: 3 });
  assert.deepEqual(normalizeResult({ total: -2, max: 3 }), { score: 0, max: 3 });
});

// ---------- hints 新步驟引擎：狀態機 ----------

test('初始狀態：委托開始，提示接收張組長交來的報告', () => {
  const d = createEngine().derive();
  assert.equal(d.stepId, 'handoff');
  assert.match(d.objective, /報告/);
  assert.equal(d.evidenceCount, 0);
  assert.equal(d.totalEvidence, 3);
  assert.equal(d.claimsCount, 0);
  assert.equal(d.totalClaims, 3);
});

test('收到報告後缺原始資料：提示到資料室收集', () => {
  const trace = runSequence([['scene:item', 'report']]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'collect-evidence');
  assert.match(last.objective, /資料室/);
  assert.equal(last.evidenceCount, 1);
});

test('只缺一項證物時仍提示收集；齊全後提示逐項核對主張', () => {
  const t1 = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
  ]);
  assert.equal(t1[t1.length - 1].stepId, 'collect-evidence');

  const t2 = runSequence([
    ['scene:item', 'report'],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  const last = t2[t2.length - 1];
  assert.equal(last.stepId, 'check-claims');
  assert.match(last.objective, /核對/);
});

test('核對進度：ib:claim-answered 三項後提示看結案總結', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:claim-answered', { claim: 0 }],
    ['ib:claim-answered', { claim: 1 }],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'check-claims');
  assert.equal(trace[trace.length - 1].claimsCount, 2);

  const engine = createEngine();
  for (const id of ['report', 'archive', 'catalog']) engine.apply('scene:item', id);
  for (const c of [0, 1, 2]) engine.apply('ib:claim-answered', { claim: c });
  const done = engine.derive();
  assert.equal(done.stepId, 'done');
  assert.match(done.objective, /結案總結/);
  assert.equal(done.claimsCount, 3);
  assert.ok(STEPS.done.hints.length >= 1);
});

test('舊事件 ib:verdict 仍相容：三項判定完成進入 done', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:verdict', { claim: 0, correct: true }],
    ['ib:verdict', { claim: 1, correct: true }],
    ['ib:verdict', { claim: 2, correct: false }],
  ]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'done');
  assert.equal(last.claimsCount, 3);
});

test('ib:board-done 直接進入結案；重複事件不改變狀態', () => {
  const engine = createEngine();
  assert.equal(engine.apply('ib:board-done', { total: 3, max: 3 }), true);
  const d = engine.derive();
  assert.equal(d.stepId, 'done');
  assert.equal(d.boardDone, true);
  assert.equal(engine.apply('ib:board-done', { total: 3, max: 3 }), false);

  // 重複收集證物、重複核對同一主張都不回傳變更
  const e2 = createEngine();
  e2.apply('scene:item', 'report');
  assert.equal(e2.apply('scene:item', 'report'), false);
  e2.apply('ib:claim-answered', { claim: 1 });
  assert.equal(e2.apply('ib:claim-answered', { claim: 1 }), false);
  assert.equal(e2.apply('ib:claim-answered', { claim: 7 }), false);
});

test('亂序收集：先拿 archive 時仍先提示接收報告', () => {
  const trace = runSequence([
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'handoff');
});

test('reset 還原全部狀態（含核對進度與結案旗標）', () => {
  const engine = createEngine();
  engine.apply('scene:item', 'report');
  engine.apply('ib:claim-answered', { claim: 0 });
  engine.apply('ib:board-done', { total: 1, max: 3 });
  engine.reset();
  const d = engine.derive();
  assert.equal(d.stepId, 'handoff');
  assert.equal(d.claimsCount, 0);
  assert.equal(d.boardDone, false);
  assert.deepEqual([...engine.state.visited], ['hub']);
});

console.log(`\n${passed} 項測試全數通過`);