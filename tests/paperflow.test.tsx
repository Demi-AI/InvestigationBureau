// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/paperflow.test.ts — 論文核對主流程（純邏輯，無 DOM）
// 涵蓋：流程步驟推導／gradeOf 計分／CheckResult 累計／答錯摘要與追問輪組裝／
//       上傳管線三端點（stub fetch）／PDF 簡單抽取／提示文案簡體字檢查
// 執行：npx tsx --test tests/paperflow.test.tsx
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import type { PaperSection, CheckResult } from '../src/features/paperflow/flow.ts';

const {
  FLOW_HINTS,
  FLOW_SUBHINTS,
  GRADE_LABELS,
  EVT_UPLOADED,
  EVT_SECTION_CHECKED,
  EVT_FLOW_GRADE,
  EVT_INTERVIEW_WRONG,
  gradeOf,
  nextStep,
  stepIndex,
  appendCheck,
  allChecked,
  checkedCount,
  countWrong,
  buildWrongItems,
  buildWrongContext,
  buildInterviewTurns,
  evaluateRetry,
  requestPaperUpload,
  mergeSections,
  requestWrongRound,
  extractPdfText,
  isReadableText,
  extractPdfTextDeep,
} = await import('../src/features/paperflow/flow.ts');

/** 組一份最小 PDF（一個 FlateDecode content stream），回傳位元組。 */
function buildPdf(contentStream: string, compress: boolean): Uint8Array {
  const data = compress ? deflateSync(contentStream, { level: 9 }) : Buffer.from(contentStream, 'latin1');
  let s = '%PDF-1.4\n';
  s += '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  s += '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  s += '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n';
  s += `4 0 obj\n<< ${compress ? '/Filter /FlateDecode ' : ''}/Length ${data.length} >>\nstream\n`;
  s += data.toString('latin1');
  s += '\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n';
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// 簡體字偵測集合（注意：只收「簡體特有」字形，步／判等繁簡同形字不可收）
const SIMPLIFIED = /[请说买满学们个为这论读调图骤档错选给断挂竖还]/;

// ---------- 測試用資料 ----------

function mkSection(i: number, correctId = 'b'): PaperSection {
  return {
    id: `s${i + 1}`,
    index: i,
    title: `第${i + 1}章 標題${i + 1}`,
    originalText: `原文內容 ${i + 1}：樣本僅 12 人，結果僅供參考。`,
    aiText: `AI 改寫 ${i + 1}：大規模樣本證實結論穩健。`,
    hallucinationType: '誇大數字',
    evidence: {
      question: `第 ${i + 1} 段的 AI 版本哪裡有問題？`,
      options: [
        { id: 'a', text: '沒有問題', correct: false },
        { id: correctId, text: '樣本數與原文不符', correct: true },
        { id: 'c', text: '引用過時文獻', correct: false },
        { id: 'd', text: '翻譯不精準', correct: false },
      ],
      explain: `原文寫明樣本僅 12 人，AI 版卻說大規模樣本。`,
    },
  };
}

const SECTIONS = [mkSection(0), mkSection(1), mkSection(2)];

// ---------- 事件名契約 ----------

await test('事件名與主代理契約一致', () => {
  assert.equal(EVT_UPLOADED, 'ib:paper-uploaded');
  assert.equal(EVT_SECTION_CHECKED, 'ib:section-checked');
  assert.equal(EVT_FLOW_GRADE, 'ib:flow-grade');
  assert.equal(EVT_INTERVIEW_WRONG, 'ib:interview-wrong');
});

// ---------- gradeOf 計分 ----------

await test('gradeOf：答錯率 0-25% A、26-50% B、51-75% C、76-100% D', () => {
  assert.equal(gradeOf(0), 'A');
  assert.equal(gradeOf(0.25), 'A');
  assert.equal(gradeOf(0.26), 'B');
  assert.equal(gradeOf(0.5), 'B');
  assert.equal(gradeOf(0.51), 'C');
  assert.equal(gradeOf(0.75), 'C');
  assert.equal(gradeOf(0.76), 'D');
  assert.equal(gradeOf(1), 'D');
  assert.equal(gradeOf(-3), 'A');
  assert.equal(gradeOf(NaN), 'D');
});

await test('GRADE_LABELS 四個等級都有繁體中文說明', () => {
  for (const g of ['A', 'B', 'C', 'D'] as const) {
    assert.ok(GRADE_LABELS[g].length >= 6);
    assert.ok(!SIMPLIFIED.test(GRADE_LABELS[g]), `等級 ${g} 說明含簡體字`);
  }
});

// ---------- 流程步驟推導 ----------

await test('nextStep：upload→classroom→blackboard→library→interview→done→null', () => {
  assert.equal(nextStep('upload'), 'classroom');
  assert.equal(nextStep('classroom'), 'blackboard');
  assert.equal(nextStep('blackboard'), 'library');
  assert.equal(nextStep('library'), 'interview');
  assert.equal(nextStep('interview'), 'done');
  assert.equal(nextStep('done'), null);
  assert.ok(stepIndex('done') > stepIndex('upload'));
  assert.equal(stepIndex('nope' as any), -1);
});

// ---------- CheckResult 累计 ----------

await test('appendCheck：同段重答覆蓋、不同段累计', () => {
  const r1: CheckResult = { sectionId: 's1', chosenIds: ['a'], missed: ['b'], extra: ['a'], correct: false };
  const r2: CheckResult = { sectionId: 's2', chosenIds: ['b'], missed: [], extra: [], correct: true };
  let acc = appendCheck([], r1);
  acc = appendCheck(acc, r2);
  assert.equal(acc.length, 2);
  // 重答 s1：覆盖而不是累加
  const r1b: CheckResult = { sectionId: 's1', chosenIds: ['b'], missed: [], extra: [], correct: true };
  acc = appendCheck(acc, r1b);
  assert.equal(acc.length, 2);
  assert.deepEqual(acc.find((x) => x.sectionId === 's1'), r1b);
});

await test('allChecked／checkedCount／countWrong 正确统计', () => {
  const results: CheckResult[] = [
    { sectionId: 's1', chosenIds: ['b'], missed: [], extra: [], correct: true },
    { sectionId: 's2', chosenIds: ['a'], missed: ['b'], extra: ['a'], correct: false },
  ];
  assert.equal(checkedCount(results, SECTIONS), 2);
  assert.equal(allChecked(results, SECTIONS), false);
  const full = [...results, { sectionId: 's3', chosenIds: ['d'], missed: ['b'], extra: ['d'], correct: false }];
  assert.equal(allChecked(full, SECTIONS), true);
  assert.equal(countWrong(full, SECTIONS), 2);
  // 空論文視為已完成
  assert.equal(allChecked([], []), true);
  // 不在 sections 內的結果不計數
  assert.equal(countWrong([...full, { sectionId: 'zz', chosenIds: ['a'], missed: [], extra: [], correct: false }], SECTIONS), 2);
});

// ---------- 答錯摘要（wrong-summarizer 概念） ----------

await test('buildWrongItems：只列出答錯段，含選錯選項與正確答案', () => {
  const results: CheckResult[] = [
    { sectionId: 's1', chosenIds: ['b'], missed: [], extra: [], correct: true },
    { sectionId: 's2', chosenIds: ['a'], missed: ['b'], extra: ['a'], correct: false },
    { sectionId: 's3', chosenIds: ['c'], missed: ['b'], extra: ['c'], correct: false },
  ];
  const items = buildWrongItems(SECTIONS, results);
  assert.equal(items.length, 2);
  assert.equal(items[0].sectionId, 's2');
  assert.equal(items[0].index, 1);
  assert.deepEqual(items[0].extraTexts, ['沒有問題']);
  assert.deepEqual(items[0].missedTexts, ['樣本數與原文不符']);
  assert.deepEqual(items[0].correctTexts, ['樣本數與原文不符']);
  assert.ok(items[0].explain.includes('12 人'));
  // 全對時為空
  const ok = SECTIONS.map((s) => ({ sectionId: s.id, chosenIds: ['b'], missed: [], extra: [], correct: true }));
  assert.equal(buildWrongItems(SECTIONS, ok).length, 0);
});

await test('buildWrongContext：包含論文名、錯幾段、選錯什麼與正確答案，且為繁體', () => {
  const results: CheckResult[] = [
    { sectionId: 's1', chosenIds: ['a'], missed: ['b'], extra: ['a'], correct: false },
    { sectionId: 's2', chosenIds: ['b'], missed: [], extra: [], correct: true },
    { sectionId: 's3', chosenIds: ['c'], missed: ['b'], extra: ['c'], correct: false },
  ];
  const items = buildWrongItems(SECTIONS, results);
  const ctx = buildWrongContext('測試論文', items);
  assert.ok(ctx.includes('測試論文'));
  assert.ok(ctx.includes('2 段'));
  assert.ok(ctx.includes('沒有問題')); // 選錯的選項
  assert.ok(ctx.includes('樣本數與原文不符')); // 正確答案
  assert.ok(!SIMPLIFIED.test(ctx), `上下文含簡體字：${ctx}`);
  // 全對時的文案
  const none = buildWrongContext('論文X', []);
  assert.ok(none.includes('全部判讀正確'));
});

await test('buildInterviewTurns：每個答錯段一輪，選項與正確 id 齊全', () => {
  const results: CheckResult[] = [
    { sectionId: 's1', chosenIds: ['a'], missed: ['b'], extra: ['a'], correct: false },
    { sectionId: 's2', chosenIds: ['b'], missed: [], extra: [], correct: true },
    { sectionId: 's3', chosenIds: ['d'], missed: ['b'], extra: ['d'], correct: false },
  ];
  const turns = buildInterviewTurns(SECTIONS, results);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns.map((t) => t.sectionId), ['s1', 's3']);
  assert.equal(turns[0].options.length, 4);
  assert.deepEqual(turns[0].correctIds, ['b']);
  assert.ok(turns[0].question.includes('第 1 段'));
  assert.equal(evaluateRetry(['b'], ['b']), true);
  assert.equal(evaluateRetry(['a'], ['b']), false);
  assert.equal(evaluateRetry(['b', 'c'], ['b', 'c']), true);
  assert.equal(evaluateRetry(['b'], ['b', 'c']), false);
});

// ---------- 上傳管線（stub fetch） ----------

/** 攔截 fetch 的 stub：依 URL 回假資料並記錄呼叫順序 */
function mkFetch(calls: string[], sectionsResp: any[]) {
  return async (url: string, opts: any): Promise<any> => {
    calls.push(url);
    const body = JSON.parse(opts.body);
    if (url === '/api/paper-sections') {
      assert.ok(typeof body.text === 'string' && body.text.length > 0, 'paper-sections 需带 text');
      return { ok: true, json: async () => ({ title: '假論文', lang: 'zh-TW', sections: sectionsResp }) };
    }
    if (url === '/api/paper-hallucinate') {
      assert.ok(Array.isArray(body.sections), 'paper-hallucinate 需带 sections');
      return {
        ok: true,
        json: async () => ({
          sections: body.sections.map((s: any) => ({ ...s, aiText: `幻覺版${s.index}`, hallucinationType: '誇大' })),
        }),
      };
    }
    if (url === '/api/paper-evidence') {
      assert.ok(Array.isArray(body.sections) && body.sections[0].aiText !== undefined, 'paper-evidence 收到的 sections 应已含 aiText');
      return {
        ok: true,
        json: async () => ({ sections: body.sections.map((s: any) => ({ ...s, evidence: SECTIONS[s.index].evidence })) }),
      };
    }
    throw new Error('Unexpected URL: ' + url);
  };
}

const BASE_SECTIONS = SECTIONS.map((s) => ({
  id: s.id, index: s.index, title: s.title, originalText: s.originalText, aiText: '', hallucinationType: '', evidence: null as any,
}));

await test('requestPaperUpload：依序呼叫三端點並合併完整 PaperFlowData', async () => {
  const calls: string[] = [];
  const data = await requestPaperUpload('論文內文……', mkFetch(calls, BASE_SECTIONS));
  assert.deepEqual(calls, ['/api/paper-sections', '/api/paper-hallucinate', '/api/paper-evidence']);
  assert.equal(data.title, '假論文');
  assert.equal(data.lang, 'zh-TW');
  assert.equal(data.sections.length, 3);
  const s0 = data.sections[0];
  assert.equal(s0.aiText, '幻覺版0');
  assert.equal(s0.hallucinationType, '誇大');
  assert.ok(s0.evidence && Array.isArray(s0.evidence.options));
  assert.equal(s0.originalText, SECTIONS[0].originalText, '原始欄位应保留');
});

await test('requestPaperUpload：HTTP 失敗時 throw', async () => {
  await assert.rejects(
    () => requestPaperUpload('x', async () => ({ ok: false, json: async () => ({}) })),
    /論文處理請求失敗/,
  );
});

await test('mergeSections：以 index 為鍵併回增量欄位，缺項保留原值', () => {
  const merged = mergeSections(BASE_SECTIONS as any, [
    { ...(BASE_SECTIONS[0] as any), aiText: 'A', hallucinationType: 'T' },
  ]);
  assert.equal(merged[0].aiText, 'A');
  assert.equal(merged[1].aiText, '');
});

// ---------- 圓桌追問呼叫（/api/interview-round） ----------

await test('requestWrongRound：呼叫 /api/interview-wrong，body 带 wrongItems 與 speaker', async () => {
  let seenUrl = '';
  let seenBody: any = null;
  const res = await requestWrongRound({ paperTitle: '測試論文', wrongItem: { sectionId: 'sec-1', title: '緒論', chosenText: 'A', correctText: 'B', explain: 'x' }, speaker: 'instructor', history: [] }, async (url, opts) => {
    seenUrl = url;
    seenBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ question: '說說看', retryOptions: [{ id: 'r1', text: 'A' }, { id: 'r2', text: 'B' }], correctOptionId: 'r2', done: false, source: 'model' }) };
  });
  assert.equal(seenUrl, '/api/interview-wrong');
  assert.equal(seenBody.paperTitle, '測試論文');
  assert.equal(seenBody.wrongItems.length, 1);
  assert.equal(seenBody.speaker, 'instructor');
  assert.equal(res.question, '說說看');
});

// ---------- PDF 簡單抽取 ----------

await test('extractPdfTextDeep：壓縮 PDF（FlateDecode）的字面／十六進位／TJ 陣列文字都抽得出', async () => {
  // 字面字串 Tj（壓縮串流）
  const pdf1 = buildPdf('BT /F1 12 Tf 72 720 Td (Hello compressed PDF world. This paper studies AI hallucination.) Tj ET', true);
  const t1 = await extractPdfTextDeep(pdf1);
  assert.ok(t1.includes('Hello compressed PDF world'), '壓縮字面字串應抽出：' + t1);
  // 十六進位字串 Tj
  const pdf2 = buildPdf('BT <48656C6C6F2068657820776F726C64> Tj ET', true);
  const t2 = await extractPdfTextDeep(pdf2);
  assert.ok(t2.includes('Hello hex world'), '十六進位字串應抽出：' + t2);
  // TJ 陣列（含 kerning 數字）
  const pdf3 = buildPdf('BT [(Array text ) -250 (works well)] TJ ET', true);
  const t3 = await extractPdfTextDeep(pdf3);
  assert.ok(t3.includes('Array text') && t3.includes('works well'), 'TJ 陣列應抽出：' + t3);
  // 未壓縮串流
  const pdf4 = buildPdf('BT /F1 12 Tf (Uncompressed stream text works too.) Tj ET', false);
  const t4 = await extractPdfTextDeep(pdf4);
  assert.ok(t4.includes('Uncompressed stream text'), '未壓縮串流應抽出：' + t4);
});

await test('extractPdfTextDeep：純圖片 PDF（無文字層）回空字串', async () => {
  const pdf = buildPdf('q 100 0 0 100 0 0 cm /Im0 Do Q', true);
  const t = await extractPdfTextDeep(pdf);
  assert.equal(t, '');
});

await test('isReadableText：正常論文可讀；二進位垃圾／替換字元濫用判為不可讀', () => {
  assert.equal(isReadableText('本研究探討 AI 幻覺的成因與檢測方法，引用了多篇文獻。The method section describes the dataset.'), true);
  assert.equal(isReadableText('?????3kw2▦▦?????.??i!?-tX!??pjH ??????q=????C?'), false);
  assert.equal(isReadableText('\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD'), false);
  assert.equal(isReadableText(''), false);
});

await test('extractPdfText：抽得出 Tj 文字；抽不到回空字串', () => {
  const pdf = 'BT (Hello world, this is a test paper.) Tj ET (第二段文字，继续抽取。) Tj';
  assert.ok(extractPdfText(pdf).includes('Hello world'));
  assert.equal(extractPdfText('%PDF-1.4 掃描檔沒有文字'), '');
});

// ---------- 情境提示文案 ----------

await test('FLOW_HINTS：五個步驟＋done 都有提示，且全部為繁體中文', () => {
  const steps = ['upload', 'classroom', 'blackboard', 'library', 'interview', 'done'] as const;
  for (const s of steps) {
    const t = FLOW_HINTS[s];
    assert.ok(typeof t === 'string' && t.length >= 10, `${s} 提示太短`);
    assert.ok(!SIMPLIFIED.test(t), `${s} 提示含簡體字：${t}`);
  }
  assert.ok(FLOW_HINTS.upload.includes('請上傳一篇論文'));
  assert.ok(FLOW_HINTS.classroom.includes('請切換到教室'));
  assert.ok(FLOW_HINTS.library.includes('請到圖書館'));
  assert.ok(FLOW_HINTS.interview.includes('圓桌'));
  for (const [k, v] of Object.entries(FLOW_SUBHINTS)) {
    assert.ok(!SIMPLIFIED.test(v as string), `子提示 ${k} 含簡體字`);
  }
});

console.log(`\n1..${passed}\n# tests ${passed}\n# pass ${passed}`);