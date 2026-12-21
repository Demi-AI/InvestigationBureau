// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/reportlab.test.ts — AI 報告模擬 Lab 純邏輯測試（無 DOM，stub fetch）
// 執行：node --test tests/reportlab.test.ts
import assert from 'node:assert/strict';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const {
  TOPIC_MAX,
  REQUEST_TIMEOUT_MS,
  DISCLAIMER,
  DEMO_TOPICS,
  normalizeTopic,
  buildRequestBody,
  sourceBadge,
  generateReport,
} = await import('../src/features/reportlab/reportlab.tsx');

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`ok - ${name}`);
    });
}

// --- 常數與示範主題資料 ---

await test('主題上限 200、等待上限 70 秒', () => {
  assert.equal(TOPIC_MAX, 200);
  assert.equal(REQUEST_TIMEOUT_MS, 70000);
});

await test('示範主題兩筆：案件一用繁體「採用」、案件二為餐廳菜單', () => {
  assert.equal(DEMO_TOPICS.length, 2);
  const [case1, case2] = DEMO_TOPICS;
  assert.equal(case1.topic, '學校要不要採用學伴 AI');
  assert.equal(case2.topic, '校園餐廳新菜單要不要全面改版');
  // 不得殘留簡體字或英文夾雜（如 adopt、U+9910U+5385、U+5B66U+6821 等簡體寫法）
  const SIMPLIFIED_OR_ENGLISH = new RegExp(['adopt', '\\u9910\\u5385', '\\u5b66\\u6821'].join('|'));
  for (const demo of DEMO_TOPICS) {
    assert.doesNotMatch(demo.topic, SIMPLIFIED_OR_ENGLISH);
    assert.match(demo.label, new RegExp(demo.topic.slice(0, 6)));
  }
});

await test('免責聲明為固定文字，含「不進證據板、不影響計分」', () => {
  assert.equal(
    DISCLAIMER,
    '本報告由 AI 生成，僅供教學展示——它看起來可能有據，但正是你要查證的對象。' +
    '生成內容不進證據板、不影響計分。'
  );
  assert.ok(DISCLAIMER.includes('不進證據板、不影響計分'));
});

// --- 主題正規化 ---

await test('normalizeTopic：去頭尾空白並接受正常輸入', () => {
  const r = normalizeTopic('  學校要不要採用學伴 AI  ');
  assert.equal(r.ok, true);
  assert.equal(r.topic, '學校要不要採用學伴 AI');
});

await test('normalizeTopic：空字串回傳錯誤', () => {
  assert.equal(normalizeTopic('').ok, false);
  assert.equal(normalizeTopic('   ').ok, false);
  assert.equal(normalizeTopic(null).ok, false);
});

await test('normalizeTopic：超過 200 字截取上限', () => {
  const long = '主'.repeat(250);
  const r = normalizeTopic(long);
  assert.equal(r.ok, true);
  assert.equal(r.topic.length, TOPIC_MAX);
});

// --- 請求組裝 ---

await test('buildRequestBody：組出 {topic, level}，level 只收 0/1', () => {
  assert.deepEqual(buildRequestBody('主題 A', 1), { topic: '主題 A', level: 1 });
  assert.deepEqual(buildRequestBody('主題 B', 0), { topic: '主題 B', level: 0 });
  assert.equal(buildRequestBody('主題 C', 2).level, 0);
  assert.equal(buildRequestBody('主題 D', '1').level, 1);
  assert.equal(buildRequestBody('  主題 E  ').topic, '主題 E');
  assert.equal(buildRequestBody('主'.repeat(300)).topic.length, TOPIC_MAX);
});

// --- 來源徽章 ---

await test('sourceBadge：model→「模型回覆」青綠；fallback→「⚠ 備援」暖色', () => {
  const model = sourceBadge('model');
  assert.equal(model.label, '模型回覆');
  assert.ok(model.className.includes('ibrl-badge-model'));
  const fallback = sourceBadge('fallback');
  assert.equal(fallback.label, '⚠ 備援');
  assert.ok(fallback.className.includes('ibrl-badge-fallback'));
});

await test('sourceBadge：未知來源一律視為備援', () => {
  assert.equal(sourceBadge('weird').key, 'fallback');
  assert.equal(sourceBadge(undefined).key, 'fallback');
});

// --- 生成函式（stub fetch） ---

function stubFetch(response: any, capture: any) {
  return async (url, options) => {
    capture.url = url;
    capture.options = options;
    return response;
  };
}

await test('generateReport：以 POST 送出正確 URL、標頭與 body', async () => {
  const capture: any = {};
  const response = {
    ok: true,
    json: async () => ({ topic: '學校要不要採用學伴 AI', text: '報告正文', source: 'model' }),
  };
  const result = await generateReport({
    topic: '學校要不要採用學伴 AI',
    level: 1,
    fetchImpl: stubFetch(response, capture),
  });
  assert.equal(capture.url, '/api/report-generate');
  assert.equal(capture.options.method, 'POST');
  assert.equal(capture.options.headers['Content-Type'], 'application/json');
  assert.ok(capture.options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(capture.options.body), {
    topic: '學校要不要採用學伴 AI',
    level: 1,
  });
  assert.deepEqual(result, {
    topic: '學校要不要採用學伴 AI',
    text: '報告正文',
    source: 'model',
  });
});

await test('generateReport：非 model 來源一律標為 fallback', async () => {
  const response = { ok: true, json: async () => ({ topic: 'T', text: 'X', source: 'fallback' }) };
  const result = await generateReport({ topic: 'T', fetchImpl: stubFetch(response, {}) });
  assert.equal(result.source, 'fallback');
});

await test('generateReport：伺服器回錯誤時拋出服務端錯誤訊息', async () => {
  const response = { ok: false, status: 400, json: async () => ({ error: '請輸入主題' }) };
  await assert.rejects(
    generateReport({ topic: '', fetchImpl: stubFetch(response, {}) }),
    /請輸入主題/
  );
});

await test('generateReport：逾時以 AbortController 中斷', async () => {
  const slowFetch = (url, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('已中止');
        err.name = 'AbortError';
        reject(err);
      });
    });
  await assert.rejects(
    generateReport({ topic: 'T', fetchImpl: slowFetch, timeoutMs: 10 }),
    (e: any) => e.name === 'AbortError'
  );
});

console.log(`\n全部 ${passed} 項測試通過`);