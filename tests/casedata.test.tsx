// src/data/case-data.ts 結構與事實範圍測試（由 casedata.test.mjs 遷移）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { PROBLEM_TYPES, CASES } from '../src/data/case-data.tsx';
import CASES_DEFAULT from '../src/data/case-data.tsx';

const HERE = dirname(fileURLToPath(import.meta.url));

test('PROBLEM_TYPES 包含五種問題類型與 sound', () => {
  assert.deepEqual(Object.keys(PROBLEM_TYPES).sort(),
    ['cherry', 'fake_source', 'leap', 'outdated', 'sound', 'unsupported']);
  assert.equal(PROBLEM_TYPES.sound, '可信主張');
});

test('CASES 為兩案，id 與標題固定', () => {
  assert.equal(CASES.length, 2);
  assert.deepEqual(CASES.map(c => c.id), ['case1', 'case2']);
  assert.deepEqual(CASES.map(c => c.title), ['失真的報告', '片面的結論']);
  assert.deepEqual(CASES_DEFAULT, CASES); // default export 同為 CASES
});

test('每案都有委託人簡報（name/brief/request）且為非空繁體字串', () => {
  for (const c of CASES) {
    assert.ok(c.client?.name, `${c.id} 缺 client.name`);
    assert.ok(c.client?.brief?.length >= 10, `${c.id} client.brief 過短`);
    assert.ok(c.client?.request?.length >= 10, `${c.id} client.request 過短`);
  }
});

test('每案沿用 app.js 的三份來源：report/archive/catalog', () => {
  for (const c of CASES) {
    assert.deepEqual(Object.keys(c.sources).sort(), ['archive', 'catalog', 'report']);
    for (const [key, s] of Object.entries(c.sources)) {
      assert.ok(s.name?.length, `${c.id}.sources.${key} 缺 name`);
      assert.ok(s.type, `${c.id}.sources.${key} 缺 type`);
      assert.ok(s.text?.length >= 20, `${c.id}.sources.${key} 缺 text`);
    }
  }
});

test('每案五項主張，Schema 欄位齊全且 type/evidenceId 合法', () => {
  for (const c of CASES) {
    assert.equal(c.reportClaims.length, 5, `${c.id} 應有 5 項主張`);
    const ids = new Set();
    for (const claim of c.reportClaims) {
      assert.ok(claim.id, `${c.id} 有主張缺 id`);
      assert.ok(!ids.has(claim.id), `${c.id} 主張 id 重複：${claim.id}`);
      ids.add(claim.id);
      assert.ok(claim.text?.length >= 5, `${c.id}.${claim.id} 缺 text`);
      assert.ok(PROBLEM_TYPES[claim.type],
        `${c.id}.${claim.id} type「${claim.type}」不在 PROBLEM_TYPES`);
      assert.ok(c.sources[claim.evidenceId],
        `${c.id}.${claim.id} evidenceId「${claim.evidenceId}」不存在於 sources`);
      assert.ok(claim.explain?.length >= 10, `${c.id}.${claim.id} 缺 explain`);
      assert.ok(Array.isArray(claim.keywords) && claim.keywords.length >= 2 && claim.keywords.length <= 4,
        `${c.id}.${claim.id} keywords 應為 2–4 個`);
      for (const kw of claim.keywords) assert.ok(kw?.length, `${c.id}.${claim.id} 有空關鍵字`);
    }
  }
});

test('每案至少一項 sound（可信主張）', () => {
  for (const c of CASES) {
    assert.ok(c.reportClaims.some(x => x.type === 'sound'), `${c.id} 缺 sound 主張`);
  }
});

test('兩案合計覆蓋全部五種問題類型＋sound', () => {
  const covered = new Set<string>(CASES.flatMap(c => c.reportClaims.map(x => x.type)));
  for (const t of Object.keys(PROBLEM_TYPES)) {
    assert.ok(covered.has(t), `合計缺少類型：${t}`);
  }
});

test('案件一類型分配符合事實範圍（35 位／四週／32 位問卷／未收成績／無對照組）', () => {
  const byType = Object.fromEntries(CASES[0].reportClaims.map(x => [x.id, x.type]));
  assert.equal(byType.c1, 'unsupported');   // 未收學期成績
  assert.equal(byType.c2, 'fake_source');   // 白皮書無法核實
  assert.equal(byType.c3, 'sound');         // 32 位完成問卷
  assert.equal(byType.c4, 'leap');          // 四週、無對照組、僅自評 → 全面採用
  assert.equal(byType.c5, 'sound');         // 審慎建議為報告內正確一項
});

test('案件二類型分配符合事實範圍（兩週／一年級／100 人／82 滿意／61 人漲價減購）', () => {
  const byType = Object.fromEntries(CASES[1].reportClaims.map(x => [x.id, x.type]));
  assert.equal(byType.c1, 'sound');         // 82/100 滿意
  assert.equal(byType.c2, 'cherry');        // 只挑滿意數、忽略 18 人與年級範圍
  assert.equal(byType.c3, 'unsupported');   // 61 人相反證據
  assert.equal(byType.c4, 'outdated');      // 兩週、一年級資料下長期結論
  assert.equal(byType.c5, 'sound');         // 忠於試辦範圍的可信主張
});

test('事實關鍵數字與 app.js 一致，未捏造新數字', () => {
  const all = JSON.stringify(CASES);
  for (const n of ['35', '32', '100', '82', '18', '61', '40']) {
    assert.ok(all.includes(n), `缺少關鍵數字 ${n}`);
  }
  assert.ok(CASES[0].sources.archive.text.includes('35 位學生參與四週試辦'));
  assert.ok(CASES[1].sources.archive.text.includes('61 人表示若價格增加，會減少購買'));
});

test('全部文字無簡體字', () => {
  // 常見簡體字形（與 CI 掃描器同源之核心集合；以跳脫序列寫入，避免本檔含簡體字形）
  const SIMP = new Set('\u5173\u5f00\u5355\u53cc\u53d1\u53d8\u53f7\u5417\u5458\u54d1\u542f\u542c\u5434\u4e0e\u4e13\u4e1b\u4e1a\u4e24\u4e1d\u4e34\u4e3d\u4e3e\u4e60\u4e66\u4e70\u4e71\u4e89\u4e8f\u4e9a\u4ea7\u4eb2\u4ebf\u4ec5\u4ed3\u4eea\u4ef7\u4f17\u4f18\u4f1a\u4f1f\u4f20\u4f24\u4f59\u6765\u4fa7\u4fa8\u4fe9\u503a\u503e\u507f\u50a8\u5151\u5188\u518c\u5199\u519b\u519c\u51b2\u51b3\u51b5\u51bb\u51c0\u51c6\u51c9\u51cf\u51d1\u51e4\u51fb\u51ff\u5219\u521a\u521b\u5220\u5265\u5356\u536b\u5385\u5386\u538b\u538c\u5389\u53c2\u53f6\u53f9\u5904\u603b\u89c9\u8bb2\u6ee1\u4eec\u91cc');
  const scan = (obj, path) => {
    if (typeof obj === 'string') {
      for (const ch of obj) {
        assert.ok(!SIMP.has(ch), `${path} 含簡體字「${ch}」：${obj.slice(0, 30)}`);
      }
    } else if (Array.isArray(obj)) {
      obj.forEach((v, i) => scan(v, `${path}[${i}]`));
    } else if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) scan(v, `${path}.${k}`);
    }
  };
  scan(PROBLEM_TYPES, 'PROBLEM_TYPES');
  scan(CASES, 'CASES');
  // 原始檔純文字也掃一次（含註解）
  const src = readFileSync(join(HERE, '..', 'src', 'data', 'case-data.tsx'), 'utf8');
  for (const ch of src) {
    assert.ok(!SIMP.has(ch), `case-data.ts 原始檔含簡體字「${ch}」`);
  }
});