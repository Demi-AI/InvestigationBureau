// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/hints.test.ts — 步驟引擎 smoke test（純邏輯，無 DOM）
// 已更新為新動線：委托→主張核對→證據板→結案。
// 執行：node --test tests/hints.test.ts
import assert from 'node:assert/strict';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const { createEngine, runSequence, STEPS } = await import('../src/features/hints/hints.tsx');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

test('初始狀態：提示接收委託人交來的報告', () => {
  const engine = createEngine();
  const d = engine.derive();
  assert.equal(d.stepId, 'handoff');
  assert.match(d.objective, /報告/);
  assert.equal(d.evidenceCount, 0);
  assert.equal(d.totalEvidence, 3);
});

test('收到報告後：提示到資料室收集原始資料', () => {
  const trace = runSequence([['scene:item', 'report']]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'collect-evidence');
  assert.match(last.objective, /資料室/);
  assert.equal(last.evidenceCount, 1);
});

test('收集 report＋archive＋catalog 後：提示逐項核對主張', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'check-claims');
  assert.match(last.objective, /核對/);
  assert.match(STEPS['check-claims'].objective, /核對/);
  assert.equal(last.evidenceCount, 3);
});

test('核對進度推進：ib:claim-answered 逐項計入，三項後進入結案總結', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:claim-answered', { claim: 0 }],
    ['ib:claim-answered', { claim: 1 }],
  ]);
  const mid = trace[trace.length - 1];
  assert.equal(mid.stepId, 'check-claims');
  assert.equal(mid.claimsCount, 2);
  assert.equal(mid.totalClaims, 3);

  const engine = createEngine();
  for (const id of ['report', 'archive', 'catalog']) engine.apply('scene:item', id);
  engine.apply('ib:claim-answered', { claim: 0 });
  engine.apply('ib:claim-answered', { claim: 1 });
  engine.apply('ib:claim-answered', { claim: 2 });
  assert.equal(engine.derive().stepId, 'done');
  assert.equal(engine.derive().objective, '查看結案總結');
});

test('ib:board-done 事件：直接提示看結案總結', () => {
  const trace = runSequence([['ib:board-done', { total: 3, max: 3 }]]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'done');
  assert.equal(last.boardDone, true);
});

test('舊事件 ib:verdict 仍相容（不再主要依賴）', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:verdict', { claim: 0, correct: true }],
    ['ib:verdict', { claim: 1, correct: true }],
    ['ib:verdict', { claim: 2, correct: true }],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'done');
});

test('亂序收集：先拿 archive 時仍先提示接收報告', () => {
  const trace = runSequence([
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'handoff');
});

test('重複事件不改變狀態；reset 還原全部狀態', () => {
  const engine = createEngine();
  engine.apply('scene:item', 'report');
  assert.equal(engine.apply('scene:item', 'report'), false); // 重複收集
  engine.apply('ib:claim-answered', { claim: 0 });
  assert.equal(engine.apply('ib:claim-answered', { claim: 0 }), false); // 重複核對
  engine.apply('ib:board-done', { total: 1, max: 3 });
  assert.equal(engine.apply('ib:board-done', { total: 1, max: 3 }), false); // 重複結案

  engine.reset();
  const d = engine.derive();
  assert.equal(d.stepId, 'handoff');
  assert.equal(d.evidenceCount, 0);
  assert.equal(d.claimsCount, 0);
  assert.equal(d.boardDone, false);
  assert.deepEqual([...engine.state.visited], ['hub']);
});

console.log(`\n${passed} 項測試全數通過`);