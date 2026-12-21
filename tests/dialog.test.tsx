// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// 幻覺調查局 — dialog.ts 腳本資料 smoke test
// 執行：node --test tests/dialog.test.ts
// 驗證：
// 1. 四個角色 × 兩個案件都有腳本內容，每角色每案件 3-5 題
// 2. 每題都有問題文字（q）與回答（a）
// 3. 腳本引用的數字與案件事實一致，無捏造數字
// 4. 案件關鍵事實關鍵字存在（防止與事實矛盾）

// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const { IB_SCRIPTS, IB_NPCS } = await import('../src/features/dialog/dialog.tsx');

let failures = 0;
const ok = (cond, msg) => {
  if (!cond) {
    failures++;
    console.error(`  ✗ ${msg}`);
  }
};

const EXPECT_NPCS = ['instructor', 'archivist', 'student', 'teacher'];

// 案件事實允許出現的數字（阿拉伯數字）
const ALLOWED_ARABIC = {
  0: new Set(['35', '32']), // 案件一：35 位學生、32 位完成問卷
  1: new Set(['100', '82', '18', '61']), // 案件二：100 回覆、82 滿意、18 不滿意、61 漲價少買
};
// 允許出現的中文數字短語（含單位）
const ALLOWED_CN = {
  0: new Set(['四週']),
  1: new Set(['兩週', '一個年級']),
};

console.log('=== dialog.js 腳本 smoke test ===');

// 1. 角色齊全
ok(IB_NPCS.length === 4, `應有四角色，實際 ${IB_NPCS.length}`);
for (const id of EXPECT_NPCS) {
  ok(!!IB_SCRIPTS[id], `缺少角色 ${id}`);
}

const ARABIC_RE = /\d+/g;
const CN_RE = /[一二三四五六七八九十兩]+[位週人]|[一二三四五六七八九十兩]+個?年級/g;

for (const id of EXPECT_NPCS) {
  const npc = IB_SCRIPTS[id];
  if (!npc) continue;
  ok(!!npc.name, `${id} 缺少角色名`);
  for (const level of [0, 1]) {
    const qs = npc.levels?.[level];
    ok(Array.isArray(qs), `${id} 案件 ${level + 1} 缺少腳本`);
    if (!Array.isArray(qs)) continue;
    ok(qs.length >= 3 && qs.length <= 5, `${id} 案件 ${level + 1} 題數 ${qs.length} 不在 3-5 之間`);
    const ids = new Set();
    for (const item of qs) {
      ok(typeof item.id === 'string' && item.id.length > 0, `${id} 案件 ${level + 1} 有題目缺少 id`);
      ok(!ids.has(item.id), `${id} 題目 id 重複：${item.id}`);
      ids.add(item.id);
      ok(typeof item.q === 'string' && item.q.trim().length > 0, `${id}/${item.id} 缺少問題文字`);
      ok(typeof item.a === 'string' && item.a.trim().length > 0, `${id}/${item.id} 缺少回答文字`);

      // 3. 數字一致性檢查（只檢查回答文字中的事實數字）
      const text = `${item.q}\n${item.a}`;
      for (const m of text.matchAll(ARABIC_RE)) {
        ok(ALLOWED_ARABIC[level].has(m[0]), `${id}/${item.id} 出現非案件事實的數字 ${m[0]}（案件 ${level + 1}）`);
      }
      for (const m of text.matchAll(CN_RE)) {
        ok(ALLOWED_CN[level].has(m[0]), `${id}/${item.id} 出現非案件事實的中文數字「${m[0]}」（案件 ${level + 1}）`);
      }
    }
  }
}

// 4. 案件關鍵事實檢查（回答集合中必須能查到這些事實，且不得出現矛盾數字）
const allText = (level) =>
  EXPECT_NPCS.map((id) => IB_SCRIPTS[id].levels[level].map((x) => x.a).join('\n')).join('\n');

const t0 = allText(0);
ok(t0.includes('35'), '案件一腳本應提及 35 位學生');
ok(t0.includes('32'), '案件一腳本應提及 32 位完成問卷');
ok(t0.includes('四週'), '案件一腳本應提及四週');
ok(t0.includes('未蒐集學期成績') || t0.includes('沒有蒐集學期成績'), '案件一腳本應說明未蒐集學期成績');
ok(t0.includes('對照組'), '案件一腳本應提及對照組');
ok(t0.includes('使用意願'), '案件一腳本應提及問卷記錄使用意願');
ok(t0.includes('無法核實'), '案件一腳本應提及白皮書無法核實');
ok(!t0.includes('40%'), '案件一腳本不得把 40% 當成事實（那是 AI 主張）');

const t1 = allText(1);
ok(t1.includes('100'), '案件二腳本應提及 100 位回覆');
ok(t1.includes('82'), '案件二腳本應提及 82 人滿意口味');
ok(t1.includes('18'), '案件二腳本應提及 18 人不滿意');
ok(t1.includes('61'), '案件二腳本應提及 61 人漲價會減少購買');
ok(t1.includes('兩週'), '案件二腳本應提及兩週');
ok(t1.includes('一個年級'), '案件二腳本應提及僅一個年級');

if (failures === 0) {
  console.log('✓ 全部通過：四角色 × 兩案件腳本齊全，數字與案件事實一致');
} else {
  console.error(`✗ ${failures} 項失敗`);
  process.exit(1);
}