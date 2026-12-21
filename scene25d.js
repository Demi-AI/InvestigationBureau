/**
 * scene25d.js — 幻覺調查局 2.5D 場景引擎
 *
 * 用 Three.js 把固定視角插畫做成有深度感的 2.5D 場景：插畫貼在微弧形
 * 大平面上，攝影機隨滑鼠／觸控做小幅視差，熱點以 floating 3D 標記
 * （發光圓環＋繁體中文標籤 sprite）懸浮在插畫對應位置。樣式位於
 * scene25d.css，所有 DOM 皆執行期動態建立。
 *
 * 對外 API（掛在 window.IBScene25D，與 scene2d.js 完全同接口）：
 *   mount(hostEl)   初始化引擎並建立 DOM，完成後自動前往 'hub'
 *   goTo(sceneId)   切換場景（淡出→換貼圖→淡入約 400ms），派發 'ib:scene-change'
 *   current         目前場景 id（唯讀 getter）
 *   resetCollect()  重設證物收集狀態，供重玩使用
 *
 * 事件契約（派發於 window，與 scene2d.js 完全一致）：
 *   'scene:item'      detail 為證物 id（'report' / 'archive' / 'catalog'），
 *                     同一證物收集後不再重複派發
 *   'ib:talk'         detail 為 { npc: 'instructor' | 'archivist' | 'student' | 'teacher' }
 *   'ib:board'        案件證據板（不帶 detail）
 *   'ib:scene-change' detail 為 { scene: <sceneId> }
 *
 * 效能與降級：requestAnimationFrame 迴圈、pixelRatio 上限 1.7、
 * ResizeObserver 自適應；無 WebGL 或 three 載入失敗時，自動降級為
 * 純 img＋絕對定位按鈕（功能與事件完全不變）。
 *
 * 純邏輯（場景定義、百分比座標換算、收集狀態機）皆為具名 export，
 * 不依賴 three 與 DOM，可供 node 端測試直接驗證；three 渲染延遲到
 * mount 才以動態 import('three') 初始化。
 */

/** 資產路徑表：以內部常數維護，不 import manifest。 */
export const SCENE_ASSETS_25D = Object.freeze({
  hub: '/assets/scenes/hub.webp',
  archive: '/assets/scenes/archive.webp',
  school: '/assets/scenes/school.webp',
});

/**
 * 虛擬舞台尺寸（世界單位）：插畫平面的寬高比，熱點百分比座標
 * 以此換算成 3D 世界座標。渲染時會依容器比例做 cover 縮放。
 */
export const STAGE_25D = Object.freeze({ width: 16, height: 9 });

/**
 * 場景與熱點定義（純資料結構，與 scene2d.js 的 IB_SCENES 完全一致）。
 * 熱點座標為百分比（x、y 以 0～100 計），渲染時經 percentToWorld
 * 換算成 3D 平面上的位置；event 欄位決定觸發時派發的事件；
 * collect 為 true 的熱點具防重複收集邏輯。
 */
export const IB_SCENES25D = Object.freeze([
  {
    id: 'hub',
    label: '調查局本部',
    image: SCENE_ASSETS_25D.hub,
    hotspots: Object.freeze([
      { id: 'report', label: 'AI 採購報告', x: 57, y: 80, event: 'scene:item', detail: 'report', collect: true },
      { id: 'board', label: '案件證據板', x: 76, y: 40, event: 'ib:board', detail: null, collect: false },
      { id: 'npc-instructor', label: '林教官', x: 27, y: 42, event: 'ib:talk', detail: { npc: 'instructor' }, collect: false },
    ]),
  },
  {
    id: 'archive',
    label: '資料室',
    image: SCENE_ASSETS_25D.archive,
    hotspots: Object.freeze([
      { id: 'archive', label: '校內試辦紀錄', x: 38, y: 72, event: 'scene:item', detail: 'archive', collect: true },
      { id: 'catalog', label: '正式出版資料清單', x: 60, y: 28, event: 'scene:item', detail: 'catalog', collect: true },
      { id: 'npc-archivist', label: '檔案管理員', x: 46, y: 47, event: 'ib:talk', detail: { npc: 'archivist' }, collect: false },
    ]),
  },
  {
    id: 'school',
    label: '教室',
    image: SCENE_ASSETS_25D.school,
    hotspots: Object.freeze([
      { id: 'npc-student', label: '接受訪談的學生', x: 24, y: 60, event: 'ib:talk', detail: { npc: 'student' }, collect: false },
      { id: 'npc-teacher', label: '試辦教師', x: 66, y: 42, event: 'ib:talk', detail: { npc: 'teacher' }, collect: false },
    ]),
  },
]);

/**
 * 百分比座標 → 舞台世界座標（純函數，可供測試）。
 * x：0（左緣）→ -width/2，50 → 0，100 → width/2；
 * y：0（上緣）→ +height/2，50 → 0，100 → -height/2（螢幕座標 y 向下）。
 */
export function percentToWorld(x, y, width = STAGE_25D.width, height = STAGE_25D.height) {
  return {
    x: (x / 100 - 0.5) * width,
    y: (0.5 - y / 100) * height,
  };
}

/**
 * 證物收集狀態機（純邏輯，可供測試）。
 * claim(id)：未收集過回傳 true 並記為已收集；已收集回傳 false。
 */
export function createCollectGate() {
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

/** 建立引擎實例（mount 前不接觸 DOM／three，便於測試）。 */
export function createScene25D() {
  const FADE_MS = 200; // 淡出、淡入各約 200ms，整體過場約 400ms
  const CURVE_DEPTH = 0.9; // 插畫平面微弧形：兩緣向後退的深度
  const MARKER_Z = 0.5; // 熱點標記懸浮在插畫平面前方的深度
  const CAMERA_FOV = 40;
  const CAMERA_DIST = 13;
  const PARALLAX_X = 0.9; // 滑鼠視差：攝影機水平位移幅度（世界單位）
  const PARALLAX_Y = 0.55;
  const TILT_Y = 0.05; // 微斜角幅度（弧度，約 3 度）
  const LERP = 0.07; // 視差平滑係數

  const gate = createCollectGate();

  let hostEl = null;
  let rootEl = null;
  let stageEl = null;
  let fadeEl = null;
  let currentId = null;
  let busy = false;
  let ready = false; // three 場景已建好
  let fellBack = false; // 已降級為純 DOM 呈現

  /** sceneId -> tab 按鈕，供切換時更新高亮。 */
  const tabButtons = new Map();
  /** three 相關狀態（mount 後才初始化）。 */
  let THREE = null;
  let renderer = null;
  let camera = null;
  let scene3 = null;
  let planeMesh = null;
  let stageGroup = null; // 插畫＋熱點的共同縮放容器
  let markerGroup = null;
  let raycaster = null;
  let pointerNdc = { x: 0, y: 0 };
  let parallax = { x: 0, y: 0 }; // 平滑後的視差輸入（-1～1）
  let parallaxTarget = { x: 0, y: 0 };
  let markers = []; // { spot, group, ring, badge, hover, pressUntil, phase }
  let hoverMarker = null;
  const textureCache = new Map();
  let loader = null;

  /* ── DOM 工具 ─────────────────────────────────────── */

  function makeEl(tag, className, text) {
    const el = globalThis.document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  /** 動態載入 scene25d.css（DOM 全部動態建立的一環）。 */
  function ensureStyles() {
    const doc = globalThis.document;
    if (doc.querySelector('link[data-ib-scene25d]')) return;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/scene25d.css';
    link.setAttribute('data-ib-scene25d', '');
    const head = doc.head || doc.body;
    if (head && head.appendChild) head.appendChild(link);
  }

  /** 派發 window 事件（無 DOM 環境下安全地略過）。 */
  function emit(type, detail) {
    const win = globalThis.window;
    if (!win || !win.dispatchEvent || typeof CustomEvent !== 'function') return;
    win.dispatchEvent(detail === undefined ? new CustomEvent(type) : new CustomEvent(type, { detail }));
  }

  /* ── 頂部 tabs（DOM，兩條渲染路徑共用） ───────────── */

  function buildTabs() {
    const nav = makeEl('nav', 'ib25d-tabs');
    nav.setAttribute('aria-label', '場景切換');
    for (const scene of IB_SCENES25D) {
      const btn = makeEl('button', 'ib25d-tab', scene.label);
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

  function activate(spot, onCollect) {
    if (spot.event === 'scene:item') {
      if (spot.collect) {
        if (!gate.claim(spot.id)) return; // 已收集，不再重複派發
        if (onCollect) onCollect(spot);
      }
      emit('scene:item', spot.detail);
      return;
    }
    // ib:talk 可重複觸發；ib:board 不帶 detail。
    emit(spot.event, spot.detail == null ? undefined : spot.detail);
  }

  /* ── 過場與場景套用 ───────────────────────────────── */

  function applyScene(scene) {
    if (ready) applyScene3D(scene);
    else if (fellBack) applySceneFallback(scene);
    // three 仍在初始化時：記住 currentId，初始化完成後會套用。
  }

  function goTo(sceneId) {
    const scene = IB_SCENES25D.find((s) => s.id === sceneId);
    if (!scene) return false;
    if (busy) return false; // 過場進行中，忽略新的切換請求
    currentId = sceneId;
    updateTabs();
    emit('ib:scene-change', { scene: sceneId });
    if (stageEl) {
      busy = true;
      fadeEl.classList.add('is-on');
      globalThis.setTimeout(() => {
        applyScene(scene);
        fadeEl.classList.remove('is-on');
        busy = false;
      }, FADE_MS);
    }
    return true;
  }

  function resetCollect() {
    gate.reset();
    if (ready) applyScene3D(IB_SCENES25D.find((s) => s.id === currentId));
    else if (fellBack) applySceneFallback(IB_SCENES25D.find((s) => s.id === currentId));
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
    try {
      THREE = await import('three');
    } catch {
      buildFallback();
      return;
    }
    try {
      setup3D();
    } catch {
      buildFallback();
    }
  }

  function setup3D() {
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    stageEl.appendChild(renderer.domElement);

    scene3 = new THREE.Scene();
    scene3.background = new THREE.Color(0x0d1a20);
    camera = new THREE.PerspectiveCamera(CAMERA_FOV, 16 / 9, 0.1, 60);
    camera.position.set(0, 0.4, CAMERA_DIST);

    stageGroup = new THREE.Group();
    scene3.add(stageGroup);

    // 微弧形插畫平面：32 段細分，兩緣向後彎，營造透視深度。
    const geo = new THREE.PlaneGeometry(STAGE_25D.width, STAGE_25D.height, 32, 1);
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const nx = posAttr.getX(i) / (STAGE_25D.width / 2);
      posAttr.setZ(i, -CURVE_DEPTH * nx * nx);
    }
    geo.computeVertexNormals();
    planeMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x101f26 }));
    stageGroup.add(planeMesh);

    markerGroup = new THREE.Group();
    stageGroup.add(markerGroup);

    loader = new THREE.TextureLoader();
    raycaster = new THREE.Raycaster();

    bindPointer(renderer.domElement);
    observeResize();
    ready = true;

    // 初始化期間若已呼叫過 goTo，這裡套用等候中的場景。
    const pending = IB_SCENES25D.find((s) => s.id === currentId);
    if (pending) applyScene3D(pending);
    updateSize();
    requestAnimationFrame(loop);
  }

  /* ── three 渲染：貼圖、熱點標記、視差迴圈 ─────────── */

  function loadTexture(scene) {
    if (textureCache.has(scene.image)) return Promise.resolve(textureCache.get(scene.image));
    return new Promise((resolve) => {
      loader.load(
        scene.image,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          textureCache.set(scene.image, tex);
          resolve(tex);
        },
        undefined,
        () => resolve(null), // 載入失敗：維持底色，不中斷流程
      );
    });
  }

  function applyScene3D(scene) {
    if (!ready) return;
    planeMesh.material.map = null;
    planeMesh.material.needsUpdate = true;
    loadTexture(scene).then((tex) => {
      if (currentId !== scene.id || !ready) return; // 期間又切場景，略過
      if (tex) {
        planeMesh.material.map = tex;
        planeMesh.material.color.set(0xffffff);
        planeMesh.material.needsUpdate = true;
      } else {
        planeMesh.material.color.set(0x101f26);
        planeMesh.material.needsUpdate = true;
      }
    });
    buildMarkers(scene);
  }

  /** 以 CanvasTexture 畫繁體中文標籤 sprite。 */
  function makeLabelSprite(text, dim) {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 512, 128);
    // 圓角底＋金／灰框，呼應 tabs 的落款風格
    ctx.beginPath();
    const r = 22;
    ctx.moveTo(10 + r, 12);
    ctx.arcTo(502, 12, 502, 116, r);
    ctx.arcTo(502, 116, 10, 116, r);
    ctx.arcTo(10, 116, 10, 12, r);
    ctx.arcTo(10, 12, 502, 12, r);
    ctx.closePath();
    ctx.fillStyle = dim ? 'rgba(13, 26, 32, 0.9)' : 'rgba(19, 38, 48, 0.94)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = dim ? '#5c6f68' : '#c9a959';
    ctx.stroke();
    ctx.fillStyle = dim ? '#9db0a8' : '#f0e6cf';
    ctx.font = 'bold 52px "Noto Serif TC", "Songti TC", "PMingLiU", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 66);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
    );
    sprite.scale.set(2.6, 0.65, 1);
    return sprite;
  }

  function buildMarkers(scene) {
    if (!ready) return;
    markerGroup.clear();
    markers = [];
    hoverMarker = null;
    scene.hotspots.forEach((spot, i) => {
      const p = percentToWorld(spot.x, spot.y);
      const collected = spot.collect && gate.has(spot.id);
      const group = new THREE.Group();
      group.position.set(p.x, p.y, MARKER_Z);

      // 發光圓環：熱點主體，Hover 放大＋提亮，收集後變暗。
      const ringColor = collected ? 0x6a7a74 : 0xf0d696;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.2, 0.28, 40),
        new THREE.MeshBasicMaterial({
          color: ringColor,
          transparent: true,
          opacity: collected ? 0.55 : 0.92,
          side: THREE.DoubleSide,
          depthTest: false,
        }),
      );
      group.add(ring);

      // 中心亮點，強化可點擊性。
      const dot = new THREE.Mesh(
        new THREE.CircleGeometry(0.09, 24),
        new THREE.MeshBasicMaterial({
          color: collected ? 0x7f8f88 : 0xfff2cd,
          transparent: true,
          opacity: collected ? 0.5 : 0.95,
          depthTest: false,
        }),
      );
      group.add(dot);

      // 繁體中文標籤（收集後改以灰暗版本重畫）。
      const label = makeLabelSprite(collected ? `${spot.label}（已收集）` : spot.label, collected);
      label.position.set(0, 0.78, 0.01);
      group.add(label);

      // 『已收集』小徽章。
      const badge = makeLabelSprite('已收集', true);
      badge.scale.set(1.3, 0.34, 1);
      badge.position.set(0, -0.62, 0.01);
      badge.visible = collected;
      group.add(badge);

      // 放大 raycast 命中面積：隱形_hit 圓片。
      const hit = new THREE.Mesh(
        new THREE.CircleGeometry(0.55, 16),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.userData.markerIndex = markers.length;
      group.add(hit);

      markerGroup.add(group);
      markers.push({
        spot,
        group,
        ring,
        dot,
        badge,
        hit,
        hover: 0, // 0～1 平滑值
        pressUntil: 0,
        phase: i * 1.7, // 脈動相位錯開，避免整排同步
      });
    });
  }

  /* ── 輸入：滑鼠視差＋raycast、touch drag ──────────── */

  function updateNdc(ev) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerNdc.x = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
    pointerNdc.y = Math.max(-1, Math.min(1, -(((ev.clientY - rect.top) / rect.height) * 2 - 1)));
    parallaxTarget.x = pointerNdc.x;
    parallaxTarget.y = pointerNdc.y;
  }

  function bindPointer(dom) {
    // pointer 事件同時覆蓋滑鼠與觸控 drag（搭配 CSS touch-action:none）。
    dom.addEventListener('pointermove', (ev) => {
      updateNdc(ev);
    });
    dom.addEventListener('pointerdown', (ev) => {
      updateNdc(ev);
    });
    dom.addEventListener('pointerleave', () => {
      parallaxTarget.x = 0;
      parallaxTarget.y = 0;
      pointerNdc.x = 0;
      pointerNdc.y = 0;
    });
    dom.addEventListener('click', (ev) => {
      updateNdc(ev);
      const hitMarker = pickMarker();
      if (!hitMarker) return;
      hitMarker.pressUntil = performance.now() + 140; // 按壓縮放動畫
      activate(hitMarker.spot, (spot) => {
        refreshCollectedMarker(spot);
      });
    });
  }

  function pickMarker() {
    if (!raycaster || !markers.length) return null;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(
      markers.map((m) => m.hit),
      false,
    );
    if (!hits.length) return null;
    return markers[hits[0].object.userData.markerIndex] || null;
  }

  /** 收集後更新單一標記的外觀（變暗＋徽章，不再派發）。 */
  function refreshCollectedMarker(spot) {
    const m = markers.find((k) => k.spot.id === spot.id);
    if (!m) return;
    m.ring.material.color.set(0x6a7a74);
    m.ring.material.opacity = 0.55;
    m.dot.material.opacity = 0.5;
    m.badge.visible = true;
    // 標籤重畫為灰暗的『（已收集）』版本
    const idx = m.group.children.findIndex((c) => c.isSprite && c !== m.badge);
    if (idx >= 0) {
      m.group.remove(m.group.children[idx]);
      const label = makeLabelSprite(`${spot.label}（已收集）`, true);
      label.position.set(0, 0.78, 0.01);
      m.group.add(label);
    }
  }

  /* ── 尺寸自適應（ResizeObserver） ─────────────────── */

  function updateSize() {
    if (!ready) return;
    const w = stageEl.clientWidth || 1;
    const h = stageEl.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // cover 縮放：讓 16:9 舞台填滿任意比例容器（熱點在同一容器內，位置連動）。
    const visH = 2 * CAMERA_DIST * Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);
    const visW = visH * camera.aspect;
    const cover = Math.max(visW / STAGE_25D.width, visH / STAGE_25D.height);
    stageGroup.scale.setScalar(cover);
  }

  function observeResize() {
    const ro = new globalThis.ResizeObserver(() => updateSize());
    ro.observe(stageEl);
    updateSize();
  }

  /* ── 渲染迴圈：視差 lerp＋熱點動畫 ────────────────── */

  function loop(now) {
    requestAnimationFrame(loop);
    if (!ready) return;

    // 視差平滑：攝影機小幅平移＋微斜（lerp），讓插畫有深度感。
    parallax.x += (parallaxTarget.x - parallax.x) * LERP;
    parallax.y += (parallaxTarget.y - parallax.y) * LERP;
    camera.position.set(parallax.x * PARALLAX_X, 0.4 + parallax.y * PARALLAX_Y, CAMERA_DIST);
    camera.lookAt(parallax.x * TILT_Y * 6, parallax.y * TILT_Y * 4, 0);

    // Hover raycast（標記數量少，逐幀偵測成本可忽略）。
    const hit = pickMarker();
    if (hit !== hoverMarker) {
      hoverMarker = hit;
      renderer.domElement.style.cursor = hit ? 'pointer' : 'default';
    }

    for (const m of markers) {
      const target = m === hoverMarker ? 1 : 0;
      m.hover += (target - m.hover) * 0.18;
      // 脈動（未收集且未 Hover 時）；Hover 放大；點擊按壓縮放。
      let s = 1;
      if (!m.badge.visible && m.hover < 0.5) {
        s = 1 + 0.06 * Math.sin(now * 0.0028 + m.phase);
      }
      s *= 1 + m.hover * 0.35;
      if (now < m.pressUntil) s *= 0.82;
      m.group.scale.setScalar(s);
      // Hover 光暈：圓環提亮增不透明。
      if (!m.badge.visible) {
        m.ring.material.opacity = 0.92 + m.hover * 0.08;
        m.dot.material.opacity = 0.95;
      }
    }

    renderer.render(scene3, camera);
  }

  /* ── 無 WebGL 降級：純 img＋絕對定位按鈕（功能不變） ── */

  function buildFallback() {
    if (fellBack || ready) return;
    fellBack = true;
    const wrap = makeEl('div', 'ib25d-fallback');
    const img = makeEl('img', 'ib25d-fb-bg');
    img.alt = '場景插畫';
    const spots = makeEl('div', 'ib25d-fb-spots');
    wrap.appendChild(img);
    wrap.appendChild(spots);
    stageEl.appendChild(wrap);
    wrap._img = img;
    wrap._spots = spots;
    const pending = IB_SCENES25D.find((s) => s.id === currentId);
    if (pending) applySceneFallback(pending);
  }

  function applySceneFallback(scene) {
    const wrap = stageEl.querySelector('.ib25d-fallback');
    if (!wrap) return;
    const img = wrap._img;
    const spots = wrap._spots;
    img.src = scene.image;
    img.alt = `${scene.label}場景插畫`;
    spots.replaceChildren();
    for (const spot of scene.hotspots) {
      const done = spot.collect && gate.has(spot.id);
      const btn = makeEl('button', 'ib25d-fb-hotspot');
      btn.type = 'button';
      btn.style.left = `${spot.x}%`;
      btn.style.top = `${spot.y}%`;
      btn.setAttribute('data-hotspot', spot.id);
      btn.setAttribute('data-label', spot.label);
      btn.setAttribute('aria-label', done ? `${spot.label}（已收集）` : spot.label);
      if (done) btn.classList.add('is-collected');
      btn.appendChild(makeEl('span', 'ib25d-fb-badge', '已收集'));
      btn.addEventListener('click', () => {
        activate(spot, (s) => {
          btn.classList.add('is-collected');
          btn.setAttribute('aria-label', `${s.label}（已收集）`);
        });
      });
      spots.appendChild(btn);
    }
  }

  /* ── 初始化 ───────────────────────────────────────── */

  function mount(host) {
    ensureStyles();
    hostEl = host;
    currentId = null;
    busy = false;
    ready = false;
    fellBack = false;
    tabButtons.clear();
    gate.reset();

    rootEl = makeEl('div', 'ib25d');
    rootEl.appendChild(buildTabs());

    stageEl = makeEl('div', 'ib25d-stage');
    fadeEl = makeEl('div', 'ib25d-fade');
    const vignette = makeEl('div', 'ib25d-vignette');
    stageEl.appendChild(fadeEl);
    stageEl.appendChild(vignette); // 透視透鏡／暗角覆蓋層（CSS 漸層）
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
  window.IBScene25D = createScene25D();
}