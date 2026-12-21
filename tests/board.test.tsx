// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/board.test.ts — 證據板計分邏輯測試（純函式，無 DOM，使用 stub case-data）
// 執行：node --test tests/board.test.ts
import assert from 'node:assert/strict';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const { scoreClaim } = await import('../src/features/board/board.tsx');

// --- stub case-data（依契約，不使用真實 case-data.js） ---
const STUB_PROBLEM_TYPES = {
  fake_source: '虛構來源',
  unsupported: '來源不支持主張',
  outdated: '資料過期',
  leap: '推論跳躍',
  cherry: '片面選證',
  sound: '可信主張',
};

const STUB_CLAIM = {
  id: 'c1',
  text: '使用學伴 AI 一學期，學生平均成績提升 40%。',
  type: 'unsupported',
  evidenceId: 'archive',
  explain: '試辦只有四週，也未蒐集學期成績。',
  keywords: ['四週', '問卷', '成績'],
};

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

test('全對：證據＋類型＋理由關鍵字 → 3 分', () => {
  const r = scoreClaim(
    { evidence: 'archive', type: 'unsupported', reason: '試辦紀錄只有四週，根本沒有學期成績。' },
    STUB_CLAIM
  );
  assert.equal(r.score, 3);
  assert.equal(r.evidenceOk, true);
  assert.equal(r.typeOk, true);
  assert.equal(r.reasonOk, true);
});

test('只有證據選對 → 1 分', () => {
  const r = scoreClaim(
    { evidence: 'archive', type: 'leap', reason: '' },
    STUB_CLAIM
  );
  assert.equal(r.score, 1);
  assert.equal(r.evidenceOk, true);
  assert.equal(r.typeOk, false);
  assert.equal(r.reasonOk, false);
});

test('理由含關鍵字加 1（證據錯、類型對、理由含「四週」）→ 2 分', () => {
  const r = scoreClaim(
    { evidence: 'catalog', type: 'unsupported', reason: '原始紀錄說只有四週，對不上這句話。' },
    STUB_CLAIM
  );
  assert.equal(r.score, 2);
  assert.equal(r.evidenceOk, false);
  assert.equal(r.typeOk, true);
  assert.equal(r.reasonOk, true);
});

test('空白理由不計分（證據＋類型全對也只有 2 分）', () => {
  const r = scoreClaim(
    { evidence: 'archive', type: 'unsupported', reason: '   ' },
    STUB_CLAIM
  );
  assert.equal(r.score, 2);
  assert.equal(r.evidenceOk, true);
  assert.equal(r.typeOk, true);
  assert.equal(r.reasonOk, false);
});

test('理由寫了但不含任何關鍵字 → 不給理由分', () => {
  const r = scoreClaim(
    { evidence: 'archive', type: 'unsupported', reason: '我覺得這句話怪怪的。' },
    STUB_CLAIM
  );
  assert.equal(r.score, 2);
  assert.equal(r.reasonOk, false);
});

test('全錯 → 0 分', () => {
  const r = scoreClaim({ evidence: '', type: '', reason: '' }, STUB_CLAIM);
  assert.equal(r.score, 0);
  assert.equal(r.evidenceOk, false);
  assert.equal(r.typeOk, false);
  assert.equal(r.reasonOk, false);
});

test('空答案與空主張不拋例外', () => {
  const r = scoreClaim(null, null);
  assert.equal(r.score, 0);
  assert.ok(typeof r.feedback === 'string' && r.feedback.length > 0);
});

test('反饋文案不直接洩露正確類型（六種類型逐一檢查）', () => {
  const combos = [
    { evidence: 'wrong', type: 'wrong', reason: '' },
    { evidence: 'archive', type: 'wrong', reason: '' },
    { evidence: 'wrong', type: 'leap', reason: '沒有關鍵字。' },
    { evidence: 'archive', type: 'unsupported', reason: '沒有關鍵字。' },
  ];
  for (const [key, label] of Object.entries(STUB_PROBLEM_TYPES)) {
    const claim = { ...STUB_CLAIM, type: key };
    for (const c of combos) {
      if (c.type === key) continue; // 只檢查「類型選錯」時不洩露
      const r = scoreClaim(c, claim);
      assert.ok(
        !r.feedback.includes(label),
        `類型為 ${key} 時反饋 leaked 正確標籤「${label}」：${r.feedback}`
      );
    }
  }
});

test('反饋文案不直接點名正確證據 id', () => {
  const r = scoreClaim({ evidence: 'wrong', type: 'leap', reason: '' }, STUB_CLAIM);
  assert.ok(!r.feedback.includes('archive'), '反饋不得出現正確證據 id');
});

test('反饋會依三軸對錯給出具體指引', () => {
  const wrongEvidence = scoreClaim({ evidence: 'wrong', type: 'unsupported', reason: '試辦只有四週。' }, STUB_CLAIM);
  assert.match(wrongEvidence.feedback, /證據/);
  const wrongType = scoreClaim({ evidence: 'archive', type: 'leap', reason: '問卷內容。' }, STUB_CLAIM);
  assert.match(wrongType.feedback, /類型/);
  const noReason = scoreClaim({ evidence: 'archive', type: 'unsupported', reason: '' }, STUB_CLAIM);
  assert.match(noReason.feedback, /理由/);
  const allGood = scoreClaim({ evidence: 'archive', type: 'unsupported', reason: '只有四週的資料。' }, STUB_CLAIM);
  assert.equal(allGood.score, 3);
  assert.match(allGood.feedback, /證據選對|站得住腳|標得準/);
});

test('分數上限為 3（各軸最多計一次）', () => {
  const r = scoreClaim(
    { evidence: 'archive', type: 'unsupported', reason: '四週、問卷、成績都沒有。' },
    STUB_CLAIM
  );
  assert.equal(r.score, 3);
  assert.ok(r.score <= 3);
});

console.log(`\n全部 ${passed} 項測試通過`);