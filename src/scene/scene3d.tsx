/**
 * scene3d.ts — 幻覺調查局 真 3D 場景引擎（TypeScript 版，由 scene3d.js 遷移）
 *
 * 用 Three.js 把三個調查場景建成可環繞、可漫遊的 3D 房間（BoxGeometry／
 * PlaneGeometry 建模）：深色牆＋木地板＋書櫃＋桌幾＋Old CRT 電腦＋證據板，
 * 角色立繪以 PlaneGeometry＋webp 貼圖做成站在房間裡的 3D 立牌。
 * 熱點即房間中的 3D 物件，raycast 點擊；Hover 時 emissive 提亮＋游標變化
 * ＋HTML tooltip 跟隨。樣式位於 scene3d.css，所有 DOM 皆執行期動態建立。
 *
 * 對外 API（掛在 window.IBScene3D，與 scene2d.js／scene25d.js 完全同接口）：
 *   mount(hostEl)   初始化引擎並建立 DOM，完成後自動前往 'hub'
 *   goTo(sceneId)   切換場景（淡出→重建房間→淡入約 400ms），派發 'ib:scene-change'
 *   current         目前場景 id（唯讀 getter）
 *   resetCollect()  重設證物收集狀態，供重玩使用
 *
 * 事件契約（派發於 window，與 scene2d.js／scene25d.js 完全一致）：
 *   'scene:item'      detail 為證物 id（'report' / 'archive' / 'catalog'），
 *                     同一證物收集後不再重複派發
 *   'ib:talk'         detail 為 { npc: 'instructor' | 'archivist' | 'student' | 'teacher' }
 *   'ib:board'        案件證據板（不帶 detail）
 *   'ib:roundtable'   圓桌訪談（hub 房間的圓桌熱點，不帶 detail、可重複觸發）
 *   'ib:reportlab'    AI 報告模擬 Lab（hub 房間的 CRT 終端機熱點，不帶 detail、可重複觸發）
 *   'ib:scene-change' detail 為 { scene: <sceneId> }
 *
 * 雙模式攝影機：
 *   （a）環繞模式（預設）：OrbitControls 繞房間中心環繞，限制角度與距離；
 *   （b）第一人稱模式：右上角按鈕切換，PointerLock＋WASD 漫遊（活動範圍
 *        限在房內），Esc 解除鎖定即自動回到環繞模式。畫面中央顯示十字準星；
 *        朝向某熱點（3 世界單位內、視角偏離不超過 30 度）時顯示「按 E」提示，
 *        按 E 與點擊走同一條 activate 路徑。
 *
 * 效能與降級：renderer.setAnimationLoop 迴圈、pixelRatio 上限 1.7、
 * ResizeObserver 自適應；無 WebGL 或 three 載入失敗時，自動降級為
 * 純 img＋按鈕（功能與事件完全不變）。
 *
 * 純邏輯（場景／熱點定義、房內邊界檢查、收集狀態機、事件映射）皆為具名
 * export，不依賴 three 與 DOM，可供 node 端測試直接驗證；three 渲染延遲
 * 到 mount 才以動態 import('three')（bare specifier，vite 由 node_modules
 * 解析）初始化。
 *
 * 型別說明：與整合層共用的契約（SceneEngine 等）自 src/types.ts 以
 * import type 引入；three 為執行期動態 import（無 WebGL 時自動降級），
 * 因此內部以寬鬆型別承載，不影響行為。
 */
import type { EvidenceId, NpcId, SceneEngine } from '../types.tsx';

/**
 * 3D 熱點定義（scene3d 內部形態：pos 為世界座標，與 types.ts 的通用
 * Hotspot 不同；pctX／pctY 供無 WebGL 降級路徑使用）。
 */
export interface Hotspot3D {
  id: string;
  label: string;
  /** 造型種類：paper／board／standee／marker／folder／binder。 */
  kind: string;
  /** 立牌熱點的角色 id（kind 為 'standee' 時使用）。 */
  npc?: NpcId;
  pos: number[];
  pctX: number;
  pctY: number;
  event: string;
  /** 事件 detail：證物 id、{ npc } 或 null（不帶 detail）。 */
  detail: EvidenceId | { npc: NpcId } | null;
  collect: boolean;
}

/** 3D 場景定義（id／中文標籤／插畫路徑／熱點清單）。 */
export interface Scene3D {
  id: string;
  label: string;
  image: string;
  hotspots: readonly Hotspot3D[];
}

/** 收集狀態機閘道形態（createCollectGate 回傳）。 */
export interface CollectGate {
  has(id: string): boolean;
  claim(id: string): boolean;
  reset(): void;
}

/** 資產路徑表：以內部常數維護，不 import manifest。 */
export const SCENE_ART_3D = Object.freeze({
  hub: '/assets/scenes/hub.webp',
  archive: '/assets/scenes/archive.webp',
  school: '/assets/scenes/school.webp',
});

/** 角色立繪（3D 立牌貼圖）。 */
export const CHAR_ART_3D = Object.freeze({
  instructor: '/assets/characters/instructor-full.webp',
  archivist: '/assets/characters/instructor.webp',
  student: '/assets/characters/student.webp',
  teacher: '/assets/characters/teacher.webp',
});

/**
 * 房間尺寸（世界單位）：寬 12（x：-6～6）、深 10（z：-5～5）、高 4。
 * margin 為熱點與第一人稱活動範圍的留邊；熱點座標必須落在房內。
 */
export const ROOM_3D = Object.freeze({
  halfWidth: 6,
  halfDepth: 5,
  height: 4,
  margin: 0.7,
  eyeHeight: 1.6,
});

/**
 * 場景與熱點定義（純資料結構，事件語意與 scene25d.js 的 IB_SCENES25D 一致）。
 * pos 為熱點在房間中的 3D 座標（世界單位）；pctX／pctY 為無 WebGL 降級
 * 路徑時疊在插畫上的百分比座標（沿用 scene25d.js 的數值）；
 * event 欄位決定觸發時派發的事件；collect 為 true 的熱點具防重複收集邏輯。
 */
export const IB_SCENES3D: readonly Scene3D[] = Object.freeze([
  {
    id: 'hub',
    label: '調查局本部',
    image: SCENE_ART_3D.hub,
    hotspots: Object.freeze<readonly Hotspot3D[]>([
      { id: 'report', label: '調查電腦（上傳論文）', kind: 'paper', pos: [-0.9, 1.12, 0.5], pctX: 57, pctY: 80, event: 'scene:item', detail: 'report', collect: false },
      { id: 'npc-instructor', label: '鄭教官', kind: 'standee', npc: 'instructor', pos: [-3.2, 1.0, -1.2], pctX: 27, pctY: 42, event: 'ib:talk', detail: { npc: 'instructor' }, collect: false },
      { id: 'roundtable', label: '圓桌訪談', kind: 'marker', pos: [0, 0.78, 2.8], pctX: 44, pctY: 88, event: 'ib:roundtable', detail: null, collect: false },
    ]),
  },
  {
    id: 'archive',
    label: '資料室',
    image: SCENE_ART_3D.archive,
    hotspots: Object.freeze<readonly Hotspot3D[]>([
      { id: 'archive', label: '校內試辦紀錄', kind: 'folder', pos: [-0.8, 1.12, 0.7], pctX: 38, pctY: 72, event: 'scene:item', detail: 'archive', collect: true },
      { id: 'catalog', label: '正式出版資料清單', kind: 'binder', pos: [3.4, 1.95, -4.55], pctX: 60, pctY: 28, event: 'scene:item', detail: 'catalog', collect: true },
      { id: 'libcomputer', label: '圖書館電腦（採證結果）', kind: 'paper', pos: [-2.6, 1.12, 0.9], pctX: 28, pctY: 62, event: 'scene:item', detail: 'library-result', collect: false },
      { id: 'npc-archivist', label: '檔案管理員', kind: 'standee', npc: 'archivist', pos: [2.6, 1.0, -1.4], pctX: 46, pctY: 47, event: 'ib:talk', detail: { npc: 'archivist' }, collect: false },
    ]),
  },
  {
    id: 'school',
    label: '教室',
    image: SCENE_ART_3D.school,
    hotspots: Object.freeze<readonly Hotspot3D[]>([
      { id: 'blackboard', label: '黑板（逐段核對）', kind: 'board', pos: [0, 2.4, -4.78], pctX: 50, pctY: 32, event: 'ib:board', detail: null, collect: false },
      { id: 'npc-student', label: '接受訪談的學生', kind: 'standee', npc: 'student', pos: [-2.4, 1.0, 0.6], pctX: 24, pctY: 60, event: 'ib:talk', detail: { npc: 'student' }, collect: false },
      { id: 'npc-teacher', label: '試辦教師', kind: 'standee', npc: 'teacher', pos: [2.0, 1.0, -3.0], pctX: 66, pctY: 42, event: 'ib:talk', detail: { npc: 'teacher' }, collect: false },
    ]),
  },
]);

/**
 * 熱點座標是否落在房內（純函數，可供測試）：
 * 以 wallClearance（牆面留距）判斷是否穿牆——掛在牆上的熱點（證據板、
 * 層架資料夾）貼牆但仍在牆面內側；y 介於地板與天花板之間。
 */
export function isInsideRoom(pos: unknown, room = ROOM_3D) {
  if (!Array.isArray(pos) || pos.length !== 3) return false;
  const [x, y, z] = pos;
  if (![x, y, z].every((v) => Number.isFinite(v))) return false;
  const clearance = 0.15;
  return (
    Math.abs(x) <= room.halfWidth - clearance &&
    Math.abs(z) <= room.halfDepth - clearance &&
    y >= 0.3 &&
    y <= room.height - 0.3
  );
}

/**
 * 證物收集狀態機（純邏輯，可供測試）。
 * claim(id)：未收集過回傳 true 並記為已收集；已收集回傳 false。
 */
export function createCollectGate(): CollectGate {
  const collected = new Set();
  return {
    has(id) {
      return collected.has(id);
    },
    claim(id) {
      if (collected.has(id)) return false;
      collected.add(id);
      return true;
    },
    reset() {
      collected.clear();
    },
  };
}

/**
 * 熱點觸發的事件映射（純函數，可供測試）。
 * 回傳 null 表示不派發（已收集過的證物）；否則回傳
 * { type, detail }，detail 為 undefined 時派發不帶 detail 的事件。
 */
export function activateHotspot(
  spot: Hotspot3D,
  gate: CollectGate,
): { type: string; detail: unknown } | null {
  if (spot.event === 'scene:item') {
    if (spot.collect) {
      if (!gate.claim(spot.id)) return null; // 已收集，不再重複派發
    }
    return { type: 'scene:item', detail: spot.detail };
  }
  // ib:talk／ib:board／ib:roundtable／ib:reportlab 皆可重複觸發；後三者不帶 detail。
  return { type: spot.event, detail: spot.detail == null ? undefined : spot.detail };
}

/**
 * 第一人稱瞄準判斷（純函數，可供測試）：熱點是否在互動範圍內且對準視線。
 * camPos／camDir／targetPos 皆為 [x, y, z] 陣列；camDir 視為已正規化的
 * 攝影機前方向量。maxDist 為最大距離（預設 3 世界單位）；cosLimit 為視線
 * 與熱點方向夾角的餘弦下限（預設 30 度）。貼在熱點上（距離趨近 0）視為對準。
 */
export function isAimedAt(
  camPos: number[],
  camDir: number[],
  targetPos: number[],
  opts: { maxDist?: number; cosLimit?: number } = {},
) {
  const valid = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
  if (!valid(camPos) || !valid(camDir) || !valid(targetPos)) return false;
  const maxDist = Number.isFinite(opts.maxDist) ? opts.maxDist : 3;
  const cosLimit = Number.isFinite(opts.cosLimit) ? opts.cosLimit : Math.cos((30 * Math.PI) / 180);
  const dx = targetPos[0] - camPos[0];
  const dy = targetPos[1] - camPos[1];
  const dz = targetPos[2] - camPos[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist > maxDist) return false;
  if (dist < 1e-4) return true;
  const dot = (dx * camDir[0] + dy * camDir[1] + dz * camDir[2]) / dist;
  return dot >= cosLimit;
}

/** 建立引擎實例（mount 前不接觸 DOM／three，便於測試）。 */
export function createScene3D() {
  const FADE_MS = 200; // 淡出、淡入各約 200ms，整體過場約 400ms
  const ORBIT_TARGET = { x: 0, y: 1.3, z: -0.4 };
  const ORBIT_POS = { x: 3.4, y: 3.1, z: 7.6 };
  const FP_SPEED = 2.8; // 第一人稱移動速度（世界單位／秒）
  const LOOK_SENS = 0.0024;

  const gate = createCollectGate();

  let hostEl = null;
  let rootEl = null;
  let stageEl = null;
  let fadeEl = null;
  let tooltipEl = null;
  let hintEl = null;
  let modeBtn = null;
  let teachBtn = null;
  let crosshairEl = null;
  let epromptEl = null; // 第一人稱「按 E」提示（準星下方）
  let currentId = null;
  let busy = false;
  let ready = false; // three 場景已建好
  let fellBack = false; // 已降級為純 DOM 呈現

  /** sceneId -> tab 按鈕，供切換時更新高亮。 */
  const tabButtons = new Map();

  /** three 相關狀態（mount 後才以動態 import 初始化，故以寬鬆型別承載）。 */
  let THREE: any = null;
  let renderer = null;
  let camera = null;
  let sceneRoot = null;
  let controls = null; // OrbitControls（環繞模式）
  let roomGroup = null; // 目前房間（含熱點），換場景時整組重建
  let hotMeshes = []; // 具 userData.hotspot 的 raycast 目標
  let hoverMesh = null;
  let raycaster = null;
  let pointer = { x: 0, y: 0 }; // NDC 座標（環繞模式）
  let pointerClient = { x: 0, y: 0 }; // 用戶端座標（tooltip 跟隨）
  let loader = null;
  const textureCache = new Map();

  /** 第一人稱狀態。 */
  let fpWanted = false; // 使用者已切到第一人稱模式
  let fpLocked = false; // PointerLock 已鎖定
  let fpYaw = 0;
  let fpPitch = 0;
  const keys = Object.create(null);

  /* ── DOM 工具 ─────────────────────────────────────── */

  /** 建立 DOM 元素；回傳寬鬆形態供掛自訂屬性（如 fallback 的 _img／_spots）。 */
  function makeEl(tag: string, className?: string, text?: string): any {
    const el = globalThis.document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  /** 樣式改由 main.ts 靜態 import './scene/scene3d.css'（vite 處理），此處保留空函式避免呼叫端改動。 */
  function ensureStyles() {
    /* no-op：CSS 由建置層載入 */
  }

  /** 派發 window 事件（無 DOM 環境下安全地略過）。 */
  function emit(type: string, detail?: unknown) {
    const win = globalThis.window;
    if (!win || !win.dispatchEvent || typeof CustomEvent !== 'function') return;
    win.dispatchEvent(detail === undefined ? new CustomEvent(type) : new CustomEvent(type, { detail }));
  }

  /* ── 頂部 tabs（DOM，兩條渲染路徑共用） ───────────── */

  function buildTabs() {
    const nav = makeEl('nav', 'ib3d-tabs');
    nav.setAttribute('aria-label', '場景切換');
    for (const scene of IB_SCENES3D) {
      const btn = makeEl('button', 'ib3d-tab', scene.label);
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

  /* ── 熱點觸發（事件契約與收集防重複，兩條路徑共用） ── */

  function activate(spot: Hotspot3D, onCollect?: (s: Hotspot3D) => void) {
    const action = activateHotspot(spot, gate);
    if (!action) return; // 已收集，不再派發
    if (action.detail === undefined) emit(action.type);
    else emit(action.type, action.detail);
    if (spot.collect && onCollect) onCollect(spot);
  }

  /* ── 過場與場景套用 ───────────────────────────────── */

  function applyScene(scene: Scene3D) {
    if (ready) applyScene3D(scene);
    else if (fellBack) applySceneFallback(scene);
    // three 仍在初始化時：記住 currentId，初始化完成後會套用。
  }

  function goTo(sceneId: string) {
    const scene = IB_SCENES3D.find((s) => s.id === sceneId);
    if (!scene) return false;
    if (busy) return false; // 過場進行中，忽略新的切換請求
    currentId = sceneId;
    updateTabs();
    emit('ib:scene-change', { scene: sceneId });
    if (stageEl && !fellBack) {
      busy = true;
      fadeEl.classList.add('is-on');
      globalThis.setTimeout(() => {
        applyScene(scene);
        fadeEl.classList.remove('is-on');
        busy = false;
      }, FADE_MS);
    } else if (stageEl) {
      applyScene(scene);
    }
    return true;
  }

  function resetCollect() {
    gate.reset();
    const scene = IB_SCENES3D.find((s) => s.id === currentId);
    if (!scene) return;
    if (ready) applyScene3D(scene);
    else if (fellBack) applySceneFallback(scene);
  }

  /* ── WebGL 偵測與 three 初始化 ────────────────────── */

  function hasWebGL() {
    try {
      const canvas = globalThis.document.createElement('canvas');
      return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
    } catch {
      return false;
    }
  }

  async function initThree() {
    if (!hasWebGL()) {
      buildFallback();
      return;
    }
    // three 以 bare specifier 動態 import（vite 由 node_modules 解析；
    // 無 WebGL／載入失敗時自動降級，故維持原 JS 的動態載入形態）。
    let orbit: any = null;
    try {
      THREE = await import('three');
      orbit = await import('three/addons/controls/OrbitControls.js');
    } catch {
      buildFallback();
      return;
    }
    try {
      setup3D(orbit.OrbitControls);
    } catch (e) {
      (window as any).__ib3dErr = String((e as Error)?.stack || e);
      // setup3D 可能在 ready=true 之後才抛（applyScene3D 等）——先清 ready，
      // 否則 buildFallback 的 ready 守衛会让降級路徑永远进不去。
      ready = false;
      try {
        buildFallback();
      } catch (e2) {
        (window as any).__ib3dErr2 = String((e2 as Error)?.stack || e2);
      }
    }
  }

  function setup3D(OrbitControlsClass: any) {
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    stageEl.appendChild(renderer.domElement);

    sceneRoot = new THREE.Scene();
    sceneRoot.background = new THREE.Color(0x102028);
    sceneRoot.fog = new THREE.Fog(0x102028, 10, 22);
    camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 60);
    camera.position.set(ORBIT_POS.x, ORBIT_POS.y, ORBIT_POS.z);

    // 打光：冷環境光＋暖陽光＋室內重點燈，呼應舊 scene.js 的調查室氛圍。
    sceneRoot.add(new THREE.HemisphereLight(0xc8e3e7, 0x614b3e, 1.6));
    const key = new THREE.DirectionalLight(0xffd5a1, 2.4);
    key.position.set(-3, 7, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    sceneRoot.add(key);
    const warm = new THREE.PointLight(0xffb76e, 14, 9);
    warm.position.set(1.6, 2.7, -1.2);
    sceneRoot.add(warm);

    controls = new OrbitControlsClass(camera, renderer.domElement);
    controls.target.set(ORBIT_TARGET.x, ORBIT_TARGET.y, ORBIT_TARGET.z);
    controls.enablePan = false;
    controls.minDistance = 4.5;
    controls.maxDistance = 11;
    controls.minPolarAngle = 0.95;
    controls.maxPolarAngle = 1.52;
    controls.minAzimuthAngle = -1.1;
    controls.maxAzimuthAngle = 1.1;
    controls.update();

    raycaster = new THREE.Raycaster();
    loader = new THREE.TextureLoader();

    bindPointer(renderer.domElement);
    observeResize();
    ready = true;

    const pending = IB_SCENES3D.find((s) => s.id === currentId);
    if (pending) applyScene3D(pending);
    updateSize();
    renderer.setAnimationLoop(loop);
  }

  /* ── three 建模工具 ───────────────────────────────── */

  function mat(color, roughness = 0.95, extra = null) {
    const m = new THREE.MeshStandardMaterial({ color, roughness });
    if (extra) Object.assign(m, extra);
    return m;
  }

  function box(w, h, d, m, x, y, z, rotY = 0, parent = roomGroup) {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y, z);
    o.rotation.y = rotY;
    o.castShadow = true;
    o.receiveShadow = true;
    parent.add(o);
    return o;
  }

  /** 牆面／天花板：朝內的單面平面（環繞模式從外側看穿、內側可見）。 */
  function panel(w, h, m, pos, rot) {
    const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    o.position.set(...pos);
    if (rot) o.rotation.set(...rot);
    o.receiveShadow = true;
    roomGroup.add(o);
    return o;
  }

  /** 以 CanvasTexture 畫繁體中文吊牌（金框深底，同舊 scene.js 風格）。 */
  function makeSign(text, w = 1.5, h = 0.38) {
    const c = globalThis.document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#172f37';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#dab879';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, 506, 122);
    ctx.fillStyle = '#f1e6cc';
    ctx.font = 'bold 54px "Noto Serif TC", "PMingLiU", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
    m.userData.canvasMap = true;
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  }

  function loadTexture(url) {
    if (textureCache.has(url)) return Promise.resolve(textureCache.get(url));
    return new Promise((resolve) => {
      loader.load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          textureCache.set(url, tex);
          resolve(tex);
        },
        undefined,
        () => resolve(null), // 載入失敗：維持幾何體本體色，不中斷流程
      );
    });
  }

  /** 登記熱點：記錄基準 emissive，Hover 時提亮用。 */
  function registerHotspot(mesh: any, spot: Hotspot3D) {
    mesh.userData.hotspot = spot;
    if (mesh.material && 'emissiveIntensity' in mesh.material) {
      mesh.userData.baseEmissiveIntensity = mesh.material.emissiveIntensity;
    }
    hotMeshes.push(mesh);
  }

  /** 已收集的證物：變暗、停止提亮（不再派發事件）。 */
  function dimCollected(mesh: any) {
    if (!mesh.material || !('emissiveIntensity' in mesh.material)) return;
    mesh.material.emissiveIntensity = 0.02;
    if (mesh.material.color) mesh.material.color.lerp(new THREE.Color(0x5a6560), 0.45);
    mesh.userData.baseEmissiveIntensity = 0.02;
  }

  /** 角色 3D 立牌：立繪貼圖平面＋底座，站在房間裡、側面看得出厚度感。 */
  function addStandee(spot: Hotspot3D, x: number, z: number, facing: number) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = facing;

    // 底座：深色圓台，強化「立牌」的實體感。
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.5, 0.09, 24),
      mat(0x16262c, 0.8),
    );
    base.position.y = 0.045;
    base.receiveShadow = true;
    group.add(base);

    // 立繪平面：透明 webp 貼圖，固定朝向前方（側面可辨識是站在房裡）。
    const boardMat = mat(0xffffff, 0.85, {
      transparent: true,
      alphaTest: 0.35,
      emissive: new THREE.Color(0xc9a959),
      emissiveIntensity: 0.06,
      side: THREE.DoubleSide,
    });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.78), boardMat);
    board.position.y = 0.09 + 0.89;
    board.castShadow = true;
    group.add(board);

    // 繁體中文名牌：立牌前方的落地小牌。
    const sign = makeSign(spot.label, 1.1, 0.28);
    sign.position.set(0, 0.24, 0.42);
    sign.rotation.x = -0.28;
    group.add(sign);

    roomGroup.add(group);
    loadTexture(CHAR_ART_3D[spot.npc] || '').then((tex) => {
      if (!tex || !boardMat) return;
      boardMat.map = tex;
      boardMat.color.set(0xffffff);
      boardMat.needsUpdate = true;
    });
    registerHotspot(board, spot);
    if (spot.collect && gate.has(spot.id)) dimCollected(board);
    return board;
  }

  /** 桌幾：木桌面＋四隻深色桌腳。 */
  function addDesk(x, z, w = 3, d = 1.4, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    roomGroup.add(g);
    const top = box(w, 0.12, d, mat(0x8a6045, 0.8), 0, 0.95, 0, 0, g);
    for (const sx of [-w / 2 + 0.18, w / 2 - 0.18]) {
      for (const sz of [-d / 2 + 0.16, d / 2 - 0.16]) {
        box(0.14, 0.9, 0.14, mat(0x16262c), sx, 0.45, sz, 0, g);
      }
    }
    return top;
  }

  /** Old CRT 電腦：深色機殼＋微光螢幕。 */
  function addCRT(x, y, z, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    roomGroup.add(g);
    box(0.82, 0.66, 0.72, mat(0x2b3d42, 0.7), 0, 0.36, 0, 0, g); // 機殼（含梯形感）
    box(0.62, 0.5, 0.4, mat(0x22333a, 0.7), 0, 0.34, -0.2, 0, g); // 顯像管尾巴
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.6, 0.44),
      mat(0x769b9b, 0.3, { emissive: new THREE.Color(0x5f8a86), emissiveIntensity: 0.55 }),
    );
    screen.position.set(0, 0.38, 0.365);
    g.add(screen);
    box(0.72, 0.06, 0.5, mat(0x16262c), 0, 0.02, 0.1, 0, g); // 底座
    g.userData.screen = screen; // 供熱點系統把螢幕登記為互動目標
    return g;
  }

  /** 書櫃／書牆：木框＋數列彩色書脊。 */
  function addShelf(x, y, z, w = 1.8, h = 2.6, rotY = 0, fill = true) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    roomGroup.add(g);
    const wood = mat(0x74513a, 0.9);
    box(w, 0.08, 0.42, wood, 0, 0, 0, 0, g);
    box(w, 0.08, 0.42, wood, 0, h, 0, 0, g);
    box(0.08, h, 0.42, wood, -w / 2, h / 2, 0, 0, g);
    box(0.08, h, 0.42, wood, w / 2, h / 2, 0, 0, g);
    box(w, h, 0.05, mat(0x1c3038), 0, h / 2, -0.2, 0, g); // 背板
    if (!fill) return g;
    const rows = Math.max(2, Math.round(h / 0.75));
    for (let r = 0; r < rows; r++) {
      const shelfY = (h / rows) * r;
      box(w, 0.06, 0.42, wood, 0, shelfY + 0.55, 0, 0, g);
      let bx = -w / 2 + 0.18;
      let i = 0;
      while (bx < w / 2 - 0.2) {
        const bw = 0.12 + ((r * 7 + i * 5) % 3) * 0.05;
        const bh = 0.4 + ((r + i) % 3) * 0.06;
        const colors = [0x6f8d81, 0xb98264, 0xbda16c, 0x8a5a4a, 0x4f6b70];
        box(bw, bh, 0.3, mat(colors[(r * 3 + i) % colors.length], 0.9), bx, shelfY + 0.58 + bh / 2, 0.02, 0, g);
        bx += bw + 0.05;
        i += 1;
      }
    }
    return g;
  }

  /** 檔案櫃：一排深色鐵櫃。 */
  function addCabinets(x, z, count = 3, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    roomGroup.add(g);
    for (let i = 0; i < count; i++) {
      const off = (i - (count - 1) / 2) * 0.95;
      box(0.88, 1.7, 0.62, mat(0x3c4c4a, 0.7), off, 0.85, 0, 0, g);
      for (let d = 0; d < 3; d++) {
        box(0.7, 0.02, 0.02, mat(0xd6a967, 0.5), off, 0.45 + d * 0.5, 0.32, 0, g); // 拉手
      }
    }
    return g;
  }

  /** 房間外殼：木地板＋朝內單面牆＋天花板＋踢腳。 */
  function addShell(wallColor = 0x344d54) {
    box(12, 0.2, 10, mat(0x55443c, 0.95), 0, -0.1, 0); // 木地板
    const wall = mat(wallColor, 0.98, { side: THREE.FrontSide });
    panel(12, 4, wall, [0, 2, -5], null); // 後牆（朝 +z）
    panel(12, 4, wall, [0, 2, 5], [0, Math.PI, 0]); // 前牆（朝 -z）
    panel(10, 4, wall, [-6, 2, 0], [0, Math.PI / 2, 0]); // 左牆
    panel(10, 4, wall, [6, 2, 0], [0, -Math.PI / 2, 0]); // 右牆
    panel(12, 10, mat(0x1a2e36, 1), [0, 4, 0], [Math.PI / 2, 0, 0]); // 天花板（朝下）
    // 踢腳：沿牆一線深色木條。
    box(12, 0.18, 0.08, mat(0x16262c), 0, 0.09, -4.96);
    box(0.08, 0.18, 10, mat(0x16262c), -5.96, 0.09, 0);
    box(0.08, 0.18, 10, mat(0x16262c), 5.96, 0.09, 0);
  }

  /** 裝飾畫框：把場景插畫裱框掛上牆（加分項，貼圖載入失敗時保有空框）。 */
  function addFramedArt(url, x, y, z, w = 1.5, h = 0.95, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    roomGroup.add(g);
    box(w + 0.14, h + 0.14, 0.06, mat(0x8a6045, 0.7), 0, 0, 0, 0, g);
    const artMat = mat(0x22404a, 0.9);
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), artMat);
    art.position.z = 0.035;
    g.add(art);
    loadTexture(url).then((tex) => {
      if (!tex || !artMat) return;
      artMat.map = tex;
      artMat.color.set(0xffffff);
      artMat.needsUpdate = true;
    });
    return g;
  }

  /** 地毯：暖色圓角感平面，柔化房間。 */
  function addRug(x, z, w = 3.6, d = 2.6, color = 0x6b4a3a) {
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(color, 1));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(x, 0.012, z);
    rug.receiveShadow = true;
    roomGroup.add(rug);
  }

  /* ── 三個房間的佈置（動線：入口在前、主角後、立牌兩側） ── */

  function buildHub(scene: Scene3D) {
    addShell(0x344d54);
    addRug(0, 0.2, 4.2, 3);

    // 局長桌（房間中央偏前）＋桌上文件與 CRT。
    addDesk(0, 0.4, 3.2, 1.5);
    const spotOf = (id) => scene.hotspots.find((s) => s.id === id);

    // 『AI 採購報告』：桌面上一疊泛白文件（微光提示可點擊）。
    const paper = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.035, 0.55),
      mat(0xe6d7b5, 0.9, { emissive: new THREE.Color(0xc9a959), emissiveIntensity: 0.16 }),
    );
    paper.position.set(...spotOf('report').pos);
    paper.rotation.y = -0.16;
    paper.castShadow = true;
    roomGroup.add(paper);
    for (let i = 0; i < 4; i++) {
      box(0.5, 0.004, 0.015, mat(0x8f887a), -0.9, paper.position.y + 0.02, 0.32 + i * 0.1, -0.16);
    }
    // 桌上紙疊純裝飾；上傳熱點挂在那台電腦（CRT 螢幕）上。
    const crt = addCRT(1.05, 1.01, 0.1, -0.35);
    const reportSpot = spotOf('report');
    if (reportSpot && crt.userData.screen) registerHotspot(crt.userData.screen, reportSpot);


    // 『圓桌訪談』：地毯前方的簡化圓桌（CylinderGeometry）＋發光標記＋吊牌。
    const rtSpot = spotOf('roundtable');
    const rt = new THREE.Group();
    rt.position.set(0, 0, 2.8);
    roomGroup.add(rt);
    const rtTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.85, 0.09, 28),
      mat(0x8a6045, 0.8, { emissive: new THREE.Color(0xc9a959), emissiveIntensity: 0.14 }),
    );
    rtTop.position.y = 0.74;
    rtTop.castShadow = true;
    rtTop.receiveShadow = true;
    rt.add(rtTop);
    const rtLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 0.7, 12), mat(0x16262c, 0.8));
    rtLeg.position.y = 0.36;
    rtLeg.castShadow = true;
    rt.add(rtLeg);
    // 三張小圓凳環繞圓桌。
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2 + 0.6;
      const sx = Math.cos(a) * 1.3;
      const sz = Math.sin(a) * 1.3;
      box(0.4, 0.09, 0.4, mat(0x74513a, 0.9), sx, 0.47, sz, 0, rt);
      box(0.1, 0.45, 0.1, mat(0x16262c, 0.8), sx, 0.23, sz, 0, rt);
    }
    // 桌面上方的懸浮金色發光標記（OctahedronGeometry），提示此處可互動。
    const rtMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.13),
      mat(0xc9a959, 0.4, { emissive: new THREE.Color(0xc9a959), emissiveIntensity: 0.6 }),
    );
    rtMarker.position.y = 1.32;
    rt.add(rtMarker);
    const rtSign = makeSign(rtSpot.label, 1.3, 0.3);
    rtSign.position.set(0, 1.72, 0);
    rt.add(rtSign);
    registerHotspot(rtTop, rtSpot);

    // 案件證據板已移除（使用者要求）

    // 『鄭教官』立牌。
    addStandee(spotOf('npc-instructor'), -3.2, -1.2, 0.55);

    // 側牆書櫃＋裝飾畫框。
    addShelf(-5.6, 0, -2.2, 2.2, 2.9, Math.PI / 2);
    addFramedArt(SCENE_ART_3D.hub, 4.2, 2.5, -4.9, 1.5, 0.9);
    addShelf(5.6, 0, -1.6, 2, 2.9, -Math.PI / 2);
  }

  function buildArchive(scene: Scene3D) {
    addShell(0x2f4a50);
    const spotOf = (id) => scene.hotspots.find((s) => s.id === id);

    // 書牆：後牆整面書櫃。
    addShelf(-4.2, 0, -4.72, 2.6, 3.2);
    addShelf(-1.4, 0, -4.72, 2.6, 3.2);
    addShelf(1.4, 0, -4.72, 2.6, 3.2);

    // 『正式出版資料清單』：右側高櫃層架上的金邊資料夾。
    const catalogSpot = spotOf('catalog');
    addShelf(5.6, 0, -3.4, 2.6, 3.2, -Math.PI / 2);
    const binder = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.62, 0.44),
      mat(0xaf704f, 0.85, { emissive: new THREE.Color(0xc9a959), emissiveIntensity: 0.2 }),
    );
    binder.position.set(...catalogSpot.pos);
    binder.castShadow = true;
    roomGroup.add(binder);
    const sign = makeSign('出版清單', 1.1, 0.28);
    sign.position.set(catalogSpot.pos[0] - 0.35, catalogSpot.pos[1] + 0.7, catalogSpot.pos[2] + 0.2);
    sign.rotation.y = -Math.PI / 2.4;
    roomGroup.add(sign);
    registerHotspot(binder, catalogSpot);

    // 檔案櫃一排。
    addCabinets(3.6, 1.8, 3, -Math.PI / 2);

    // 查閱桌＋『校內試辦紀錄』資料夾。
    addDesk(-0.8, 1.1, 2.6, 1.3);

    // 圖書館電腦：查閱桌上的 CRT＝採證結果熱點。
    const comp = addCRT(-0.8, 0.78, 1.1, 0.35);
    const libSpot = spotOf('libcomputer');
    if (libSpot && comp.userData.screen) registerHotspot(comp.userData.screen, libSpot);
    const folder = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.05, 0.46),
      mat(0xd6a967, 0.9, { emissive: new THREE.Color(0xc9a959), emissiveIntensity: 0.16 }),
    );
    folder.position.set(...spotOf('archive').pos);
    folder.rotation.y = 0.2;
    folder.castShadow = true;
    roomGroup.add(folder);
    box(0.55, 0.006, 0.4, mat(0xefe3c4, 0.9), -0.8, folder.position.y + 0.03, 0.7, 0.2);
    registerHotspot(folder, spotOf('archive'));
    addCRT(0.2, 1.01, 0.9, 0.5);

    // 『檔案管理員』立牌。
    addStandee(spotOf('npc-archivist'), 2.6, -1.4, -0.5);
    addRug(-0.6, 0.9, 3.2, 2.4, 0x53382e);
  }

  function buildSchool(scene: Scene3D) {
    addShell(0x3a5054);
    const spotOf = (id) => scene.hotspots.find((s) => s.id === id);

    // 黑板：後牆深綠板＋木框＋灰白筆跡吊牌。
    box(4.6, 1.9, 0.08, mat(0x6b5335, 0.9), 0, 2.15, -4.93);
    const chalkboard = new THREE.Mesh(
      new THREE.PlaneGeometry(4.3, 1.6),
      mat(0x27443c, 0.95),
    );
    chalkboard.position.set(0, 2.15, -4.88);
    roomGroup.add(chalkboard);
    // 黑板熱點：點黑板開逐段核對
    registerHotspot(chalkboard, spotOf('blackboard'));
    const chalkSign = makeSign('試辦班', 1.1, 0.3);
    chalkSign.position.set(-1.3, 2.5, -4.8);
    roomGroup.add(chalkSign);
    box(4.6, 0.08, 0.16, mat(0x6b5335, 0.9), 0, 1.14, -4.9); // 粉筆槽

    // 講台＋『試辦教師』立牌。
    box(1.1, 0.9, 0.6, mat(0x74513a, 0.9), 1.8, 0.45, -3.6);
    addStandee(spotOf('npc-teacher'), 2.0, -3.0, -2.6);

    // 學生課桌：兩排三張，面向黑板。
    for (const rowZ of [-1.2, 0.6, 2.4]) {
      for (const colX of [-3.4, -1.2, 1.0]) {
        addDesk(colX, rowZ, 1.3, 0.7);
        // 椅子。
        box(0.5, 0.08, 0.5, mat(0x8a6045, 0.9), colX, 0.5, rowZ + 0.85);
        box(0.08, 0.5, 0.08, mat(0x16262c), colX - 0.18, 0.25, rowZ + 0.85);
        box(0.08, 0.5, 0.08, mat(0x16262c), colX + 0.18, 0.25, rowZ + 0.85);
      }
    }

    // 『接受訪談的學生』立牌。
    addStandee(spotOf('npc-student'), -2.4, 0.6, 0.4);
    addFramedArt(SCENE_ART_3D.school, -5.9, 2.4, -1.5, 1.4, 0.9, Math.PI / 2);
    addRug(0, -2.6, 4.4, 2.2, 0x4a3a30);
  }

  const BUILDERS: Record<string, (scene: Scene3D) => void> = {
    hub: buildHub,
    archive: buildArchive,
    school: buildSchool,
  };

  /* ── three 渲染：重建房間、雙模式攝影機、raycast ──── */

  function disposeGroup(g: any) {
    if (!g) return;
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (m.map && m.userData && m.userData.canvasMap) m.map.dispose();
        m.dispose();
      }
    });
  }

  function applyScene3D(scene: Scene3D) {
    if (!ready) return;
    if (roomGroup) {
      sceneRoot.remove(roomGroup);
      disposeGroup(roomGroup);
    }
    roomGroup = new THREE.Group();
    hotMeshes = [];
    hoverMesh = null;
    sceneRoot.add(roomGroup);
    const builder = BUILDERS[scene.id];
    if (builder) builder(scene);
    for (const spot of scene.hotspots) {
      const mesh = hotMeshes.find((m) => m.userData.hotspot.id === spot.id);
      if (mesh && spot.collect && gate.has(spot.id)) dimCollected(mesh);
    }
    resetOrbitCamera();
    hideTooltip();
  }

  function resetOrbitCamera() {
    if (!camera || !controls) return;
    camera.position.set(ORBIT_POS.x, ORBIT_POS.y, ORBIT_POS.z);
    controls.target.set(ORBIT_TARGET.x, ORBIT_TARGET.y, ORBIT_TARGET.z);
    controls.update();
  }

  /* ── 第一人稱模式 ─────────────────────────────────── */

  function enterFP() {
    if (!ready || fpWanted) return;
    fpWanted = true;
    controls.enabled = false;
    fpYaw = 0;
    fpPitch = -0.05;
    camera.position.set(0, ROOM_3D.eyeHeight, 3.6);
    modeBtn.textContent = '返回環繞模式';
    modeBtn.classList.add('is-fp');
    hintEl.textContent = 'W A S D 移動．滑鼠環視．面向物件按 E 調查．Esc 退出';
    hintEl.classList.add('is-fp');
    crosshairEl.hidden = false;
    if (epromptEl) epromptEl.hidden = true;
    const canvas = renderer.domElement;
    if (canvas.requestPointerLock) {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => exitFP());
    } else {
      // 不支援 PointerLock 的環境：直接以滑鼠拖曳視角仍可用（略）。
      exitFP();
    }
  }

  function exitFP() {
    if (!fpWanted) return;
    fpWanted = false;
    fpLocked = false;
    for (const k of Object.keys(keys)) keys[k] = false;
    controls.enabled = true;
    resetOrbitCamera();
    modeBtn.textContent = '進入第一人稱';
    modeBtn.classList.remove('is-fp');
    hintEl.textContent = '拖曳環繞．滾輪縮放．WASD 走動．點擊物件調查';
    hintEl.classList.remove('is-fp');
    crosshairEl.hidden = true;
    if (epromptEl) epromptEl.hidden = true;
    hideTooltip();
  }

  function updateFP(dt) {
    // 視角：PointerLock 的 movementX/Y 已於 mousemove 處理，這裡套用 rotations。
    camera.rotation.order = 'YXZ';
    camera.rotation.y = fpYaw;
    camera.rotation.x = fpPitch;
    // 移動：WASD 沿 yaw 平面前進，限制在房內。
    const speed = FP_SPEED * Math.min(dt, 0.05);
    let dx = 0;
    let dz = 0;
    if (keys.w || keys.arrowup) dz -= 1;
    if (keys.s || keys.arrowdown) dz += 1;
    if (keys.a || keys.arrowleft) dx -= 1;
    if (keys.d || keys.arrowright) dx += 1;
    if (dx || dz) {
      const len = Math.hypot(dx, dz);
      dx /= len;
      dz /= len;
      const sin = Math.sin(fpYaw);
      const cos = Math.cos(fpYaw);
      const mx = (dx * cos - dz * sin) * speed;
      const mz = (dx * sin + dz * cos) * speed;
      const lim = { x: ROOM_3D.halfWidth - 0.8, z: ROOM_3D.halfDepth - 0.8 };
      camera.position.x = Math.max(-lim.x, Math.min(lim.x, camera.position.x + mx));
      camera.position.z = Math.max(-lim.z, Math.min(lim.z, camera.position.z + mz));
      camera.position.y = ROOM_3D.eyeHeight;
    }
  }

  /* ── 輸入：raycast、tooltip、鍵盤 ─────────────────── */

  function setEmissive(mesh: any, intensity: number) {
    if (!mesh || !mesh.material || !('emissiveIntensity' in mesh.material)) return;
    mesh.material.emissiveIntensity = intensity;
  }

  function showTooltip(text, clientX, clientY) {
    tooltipEl.textContent = text;
    tooltipEl.hidden = false;
    const rect = stageEl.getBoundingClientRect();
    let x = clientX - rect.left + 16;
    let y = clientY - rect.top + 18;
    x = Math.min(x, rect.width - tooltipEl.offsetWidth - 8);
    y = Math.min(y, rect.height - tooltipEl.offsetHeight - 8);
    tooltipEl.style.left = `${Math.max(4, x)}px`;
    tooltipEl.style.top = `${Math.max(4, y)}px`;
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.hidden = true;
  }

  function spotLabel(spot: Hotspot3D) {
    const done = spot.collect && gate.has(spot.id);
    return done ? `${spot.label}（已收集）` : spot.label;
  }

  function updateNdc(ev: { clientX: number; clientY: number }) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
    pointer.y = Math.max(-1, Math.min(1, -(((ev.clientY - rect.top) / rect.height) * 2 - 1)));
    pointerClient.x = ev.clientX;
    pointerClient.y = ev.clientY;
  }

  /** 以目前游標（環繞）或畫面中心（第一人稱）raycast 熱點。 */
  function pickHotspot(centerScreen: boolean): any {
    if (!raycaster || !hotMeshes.length) return null;
    if (centerScreen) raycaster.setFromCamera({ x: 0, y: 0 }, camera);
    else raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hotMeshes, false);
    return hits.length ? hits[0].object : null;
  }

  /** 是否有任何功能面板開著（圓桌訪談／報告 Lab／證據板／主視窗）。 */
  function anyPanelOpen() {
    const providers = [globalThis.IBRoundtable, globalThis.IBReportLab, globalThis.IBBoard];
    if (providers.some((p) => p && typeof p.isOpen === 'function' && p.isOpen())) return true;
    const overlay = globalThis.document && globalThis.document.getElementById('overlay');
    return Boolean(overlay && !overlay.hidden);
  }

  /**
   * 第一人稱瞄準目標：以幾何判斷（isAimedAt）挑出視線前方 3 世界單位內
   * 最近的可互動熱點，供準星提示與 E 鍵觸發使用。
   */
  function findAimTarget(): any {
    if (!ready || !hotMeshes.length) return null;
    const camPos = [camera.position.x, camera.position.y, camera.position.z];
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const camDir = [dir.x, dir.y, dir.z];
    const p = new THREE.Vector3();
    let best = null;
    let bestDist = Infinity;
    for (const mesh of hotMeshes) {
      mesh.getWorldPosition(p);
      if (!isAimedAt(camPos, camDir, [p.x, p.y, p.z])) continue;
      const d = p.distanceTo(camera.position);
      if (d < bestDist) {
        bestDist = d;
        best = mesh;
      }
    }
    return best;
  }

  function activateMesh(mesh: any) {
    const spot = mesh.userData.hotspot;
    activate(spot, () => {
      dimCollected(mesh);
      showTooltip(spotLabel(spot), pointerClient.x, pointerClient.y);
    });
  }

  function bindPointer(dom: any) {
    dom.addEventListener('pointermove', (ev) => {
      if (fpLocked) return; // 第一人稱下游標已鎖定，改用中心 raycast
      updateNdc(ev);
    });
    dom.addEventListener('pointerleave', () => {
      if (fpLocked) return;
      pointer.x = 0;
      pointer.y = 0;
    });
    dom.addEventListener('click', (ev) => {
      updateNdc(ev);
      const mesh = pickHotspot(fpLocked);
      if (mesh) activateMesh(mesh);
    });

    // PointerLock：滑鼠環視。
    globalThis.document.addEventListener('mousemove', (ev) => {
      if (!fpLocked) return;
      fpYaw -= (ev.movementX || 0) * LOOK_SENS;
      fpPitch -= (ev.movementY || 0) * LOOK_SENS;
      const lim = Math.PI / 2 - 0.12;
      fpPitch = Math.max(-lim, Math.min(lim, fpPitch));
    });

    // PointerLock 狀態變化：Esc 解除鎖定即回到環繞模式。
    globalThis.document.addEventListener('pointerlockchange', () => {
      const locked = globalThis.document.pointerLockElement === dom;
      fpLocked = locked;
      if (!locked && fpWanted) exitFP();
    });

    // 第一人稱鍵盤：WASD 與方向鍵移動；E 鍵觸發瞄準中的熱點（與點擊同一路徑）。
    globalThis.document.addEventListener('keydown', (ev) => {
      const k = ev.key.toLowerCase();
      const typing = (() => {
        const t = ev.target as HTMLElement | null;
        return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
      })();
      if (typing) return;
      if (!fpWanted) {
        // 軌道模式：只記錄移動鍵（WASD／方向鍵走動），其他鍵不攔截
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
          keys[k] = true;
          ev.preventDefault();
        }
        return;
      }
      if (k === 'e') {
        if (anyPanelOpen()) return; // 面板開著時不觸發
        const mesh = findAimTarget();
        if (mesh) {
          ev.preventDefault();
          activateMesh(mesh);
        }
        return;
      }
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        keys[k] = true;
        ev.preventDefault();
      }
    });
    globalThis.document.addEventListener('keyup', (ev) => {
      keys[ev.key.toLowerCase()] = false;
    });
    // 流程側派發 'ib:scene-hint'（detail {text}）→ 更新桌面提示列（腳本指引文案）
    globalThis.window.addEventListener('ib:scene-hint', (ev: Event) => {
      const text = String((ev as CustomEvent).detail?.text || '');
      if (text && hintEl) hintEl.textContent = text;
    });
  }

  /* ── 尺寸自適應（ResizeObserver） ─────────────────── */

  function updateSize() {
    if (!ready) return;
    const w = stageEl.clientWidth || 1;
    const h = stageEl.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function observeResize() {
    const ro = new globalThis.ResizeObserver(() => updateSize());
    ro.observe(stageEl);
    updateSize();
  }

  /* ── 渲染迴圈：Hover 偵測＋雙模式攝影機 ───────────── */

  let lastFrameAt = 0;

  // 軌道模式走動：WASD／方向鍵沿地面平移相機（不必進第一人稱也能逛）。
  function moveOrbit(dt: number) {
    let ix = 0;
    let iz = 0;
    if (keys['w'] || keys['arrowup']) iz -= 1;
    if (keys['s'] || keys['arrowdown']) iz += 1;
    if (keys['a'] || keys['arrowleft']) ix -= 1;
    if (keys['d'] || keys['arrowright']) ix += 1;
    if (!ix && !iz) return;
    const len = Math.hypot(ix, iz);
    ix /= len;
    iz /= len;
    // 相機朝目標的地面投影＝前方；右側＝前方順時針轉 90°
    const fx = camera.position.x - controls.target.x;
    const fz = camera.position.z - controls.target.z;
    const fl = Math.hypot(fx, fz) || 1;
    const fwdX = -fx / fl;
    const fwdZ = -fz / fl;
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const speed = 3.2;
    const dx = (fwdX * -iz + rightX * ix) * speed * dt;
    const dz = (fwdZ * -iz + rightZ * ix) * speed * dt;
    const limX = ROOM_3D.halfWidth - ROOM_3D.margin;
    const limZ = ROOM_3D.halfDepth - ROOM_3D.margin;
    const nx = Math.max(-limX, Math.min(limX, controls.target.x + dx));
    const nz = Math.max(-limZ, Math.min(limZ, controls.target.z + dz));
    controls.target.x = nx;
    controls.target.z = nz;
    camera.position.x += nx - (controls.target.x - dx);
    camera.position.z += nz - (controls.target.z - dz);
  }

  let __frames = 0;
  function loop(now) {
    if (!ready) return;
    __frames += 1;
    const dt = lastFrameAt ? (now - lastFrameAt) / 1000 : 0.016;
    lastFrameAt = now;
    if (fpWanted) {
      updateFP(dt);
    } else if (controls) {
      moveOrbit(dt);
      controls.update();
    }

    // Hover：環繞模式跟游標 raycast、第一人稱用幾何瞄準（準星）；emissive 提亮。
    const panelOpen = fpWanted && anyPanelOpen();
    const hit = fpWanted ? (panelOpen ? null : findAimTarget()) : pickHotspot(false);
    if (hit !== hoverMesh) {
      if (hoverMesh) setEmissive(hoverMesh, hoverMesh.userData.baseEmissiveIntensity);
      hoverMesh = hit;
      if (hoverMesh) {
        const base = hoverMesh.userData.baseEmissiveIntensity || 0;
        if ('emissive' in hoverMesh.material && hoverMesh.material.emissive) {
          hoverMesh.material.emissive.set(0xc9a959);
        }
        setEmissive(hoverMesh, base + 0.65);
      }
      if (renderer.domElement && !fpWanted) {
        renderer.domElement.style.cursor = hoverMesh ? 'pointer' : 'grab';
      }
    }

    // 提示層：第一人稱顯示準星＋「按 E」提示；環繞模式顯示跟隨游標的 tooltip。
    if (fpWanted) {
      hideTooltip();
      crosshairEl.hidden = panelOpen;
      const spot = hoverMesh && !panelOpen ? hoverMesh.userData.hotspot : null;
      if (spot) {
        epromptEl.textContent = `按 E 鍵　${spotLabel(spot)}`;
        epromptEl.hidden = false;
      } else {
        epromptEl.hidden = true;
      }
    } else {
      if (hoverMesh) {
        const spot = hoverMesh.userData.hotspot;
        const done = spot.collect && gate.has(spot.id);
        // 角色立繪没有詳細解說：hover 只顯示名字，不承諾「點擊查看」
        showTooltip(spot.kind === 'standee' ? spot.label : (done ? spotLabel(spot) : `${spotLabel(spot)}　·　點擊查看`), pointerClient.x, pointerClient.y);
      } else {
        hideTooltip();
      }
    }

    renderer.render(sceneRoot, camera);
  }

  /* ── 無 WebGL 降級：純 img＋按鈕（功能與事件不變） ── */

  function buildFallback() {
    if (fellBack || ready) return;
    fellBack = true;
    const wrap = makeEl('div', 'ib3d-fallback');
    const img = makeEl('img', 'ib3d-fb-bg');
    img.alt = '場景插畫';
    const spots = makeEl('div', 'ib3d-fb-spots');
    wrap.appendChild(img);
    wrap.appendChild(spots);
    stageEl.appendChild(wrap);
    wrap._img = img;
    wrap._spots = spots;
    if (modeBtn) modeBtn.hidden = true;
    if (teachBtn) teachBtn.hidden = true;
    if (hintEl) hintEl.textContent = '點擊物件調查（本機不支援 WebGL，已改用平面模式）';
    const pending = IB_SCENES3D.find((s) => s.id === currentId);
    if (pending) applySceneFallback(pending);
  }

  function applySceneFallback(scene: Scene3D) {
    // wrap 上掛有 buildFallback 存的自訂屬性（_img／_spots），故以寬鬆型別承載。
    const wrap: any = stageEl.querySelector('.ib3d-fallback');
    if (!wrap) return;
    const img = wrap._img;
    const spots = wrap._spots;
    img.src = scene.image;
    img.alt = `${scene.label}場景插畫`;
    spots.replaceChildren();
    for (const spot of scene.hotspots) {
      const done = spot.collect && gate.has(spot.id);
      const btn = makeEl('button', 'ib3d-fb-hotspot');
      btn.type = 'button';
      btn.style.left = `${spot.pctX}%`;
      btn.style.top = `${spot.pctY}%`;
      btn.setAttribute('data-hotspot', spot.id);
      btn.setAttribute('data-label', spot.label);
      btn.setAttribute('aria-label', done ? `${spot.label}（已收集）` : spot.label);
      if (done) btn.classList.add('is-collected');
      btn.appendChild(makeEl('span', 'ib3d-fb-badge', '已收集'));
      btn.addEventListener('click', () => {
        activate(spot, () => {
          btn.classList.add('is-collected');
          btn.setAttribute('aria-label', `${spot.label}（已收集）`);
        });
      });
      spots.appendChild(btn);
    }
  }

  /* ── 初始化 ───────────────────────────────────────── */

  function mount(host: HTMLElement) {
    ensureStyles();
    hostEl = host;
    currentId = null;
    busy = false;
    ready = false;
    fellBack = false;
    fpWanted = false;
    fpLocked = false;
    tabButtons.clear();
    gate.reset();

    rootEl = makeEl('div', 'ib3d');
    rootEl.appendChild(buildTabs());

    stageEl = makeEl('div', 'ib3d-stage');
    fadeEl = makeEl('div', 'ib3d-fade');
    const vignette = makeEl('div', 'ib3d-vignette');
    tooltipEl = makeEl('div', 'ib3d-tooltip');
    tooltipEl.hidden = true;
    hintEl = makeEl('div', 'ib3d-hint', '拖曳環繞．滾輪縮放．WASD 走動．點擊物件調查');
    modeBtn = makeEl('button', 'ib3d-mode', '進入第一人稱');
    modeBtn.type = 'button';
    modeBtn.addEventListener('click', () => {
      if (fpWanted) exitFP();
      else enterFP();
    });
    // 教材入口：點開前導教材「什麼是 AI 幻覺」（App 監聽 ib:show-teach 開 Prequel）
    teachBtn = makeEl('button', 'ib3d-teach', '📖 什麼是 AI 幻覺');
    teachBtn.type = 'button';
    teachBtn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('ib:show-teach'));
    });
    // 十字準星與「按 E」提示：純 CSS 繪製（樣式見 scene3d.css）。
    crosshairEl = makeEl('div', 'ib3d-crosshair');
    crosshairEl.hidden = true;
    epromptEl = makeEl('div', 'ib3d-eprompt');
    epromptEl.hidden = true;
    stageEl.appendChild(fadeEl);
    stageEl.appendChild(vignette);
    stageEl.appendChild(tooltipEl);
    stageEl.appendChild(hintEl);
    stageEl.appendChild(modeBtn);
    stageEl.appendChild(teachBtn);
    stageEl.appendChild(crosshairEl);
    stageEl.appendChild(epromptEl);
    rootEl.appendChild(stageEl);

    if (typeof host.replaceChildren === 'function') {
      host.replaceChildren(rootEl);
    } else {
      host.textContent = '';
      host.appendChild(rootEl);
    }

    goTo('hub');
    // three 延遲到 mount 才動態載入；失敗則自動降級。
    initThree();
    return api;
  }

  // 對外 API 形態與 types.ts 的 SceneEngine 契約一致（mount／goTo／current／resetCollect）。
  const api: SceneEngine = {
    mount,
    goTo,
    resetCollect,
    get current() {
      return currentId;
    },
    debug: () => ({ ready, fellBack, frames: __frames }),
    // 熱點的世界座標投影到熒幕客戶座標（給手指指引指 3D 熱點用）
    hotspotScreenPos: (id: string) => {
      try {
        const mesh = hotMeshes.find((m) => m.userData.hotspot?.id === id);
        let pos: any = null;
        if (mesh) pos = mesh.getWorldPosition(new THREE.Vector3());
        else {
          const spot = IB_SCENES3D.flatMap((sc) => sc.hotspots).find((h) => h.id === id);
          if (spot) pos = new THREE.Vector3(spot.pos[0], spot.pos[1], spot.pos[2]);
        }
        if (!pos) return null;
        const v = pos.clone().project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        return {
          x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
          y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
          visible: v.z < 1,
        };
      } catch {
        return null;
      }
    },
  };
  return api;
}

// 瀏覽器環境下掛到全域，供 app.js／index.html 整合階段取用。
if (typeof window !== 'undefined') {
  window.IBScene3D = createScene3D();
}