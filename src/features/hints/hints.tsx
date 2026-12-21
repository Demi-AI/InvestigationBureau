// hints.ts — 情境式提示系統（幻覺調查局，純邏輯模組）
// 本檔只保留步驟引擎與反饋語句等純邏輯（node 測試依賴）；UI（頂部目標徽章＋底部提示列、
// 事件監聽、window.IBHints 註冊）已移至 HintsBar.tsx（React 元件），API 形狀零改變：
//   window.IBHints = { setObjective, prompt, feedback, clear, reset }
//
// 新動線（委託→主張核對→證據板→結案）：
//   handoff（委託人交報告）→ collect-evidence（缺證物時到資料室收集原始資料）
//   → check-claims（打開「報告主張核對」逐項核對）→ done（看結案總結）。
// 進度信號：'scene:item'（收集證物）、'ib:scene-change'（造訪場景）、
//   'ib:claim-answered'（主張核對進度）、'ib:board-done'（結案）。
// 舊事件 'ib:verdict'、'ib:interview' 仍相容（不再主要依賴）。


/** 單一步驟定義：目標文字＋輪播提示列 */
export interface StepDef {
  objective: string;
  hints: string[];
}

// ---------- 步驟定義（提示文字：一句明確動作＋一句為什麼；繁體中文、口語） ----------

export const STEPS: Record<string, StepDef> = {
  'handoff': {
    objective: '接收委託人交來的報告',
    hints: [
      '學務組張組長把 AI 整理的報告交下來了——點桌上的報告，先弄清楚委託的是什麼。',
      '報告裡列了幾項主張，每一項都要用原始資料核對——先讀懂主張，才知道要找什麼證據。',
      '委託人的問題只有一個：這份報告哪些能信、哪些不能。答案不在報告裡，在原始資料裡。',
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

export const FEEDBACK_OK = [
  '核對有據——證據與判斷吻合，這就是一手資料的功夫。',
  '漂亮，這一項主張你處理得乾淨。繼續核對其他項。',
  '證據與判斷吻合。保持這種嚴謹，結案離你不遠了。',
];
export const FEEDBACK_RETRY = [
  '再核對一次原文——好像還少了一點，再想想。',
  '這個判斷和資料的範圍對不太上，回去翻翻原始紀錄。',
  '先別急，把主張拆成數字、引用、範圍，逐項再核對一次。',
];

export function pick(list: string[]): string {
  return list[Math.floor(Math.random() * list.length)];
}