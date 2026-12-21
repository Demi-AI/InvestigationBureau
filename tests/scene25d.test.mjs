/**
 * tests/scene25d.test.mjs — scene25d.js 煙霧測試
 *
 * 只測純邏輯，不依賴 three 與 DOM：三場景定義與 scene2d.js 一致、
 * 熱點→事件映射、百分比座標→3D 世界座標換算、收集狀態機（防重複
 * 派發與 resetCollect 還原）、goTo/current 的場景切換契約。
 * 以 node tests/scene25d.test.mjs 執行。
 */
import assert from 'node:assert/strict';

/* ── 最小 window stub：只記錄事件派發，供 createScene25D().goTo 使用 ── */

const dispatched = [];
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && 'detail' in init ? init.detail : null;
    }
  };
}
globalThis.window = {
  dispatchEvent(ev) {
    dispatched.push(ev);
    return true;
  },
};

/* ── 注入後再載入模組（模組會掛 window.IBScene25D） ── */

const mod = await import('../scene25d.js');
const {
  SCENE_ASSETS_25D,
  IB_SCENES25D,
  STAGE_25D,
  percentToWorld,
  createCollectGate,
  createScene25D,
} = mod;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

/* ── 1. 資產路徑與舞台常數 ─────────────────────────── */

console.log('資產與舞台常數：');

test('三張插畫路徑固定且為 webp', () => {
  assert.equal(SCENE_ASSETS_25D.hub, '/assets/scenes/hub.webp');
  assert.equal(SCENE_ASSETS_25D.archive, '/assets/scenes/archive.webp');
  assert.equal(SCENE_ASSETS_25D.school, '/assets/scenes/school.webp');
});

test('舞台尺寸為 16:9', () => {
  assert.equal(STAGE_25D.width, 16);
  assert.equal(STAGE_25D.height, 9);
});

/* ── 2. 場景／熱點定義與 scene2d.js 完全一致 ───────── */

console.log('場景定義（八熱點、三場景）：');

/** 期望定義：直接抄自任務規格，與 scene2d.js 的 IB_SCENES 逐字對照。 */
const EXPECTED = [
  {
    id: 'hub',
    label: '調查局本部',
    image: '/assets/scenes/hub.webp',
    hotspots: [
      { id: 'report', label: 'AI 採購報告', x: 57, y: 80, event: 'scene:item', detail: 'report', collect: true },
      { id: 'board', label: '案件證據板', x: 76, y: 40, event: 'ib:board', detail: null, collect: false },
      { id: 'npc-instructor', label: '林教官', x: 27, y: 42, event: 'ib:talk', detail: { npc: 'instructor' }, collect: false },
    ],
  },
  {
    id: 'archive',
    label: '資料室',
    image: '/assets/scenes/archive.webp',
    hotspots: [
      { id: 'archive', label: '校內試辦紀錄', x: 38, y: 72, event: 'scene:item', detail: 'archive', collect: true },
      { id: 'catalog', label: '正式出版資料清單', x: 60, y: 28, event: 'scene:item', detail: 'catalog', collect: true },
      { id: 'npc-archivist', label: '檔案管理員', x: 46, y: 47, event: 'ib:talk', detail: { npc: 'archivist' }, collect: false },
    ],
  },
  {
    id: 'school',
    label: '教室',
    image: '/assets/scenes/school.webp',
    hotspots: [
      { id: 'npc-student', label: '接受訪談的學生', x: 24, y: 60, event: 'ib:talk', detail: { npc: 'student' }, collect: false },
      { id: 'npc-teacher', label: '試辦教師', x: 66, y: 42, event: 'ib:talk', detail: { npc: 'teacher' }, collect: false },
    ],
  },
];

test('場景數量、id、標籤與插畫路徑一致', () => {
  assert.equal(IB_SCENES25D.length, 3);
  IB_SCENES25D.forEach((scene, i) => {
    assert.equal(scene.id, EXPECTED[i].id);
    assert.equal(scene.label, EXPECTED[i].label);
    assert.equal(scene.image, EXPECTED[i].image);
  });
});

test('八個熱點的座標、事件、detail、collect 欄位逐一相符', () => {
  const total = IB_SCENES25D.reduce((n, s) => n + s.hotspots.length, 0);
  assert.equal(total, 8);
  IB_SCENES25D.forEach((scene, i) => {
    assert.equal(scene.hotspots.length, EXPECTED[i].hotspots.length);
    scene.hotspots.forEach((spot, j) => {
      const exp = EXPECTED[i].hotspots[j];
      assert.equal(spot.id, exp.id, `${scene.id}.${spot.id} id`);
      assert.equal(spot.label, exp.label, `${spot.id} 標籤`);
      assert.equal(spot.x, exp.x, `${spot.id} x`);
      assert.equal(spot.y, exp.y, `${spot.id} y`);
      assert.equal(spot.event, exp.event, `${spot.id} 事件`);
      assert.deepEqual(spot.detail, exp.detail, `${spot.id} detail`);
      assert.equal(spot.collect, exp.collect, `${spot.id} collect`);
    });
  });
});

test('場景與熱點定義為唯讀（Object.freeze）', () => {
  assert.ok(Object.isFrozen(IB_SCENES25D));
  for (const scene of IB_SCENES25D) {
    assert.ok(Object.isFrozen(scene.hotspots));
  }
});

/* ── 3. 百分比座標 → 3D 世界座標換算 ───────────────── */

console.log('百分比→3D 座標換算：');

test('中心 (50,50) 映射到原點 (0,0)', () => {
  const p = percentToWorld(50, 50);
  assert.equal(p.x, 0);
  assert.equal(p.y, 0);
});

test('左上 (0,0) → (-8, 4.5)；右下 (100,100) → (8, -4.5)', () => {
  const tl = percentToWorld(0, 0);
  assert.equal(tl.x, -8);
  assert.equal(tl.y, 4.5);
  const br = percentToWorld(100, 100);
  assert.equal(br.x, 8);
  assert.equal(br.y, -4.5);
});

test('x 向右遞增、y 向下遞減（螢幕座標慣例）', () => {
  const a = percentToWorld(20, 60);
  const b = percentToWorld(80, 30);
  assert.ok(b.x > a.x);
  assert.ok(b.y > a.y);
});

test('可指定自訂舞台尺寸，且線性等比', () => {
  const p = percentToWorld(50, 50, 4, 2);
  assert.deepEqual(p, { x: 0, y: 0 });
  const q = percentToWorld(75, 0, 4, 2);
  assert.deepEqual(q, { x: 1, y: 1 });
});

test('八個熱點座標換算後都落在插畫平面範圍內', () => {
  for (const scene of IB_SCENES25D) {
    for (const spot of scene.hotspots) {
      const p = percentToWorld(spot.x, spot.y);
      assert.ok(p.x >= -8 && p.x <= 8, `${spot.id} x 範圍`);
      assert.ok(p.y >= -4.5 && p.y <= 4.5, `${spot.id} y 範圍`);
    }
  }
});

/* ── 4. 收集狀態機（防重複派發＋resetCollect 還原） ─── */

console.log('收集狀態機：');

test('claim 首次為 true，重複 claim 為 false', () => {
  const gate = createCollectGate();
  assert.equal(gate.claim('report'), true);
  assert.equal(gate.claim('report'), false);
  assert.equal(gate.has('report'), true);
});

test('不同證物 id 互不影響', () => {
  const gate = createCollectGate();
  assert.equal(gate.claim('archive'), true);
  assert.equal(gate.claim('catalog'), true);
  assert.equal(gate.claim('archive'), false);
  assert.equal(gate.claim('catalog'), false);
});

test('reset 後全部可重新收集', () => {
  const gate = createCollectGate();
  gate.claim('report');
  gate.reset();
  assert.equal(gate.has('report'), false);
  assert.equal(gate.claim('report'), true);
});

/* ── 5. 引擎實例：API 契約與場景切換事件 ───────────── */

console.log('引擎實例 API：');

test('window.IBScene25D 已掛上且 API 齊全', () => {
  const inst = globalThis.window.IBScene25D;
  assert.ok(inst, 'window.IBScene25D 應存在');
  assert.equal(typeof inst.mount, 'function');
  assert.equal(typeof inst.goTo, 'function');
  assert.equal(typeof inst.resetCollect, 'function');
  assert.equal(inst.current, null); // mount 前無目前場景
});

test('goTo 未知場景回傳 false 且不派發事件', () => {
  const inst = createScene25D();
  const before = dispatched.length;
  assert.equal(inst.goTo('nonexistent'), false);
  assert.equal(inst.current, null);
  assert.equal(dispatched.length, before);
});

test('goTo 切換場景並派發 ib:scene-change，current 同步更新', () => {
  const inst = createScene25D();
  const before = dispatched.length;
  assert.equal(inst.goTo('archive'), true);
  assert.equal(inst.current, 'archive');
  const ev = dispatched[before];
  assert.equal(ev.type, 'ib:scene-change');
  assert.deepEqual(ev.detail, { scene: 'archive' });
  assert.equal(inst.goTo('school'), true);
  assert.equal(inst.current, 'school');
  assert.deepEqual(dispatched[before + 1].detail, { scene: 'school' });
});

test('resetCollect 不派發事件、不影響 current', () => {
  const inst = createScene25D();
  inst.goTo('hub');
  const before = dispatched.length;
  inst.resetCollect();
  assert.equal(dispatched.length, before);
  assert.equal(inst.current, 'hub');
});

console.log(`\n全部通過：${passed} 組測試`);