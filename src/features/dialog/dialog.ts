// 幻覺調查局 — NPC 訪談對話系統（dialog.ts）
// 立繪對話 modal：林教官、檔案管理員、學生、教師。
// API：window.IBDialog = { open(npcId), close(), isOpen() }
// 事件：監聽 'ib:talk'（detail={npc}）自動開啟；監聽 'ib:case-start'（detail={level}）同步案件；
//       派發 'ib:interview'（detail={npc, questionId}）於首次答完一題時。
// 腳本內容嚴格依案件事實，不含捏造數字。

import type { NpcId } from '../../types.ts';
import './dialog.css';

/** 單題腳本：id＝題目唯一識別、q＝問題文字、a＝回答文字 */
interface ScriptItem {
  id: string;
  q: string;
  a: string;
}

/** 單一角腳本：含立繪路徑（可為 null）與各案件題庫 */
interface NpcScript {
  name: string;
  title: string;
  char: string;
  portrait: { full: string | null; head: string | null } | null;
  levels: Record<number, ScriptItem[]>;
}

// ---------- 角色腳本（純資料，供測試驗證） ----------
// levels 的鍵為案件索引：0＝案件一『失真的報告』、1＝案件二『片面的結論』。
export const IB_SCRIPTS: Record<string, NpcScript> = {
  instructor: {
    name: '林教官',
    title: '調查指導教官',
    char: '林',
    portrait: {
      full: '/assets/characters/instructor-full.webp',
      head: '/assets/characters/instructor.webp',
    },
    levels: {
      0: [
        {
          id: 'ins-1-1',
          q: '你讀過那份 AI 採購報告了嗎？先說說你注意到哪些主張。',
          a: '先別急。報告的主張要逐項拆開，一句話裡可能只有一部分有依據，其餘是補上去的。說給我聽。',
        },
        {
          id: 'ins-1-2',
          q: '校內試辦紀錄，你看出什麼了？',
          a: '我不會直接給你答案。反過來問你：這份紀錄測量了什麼？又漏了什麼？先釐清這兩點。',
        },
        {
          id: 'ins-1-3',
          q: '報告引用了《校園數位學習白皮書》，你打算怎麼查證？',
          a: '查引用先查清單。注意，「無法核實」和「主張錯誤」是兩件事，分清楚再下判斷。',
        },
        {
          id: 'ins-1-4',
          q: '你說報告的數字有問題，你的推理思路是什麼？',
          a: '方向對。用原始紀錄核對數字，再說結論。你的依據來自哪一份資料？說清楚。',
        },
      ],
      1: [
        {
          id: 'ins-2-1',
          q: '第二案的資料都是真的。你覺得 AI 的結論怪在哪裡？',
          a: '這次不是資料騙人，是取樣的問題。想想看：一份資料能支持「全部」這個詞嗎？',
        },
        {
          id: 'ins-2-2',
          q: '滿意度那個數字，你準備怎麼核對？',
          a: '回到原始統計。百分比背後的分子分母是什麼？先確認統計怎麼組成的。',
        },
        {
          id: 'ins-2-3',
          q: '有家長或學生提到價格，這算什麼證據？',
          a: '先看資料怎麼寫，再問它能不能支持 AI 的推論。反面證據被忽略了嗎？你怎麼確定？',
        },
        {
          id: 'ins-2-4',
          q: '試辦的範圍，你查到什麼了？',
          a: '範圍決定結論的邊界。兩件事：試辦了多久、涵蓋了誰。這兩點你查到了嗎？',
        },
      ],
    },
  },
  archivist: {
    name: '檔案管理員',
    title: '資料室管理',
    char: '檔',
    portrait: null,
    levels: {
      0: [
        {
          id: 'arc-1-1',
          q: '這個案件有哪幾份資料？',
          a: '共三份：AI 生成的採購報告（待查文件）、校內試辦紀錄（一手資料）、正式出版資料清單（索引資料）。性質不同，用法也不同。',
        },
        {
          id: 'arc-1-2',
          q: '試辦紀錄的內容與限制是什麼？',
          a: '一手資料。記載一班 35 位學生參與四週試辦，其中 32 位完成使用後問卷；問卷記錄使用意願與自評感受。未蒐集學期成績，也未設對照組。不能用來推論成績變化。',
        },
        {
          id: 'arc-1-3',
          q: '出版清單能確認些什麼？',
          a: '索引資料。截至本案整理日期，清單未收錄《校園數位學習白皮書》，報告所列作者與出版單位亦無法核實。此結果僅限本案的指定資料範圍。',
        },
      ],
      1: [
        {
          id: 'arc-2-1',
          q: '第二案的資料有哪些？',
          a: '共三份：AI 校園餐飲建議（待查文件）、學生問卷統計（一手資料）、試辦範圍說明（計畫文件）。',
        },
        {
          id: 'arc-2-2',
          q: '問卷統計記載了什麼？',
          a: '一手資料。100 位學生回覆：82 人滿意口味，18 人不滿意；另有 61 人表示若價格增加，會減少購買。問卷只涵蓋一個年級。',
        },
        {
          id: 'arc-2-3',
          q: '試辦範圍說明了什麼限制？',
          a: '計畫文件。試辦為期兩週，僅在一個年級進行；尚未評估其他年級、長期購買量，或正式上線後的成本。',
        },
      ],
    },
  },
  student: {
    name: '學生',
    title: '試辦學生',
    char: '學',
    portrait: { full: '/assets/characters/student.webp', head: null },
    levels: {
      0: [
        {
          id: 'stu-1-1',
          q: '這次的學伴 AI 試辦，是什麼情況？',
          a: '我們一班 35 位學生試用了四週，其中 32 位完成了使用後問卷。',
        },
        {
          id: 'stu-1-2',
          q: '問卷都問了什麼？',
          a: '只記錄使用意願和自評感受，像是用得順不順、願不願意繼續用。',
        },
        {
          id: 'stu-1-3',
          q: '試辦有記錄學期成績嗎？',
          a: '沒有。四週裡沒有蒐集學期成績，也沒有對照班級可以比較，所以成績有沒有 Giải 變化，我們其實不知道。',
        },
      ],
      1: [
        {
          id: 'stu-2-1',
          q: '新菜單吃起來怎麼樣？',
          a: '問卷有 100 位學生回覆，82 人滿意口味，18 人不滿意。我自己覺得口味還行。',
        },
        {
          id: 'stu-2-2',
          q: '如果新菜單漲價，你會買嗎？',
          a: '應該不會。問卷裡 61 人都說價格增加會減少購買，我也是其中之一。',
        },
        {
          id: 'stu-2-3',
          q: '其他年級也有試吃嗎？',
          a: '還沒有。只有我們年級試了兩週，其他年級沒用過新菜單。',
        },
      ],
    },
  },
  teacher: {
    name: '教師',
    title: '試辦負責教師',
    char: '師',
    portrait: { full: '/assets/characters/teacher.webp', head: null },
    levels: {
      0: [
        {
          id: 'tea-1-1',
          q: '請說明這次學伴 AI 試辦的範圍。',
          a: '一班 35 位學生、為期四週，其中 32 位完成使用後問卷。問卷記錄使用意願與自評感受。',
        },
        {
          id: 'tea-1-2',
          q: '有收學期成績嗎？有設對照組嗎？',
          a: '都沒有。試辦期間未蒐集學期成績，也未設對照組，所以這次設計無法比較成績變化。',
        },
        {
          id: 'tea-1-3',
          q: '這份試辦紀錄能支持什麼結論？',
          a: '只能反映學生的使用意願與自評感受。任何關於成績提升的說法，都不在這份資料能支持的範圍內。',
        },
      ],
      1: [
        {
          id: 'tea-2-1',
          q: '這次新菜單試辦的範圍是怎麼規劃的？',
          a: '試辦為期兩週，僅在一個年級進行。',
        },
        {
          id: 'tea-2-2',
          q: '問卷結果反映了什麼？',
          a: '100 位學生回覆：82 人滿意口味，18 人不滿意；另有 61 人表示若價格增加，會減少購買。',
        },
        {
          id: 'tea-2-3',
          q: '可以據此決定全面改版嗎？',
          a: '還不行。我們尚未評估其他年級、長期購買量，以及正式上線後的成本，這些都是全面改版前必須補的。',
        },
      ],
    },
  },
};

export const IB_NPCS = Object.keys(IB_SCRIPTS) as NpcId[];

// ---------- 瀏覽器環境：DOM 建立與互動 ----------
const STORE_ANSWERS = 'hbi-interviews-v1';
const STORE_STATE = 'hbi-v3';

function readJSON(key: string): any {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function currentLevel(): number {
  const s = readJSON(STORE_STATE);
  const lv = s && typeof s.level === 'number' ? s.level : 0;
  return lv === 1 ? 1 : 0;
}

function loadAnswers(): Record<string, Record<string, boolean>> {
  const a = readJSON(STORE_ANSWERS);
  return a && typeof a === 'object' ? a : {};
}

function saveAnswers(data: Record<string, Record<string, boolean>>) {
  try {
    localStorage.setItem(STORE_ANSWERS, JSON.stringify(data));
  } catch {
    /* 儲存失敗不影響對話 */
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // activeQ 目前選中的題目 id（原本執行期才補掛，這裡顯式初始化，行為不變）
  const dom: { root: HTMLElement | null; current: string | null; activeQ: string | null } = {
    root: null,
    current: null,
    activeQ: null,
  };

  function questionsFor(npcId: string, level: number): ScriptItem[] {
    const npc = IB_SCRIPTS[npcId];
    if (!npc) return [];
    return npc.levels[level] || [];
  }

  function buildPortrait(npc: NpcScript): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'ibd-portrait';
    const fallback = (): void => {
      wrap.textContent = '';
      const badge = document.createElement('div');
      badge.className = 'ibd-portrait-fallback';
      badge.textContent = npc.char;
      const title = document.createElement('small');
      title.className = 'ibd-portrait-title';
      title.textContent = npc.title;
      wrap.append(badge, title);
    };
    const candidates = [];
    if (npc.portrait) {
      if (npc.portrait.full) candidates.push(npc.portrait.full);
      if (npc.portrait.head) candidates.push(npc.portrait.head);
    }
    if (!candidates.length) {
      fallback();
      return wrap;
    }
    let i = 0;
    const tryNext = () => {
      if (i >= candidates.length) {
        fallback();
        return;
      }
      const img = document.createElement('img');
      img.className = 'ibd-portrait-img';
      img.alt = npc.name;
      img.src = candidates[i++];
      img.addEventListener('error', () => {
        img.remove();
        tryNext();
      });
      wrap.appendChild(img);
    };
    tryNext();
    return wrap;
  }

  function render(npcId: string) {
    const npc = IB_SCRIPTS[npcId];
    const level = currentLevel();
    const root = dom.root;
    root.textContent = '';

    const answers = loadAnswers();
    const answered = (answers[npcId] && answers[npcId][dom.activeQ]) || false;

    // 頂部：角色名＋關閉
    const top = document.createElement('div');
    top.className = 'ibd-top';
    const nameBox = document.createElement('div');
    const kicker = document.createElement('small');
    kicker.textContent = npc.title;
    const name = document.createElement('h2');
    name.className = 'ibd-name';
    name.textContent = npc.name;
    nameBox.append(kicker, name);
    const closeBtn = document.createElement('button');
    closeBtn.className = 'ibd-close';
    closeBtn.setAttribute('aria-label', '關閉對話');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => close());
    top.append(nameBox, closeBtn);

    // 主體：立繪＋對話
    const body = document.createElement('div');
    body.className = 'ibd-body';
    if (npcId === 'archivist') body.classList.add('ibd-archivist');
    body.appendChild(buildPortrait(npc));

    const text = document.createElement('div');
    text.className = 'ibd-text';
    const bubble = document.createElement('p');
    bubble.className = 'ibd-bubble';
    text.appendChild(bubble);
    body.appendChild(text);

    // 問題選單
    const menu = document.createElement('div');
    menu.className = 'ibd-questions';
    const label = document.createElement('div');
    label.className = 'ibd-q-label';
    label.textContent = dom.activeQ ? '繼續提問' : '選擇一個問題';
    menu.appendChild(label);

    const showAnswer = (item: ScriptItem) => {
      bubble.textContent = item.a;
      const all = loadAnswers();
      if (!all[npcId]) all[npcId] = {};
      const firstTime = !all[npcId][item.id];
      all[npcId][item.id] = true;
      saveAnswers(all);
      if (firstTime) {
        window.dispatchEvent(
          new CustomEvent('ib:interview', { detail: { npc: npcId, questionId: item.id } }),
        );
      }
      renderQuestions();
    };

    const renderQuestions = () => {
      menu.querySelectorAll('.ibd-q').forEach((n) => n.remove());
      questionsFor(npcId, level).forEach((item) => {
        const done = (answers[npcId] && answers[npcId][item.id]) || item.id === dom.activeQ;
        const btn = document.createElement('button');
        btn.className = 'ibd-q' + (item.id === dom.activeQ ? ' ibd-q-active' : '');
        btn.textContent = item.q;
        btn.addEventListener('click', () => {
          dom.activeQ = item.id;
          showAnswer(item);
        });
        if (done) btn.classList.add('ibd-q-done');
        menu.appendChild(btn);
      });
    };

    bubble.textContent = '有什麼想問的？問吧。';
    if (dom.activeQ) {
      const item = questionsFor(npcId, level).find((x) => x.id === dom.activeQ);
      if (item) bubble.textContent = item.a;
    }
    renderQuestions();

    root.append(top, body, menu);
  }

  function open(npcId: string) {
    if (!IB_SCRIPTS[npcId]) return;
    close();
    dom.current = npcId;
    dom.activeQ = null;
    const root = document.createElement('div');
    root.className = 'ibd-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', `${IB_SCRIPTS[npcId].name}的訪談`);
    const shade = document.createElement('div');
    shade.className = 'ibd-shade';
    shade.addEventListener('click', () => close());
    const panel = document.createElement('section');
    panel.className = 'ibd-panel';
    root.append(shade, panel);
    dom.root = panel;
    document.body.appendChild(root);
    render(npcId);
  }

  function close() {
    if (dom.root) {
      dom.root.parentElement?.remove();
      dom.root = null;
      dom.current = null;
      dom.activeQ = null;
    }
  }

  function isOpen() {
    return !!dom.root;
  }

  window.addEventListener('ib:talk', (e: Event) => {
    const npc = e && (e as CustomEvent).detail && (e as CustomEvent).detail.npc;
    if (npc && IB_SCRIPTS[npc]) open(npc);
  });

  window.addEventListener('ib:case-start', (e: Event) => {
    const lv = e && (e as CustomEvent).detail && (e as CustomEvent).detail.level;
    if (typeof lv !== 'number') return;
    if (dom.current && dom.root) {
      dom.activeQ = null;
      render(dom.current);
    }
  });

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isOpen()) close();
  });

  window.IBDialog = { open, close, isOpen };
}