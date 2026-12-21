// tests/hints.smoke.test.mjs — 步驟引擎 smoke test（純邏輯，無 DOM）
// 執行：node tests/hints.smoke.test.mjs
import assert from 'node:assert/strict';
import { createEngine, runSequence, STEPS } from '../hints.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

test('初始狀態：提示讀取桌上的 AI 採購報告', () => {
  const engine = createEngine();
  const d = engine.derive();
  assert.equal(d.stepId, 'read-report');
  assert.match(d.objective, /報告/);
  assert.equal(d.evidenceCount, 0);
  assert.equal(d.totalEvidence, 3);
});

test('只收集 report 時：提示前往資料室', () => {
  const trace = runSequence([['scene:item', 'report']]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'go-archive');
  assert.match(last.objective, /資料室/);
  assert.equal(last.evidenceCount, 1);
});

test('收集 report＋archive 後：提示收集正式出版資料清單', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
  ]);
  const last = trace[trace.length - 1];
  assert.equal(last.stepId, 'collect-catalog');
  assert.equal(last.evidenceCount, 2);
});

test('三份證物齊全後：沿動線提示前往教室並訪談', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  const afterEvidence = trace[trace.length - 1];
  assert.equal(afterEvidence.stepId, 'go-school');
  assert.equal(afterEvidence.evidenceCount, 3);

  const t2 = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:scene-change', { scene: 'school' }],
    ['ib:interview', { npc: 'student', questionId: 'q1' }],
  ]);
  assert.equal(t2[t2.length - 1].stepId, 'interview-teacher');
  assert.match(STEPS['interview-student'].objective, /訪談/);
});

test('全部完成後：提示返回推理結案', () => {
  const trace = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:scene-change', { scene: 'school' }],
    ['ib:interview', { npc: 'student', questionId: 'q1' }],
    ['ib:interview', { npc: 'teacher', questionId: 'q1' }],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'final-verdict');
  assert.match(trace[trace.length - 1].objective, /結案/);

  const t2 = runSequence([
    ['scene:item', 'report'],
    ['ib:scene-change', { scene: 'archive' }],
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
    ['ib:scene-change', { scene: 'school' }],
    ['ib:interview', { npc: 'student', questionId: 'q1' }],
    ['ib:interview', { npc: 'teacher', questionId: 'q1' }],
    ['ib:verdict', { claim: 0, correct: true }],
    ['ib:verdict', { claim: 1, correct: true }],
    ['ib:verdict', { claim: 2, correct: true }],
  ]);
  assert.equal(t2[t2.length - 1].stepId, 'done');
  assert.equal(t2[t2.length - 1].objective, '結案');
});

test('亂序收集：先拿 archive 時仍先提示讀報告', () => {
  const trace = runSequence([
    ['scene:item', 'archive'],
    ['scene:item', 'catalog'],
  ]);
  assert.equal(trace[trace.length - 1].stepId, 'read-report');
});

test('錯誤判定不計入進度；重複事件不改變狀態', () => {
  const engine = createEngine();
  for (const id of ['report', 'archive', 'catalog']) engine.apply('scene:item', id);
  engine.apply('ib:scene-change', { scene: 'school' });
  engine.apply('ib:interview', { npc: 'student', questionId: 'q1' });
  engine.apply('ib:interview', { npc: 'teacher', questionId: 'q1' });
  assert.equal(engine.apply('ib:verdict', { claim: 0, correct: false }), false);
  assert.equal(engine.derive().stepId, 'final-verdict');
  assert.equal(engine.apply('scene:item', 'report'), false); // 重複收集
  engine.apply('ib:verdict', { claim: 0, correct: true });
  engine.apply('ib:verdict', { claim: 1, correct: true });
  engine.apply('ib:verdict', { claim: 2, correct: true });
  assert.equal(engine.derive().stepId, 'done');
});

test('reset 還原全部狀態', () => {
  const engine = createEngine();
  engine.apply('scene:item', 'report');
  engine.reset();
  const d = engine.derive();
  assert.equal(d.stepId, 'read-report');
  assert.equal(d.evidenceCount, 0);
  assert.deepEqual([...engine.state.visited], ['hub']);
});

console.log(`\n${passed} 項測試全數通過`);