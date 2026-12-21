// hints.js — 情境式提示系統（幻覺調查局）
// 純邏輯狀態機（可在 node 測試）＋ 瀏覽器端 UI（DOM 自行建立，不改 index.html）。
// API：window.IBHints = { setObjective, prompt, feedback, clear, reset }

// ---------- 步驟定義（提示文字：繁體中文、口語、調查員情境感） ----------

export const STEPS = {
  'read-report': {
    objective: '讀取桌上的 AI 採購報告',
    hints: [
      '桌上的 AI 採購報告就是我們要查的第一份文件，點它看看。',
      '報告裡有三項主張——先弄清楚它們各別講了什麼，才找得到原始資料。',
      '別急著下結論，把報告收進證物袋，我們才有比對的基準。',
    ],
  },
  'go-archive': {
    objective: '前往資料室',
    hints: [
      '報告引用的白皮書找不到出處——去資料室的出版清單確認一下。',
      '有些答案不在桌上。離開本部，往資料室的方向走過去。',
      '走一趟資料室，一手資料比轉述可靠得多。',
    ],
  },
  'collect-archive': {
    objective: '收集校內試辦紀錄',
    hints: [
      '資料室內的校內試辦紀錄是一手資料，把它收進證物袋。',
      '注意紀錄測量的範圍：只有四週、沒有學期成績，也沒有設對照組。',
      '這份紀錄能回答「成績真的提升了嗎」——收進證物袋再說。',
    ],
  },
  'collect-catalog': {
    objective: '收集正式出版資料清單',
    hints: [
      '報告引用的《校園數位學習白皮書》——資料室的出版清單裡有它嗎？',
      '清單能確認報告的引用是真是假，收進證物袋吧。',
      '出處核不上，引用就有問題。去把出版清單查清楚。',
    ],
  },
  'go-school': {
    objective: '前往教室',
    hints: [
      '文件都到齊了——接下來去教室，聽聽現場的人怎麼說。',
      '換個場景：前往教室，實際用過這套系統的學生與教師就在那裡。',
      '紙本資料之外，還需要第一手的說法。去教室看看。',
    ],
  },
  'interview-student': {
    objective: '訪談學生',
    hints: [
      '先和學生聊聊實際的使用經驗，別只聽「感覺不錯」這種答案。',
      '追問細節：用了多久？問卷填了什麼？感受跟實際效果是兩回事。',
      '問完學生，記得也找教師聊聊，兩邊的說法要互相核對。',
    ],
  },
  'interview-teacher': {
    objective: '訪談教師',
    hints: [
      '教師視角的說法，可以和文件、學生的說法互相印證。',
      '向教師確認：試辦的範圍、時間，還有沒有我們沒注意到的條件。',
      '多方交叉比對，才能拆穿「看起來合理」的說法。',
    ],
  },
  'final-verdict': {
    objective: '返回推理結案',
    hints: [
      '三份證物都在手上了——回到推理介面，幫每項主張找到對應的證據。',
      '配對證據、選出判斷，再把理由寫清楚，就能結案。',
      '最後一步：逐項核對主張與證據，確認沒有一項是「想當然」。',
    ],
  },
  done: {
    objective: '結案',
    hints: [
      '三項主張都判定完成了。你已經練習核對數字、引用與推論範圍。',
      '結案報告出爐——每一步的判斷都有證據撐腰，這就是調查員的功夫。',
    ],
  },
};

const EVIDENCE_IDS = ['report', 'archive', 'catalog'];

// ---------- 純邏輯引擎 ----------

export function createEngine() {
  const state = {
    evidence: new Set(),   // 已收集證物：report / archive / catalog
    visited: new Set(['hub']), // 已造訪場景：hub / archive / school
    interviews: new Set(), // 已訪談角色：student / teacher
    verdicts: new Set(),   // 已判定正確的主張索引（0..2）
  };

  // 依目前狀態推導步骤（允許亂序收集，但提示永遠指向「下一步」）
  function derive() {
    const { evidence, visited, interviews, verdicts } = state;
    let stepId;
    if (verdicts.size >= 3) stepId = 'done';
    else if (!evidence.has('report')) stepId = 'read-report';
    else if (!evidence.has('archive')) stepId = visited.has('archive') ? 'collect-archive' : 'go-archive';
    else if (!evidence.has('catalog')) stepId = visited.has('archive') ? 'collect-catalog' : 'go-archive';
    else if (!visited.has('school')) stepId = 'go-school';
    else if (!interviews.has('student')) stepId = 'interview-student';
    else if (!interviews.has('teacher')) stepId = 'interview-teacher';
    else stepId = 'final-verdict';
    const step = STEPS[stepId];
    return {
      stepId,
      objective: step.objective,
      hints: step.hints.slice(),
      evidenceCount: evidence.size,
      totalEvidence: EVIDENCE_IDS.length,
    };
  }

  // 吃進一個事件，回傳 true 代表狀態有變（UI 需要重新推導提示）
  function apply(event, detail) {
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
    if (event === 'ib:interview') {
      const raw = detail && detail.npc ? String(detail.npc) : '';
      const npc = raw === 'student' ? 'student' : raw === 'teacher' ? 'teacher' : raw;
      if (npc !== 'student' && npc !== 'teacher') return false;
      if (state.interviews.has(npc)) return false;
      state.interviews.add(npc);
      return true;
    }
    if (event === 'ib:verdict') {
      const claim = detail ? Number(detail.claim) : NaN;
      if (!Number.isInteger(claim) || claim < 0 || claim > 2) return false;
      if (!detail || !detail.correct) return false; // 只有判定正確才計入進度
      if (state.verdicts.has(claim)) return false;
      state.verdicts.add(claim);
      return true;
    }
    return false;
  }

  function reset() {
    state.evidence.clear();
    state.visited.clear();
    state.visited.add('hub');
    state.interviews.clear();
    state.verdicts.clear();
  }

  return { state, apply, derive, reset };
}

//  convenience：餵事件序列，回傳每一步的推導结果（給測試與除錯用）
export function runSequence(events) {
  const engine = createEngine();
  const trace = [engine.derive()];
  for (const [event, detail] of events) {
    if (engine.apply(event, detail)) trace.push(engine.derive());
  }
  return trace;
}

// ---------- 反饋語句庫（絕不直接給答案） ----------

const FEEDBACK_OK = [
  '判定有據——證據與判斷吻合，這就是一手資料的功夫。',
  '漂亮，這條主張站得住腳。繼續核對其他項。',
  '證據與判斷吻合。保持這種嚴謹，結案離你不遠了。',
];
const FEEDBACK_RETRY = [
  '再核對一次原文——好像還少了一點，再想想。',
  '這個判斷和資料的範圍對不太上，回去翻翻原始紀錄。',
  '先別急，把主張拆成數字、引用、範圍，逐項再核對一次。',
];

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// ---------- 瀏覽器端 UI（DOM 自建，樣式在 hints.css） ----------

function initUI() {
  // 動態引入樣式（不改 index.html）
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./hints.css', import.meta.url).href;
  document.head.appendChild(link);

  const engine = createEngine();
  let manualObjective = null; // setObjective() 的手動覆盖，reset 或 null 時改用推導
  let hintIndex = 0;
  let rotateTimer = null;
  let feedbackTimer = null;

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

  const elObjective = badge.querySelector('#ibhObjective');
  const elProgress = badge.querySelector('#ibhProgress');
  const elHint = bar.querySelector('#ibhHint');
  const elFeedback = bar.querySelector('#ibhFeedback');
  const elBody = bar.querySelector('#ibhBody');
  const elToggle = bar.querySelector('#ibhToggle');
  const elHead = bar.querySelector('#ibhBarHead');

  function replayFade(el) {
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
    elProgress.textContent = `證物 ${d.evidenceCount} / ${d.totalEvidence}`;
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

  function showFeedback(ok, msg) {
    const base = ok ? pick(FEEDBACK_OK) : pick(FEEDBACK_RETRY);
    elFeedback.textContent = (ok ? '◆ 判定有據｜' : '◇ 再核對一次｜') + (msg || base);
    elFeedback.className = 'ibh-feedback ibh-fade ' + (ok ? 'ibh-ok' : 'ibh-retry');
    elFeedback.hidden = false;
    replayFade(elFeedback);
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      elFeedback.hidden = true;
    }, 7000);
  }

  // 事件監聽（只監聽，不修改線上行為）
  function onSceneItem(e) {
    if (engine.apply('scene:item', e.detail)) {
      manualObjective = null;
      render();
      startRotation();
    }
  }
  function onSceneChange(e) {
    if (engine.apply('ib:scene-change', e.detail || {})) {
      manualObjective = null;
      render();
    }
  }
  function onInterview(e) {
    if (engine.apply('ib:interview', e.detail || {})) {
      manualObjective = null;
      render();
    }
  }
  function onVerdict(e) {
    if (engine.apply('ib:verdict', e.detail || {})) {
      manualObjective = null;
      render();
      showFeedback(true, '');
    }
  }
  window.addEventListener('scene:item', onSceneItem);
  window.addEventListener('ib:scene-change', onSceneChange);
  window.addEventListener('ib:interview', onInterview);
  window.addEventListener('ib:verdict', onVerdict);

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

  // ---------- 公開 API ----------
  const api = {
    // 手動設定目前目標（覆盖推導结果，下一次狀態变更時還原）
    setObjective(text) {
      manualObjective = text ? String(text) : null;
      render();
    },
    // 直接顯示一句提示；opts = { duration, style: 'info'|'ok'|'warn', objective }
    prompt(text, opts = {}) {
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
    // 鼓勵性反饋：正確＝「判定有據」風格；錯誤＝「再核對一次原文」風格，絕不直接給答案
    feedback(ok, msg) {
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