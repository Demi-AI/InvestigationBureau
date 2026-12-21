/**
 * scene2d.js — 幻覺調查局 2D 第一人稱場景引擎
 *
 * 提供三個固定視角場景插畫（調查局本部、資料室、教室）、可點擊熱點
 * 與場景切換，取代舊的 Three.js 3D 房間。樣式位於 scene2d.css，
 * 所有 DOM 皆執行期動態建立，不依賴任何外部模組。
 *
 * 對外 API（掛在 window.IBScene2D）：
 *   mount(hostEl)   初始化引擎並建立 DOM，完成後自動前往 'hub'
 *   goTo(sceneId)   切換場景（淡入淡出過場約 400ms），派發 'ib:scene-change'
 *   current         目前場景 id（唯讀 getter）
 *   resetCollect()  重設證物收集狀態，供重玩使用
 *
 * 事件契約（派發於 window，沿用 app.js 的既有約定）：
 *   'scene:item'      detail 為證物 id（'report' / 'archive' / 'catalog'），
 *                     同一證物點擊收集後不再重複派發
 *   'ib:talk'         detail 為 { npc: 'instructor' | 'archivist' | 'student' | 'teacher' }，可重複觸發
 *   'ib:board'        案件證據板（detail 為 null）
 *   'ib:scene-change' detail 為 { scene: <sceneId> }
 */

/** 資產路徑表：由平行資產流程產出，此處以內部常數維護，不 import manifest。 */
const SCENE_ASSETS = Object.freeze({
  hub: '/assets/scenes/hub.webp',
  archive: '/assets/scenes/archive.webp',
  school: '/assets/scenes/school.webp',
});

/**
 * 場景與熱點定義（純資料結構，可供測試直接驗證）。
 * 熱點座標為百分比（x、y 以 0～100 計），渲染時以絕對定位貼在背景圖上。
 * event 欄位決定點擊時派發的事件；collect 為 true 的熱點具防重複收集邏輯。
 */
export const IB_SCENES = Object.freeze([
  {
    id: 'hub',
    label: '調查局本部',
    image: SCENE_ASSETS.hub,
    hotspots: Object.freeze([
      { id: 'report', label: 'AI 採購報告', x: 57, y: 80, event: 'scene:item', detail: 'report', collect: true },
      { id: 'board', label: '案件證據板', x: 76, y: 40, event: 'ib:board', detail: null, collect: false },
      { id: 'npc-instructor', label: '林教官', x: 27, y: 42, event: 'ib:talk', detail: { npc: 'instructor' }, collect: false },
    ]),
  },
  {
    id: 'archive',
    label: '資料室',
    image: SCENE_ASSETS.archive,
    hotspots: Object.freeze([
      { id: 'archive', label: '校內試辦紀錄', x: 38, y: 72, event: 'scene:item', detail: 'archive', collect: true },
      { id: 'catalog', label: '正式出版資料清單', x: 60, y: 28, event: 'scene:item', detail: 'catalog', collect: true },
      { id: 'npc-archivist', label: '檔案管理員', x: 46, y: 47, event: 'ib:talk', detail: { npc: 'archivist' }, collect: false },
    ]),
  },
  {
    id: 'school',
    label: '教室',
    image: SCENE_ASSETS.school,
    hotspots: Object.freeze([
      { id: 'npc-student', label: '接受訪談的學生', x: 24, y: 60, event: 'ib:talk', detail: { npc: 'student' }, collect: false },
      { id: 'npc-teacher', label: '試辦教師', x: 66, y: 42, event: 'ib:talk', detail: { npc: 'teacher' }, collect: false },
    ]),
  },
]);

/** 建立引擎實例（不依賴全域環境，便於測試注入 DOM stub）。 */
export function createScene2D() {
  const FADE_MS = 200; // 淡出、淡入各約 200ms，整體過場約 400ms

  let rootEl = null;
  let stageEl = null;
  let bgEl = null;
  let spotsEl = null;
  let currentId = null;
  let busy = false;

  /** 已收集的證物熱點 id（防重複派發 'scene:item'）。 */
  const collected = new Set();
  /** sceneId -> tab 按鈕，供切換時更新高亮。 */
  const tabButtons = new Map();

  /** 建立元素的小工具。 */
  function makeEl(tag, className, text) {
    const el = globalThis.document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  /** 動態載入 scene2d.css（DOM 全部動態建立的一環）。 */
  function ensureStyles() {
    const doc = globalThis.document;
    if (doc.querySelector('link[data-ib-scene2d]')) return;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/scene2d.css';
    link.setAttribute('data-ib-scene2d', '');
    const head = doc.head || doc.body;
    if (head && head.appendChild) head.appendChild(link);
  }

  /** 頂部落款風格的場景 tabs。 */
  function buildTabs() {
    const nav = makeEl('nav', 'ib2d-tabs');
    nav.setAttribute('aria-label', '場景切換');
    for (const scene of IB_SCENES) {
      const btn = makeEl('button', 'ib2d-tab', scene.label);
      btn.type = 'button';
      btn.setAttribute('data-scene', scene.id);
      btn.addEventListener('click', () => {
        goTo(scene.id);
      });
      nav.appendChild(btn);
      tabButtons.set(scene.id, btn);
    }
    return nav;
  }

  function updateTabs() {
    for (const [id, btn] of tabButtons) {
      const active = id === currentId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    }
  }

  /** 依目前 collected 狀態渲染某場景的背景圖與熱點按鈕。 */
  function renderScene(scene) {
    bgEl.src = scene.image;
    bgEl.alt = `${scene.label}場景插畫`;
    spotsEl.replaceChildren();
    for (const spot of scene.hotspots) {
      const done = spot.collect && collected.has(spot.id);
      const btn = makeEl('button', 'ib2d-hotspot');
      btn.type = 'button';
      btn.style.left = `${spot.x}%`;
      btn.style.top = `${spot.y}%`;
      btn.setAttribute('data-hotspot', spot.id);
      btn.setAttribute('data-label', spot.label);
      btn.setAttribute(
        'aria-label',
        spot.collect && done ? `${spot.label}（已收集）` : spot.label,
      );
      if (done) btn.classList.add('is-collected');
      const badge = makeEl('span', 'ib2d-badge', '已收集');
      btn.appendChild(badge);
      btn.addEventListener('click', () => {
        onHotspotClick(scene, spot, btn);
      });
      spotsEl.appendChild(btn);
    }
  }

  /** 熱點點擊：派發對應事件；證物類熱點具防重複收集邏輯。 */
  function onHotspotClick(scene, spot, btn) {
    const win = globalThis.window;
    if (spot.event === 'scene:item') {
      if (spot.collect) {
        if (collected.has(spot.id)) return; // 已收集，不再重複派發
        collected.add(spot.id);
        btn.classList.add('is-collected');
        btn.setAttribute('aria-label', `${spot.label}（已收集）`);
      }
      win.dispatchEvent(new CustomEvent('scene:item', { detail: spot.detail }));
      return;
    }
    // ib:talk 可重複觸發；ib:board 不帶 detail。
    const init = spot.detail == null ? undefined : { detail: spot.detail };
    win.dispatchEvent(new CustomEvent(spot.event, init));
  }

  /** 切換場景：淡出→換內容→淡入，並派發 'ib:scene-change'。回傳是否成功。 */
  function goTo(sceneId) {
    const scene = IB_SCENES.find((s) => s.id === sceneId);
    if (!scene) return false;
    if (busy) return false; // 過場進行中，忽略新的切換請求
    currentId = sceneId;
    updateTabs();
    globalThis.window.dispatchEvent(
      new CustomEvent('ib:scene-change', { detail: { scene: sceneId } }),
    );
    if (stageEl) {
      busy = true;
      stageEl.classList.add('is-fading');
      globalThis.setTimeout(() => {
        renderScene(scene);
        stageEl.classList.remove('is-fading');
        busy = false;
      }, FADE_MS);
    }
    return true;
  }

  /** 重設證物收集狀態（供重玩）。 */
  function resetCollect() {
    collected.clear();
    const scene = IB_SCENES.find((s) => s.id === currentId);
    if (scene && spotsEl) renderScene(scene);
  }

  /** 初始化：建立全部 DOM 並掛進 hostEl，隨後自動前往 'hub'。 */
  function mount(hostEl) {
    ensureStyles();
    currentId = null;
    busy = false;
    tabButtons.clear();

    rootEl = makeEl('div', 'ib2d');
    rootEl.appendChild(buildTabs());

    stageEl = makeEl('div', 'ib2d-stage');
    stageEl.classList.add('is-fading'); // 初始為淡出狀態，首次渲染後淡入
    bgEl = makeEl('img', 'ib2d-bg');
    spotsEl = makeEl('div', 'ib2d-hotspots');
    stageEl.appendChild(bgEl);
    stageEl.appendChild(spotsEl);
    rootEl.appendChild(stageEl);

    if (typeof hostEl.replaceChildren === 'function') {
      hostEl.replaceChildren(rootEl);
    } else {
      hostEl.textContent = '';
      hostEl.appendChild(rootEl);
    }

    goTo('hub');
    return api;
  }

  const api = {
    mount,
    goTo,
    resetCollect,
    get current() {
      return currentId;
    },
  };
  return api;
}

// 瀏覽器環境下掛到全域，供 app.js／index.html 整合階段取用。
if (typeof window !== 'undefined') {
  window.IBScene2D = createScene2D();
}