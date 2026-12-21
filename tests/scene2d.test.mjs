/**
 * tests/scene2d.test.mjs — scene2d.js 煙霧測試
 *
 * 以輕量 DOM stub 注入 globalThis.window / globalThis.document，
 * 驗證：三場景定義齊全、熱點→事件映射正確、防重複收集邏輯、
 * 場景切換與 ib:scene-change 事件。以 node tests/scene2d.test.mjs 執行。
 */
import assert from 'node:assert/strict';

/* ── 極簡 DOM stub ─────────────────────────────────── */

class FakeEl {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.style = {};
    this.attrs = {};
    this.textContent = '';
    this.src = '';
    this.alt = '';
    this.rel = '';
    this.href = '';
    this.type = '';
    this.className = '';
    this._classes = new Set();
    this._listeners = new Map();
    const self = this;
    this.classList = {
      add(...cs) { cs.forEach((c) => self._classes.add(c)); },
      remove(...cs) { cs.forEach((c) => self._classes.delete(c)); },
      contains(c) { return self._classes.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !self._classes.has(c) : !!force;
        if (on) self._classes.add(c); else self._classes.delete(c);
        return on;
      },
    };
  }
  appendChild(c) { this.children.push(c); return c; }
  replaceChildren(...cs) { this.children = cs.slice(); return this; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._classes].join(' '); }
  dispatchEvent(ev) {
    (this._listeners.get(ev.type) || []).forEach((fn) => fn(ev));
    return true;
  }
  querySelector() { return null; }
}

const documentStub = Object.assign(new FakeEl('document'), {
  createElement: (tag) => new FakeEl(tag),
  head: new FakeEl('head'),
  body: new FakeEl('body'),
});
const windowStub = new FakeEl('window');

if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && 'detail' in init ? init.detail : null;
    }
  };
}
globalThis.document = documentStub;
globalThis.window = windowStub;

/* ── 注入後再載入模組（模組會掛 window.IBScene2D） ── */
const mod = await import('../scene2d.js');

/* ── 工具 ─────────────────────────────────────────── */

function findAll(el, pred, out = []) {
  if (pred(el)) out.push(el);
  el.children.forEach((c) => findAll(c, pred, out));
  return out;
}
const hotspotsOf = (host) => findAll(host, (e) => e._classes.has('ib2d-hotspot'));
const hotspotById = (host, id) =>
  hotspotsOf(host).find((b) => b.attrs['data-hotspot'] === id);
const click = (el) => el.dispatchEvent({ type: 'click' });
const bgImg = (host) => findAll(host, (e) => e._classes.has('ib2d-bg'))[0];
const tabsOf = (host) => findAll(host, (e) => e._classes.has('ib2d-tab'));
const settle = () => new Promise((r) => setTimeout(r, 260)); // 等待 200ms 過場

function listen(win, type) {
  const events = [];
  win.addEventListener(type, (e) => events.push(e));
  return events;
}

/* ── 1. 三場景定義齊全 ─────────────────────────────── */

assert.deepEqual(
  mod.IB_SCENES.map((s) => s.id),
  ['hub', 'archive', 'school'],
);
const EXPECTED_IMAGES = {
  hub: '/assets/scenes/hub.webp',
  archive: '/assets/scenes/archive.webp',
  school: '/assets/scenes/school.webp',
};
for (const scene of mod.IB_SCENES) {
  assert.equal(scene.image, EXPECTED_IMAGES[scene.id], `${scene.id} 資產路徑`);
  assert.ok(scene.label.length > 0, `${scene.id} 應有繁體中文標籤`);
  assert.ok(Array.isArray(scene.hotspots) && scene.hotspots.length > 0);
  for (const h of scene.hotspots) {
    assert.ok(h.x >= 0 && h.x <= 100 && h.y >= 0 && h.y <= 100, `${h.id} 座標應為百分比`);
    assert.ok(['scene:item', 'ib:talk', 'ib:board'].includes(h.event), `${h.id} 事件名`);
  }
}
const total = mod.IB_SCENES.reduce((n, s) => n + s.hotspots.length, 0);
assert.equal(total, 8, '熱點總數應為 8');

/* ── 2. 熱點→事件映射正確 ──────────────────────────── */

const findSpot = (sceneId, hotspotId) =>
  mod.IB_SCENES.find((s) => s.id === sceneId).hotspots.find((h) => h.id === hotspotId);

const EXPECTED_MAP = [
  ['hub', 'report', 'scene:item', 'report', true],
  ['hub', 'board', 'ib:board', null, false],
  ['hub', 'npc-instructor', 'ib:talk', { npc: 'instructor' }, false],
  ['archive', 'archive', 'scene:item', 'archive', true],
  ['archive', 'catalog', 'scene:item', 'catalog', true],
  ['archive', 'npc-archivist', 'ib:talk', { npc: 'archivist' }, false],
  ['school', 'npc-student', 'ib:talk', { npc: 'student' }, false],
  ['school', 'npc-teacher', 'ib:talk', { npc: 'teacher' }, false],
];
for (const [sceneId, spotId, event, detail, collect] of EXPECTED_MAP) {
  const h = findSpot(sceneId, spotId);
  assert.ok(h, `缺少熱點 ${sceneId}/${spotId}`);
  assert.equal(h.event, event);
  assert.deepEqual(h.detail, detail);
  assert.equal(h.collect, collect);
}
// 座標抽查（題目指定位置）
assert.equal(findSpot('hub', 'report').x, 57);
assert.equal(findSpot('hub', 'report').y, 80);
assert.equal(findSpot('archive', 'archive').x, 38);
assert.equal(findSpot('school', 'npc-teacher').y, 42);

/* ── 3. mount／goTo／current／事件派發 ─────────────── */

const items = listen(windowStub, 'scene:item');
const talks = listen(windowStub, 'ib:talk');
const boards = listen(windowStub, 'ib:board');
const changes = listen(windowStub, 'ib:scene-change');

const host = new FakeEl('div');
const api = mod.createScene2D();
api.mount(host);

assert.equal(api.current, 'hub', 'mount 後應自動前往 hub');
assert.deepEqual(changes.map((e) => e.detail), [{ scene: 'hub' }]);
await settle();

const bg = bgImg(host);
assert.equal(bg.src, '/assets/scenes/hub.webp');
assert.equal(hotspotsOf(host).length, 3, 'hub 應渲染 3 個熱點');
assert.deepEqual(
  tabsOf(host).map((t) => t.textContent),
  ['調查局本部', '資料室', '教室'],
);

/* ── 4. 事件契約：scene:item／ib:talk／ib:board ────── */

click(hotspotById(host, 'report'));
assert.equal(items.length, 1);
assert.equal(items[0].detail, 'report', 'scene:item 的 detail 應為證物 id');

click(hotspotById(host, 'npc-instructor'));
click(hotspotById(host, 'npc-instructor'));
assert.equal(talks.length, 2, 'ib:talk 可重複觸發');
assert.deepEqual(talks[0].detail, { npc: 'instructor' });

click(hotspotById(host, 'board'));
assert.equal(boards.length, 1, 'ib:board 應派發一次');

/* ── 5. 防重複收集邏輯 ─────────────────────────────── */

const reportBtn = hotspotById(host, 'report');
assert.ok(reportBtn._classes.has('is-collected'), '收集後應標記已收集');
click(reportBtn);
assert.equal(items.length, 1, '已收集後再點不應重複派發 scene:item');

api.goTo('archive');
await settle();
assert.equal(api.current, 'archive');
assert.equal(bgImg(host).src, '/assets/scenes/archive.webp');

click(hotspotById(host, 'archive'));
click(hotspotById(host, 'catalog'));
assert.deepEqual(items.map((e) => e.detail), ['report', 'archive', 'catalog']);

api.goTo('school');
await settle();
assert.equal(hotspotsOf(host).length, 2, 'school 應渲染 2 個熱點');
click(hotspotById(host, 'npc-student'));
click(hotspotById(host, 'npc-teacher'));
assert.deepEqual(talks.slice(2).map((e) => e.detail), [
  { npc: 'student' },
  { npc: 'teacher' },
]);

// 跨場景收集狀態 persists：回到 hub，report 仍為已收集
api.goTo('hub');
await settle();
const reportBtn2 = hotspotById(host, 'report');
assert.ok(reportBtn2._classes.has('is-collected'), '收集狀態應跨場景保留');
click(reportBtn2);
assert.equal(items.length, 3, '回到 hub 後仍不重複派發');

/* ── 6. resetCollect 供重玩 ────────────────────────── */

api.resetCollect();
const reportBtn3 = hotspotById(host, 'report');
assert.ok(!reportBtn3._classes.has('is-collected'), 'resetCollect 後應移除已收集標記');
click(reportBtn3);
assert.equal(items.length, 4, 'resetCollect 後應可再次派發 scene:item');
assert.equal(items[3].detail, 'report');

/* ── 7. tabs 點擊切換場景 ──────────────────────────── */

click(tabsOf(host)[2]); // 教室
await settle();
assert.equal(api.current, 'school');
assert.equal(changes.at(-1).detail.scene, 'school');

assert.equal(api.goTo('not-exist'), false, '未知場景應回傳 false');
assert.ok(windowStub.IBScene2D, '模組應掛上 window.IBScene2D');
assert.ok(
  ['mount', 'goTo', 'resetCollect'].every((k) => typeof windowStub.IBScene2D[k] === 'function'),
  'API 應齊全',
);
assert.equal(typeof api.current, 'string');

console.log('✓ tests/scene2d.test.mjs 全數通過（7 組斷言、8 熱點、三場景）');