// Node 測試環境：先把 *.css 解析鉤子掛上（必須在被測模組之前）
import './css-hook.tsx';
// tests/casefeedback.test.ts — 個人化結案回饋卡（casefeedback.ts，純邏輯、無 DOM）
// 執行：node --test tests/casefeedback.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// 被測模組用動態 import：確保 css-hook 的解析鉤子先註冊（處理 *.css）
const { buildFeedback } = await import('../src/features/casefeedback/casefeedback.tsx');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// ---------- 測試資料工具 ----------

function makeResult(evidenceOk, typeOk, reasonOk) {
  const score = (evidenceOk ? 1 : 0) + (typeOk ? 1 : 0) + (reasonOk ? 1 : 0);
  return { evidenceOk, typeOk, reasonOk, score, feedback: `反饋-${score}` };
}

// 依每項 [evidenceOk, typeOk, reasonOk] 組合出 detail ＋ answeredMap
function makeInput(specs) {
  const perClaim = [];
  const answered = {};
  specs.forEach(([e, t, r], i) => {
    const id = `c${i + 1}`;
    const result = makeResult(e, t, r);
    perClaim.push({ id, score: result.score, correctType: t });
    answered[id] = {
      answer: { evidence: e ? 'src-a' : 'src-b', type: t ? 'leap' : 'fake_source', reason: `理由${i + 1}` },
      result,
    };
  });
  const total = perClaim.reduce((s, x) => s + x.score, 0);
  return { detail: { total, max: specs.length * 3, perClaim }, answered };
}

const ALL_TEXT = (fb) => JSON.stringify(fb);

// ---------- 全對 ----------

test('全對（每項 3/3）：摘要含總分、學習點稱讚證據選擇', () => {
  const { detail, answered } = makeInput([[true, true, true], [true, true, true]]);
  const fb = buildFeedback(detail, answered);
  assert.equal(fb.total, 6);
  assert.equal(fb.max, 6);
  assert.equal(fb.claimCount, 2);
  assert.match(fb.summary.headline, /6 \/ 6/);
  assert.deepEqual(fb.summary.rows.map((r) => r.pass), [true, true]);
  // 學習點：全對項點出證據選擇好在哪（引用方向、不給標準答案）
  const learn = fb.learning.points.join('');
  assert.match(learn, /主張 1：三軸全對/);
  assert.match(learn, /交叉比對/);
  assert.ok(!/src-a|src-b/.test(ALL_TEXT(fb)), '回饋不透露正確證據 id');
  // 理由品質：2/2
  assert.equal(fb.reasonQuality.count, 2);
  assert.equal(fb.reasonQuality.ratio, 1);
  assert.match(fb.reasonQuality.suggestion, /2 個理由/);
  // 下一步：全對給保持建議
  assert.equal(fb.nextSteps.length, 1);
  assert.match(fb.nextSteps[0], /三軸都維持住/);
});

// ---------- 全錯 ----------

test('全錯（每項 0/3）：每列 ✗、學習點提示、下一步同時給證據與類型方向', () => {
  const { detail, answered } = makeInput([[false, false, false], [false, false, false]]);
  const fb = buildFeedback(detail, answered);
  assert.equal(fb.total, 0);
  assert.match(fb.summary.headline, /0 \/ 6/);
  assert.deepEqual(fb.summary.rows.map((r) => r.pass), [false, false]);
  assert.deepEqual(fb.summary.rows.map((r) => r.score), [0, 0]);
  assert.equal(fb.reasonQuality.count, 0);
  assert.match(fb.reasonQuality.suggestion, /具體數字或範圍/);
  const steps = fb.nextSteps.join('');
  assert.match(steps, /最一手的那份資料/);
  assert.match(steps, /查不到引用.*查得到但不支持/s);
});

// ---------- 混合 ----------

test('混合：類型對但證據錯的主張點出「相同結論、不同證據，分數不同」', () => {
  const { detail, answered } = makeInput([
    [false, true, true], // 主張 1：類型對、證據錯、理由對 → 學習點要點出
    [true, true, true],  // 主張 2：全對 → 點出證據選擇好在哪
    [false, false, true],// 主張 3：只有理由對
  ]);
  const fb = buildFeedback(detail, answered);
  assert.equal(fb.total, 6); // 2 + 3 + 1
  assert.equal(fb.max, 9);
  assert.equal(fb.summary.rows[0].pass, false); // 三軸未全對
  assert.equal(fb.summary.rows[1].pass, true);
  const learn = fb.learning.points.join('');
  assert.match(learn, /主張 1：類型標對了，但證據沒選到最直接的來源/);
  assert.match(learn, /相同結論、不同證據，分數不同/);
  assert.match(learn, /主張 2：三軸全對/);
  assert.equal(fb.reasonQuality.count, 3);
  const steps = fb.nextSteps.join('');
  assert.match(steps, /最一手的那份資料/);
  assert.ok(!/具體內容/.test(steps), '理由全對時不給理由方向的下一步');
});

// ---------- 學習點標題固定 ----------

test('學習點標題固定為「相同結論、不同證據，分數不同」', () => {
  const { detail, answered } = makeInput([[true, true, true]]);
  const fb = buildFeedback(detail, answered);
  assert.equal(fb.learning.title, '相同結論、不同證據，分數不同');
  assert.equal(fb.learningTitle, '相同結論、不同證據，分數不同');
});

// ---------- 确定性：同輸入同輸出 ----------

test('确定性：三種輸入各呼叫兩次，輸出完全一致', () => {
  const cases = [
    makeInput([[true, true, true], [true, true, true]]),
    makeInput([[false, false, false], [false, false, false]]),
    makeInput([[false, true, true], [true, true, true], [false, false, true]]),
  ];
  for (const { detail, answered } of cases) {
    const a = buildFeedback(detail, answered);
    const b = buildFeedback(detail, answered);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  }
});

test('确定性： answeredMap 用 Map 傳入也與物件輸入等價', () => {
  const { detail, answered } = makeInput([[true, true, true], [false, true, false]]);
  const fromObject = buildFeedback(detail, answered);
  const fromMap = buildFeedback(detail, new Map(Object.entries(answered)));
  assert.equal(JSON.stringify(fromObject), JSON.stringify(fromMap));
});

// ---------- 降級寬容：answered 讀不到 ----------

test('降級：answeredMap 為空時仍給摘要與下一步，不報錯', () => {
  const { detail } = makeInput([[true, true, true], [false, false, false]]);
  const fb = buildFeedback(detail, {});
  assert.equal(fb.total, detail.total);
  assert.equal(fb.claimCount, 2);
  assert.ok(fb.summary.rows.every((r) => r.pass === null ? false : typeof r.pass === 'boolean'));
  assert.ok(Array.isArray(fb.nextSteps) && fb.nextSteps.length >= 1);
  // 無 result 時以 correctType 判斷 ✓/✗
  assert.equal(fb.summary.rows[0].pass, true);
  assert.equal(fb.summary.rows[1].pass, false);
});

test('降級：detail 缺少欄位時以 perClaim 推導 total/max', () => {
  const { detail, answered } = makeInput([[true, true, true]]);
  const fb = buildFeedback({ perClaim: detail.perClaim }, answered);
  assert.equal(fb.total, 3);
  assert.equal(fb.max, 3);
});

// ---------- 數字與輸入一致 ----------

test('數字一致性：摘要列分數總和等於 total、比例與輸入一致', () => {
  const { detail, answered } = makeInput([[true, true, false], [false, true, true], [true, false, true]]);
  const fb = buildFeedback(detail, answered);
  const sum = fb.summary.rows.reduce((s, r) => s + r.score, 0);
  assert.equal(sum, fb.total);
  const reasonOkCount = Object.values(answered).filter((x: any) => x.result.reasonOk).length;
  assert.equal(fb.reasonQuality.count, reasonOkCount);
  assert.equal(fb.reasonQuality.ratio, reasonOkCount / 3);
  assert.match(fb.reasonQuality.suggestion, new RegExp(`${reasonOkCount} 個理由`));
});

// ---------- 無簡體字 ----------

test('無簡體字：casefeedback.ts 與 casefeedback.css 全文掃描', () => {
  // 與 /tmp/simplified-scan.mjs 同一組簡體字形
  const SIMP = new Set((
    '开关单双发变号吗员呗哑启听吴吵吗' +
    '与专丛业两丝临丽举习书买乱争亏亚产亲亿仅仓仪价众优会伟传伤余来侧侨俩债倾偿储兑内冈册写军农冯冲决况冻净准凉减凑凤击凿则刚创删剥卖卫厅历压厌厉参叶叹啦哒乔伦伪体倾储亚购贮贯贱贴贵贷贸费资赏赔赖赚赛赞赠赢赵赶践踪车转轮软轻载较辑输辖边达迁过运还这进远违连迟邮邻释钉时钟钢钥钩银镇镜长闪闭闯闰闲闹闻阀阁阅队阳阵阶际陆陈陪随隐难雏雇雾顶项顺须顾顿颁颂预频题颜额风飞饭饰饱馆马驱驳驻驶验骗鸟鸡鸣麦黄党齐齿龄龙' +
    '学证据说记关时间样当为显图档访谈问个东' +
    '给齐实范复声头备并广异张归录态总惊戏战护报担拟拥摆敌数断无旧术机杀权条构标检欢汉汤沟泽洁测浏润涨渐渔温湿滚满滤灭灯灵灾炉炼牺牵犹状独环现疗疯盘睁险' +
    '处备变叙单'
  ).split(''));
  for (const file of ['src/features/casefeedback/casefeedback.tsx', 'src/features/casefeedback/casefeedback.css']) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const ch of text) {
      assert.ok(!SIMP.has(ch), `${file} 含簡體字「${ch}」`);
    }
  }
});

console.log(`\n${passed} 個測試全部通過`);