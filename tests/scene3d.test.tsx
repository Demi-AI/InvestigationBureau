/**
 * tests/scene3d.test.ts — scene3d.ts 純邏輯 smoke test（由 .mjs 版遷移）
 *
 * 只驗證不依賴 three／DOM 的部分：場景與熱點定義、事件映射（與
 * scene25d.js 契約一致）、3D 座標的房內邊界檢查、收集狀態機。
 * 執行方式：node --test tests/scene3d.test.ts（Node 24 直接跑 TS）
 */
import assert from 'node:assert/strict';
import {
  IB_SCENES3D,
  ROOM_3D,
  SCENE_ART_3D,
  CHAR_ART_3D,
  isInsideRoom,
  createCollectGate,
  activateHotspot,
  createScene3D,
} from '../src/scene/scene3d.tsx';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

/* ── 場景定義 ─────────────────────────────────────── */

test('定義三個場景：hub／archive／school', () => {
  assert.deepEqual(
    IB_SCENES3D.map((s) => s.id),
    ['hub', 'archive', 'school'],
  );
  for (const s of IB_SCENES3D) {
    assert.ok(s.label, `場景 ${s.id} 應有中文標籤`);
    assert.ok(Array.isArray(s.hotspots) && s.hotspots.length > 0);
  }
});

test('熱點 id 在全部場景中不重複', () => {
  const ids = IB_SCENES3D.flatMap((s) => s.hotspots.map((h) => h.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('資產路徑為內部常數（webp、不含 manifest）', () => {
  for (const url of [...Object.values(SCENE_ART_3D), ...Object.values(CHAR_ART_3D)]) {
    assert.match(url, /^\/assets\/.*\.webp$/);
  }
});

/* ── 事件映射：與 scene25d.js 契約一致 ────────────── */

test('hub 熱點事件映射正確', () => {
  const hub = IB_SCENES3D.find((s) => s.id === 'hub');
  const byId = Object.fromEntries(hub.hotspots.map((h) => [h.id, h]));
  assert.equal(byId.report.event, 'scene:item');
  assert.equal(byId.report.detail, 'report');
  assert.equal(byId.report.collect, false); // 調查電腦可重複點擊（上傳入口）
  assert.equal(byId.board.event, 'ib:board');
  assert.equal(byId.board.detail, null);
  assert.equal(byId.board.collect, false);
  assert.equal(byId['npc-instructor'].event, 'ib:talk');
  assert.deepEqual(byId['npc-instructor'].detail, { npc: 'instructor' });
});

test('archive 熱點事件映射正確', () => {
  const archive = IB_SCENES3D.find((s) => s.id === 'archive');
  const byId = Object.fromEntries(archive.hotspots.map((h) => [h.id, h]));
  assert.equal(byId.archive.event, 'scene:item');
  assert.equal(byId.archive.detail, 'archive');
  assert.equal(byId.archive.collect, true);
  assert.equal(byId.catalog.event, 'scene:item');
  assert.equal(byId.catalog.detail, 'catalog');
  assert.equal(byId.catalog.collect, true);
  assert.equal(byId['npc-archivist'].event, 'ib:talk');
  assert.deepEqual(byId['npc-archivist'].detail, { npc: 'archivist' });
});

test('school 熱點事件映射正確', () => {
  const school = IB_SCENES3D.find((s) => s.id === 'school');
  const byId = Object.fromEntries(school.hotspots.map((h) => [h.id, h]));
  assert.equal(byId['npc-student'].event, 'ib:talk');
  assert.deepEqual(byId['npc-student'].detail, { npc: 'student' });
  assert.equal(byId['npc-teacher'].event, 'ib:talk');
  assert.deepEqual(byId['npc-teacher'].detail, { npc: 'teacher' });
});

test('全場景 collect 熱點恰好兩個證物（report 改為可重複點的上傳入口）', () => {
  const collectibles = IB_SCENES3D.flatMap((s) => s.hotspots).filter((h) => h.collect);
  assert.deepEqual(
    collectibles.map((h) => h.detail).sort(),
    ['archive', 'catalog'],
  );
  // 場景互動熱點：黑板（教室）與圖書館電腦（資料室）存在且事件正確
  const school = IB_SCENES3D.find((s) => s.id === 'school');
  const board = school.hotspots.find((h) => h.id === 'blackboard');
  assert.ok(board && board.event === 'ib:board');
  const archive = IB_SCENES3D.find((s) => s.id === 'archive');
  const lib = archive.hotspots.find((h) => h.id === 'libcomputer');
  assert.ok(lib && lib.event === 'scene:item' && lib.detail === 'library-result');
});

/* ── activateHotspot：派發結果與防重複 ────────────── */

test('activateHotspot：證物首次派發、重複傳回 null；非 collect 熱點可重複派發', () => {
  const gate = createCollectGate();
  const archive = IB_SCENES3D[1].hotspots.find((h) => h.id === 'archive');
  const first = activateHotspot(archive, gate);
  assert.deepEqual(first, { type: 'scene:item', detail: 'archive' });
  assert.equal(activateHotspot(archive, gate), null); // 已收集，不再派發
  // 調查電腦（report，collect:false）可重複點——上傳入口不防重複
  const report = IB_SCENES3D[0].hotspots.find((h) => h.id === 'report');
  assert.deepEqual(activateHotspot(report, gate), { type: 'scene:item', detail: 'report' });
  assert.deepEqual(activateHotspot(report, gate), { type: 'scene:item', detail: 'report' });
});

test('activateHotspot：ib:board 不帶 detail', () => {
  const gate = createCollectGate();
  const board = IB_SCENES3D[0].hotspots.find((h) => h.id === 'board');
  const action = activateHotspot(board, gate);
  assert.equal(action.type, 'ib:board');
  assert.equal(action.detail, undefined);
  // 非收集類可重複觸發。
  assert.equal(activateHotspot(board, gate).type, 'ib:board');
});

test('activateHotspot：ib:talk 可重複觸發', () => {
  const gate = createCollectGate();
  const npc = IB_SCENES3D[0].hotspots.find((h) => h.id === 'npc-instructor');
  for (let i = 0; i < 3; i++) {
    const action = activateHotspot(npc, gate);
    assert.equal(action.type, 'ib:talk');
    assert.deepEqual(action.detail, { npc: 'instructor' });
  }
});

/* ── 收集狀態機 ───────────────────────────────────── */

test('收集狀態機：claim／has／reset', () => {
  const gate = createCollectGate();
  assert.equal(gate.has('report'), false);
  assert.equal(gate.claim('report'), true);
  assert.equal(gate.claim('report'), false);
  assert.equal(gate.has('report'), true);
  gate.reset();
  assert.equal(gate.has('report'), false);
  assert.equal(gate.claim('report'), true);
});

/* ── 3D 座標邊界：所有熱點都站在房內 ──────────────── */

test('所有熱點座標落在房內（含留邊）', () => {
  for (const scene of IB_SCENES3D) {
    for (const spot of scene.hotspots) {
      assert.ok(
        isInsideRoom(spot.pos, ROOM_3D),
        `場景 ${scene.id} 的熱點 ${spot.id} 座標 [${spot.pos}] 不在房內`,
      );
    }
  }
});

test('isInsideRoom：邊界外與非法輸入回傳 false', () => {
  assert.equal(isInsideRoom([0, 1.5, 0]), true); // 房間正中央
  assert.equal(isInsideRoom([ROOM_3D.halfWidth - 0.1, 1.5, 0]), false); // 穿牆
  assert.equal(isInsideRoom([0, 1.5, -ROOM_3D.halfDepth + 0.1]), false);
  assert.equal(isInsideRoom([0, 0.1, 0]), false); // 貼地
  assert.equal(isInsideRoom([0, ROOM_3D.height + 1, 0]), false); // 穿頂
  assert.equal(isInsideRoom([0, NaN, 0]), false);
  assert.equal(isInsideRoom(null), false);
  assert.equal(isInsideRoom([1, 2]), false);
});

/* ── 第一人稱活動範圍（純數字檢查，與 ROOM_3D 一致） ── */

test('第一人稱活動範圍小於房間半寬深', () => {
  const lim = { x: ROOM_3D.halfWidth - 0.8, z: ROOM_3D.halfDepth - 0.8 };
  assert.ok(lim.x > 0 && lim.x < ROOM_3D.halfWidth);
  assert.ok(lim.z > 0 && lim.z < ROOM_3D.halfDepth);
  assert.ok(ROOM_3D.eyeHeight > 1 && ROOM_3D.eyeHeight < ROOM_3D.height);
});

/* ── API 表面 ─────────────────────────────────────── */

test('createScene3D 提供 mount／goTo／resetCollect／current', () => {
  const api = createScene3D(); // mount 前不接觸 DOM／three
  assert.equal(typeof api.mount, 'function');
  assert.equal(typeof api.goTo, 'function');
  assert.equal(typeof api.resetCollect, 'function');
  assert.equal('current' in api, true);
  assert.equal(api.current, null);
  assert.equal(api.goTo('not-exist' as any), false); // 未知場景 id 回傳 false
});

console.log(`\n全部通過：${passed} 組測試`);