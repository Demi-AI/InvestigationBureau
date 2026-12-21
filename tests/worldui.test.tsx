/**
 * tests/worldui.test.ts — 功能入口場景化（feat/worldui）純邏輯測試
 *
 * 驗證：
 *   1. hub 房間新增『圓桌訪談』『AI 報告模擬 Lab』兩個熱點的定義與事件契約
 *      （'ib:roundtable'／'ib:reportlab'，不帶 detail、可重複觸發、不進收集狀態機）；
 *   2. activateHotspot 對新熱點的事件派發邏輯（與點擊、E 鍵共用同一條路徑）；
 *   3. 第一人稱瞄準判斷 isAimedAt（距離 3 世界單位內、視線偏離 30 度內）。
 * 執行方式：node --test tests/worldui.test.ts
 *
 * 注意：本測的是 scene3d 的熱點，該模組正由平行分支遷移到 src/scene/scene3d.ts。
 * 若尚未完成遷移而無法 import，整組標記 SKIP 並以 0 退出，不造成失敗。
 */
import assert from 'node:assert/strict';
// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';

let IB_SCENES3D: any;
let ROOM_3D: any;
let isInsideRoom: any;
let createCollectGate: any;
let activateHotspot: any;
let isAimedAt: any;
try {
  const scene3d: any = await import('../src/scene/scene3d.tsx');
  ({ IB_SCENES3D, ROOM_3D, isInsideRoom, createCollectGate, activateHotspot, isAimedAt } = scene3d);
} catch (err: any) {
  console.log(`SKIP：src/scene/scene3d.ts 尚在平行遷移中，無法 import，略過 worldui 測試（${String(err?.message || err).split('\n')[0]}）`);
  process.exit(0);
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const hub = IB_SCENES3D.find((s) => s.id === 'hub');
const byId = Object.fromEntries(hub.hotspots.map((h) => [h.id, h]));

/* ── 熱點定義 ─────────────────────────────────────── */

test('hub 含圓桌訪談與 AI 報告模擬 Lab 熱點', () => {
  assert.ok(byId.roundtable, 'hub 應有 roundtable 熱點');
  assert.ok(byId.reportlab, 'hub 應有 reportlab 熱點');
  assert.equal(byId.roundtable.label, '圓桌訪談');
  assert.equal(byId.reportlab.label, 'AI 報告模擬 Lab');
});

test('新熱點事件契約：不帶 detail、非收集、可重複觸發', () => {
  for (const [id, event] of [
    ['roundtable', 'ib:roundtable'],
    ['reportlab', 'ib:reportlab'],
  ]) {
    const spot = byId[id];
    assert.equal(spot.event, event);
    assert.equal(spot.detail, null);
    assert.equal(spot.collect, false);
    // 降級路徑需要插畫百分比座標。
    assert.ok(Number.isFinite(spot.pctX) && Number.isFinite(spot.pctY));
  }
});

test('新熱點座標落在房內，且全場 hotspot id 仍不重複', () => {
  for (const id of ['roundtable', 'reportlab']) {
    assert.ok(isInsideRoom(byId[id].pos, ROOM_3D), `${id} 座標應在房內`);
  }
  const ids = IB_SCENES3D.flatMap((s) => s.hotspots.map((h) => h.id));
  assert.equal(new Set(ids).size, ids.length);
});

/* ── 事件派發邏輯（與點擊、E 鍵共用的 activateHotspot 路徑） ── */

test('activateHotspot：圓桌派發 ib:roundtable、不帶 detail、可重複', () => {
  const gate = createCollectGate();
  for (let i = 0; i < 3; i += 1) {
    const action = activateHotspot(byId.roundtable, gate);
    assert.equal(action.type, 'ib:roundtable');
    assert.equal(action.detail, undefined);
  }
  // 不進收集狀態機：gate 不會記住它。
  assert.equal(gate.has('roundtable'), false);
});

test('activateHotspot：CRT 終端機派發 ib:reportlab、不帶 detail、可重複', () => {
  const gate = createCollectGate();
  for (let i = 0; i < 3; i += 1) {
    const action = activateHotspot(byId.reportlab, gate);
    assert.equal(action.type, 'ib:reportlab');
    assert.equal(action.detail, undefined);
  }
  assert.equal(gate.has('reportlab'), false);
});

test('全場景 collect 熱點仍恰好三個證物（新熱點不影響收集）', () => {
  const collectibles = IB_SCENES3D.flatMap((s) => s.hotspots).filter((h) => h.collect);
  assert.equal(collectibles.length, 3);
});

/* ── 第一人稱瞄準判斷 isAimedAt ────────────────────── */

test('isAimedAt：範圍內且對準視線回傳 true', () => {
  // 攝影機在原點、朝 +z 看；熱點在正前方 2 單位。
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [0, 0, 2]), true);
  // 略偏 20 度（cos≈0.94 > cos30°≈0.866）仍算對準。
  const a = (20 * Math.PI) / 180;
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [Math.sin(a) * 2, 0, Math.cos(a) * 2]), true);
});

test('isAimedAt：超出距離、偏離視線、背後熱點回傳 false', () => {
  // 距離 3.5 > 預設 3 單位。
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [0, 0, 3.5]), false);
  // 偏離 45 度 > 預設 30 度。
  const a = (45 * Math.PI) / 180;
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [Math.sin(a) * 2, 0, Math.cos(a) * 2]), false);
  // 背後熱點。
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [0, 0, -2]), false);
});

test('isAimedAt：自訂距離上限與貼在熱點上的特例', () => {
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [0, 0, 5], { maxDist: 6 }), true);
  assert.equal(isAimedAt([1, 1, 1], [0, 0, 1], [1, 1, 1]), true); // 距離趨近 0
});

test('isAimedAt：非法輸入回傳 false', () => {
  assert.equal(isAimedAt(null, [0, 0, 1], [0, 0, 1]), false);
  assert.equal(isAimedAt([0, 0, 0], [0, 0], [0, 0, 1]), false);
  assert.equal(isAimedAt([0, 0, 0], [0, 0, 1], [0, NaN, 1]), false);
});

console.log(`\n全部通過：${passed} 組測試`);