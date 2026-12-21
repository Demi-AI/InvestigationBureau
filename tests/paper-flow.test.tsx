// paper-flow.test.tsx — 論文核對流程測試。
// 涵蓋：gradeOf 四檔邊界、fallback 切分（markdown 標題＋純空行）、fallback 幻覺注入、
// fallback 證物選項恰好 1 correct、五個 Skill/reference/*.md 存在且非空且為繁體。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  gradeOf, HALLUCINATION_TYPES, detectLang,
  segmentFallback, hallucinateFallback, evidenceFallback,
} from '../src/data/paper-flow.tsx';

// 簡體字檢查用字集（以 \u 跳碼構造，避免本檔含簡體字形；只收繁體文本絕不使用的純簡化字，
// 並避開「干擾」的干等繁簡同形字，防止誤報）。
const SIMP = new Set('\u8bf4\u8bb0\u8bc1\u5b66\u95ee\u9898\u95f4\u5173\u5f00\u8fd9\u4e3a\u8fc7\u8fdb\u8fd8\u6765\u5bf9\u5f53\u663e\u56fe\u6863\u4e0e\u4eec\u4e2a\u53d1\u590d\u58f0\u5934\u5907\u5e76\u5e7f\u5f55\u6001\u603b\u62a5\u6570\u65ad\u65e0\u65e7\u672f\u673a\u6743\u6761\u6784\u68c0\u6da6\u6ee1\u6ee4\u706d\u70bc\u72b6\u72ec\u73af\u73b0\u9669\u9e1f\u9e21\u9e23\u9ea6\u9ec4\u515a\u9f50\u9f7f\u9f84\u9f99\u4e24\u4e3d\u4e3e\u4e60\u4e66\u4e70\u4e71\u4e89\u4e8f\u4e9a\u4ea7\u4eb2\u4ebf\u4ec5\u4ece\u4ed3\u4eea\u4ef7\u4f17\u4f18\u4f1a\u4f1f\u4f20\u4f24\u4fe9\u503a\u507f\u50a8\u5151\u518c\u5199\u519b\u519c\u51b2\u51b3\u51b5\u51bb\u51c0\u51c6\u51cf\u51e4\u51fb\u5219\u521a\u521b\u5220\u5356\u536b\u5385\u5386\u538b\u538c\u5389\u53c2\u53f6\u53f9\u5417\u542f\u5434\u5458\u54d1\u542c\u7c7b\u7d27\u7d05\u7ea7\u7ebf\u7ec4\u7ed3\u7ec6\u7ec7\u7ec8\u7eed\u7ef4\u7eff\u7f13\u7f16\u7f29\u7f57\u7f5a\u804c\u8054\u9a8c\u9a97\u7ed9\u7edd\u5c42\u6837\u8bba\u8c08\u8c03\u9605\u8bfb\u961f\u9634\u9648\u9690\u96be\u96fe\u9875\u9879\u987a\u987b\u987e\u9891\u989d\u98ce\u98de\u996d\u9986\u9a6c\u9a76\u5e94\u8be5\u8fb9\u8fbe\u8fdd\u8fde\u8fdf\u90ae\u949f\u94a2\u94a5\u94f6\u955c\u957f\u95e8\u95ef\u95f9\u95fb\u9601\u9635\u9636\u9645\u9646\u968f\u4e13');

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// ---- gradeOf 四檔邊界 ----

test('gradeOf：錯 0-2 為 A、3-4 為 B、5-7 為 C、8+ 為 D', () => {
  assert.equal(gradeOf(0), 'A');   // 全對也是 A
  assert.equal(gradeOf(1), 'A');
  assert.equal(gradeOf(2), 'A');   // A 上界
  assert.equal(gradeOf(3), 'B');   // B 下界
  assert.equal(gradeOf(4), 'B');   // B 上界
  assert.equal(gradeOf(5), 'C');   // C 下界
  assert.equal(gradeOf(7), 'C');   // C 上界
  assert.equal(gradeOf(8), 'D');   // D 下界
  assert.equal(gradeOf(99), 'D');
  // 防呆：負數與非數字視為 0 錯
  assert.equal(gradeOf(-3), 'A');
  assert.equal(gradeOf(NaN), 'A');
});

// ---- fallback 切分 ----

test('detectLang：中文為主為 zh、英文為主為 en', () => {
  assert.equal(detectLang('本研究探討學習動機與數位學習之關係'), 'zh');
  assert.equal(detectLang('This paper studies learning motivation in digital environments'), 'en');
});

test('segmentFallback：markdown 標題切分（含標題層級與原文保留）', () => {
  const md = [
    '# 數位學習動機研究',
    '',
    '## 緒論',
    '數位學習已成為當代教育的重要一環，本研究動機在於探討其成效。',
    '',
    '## 研究方法',
    '本研究採用問卷法，回收有效問卷 320 份。',
    '',
    '### 取樣',
    '樣本取自北部三所高中。',
    '',
    '## 結論',
    '動機與成效呈正相關。',
  ].join('\n');
  const out = segmentFallback(md);
  assert.equal(out.lang, 'zh');
  assert.equal(out.title, '數位學習動機研究'); // 論文標題取第一個非空行
  // 首行標題本身沒有內文，被過濾；其餘標題各成一節
  assert.deepEqual(out.sections.map(s => s.title), ['緒論', '研究方法', '取樣', '結論']);
  assert.deepEqual(out.sections.map(s => s.id), ['sec-1', 'sec-2', 'sec-3', 'sec-4']);
  assert.deepEqual(out.sections.map(s => s.index), [1, 2, 3, 4]);
  // 原文零修改：內容原封不動
  assert.ok(out.sections[0].originalText.includes('數位學習已成為當代教育的重要一環'));
  assert.ok(out.sections[1].originalText.includes('本研究採用問卷法，回收有效問卷 320 份。'));
});

test('segmentFallback：無標題時以純空行分段（中英文皆可）', () => {
  const zh = '這是第一段文字，介紹研究背景。\n仍然屬於第一段的第二行。\n\n這是第二段文字，說明方法。\n\n這是第三段，給出結論。';
  const zhOut = segmentFallback(zh);
  assert.equal(zhOut.lang, 'zh');
  assert.equal(zhOut.sections.length, 3);
  // 同段內的換行視為連行文字（不切開）
  assert.ok(zhOut.sections[0].originalText.includes('第二行'));
  assert.ok(zhOut.sections.every((s, i) => s.id === 'sec-' + (i + 1)));

  const en = 'First paragraph about the introduction.\n\nSecond paragraph about methods.\n\nThird paragraph with conclusions.';
  const enOut = segmentFallback(en);
  assert.equal(enOut.lang, 'en');
  assert.equal(enOut.sections.length, 3);
  assert.ok(enOut.sections[0].originalText.startsWith('First paragraph'));
});

test('segmentFallback：空字串也有保底章節', () => {
  const out = segmentFallback('   ');
  assert.equal(out.sections.length, 1);
  assert.equal(out.sections[0].id, 'sec-1');
});

// ---- fallback 幻覺注入 ----

test('hallucinateFallback：每段注入幻覺且六種類型輪替', () => {
  const secs = ['緒論', '研究方法', '討論', '結論', '參考文獻', '附錄', '第七段'].map((t, i) => ({
    id: 'sec-' + (i + 1), originalText: t + '的原文內容。',
  }));
  const out = hallucinateFallback(secs, 'zh');
  assert.equal(Object.keys(out).length, secs.length);
  secs.forEach((s, i) => {
    const hit = out[s.id];
    assert.ok(hit, s.id + ' 應有結果');
    assert.equal(hit.hallucinationType, HALLUCINATION_TYPES[i % HALLUCINATION_TYPES.length]);
    assert.notEqual(hit.aiText, s.originalText);           // 真的注入了東西
    // 右欄是「含幻覺的短報告」：摘取原文首句當主體＋明確的雷（注入句）
    const firstSent = s.originalText.split(/(?<=[。！？.!?])/)[0];
    assert.ok(hit.aiText.includes(firstSent), s.id + ' 應摘取原文首句');
    assert.ok(hit.aiText.includes('【AI 報告整理】') || hit.aiText.includes('[AI report]'), s.id + ' 應有報告框架');
    assert.ok(hit.aiText.length < s.originalText.length || s.originalText.length < 400, s.id + ' 報告應比原文短（可比較）');
  });
  // 六種類型 key 全部合法
  const ok = new Set<string>(HALLUCINATION_TYPES);
  Object.values(out).forEach(h => assert.ok(ok.has(h.hallucinationType)));
});

// ---- fallback 證物袋 ----

test('evidenceFallback：每段恰好 4 選項、恰好 1 個 correct，且問題與解答非空', () => {
  const secs = HALLUCINATION_TYPES.map((t, i) => ({ id: 'sec-' + (i + 1), hallucinationType: t as string }));
  const out = evidenceFallback(secs, 'zh');
  assert.equal(Object.keys(out).length, 6);
  for (const s of secs) {
    const ev = out[s.id];
    assert.ok(ev.question.trim(), s.id + ' 應有問題');
    assert.ok(ev.explain.trim(), s.id + ' 應有解答');
    assert.equal(ev.options.length, 4, s.id + ' 應有 4 個選項');
    assert.equal(ev.options.filter(o => o.correct).length, 1, s.id + ' 應恰好 1 個正確選項');
    // 選項 id 不重複、文字非空
    const ids = new Set(ev.options.map(o => o.id));
    assert.equal(ids.size, 4);
    ev.options.forEach(o => assert.ok(o.text.trim()));
  }
  // 未知類型也不報錯（退回輪替）
  const odd = evidenceFallback([{ id: 'x', hallucinationType: 'not-a-type' }], 'zh');
  assert.equal(odd['x'].options.filter(o => o.correct).length, 1);
});

// ---- 五個工具 .md：存在、非空、繁體 ----

test('五個 Skill/reference/*.md 存在、非空且為繁體中文', async () => {
  const files = ['paper-reader.md', 'hallucinator.md', 'evidence-maker.md', 'wrong-summarizer.md', 'interviewer.md'];
  for (const f of files) {
    const p = join(ROOT, 'Skill', 'reference', f);
    const info = await stat(p);
    assert.ok(info.size > 0, f + ' 不應該是空檔');
    const text = await readFile(p, 'utf8');
    assert.ok(text.trim().length > 100, f + ' 內容過短');
    // 繁體檢查：不得出現字集內的簡化字
    for (const ch of text) assert.ok(!SIMP.has(ch), f + ' 含簡體字「' + ch + '」');
  }
});