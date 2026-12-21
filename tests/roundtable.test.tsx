// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/roundtable.test.ts — 四人圓桌訪談面板（純邏輯，無 DOM）
// 涵蓋：示範問題資料／來源徽章對應／history 維護／請求 body 組裝／requestRound（stub fetch）
// 執行：node --test tests/roundtable.test.ts
import assert from 'node:assert/strict';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const {
  VALID_NPCS,
  MAX_HISTORY,
  DEMO_QUESTIONS,
  badgeMeta,
  normalizeLevel,
  normalizeHistory,
  appendHistory,
  buildRequestBody,
  requestRound,
} = await import('../src/features/roundtable/roundtable.tsx');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const SIMPLIFIED = /[请学说买满学们个为这]/;

// ---------- 示範問題資料 ----------

await test('兩案各有 2-3 題示範問題且皆為繁體中文', () => {
  const q0 = DEMO_QUESTIONS[0];
  const q1 = DEMO_QUESTIONS[1];
  assert.ok(Array.isArray(q0) && q0.length >= 2 && q0.length <= 3);
  assert.ok(Array.isArray(q1) && q1.length >= 2 && q1.length <= 3);
  for (const q of [...q0, ...q1]) {
    assert.equal(typeof q, 'string');
    assert.ok(q.length >= 8, `題目太短：${q}`);
    assert.ok(!SIMPLIFIED.test(q), `含簡體字：${q}`);
  }
  // 案件一談報告數字與文獻；案件二談滿意度與漲價
  assert.match(q0.join(''), /40%|成績/);
  assert.match(q0.join(''), /白皮書/);
  assert.match(q1.join(''), /滿意/);
  assert.match(q1.join(''), /漲價/);
});

// ---------- 來源徽章對應 ----------

await test('badgeMeta：model→模型回覆、fallback→⚠ 備援', () => {
  assert.equal(badgeMeta('model').label, '模型回覆');
  assert.equal(badgeMeta('model').kind, 'model');
  assert.equal(badgeMeta('fallback').label, '⚠ 備援');
  assert.equal(badgeMeta('fallback').kind, 'fallback');
  // 未知來源一律視為模型回覆（預設值）
  assert.equal(badgeMeta(undefined).kind, 'model');
});

// ---------- level 歸一 ----------

await test('normalizeLevel 只收 0 與 1', () => {
  assert.equal(normalizeLevel(0), 0);
  assert.equal(normalizeLevel(1), 1);
  assert.equal(normalizeLevel('1'), 1);
  assert.equal(normalizeLevel(2), 0);
  assert.equal(normalizeLevel(null), 0);
  assert.equal(normalizeLevel(undefined), 0);
});

// ---------- history 維護 ----------

await test('normalizeHistory 過濾非法 npc、空字串，只留最後 40 筆', () => {
  const input = [
    { npc: 'student', text: '我填過問卷。' },
    { npc: 'unknown', text: '非法角色' },
    null,
    { npc: 'teacher', text: '   ' },
    { npc: 'archivist', text: '查不到就是查不到。' },
    { npc: 'instructor', text: '說重點。' },
  ];
  const out = normalizeHistory(input);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((h) => h.npc), ['student', 'archivist', 'instructor']);
  assert.equal(normalizeHistory(null).length, 0);
  assert.equal(normalizeHistory('not-an-array').length, 0);
});

await test('normalizeHistory 上限 40 筆、單則截 600 字', () => {
  const many = [];
  for (let i = 0; i < 60; i += 1) many.push({ npc: VALID_NPCS[i % 4], text: `第 ${i} 則發言` });
  const out = normalizeHistory(many);
  assert.equal(out.length, MAX_HISTORY);
  assert.equal(out[out.length - 1].text, '第 59 則發言');
  const long = normalizeHistory([{ npc: 'student', text: '長'.repeat(700) }]);
  assert.equal(long[0].text.length, 600);
});

await test('appendHistory 把一輪四位角色發言併入並維持 40 筆上限', () => {
  const replies = [
    { npc: 'student', text: '問卷没有成績題。' },
    { npc: 'teacher', text: '我沒量過成績。' },
    { npc: 'archivist', text: '清單裡查不到白皮書。' },
    { npc: 'instructor', text: '記得對照原始資料。' },
  ];
  const out = appendHistory([], replies);
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((h) => h.npc), ['student', 'teacher', 'archivist', 'instructor']);
  // 非法回覆被丟棄
  const out2 = appendHistory(out, [null, { npc: 'ghost', text: '不認識的人' }, { npc: 'student', text: '' }]);
  assert.equal(out2.length, 4);
  // 併入後仍不超過上限
  let history = [];
  for (let round = 0; round < 12; round += 1) {
    history = appendHistory(history, replies);
    assert.ok(history.length <= MAX_HISTORY);
  }
  assert.equal(history.length, MAX_HISTORY);
});

// ---------- 請求 body 組裝 ----------

await test('buildRequestBody 組出 {question, level, history} 契約格式', () => {
  const body = buildRequestBody('  成績提升是怎麼來的？  ', '1', [
    { npc: 'student', text: '我不知道。' },
    { npc: 'ghost', text: '丟棄' },
  ]);
  assert.deepEqual(Object.keys(body).sort(), ['history', 'level', 'question']);
  assert.equal(body.question, '成績提升是怎麼來的？');
  assert.equal(body.level, 1);
  assert.deepEqual(body.history, [{ npc: 'student', text: '我不知道。' }]);
});

await test('buildRequestBody：question 去空白並截 500 字、空字串回傳空問題', () => {
  const long = '問'.repeat(600);
  assert.equal(buildRequestBody(long, 0, []).question.length, 500);
  assert.equal(buildRequestBody('   ', 0, []).question, '');
  assert.equal(buildRequestBody(null, 9, undefined).level, 0);
  assert.deepEqual(buildRequestBody('x', 0, undefined).history, []);
});

// ---------- requestRound（stub fetch） ----------

await test('requestRound：URL、方法、headers 與 body 組裝正確', async () => {
  const calls = [];
  const stubFetch = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      json: async () => ({
        question: '滿意度怎麼算？',
        replies: [{ npc: 'student', name: '學生', role: '試辦班學生', avatar: '🧑‍🎓', text: '100 人回覆。', source: 'model' }],
      }),
    };
  };
  const data = await requestRound('滿意度怎麼算？', 1, [{ npc: 'teacher', text: '兩週試辦。' }], stubFetch);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/interview-round');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');
  const sent = JSON.parse(calls[0].opts.body);
  assert.deepEqual(sent, { question: '滿意度怎麼算？', level: 1, history: [{ npc: 'teacher', text: '兩週試辦。' }] });
  assert.equal(data.replies.length, 1);
  assert.equal(data.replies[0].source, 'model');
});

await test('requestRound：HTTP 失敗時 throw 友好錯誤', async () => {
  const stubFetch = async () => ({ ok: false, status: 502 });
  await assert.rejects(() => requestRound('測試', 0, [], stubFetch), /訪談請求失敗/);
});

await test('requestRound：回應缺少 replies 陣列時 throw', async () => {
  const stubFetch = async () => ({ ok: true, json: async () => ({ question: '測試' }) });
  await assert.rejects(() => requestRound('測試', 0, [], stubFetch), /格式錯誤/);
});

console.log(`\n${passed} 項測試全數通過`);