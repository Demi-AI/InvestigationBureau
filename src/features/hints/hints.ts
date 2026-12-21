// hints.ts — 情境式提示系統（幻覺調查局）
// 純邏輯狀態機（可在 node 測試）＋ 瀏覽器端 UI（DOM 自行建立，不改 index.html）。
// API：window.IBHints = { setObjective, prompt, feedback, clear, reset }
//
// 新動線（委托→主張核對→證據板→結案）：
//   handoff（委託人交報告）→ collect-evidence（缺證物時到資料室收集原始資料）
//   → check-claims（打開「報告主張核對」逐項核對）→ done（看結案總結）。
// 進度信號：'scene:item'（收集證物）、'ib:scene-change'（造訪場景）、
//   'ib:claim-answered'（主張核對進度）、'ib:board-done'（結案）。
// 舊事件 'ib:verdict'、'ib:interview' 仍相容（不再主要依賴）。

import './hints.css';

/** 單一步驟定義：目標文字＋輪播提示列 */
interface StepDef {
  objective: string;
  hints: string[];
}

// ---------- 步驟定義（提示文字：一句明確動作＋一句為什麼；繁體中文、口語） ----------

export const STEPS: Record<string, StepDef> = {
  'handoff': {
    objective: '接收委託人交來的報告',
    hints: [
      '學務組張組長把 AI 整理的報告交下來了——點桌上的報告，先弄清楚委托的是什麼。',
      '報告裡列了幾項主張，每一項都要用原始資料核對——先讀懂主張，才知道要找什麼證據。',
      '委托人的問題只有一個：這份報告哪些能信、哪些不能。答案不在報告裡，在原始資料裡。',
    ],
  },
  'collect-evidence': {
    objective: '到資料室收集原始資料',
    hints: [
      '核對主張要用一手資料——報告引用的原始紀錄與清單都在資料室，走過去收集。',
      '缺哪份就去資料室找哪份：試辦紀錄、出版清單，一份一份收進證物袋。',
      '轉述不能當證據。把主張引用的原始資料親自調出來，核對才有依據。',
    ],
  },
  'check-claims': {
    objective: '打開「報告主張核對」逐項核對',
    hints: [
      '證據袋備齊了——打開「報告主張核對」，點報告裡的主張，一句一句核對。',
      '每項主張四個動作：點主張、選證據、標類型（來源支持／來源不支持／引用無法核實）、寫理由。',
      '寫理由時問自己：這份資料測量了什麼？主張有沒有超出資料的範圍？',
    ],
  },
  'done': {
    objective: '查看結案總結',
    hints: [
      '主張都核對完了——看結案總結，聽聽張組長怎麼說這份報告能不能用。',
      '總結會告訴你哪些判斷站得住腳——有問題的地方記下來，必要時回頭補證據。',
    ],
  },
};

export const EVIDENCE_IDS = ['report', 'archive', 'catalog'];
export const TOTAL_CLAIMS = 3;

// ---------- 純邏輯引擎 ----------

export function createEngine() {
  const state: {
    evidence: Set<string>;        // 已收集證物：report / archive / catalog
    visited: Set<string>;         // 已造訪場景：hub / archive / school
    claims: Set<number>;          // 已核對的主張索引（0..2），來自 ib:claim-answered / ib:verdict
    interviews: Set<string>;      // （相容保留）已訪談角色
    boardDone: boolean;           // ib:board-done：結案
    boardTotal: number;
    boardMax: number;
  } = {
    evidence: new Set(),
    visited: new Set(['hub']),
    claims: new Set(),
    interviews: new Set(),
    boardDone: false,
    boardTotal: 0,
    boardMax: 0,
  };

  // 依目前狀態推導步驟（允許亂序收集，但提示永遠指向「下一步」）
  function derive() {
    const { evidence, claims, boardDone } = state;
    let stepId;
    if (boardDone || claims.size >= TOTAL_CLAIMS) stepId = 'done';
    else if (!evidence.has('report')) stepId = 'handoff';
    else if (!evidence.has('archive') || !evidence.has('catalog')) stepId = 'collect-evidence';
    else stepId = 'check-claims';
    const step = STEPS[stepId];
    return {
      stepId,
      objective: step.objective,
      hints: step.hints.slice(),
      evidenceCount: evidence.size,
      totalEvidence: EVIDENCE_IDS.length,
      claimsCount: claims.size,
      totalClaims: TOTAL_CLAIMS,
      boardDone,
    };
  }

  // 主張核對進度：同一主張重複回報不計
  function noteClaim(raw: any): boolean {
    const claim = Number(raw);
    if (!Number.isInteger(claim) || claim < 0 || claim > TOTAL_CLAIMS - 1) return false;
    if (state.claims.has(claim)) return false;
    state.claims.add(claim);
    return true;
  }

  // 吃進一個事件，回傳 true 代表狀態有變（UI 需要重新推導提示）
  function apply(event: string, detail: any): boolean {
    if (event === 'scene:item') {
      const id = String(detail || '');
      if (!EVIDENCE_IDS.includes(id) || state.evidence.has(id)) return false;
      state.evidence.add(id);
      return true;
    }
    if (event === 'ib:scene-change') {
      const scene = detail && detail.scene ? String(detail.scene) : '';
      if (!scene || state.visited.has(scene)) return false;
      state.visited.add(scene);
      return true;
    }
    if (event === 'ib:claim-answered') {
      return noteClaim(detail && detail.claim);
    }
    // 舊事件相容：'ib:verdict' 仍計入核對進度（不再主要依賴）
    if (event === 'ib:verdict') {
      return noteClaim(detail && detail.claim);
    }
    // 舊事件相容：'ib:interview' 僅記錄，不影響新動線推導
    if (event === 'ib:interview') {
      const raw = detail && detail.npc ? String(detail.npc) : '';
      if (raw !== 'student' && raw !== 'teacher') return false;
      if (state.interviews.has(raw)) return false;
      state.interviews.add(raw);
      return true;
    }
    if (event === 'ib:board-done') {
      if (state.boardDone) return false;
      state.boardDone = true;
      const d = detail || {};
      state.boardTotal = Number.isFinite(+d.total) ? +d.total : 0;
      state.boardMax = Number.isFinite(+d.max) ? +d.max : TOTAL_CLAIMS;
      return true;
    }
    return false;
  }

  function reset() {
    state.evidence.clear();
    state.visited.clear();
    state.visited.add('hub');
    state.claims.clear();
    state.interviews.clear();
    state.boardDone = false;
    state.boardTotal = 0;
    state.boardMax = 0;
  }

  return { state, apply, derive, reset };
}

//  convenience：餵事件序列，回傳每一步的推導結果（給測試與除錯用）
export function runSequence(events: [string, any][]) {
  const engine = createEngine();
  const trace = [engine.derive()];
  for (const [event, detail] of events) {
    if (engine.apply(event, detail)) trace.push(engine.derive());
  }
  return trace;
}

// ---------- 反饋語句庫（絕不直接給答案） ----------

const FEEDBACK_OK = [
  '核對有據——證據與判斷吻合，這就是一手資料的功夫。',
  '漂亮，這一項主張你處理得乾淨。繼續核對其他項。',
  '證據與判斷吻合。保持這種嚴謹，結案離你不遠了。',
];
const FEEDBACK_RETRY = [
  '再核對一次原文——好像還少了一點，再想想。',
  '這個判斷和資料的範圍對不太上，回去翻翻原始紀錄。',
  '先別急，把主張拆成數字、引用、範圍，逐項再核對一次。',
];

function pick(list: string[]): string {
  return list[Math.floor(Math.random() * list.length)];
}

// ---------- 瀏覽器端 UI（DOM 自建，樣式在 hints.css，由檔頭靜態 import 載入） ----------

function initUI() {
  // 動態載入委託人角色（client.ts 自建 UI，不改 index.html／app.js）
  import('../client/client.ts').catch(() => {
    /* 委託人模組載入失敗不影響提示系統 */
  });

  const engine = createEngine();
  let manualObjective: string | null = null; // setObjective() 的手動覆盖，reset 或 null 時改用推導
  let hintIndex = 0;
  let rotateTimer: ReturnType<typeof setInterval> | null = null;
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  // 頂部目標徽章
  const badge = document.createElement('div');
  badge.id = 'ibh-badge';
  badge.innerHTML =
    '<div class="ibh-badge-label">調查目標</div>' +
    '<div class="ibh-badge-objective" id="ibhObjective"></div>' +
    '<div class="ibh-badge-progress" id="ibhProgress"></div>';
  document.body.appendChild(badge);

  // 底部提示列（可收合）
  const bar = document.createElement('div');
  bar.id = 'ibh-bar';
  bar.innerHTML = [
    '<div class="ibh-bar-head" id="ibhBarHead" role="button" tabindex="0" aria-expanded="true">',
    '<span class="ibh-icon">🔍</span><span class="ibh-title">調查提示</span>',
    '<span class="ibh-toggle" id="ibhToggle">▾</span></div>',
    '<div class="ibh-bar-body" id="ibhBody"><p class="ibh-hint" id="ibhHint"></p>',
    '<p class="ibh-feedback" id="ibhFeedback" hidden></p></div>',
  ].join('');
  document.body.appendChild(bar);

  const elObjective = badge.querySelector('#ibhObjective') as HTMLElement;
  const elProgress = badge.querySelector('#ibhProgress') as HTMLElement;
  const elHint = bar.querySelector('#ibhHint') as HTMLElement;
  const elFeedback = bar.querySelector('#ibhFeedback') as HTMLElement;
  const elBody = bar.querySelector('#ibhBody') as HTMLElement;
  const elToggle = bar.querySelector('#ibhToggle') as HTMLElement;
  const elHead = bar.querySelector('#ibhBarHead') as HTMLElement;

  function replayFade(el: HTMLElement) {
    el.classList.remove('ibh-fade');
    void el.offsetWidth; // 重排以重新播放淡入動畫
    el.classList.add('ibh-fade');
  }

  function currentHints() {
    const d = engine.derive();
    return d.hints;
  }

  function render() {
    const d = engine.derive();
    elObjective.textContent = manualObjective || d.objective;
    elProgress.textContent =
      d.boardDone
        ? `已結案｜核對 ${d.claimsCount} / ${d.totalClaims}`
        : `主張核對 ${d.claimsCount} / ${d.totalClaims}｜證物 ${d.evidenceCount} / ${d.totalEvidence}`;
    const hints = currentHints();
    if (hints.length) {
      hintIndex = hintIndex % hints.length;
      elHint.textContent = hints[hintIndex];
      replayFade(elHint);
    }
  }

  function nextHint() {
    const hints = currentHints();
    if (!hints.length) return;
    hintIndex = (hintIndex + 1) % hints.length;
    elHint.textContent = hints[hintIndex];
    replayFade(elHint);
  }

  function startRotation() {
    stopRotation();
    rotateTimer = setInterval(nextHint, 9000);
  }
  function stopRotation() {
    if (rotateTimer) clearInterval(rotateTimer);
    rotateTimer = null;
  }

  function showFeedback(ok: boolean, msg?: string) {
    const base = ok ? pick(FEEDBACK_OK) : pick(FEEDBACK_RETRY);
    elFeedback.textContent = (ok ? '◆ 核對有據｜' : '◇ 再核對一次｜') + (msg || base);
    elFeedback.className = 'ibh-feedback ibh-fade ' + (ok ? 'ibh-ok' : 'ibh-retry');
    elFeedback.hidden = false;
    replayFade(elFeedback);
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      elFeedback.hidden = true;
    }, 7000);
  }

  // 事件監聽（只監聽，不修改線上行為）
  function onSceneItem(e: CustomEvent) {
    if (engine.apply('scene:item', e.detail)) {
      manualObjective = null;
      render();
      startRotation();
    }
  }
  function onSceneChange(e: CustomEvent) {
    if (engine.apply('ib:scene-change', e.detail || {})) {
      manualObjective = null;
      render();
    }
  }
  function onInterview(e: CustomEvent) {
    engine.apply('ib:interview', e.detail || {}); // 相容保留
  }
  function onClaimAnswered(e: CustomEvent) {
    if (engine.apply('ib:claim-answered', e.detail || {})) {
      manualObjective = null;
      render();
      showFeedback(true, '');
    }
  }
  function onVerdict(e: CustomEvent) {
    // 舊事件相容：計入核對進度並給正面反饋
    if (engine.apply('ib:verdict', e.detail || {})) {
      manualObjective = null;
      render();
      showFeedback(true, '');
    }
  }
  function onBoardDone(e: CustomEvent) {
    if (engine.apply('ib:board-done', e.detail || {})) {
      manualObjective = null;
      render();
    }
  }
  window.addEventListener('scene:item', onSceneItem);
  window.addEventListener('ib:scene-change', onSceneChange);
  window.addEventListener('ib:interview', onInterview);
  window.addEventListener('ib:claim-answered', onClaimAnswered);
  window.addEventListener('ib:verdict', onVerdict);
  window.addEventListener('ib:board-done', onBoardDone);

  // 收合／展開
  function toggleBar() {
    const collapsed = bar.classList.toggle('ibh-collapsed');
    elToggle.textContent = collapsed ? '▸' : '▾';
    elHead.setAttribute('aria-expanded', String(!collapsed));
    elBody.hidden = collapsed;
  }
  elHead.addEventListener('click', toggleBar);
  elHead.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleBar();
    }
  });

  // ---------- 公開 API（維持原有簽名） ----------
  const api = {
    // 手動設定目前目標（覆盖推導結果，下一次狀態變更時還原）
    setObjective(text: string) {
      manualObjective = text ? String(text) : null;
      render();
    },
    // 直接顯示一句提示；opts = { duration, style: 'info'|'ok'|'warn', objective }
    prompt(text: string, opts: Record<string, any> = {}) {
      elHint.textContent = String(text || '');
      elHint.className = 'ibh-hint ibh-fade' + (opts.style && opts.style !== 'info' ? ' ibh-' + opts.style : '');
      replayFade(elHint);
      if (opts.objective) {
        manualObjective = String(opts.objective);
        render();
      }
      if (opts.duration) {
        setTimeout(() => {
          const hints = currentHints();
          if (hints.length) elHint.textContent = hints[hintIndex];
        }, opts.duration);
      }
      startRotation();
    },
    // 鼓勵性反饋：正確＝「核對有據」風格；錯誤＝「再核對一次原文」風格，絕不直接給答案
    feedback(ok: boolean, msg?: string) {
      showFeedback(Boolean(ok), msg ? String(msg) : undefined);
    },
    // 隱藏提示列與徽章
    clear() {
      stopRotation();
      badge.hidden = true;
      bar.hidden = true;
    },
    // 清空狀態機並重新開始
    reset() {
      engine.reset();
      manualObjective = null;
      hintIndex = 0;
      elFeedback.hidden = true;
      badge.hidden = false;
      bar.hidden = false;
      render();
      startRotation();
    },
  };
  window.IBHints = api;

  render();
  startRotation();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initUI();
}