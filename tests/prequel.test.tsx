// tests/prequel.test.tsx — 前導畫面＋指引系統 純邏輯測試（node --test）
// 覆蓋：分頁推導（buildPrequelPages／nextPageIndex／prevPageIndex／isLastPage）、
//       指引狀態機（show/hide/pointAt 參數處理／hint/next）。
// 執行：npx tsx --test tests/prequel.test.tsx
import './css-hook.tsx';
import assert from 'node:assert/strict';

const { buildPrequelPages, nextPageIndex, prevPageIndex, isLastPage, PREQUEL_DONE_EVENT } = await import(
  '../src/features/prequel/prequel-logic.ts'
);
const { HALLUCINATION_INTRO } = await import('../src/features/prequel/hallucination-intro.ts');
const { createGuideEngine, normalizeTarget } = await import('../src/features/prequel/guide-logic.ts');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// ---------- 分頁推導 ----------

test('分頁：一頁一個重點，共 6 頁，最後一頁是「進入調查局」', () => {
  const pages = buildPrequelPages(HALLUCINATION_INTRO);
  assert.equal(pages.length, 6);
  assert.equal(pages[0].title, HALLUCINATION_INTRO.question);
  assert.equal(pages[0].isFinal, false);
  assert.equal(pages[pages.length - 1].isFinal, true);
  assert.equal(pages[pages.length - 1].title, '出發，前往調查局！');
});

test('分頁：每頁都有教官台詞與內容區塊，標題不空白', () => {
  const pages = buildPrequelPages(HALLUCINATION_INTRO);
  for (const p of pages) {
    assert.ok(p.id && p.eyebrow && p.title, `頁面 ${p.id} 欄位不完整`);
    assert.ok(p.instructorLine.length > 0, `頁面 ${p.id} 缺教官台詞`);
    assert.ok(p.blocks.length > 0, `頁面 ${p.id} 缺內容區塊`);
  }
});

test('分頁：成因頁列出全部 4 個成因、類型頁列出全部 5 種類型', () => {
  const pages = buildPrequelPages(HALLUCINATION_INTRO);
  const causesPage = pages.find((p) => p.id === 'causes');
  const typesPage = pages.find((p) => p.id === 'types');
  assert.ok(causesPage && typesPage);
  const listBlock = causesPage.blocks.find((b) => b.kind === 'list');
  const cardsBlock = typesPage.blocks.find((b) => b.kind === 'cards');
  assert.equal(listBlock.items.length, HALLUCINATION_INTRO.causes.length);
  assert.equal(cardsBlock.items.length, HALLUCINATION_INTRO.types.length);
});

test('分頁索引：next 不越界、prev 不低於 0、isLastPage 判斷正確', () => {
  assert.equal(nextPageIndex(0, 6), 1);
  assert.equal(nextPageIndex(4, 6), 5);
  assert.equal(nextPageIndex(5, 6), 5, '最後一頁再按 next 應停在原頁');
  assert.equal(prevPageIndex(0), 0);
  assert.equal(prevPageIndex(3), 2);
  assert.equal(isLastPage(5, 6), true);
  assert.equal(isLastPage(4, 6), false);
  assert.equal(nextPageIndex(0, 0), 0, '空分頁不誤算');
});

test('完成事件名稱為 ib:prequel-done', () => {
  assert.equal(PREQUEL_DONE_EVENT, 'ib:prequel-done');
});

// ---------- 指引狀態機：normalizeTarget 參數處理 ----------

test('normalizeTarget：字串 → selector（去空白）', () => {
  const t = normalizeTarget('  #upload-btn  ');
  assert.equal(t.kind, 'selector');
  assert.equal(t.selector, '#upload-btn');
  assert.equal(t.placement, 'bottom', '預設 placement 為 bottom');
  assert.equal(t.pulse, true, '預設帶點按脈動');
});

test('normalizeTarget：{x, y} 座標 → point；DOM 元素 → element', () => {
  const p = normalizeTarget({ x: 120, y: 340 });
  assert.equal(p.kind, 'point');
  assert.equal(p.x, 120);
  assert.equal(p.y, 340);
  const fakeEl = { tagName: 'BUTTON', getBoundingClientRect: () => ({}) };
  const e = normalizeTarget(fakeEl as any);
  assert.equal(e.kind, 'element');
  assert.equal(e.element, fakeEl);
});

test('normalizeTarget：opts 的 placement／pulse 覆蓋預設值，無效值退回預設', () => {
  const t = normalizeTarget('#a', { placement: 'top', pulse: false });
  assert.equal(t.placement, 'top');
  assert.equal(t.pulse, false);
  const bad = normalizeTarget('#a', { placement: 'nowhere' as never });
  assert.equal(bad.placement, 'bottom');
});

test('normalizeTarget：非法輸入回傳 null（空字串、空白、NaN 座標、null）', () => {
  assert.equal(normalizeTarget(''), null);
  assert.equal(normalizeTarget('   '), null);
  assert.equal(normalizeTarget({ x: Number.NaN, y: 1 }), null);
  assert.equal(normalizeTarget(null as never), null);
  assert.equal(normalizeTarget(42 as never), null);
  assert.equal(normalizeTarget({}), null);
});

// ---------- 指引狀態機：show/hide/pointAt/hint/next ----------

test('初始狀態：手指與提醒都隱藏', () => {
  const g = createGuideEngine();
  const s = g.getState();
  assert.equal(s.fingerVisible, false);
  assert.equal(s.target, null);
  assert.equal(s.hintVisible, false);
  assert.equal(s.hintText, '');
});

test('pointAt(selector)：手指顯示、目標記錄、回傳 true', () => {
  const g = createGuideEngine();
  assert.equal(g.pointAt('#computer'), true);
  const s = g.getState();
  assert.equal(s.fingerVisible, true);
  assert.equal(s.target.kind, 'selector');
  assert.equal(s.target.selector, '#computer');
});

test('pointAt 非法參數：回傳 false 且狀態不變', () => {
  const g = createGuideEngine();
  assert.equal(g.pointAt(''), false);
  assert.equal(g.pointAt(null as never), false);
  assert.equal(g.getState().fingerVisible, false);
});

test('pointAt 附 opts.hint：同時顯示小提醒視窗', () => {
  const g = createGuideEngine();
  g.pointAt('#upload-btn', { hint: '請點擊電腦上傳論文' });
  const s = g.getState();
  assert.equal(s.fingerVisible, true);
  assert.equal(s.hintVisible, true);
  assert.equal(s.hintText, '請點擊電腦上傳論文');
});

test('hint(text)：顯示提醒；空字串回傳 false', () => {
  const g = createGuideEngine();
  assert.equal(g.hint('請點擊電腦上傳論文'), true);
  assert.equal(g.hint('   '), false);
  const s = g.getState();
  assert.equal(s.hintVisible, true);
  assert.equal(s.hintText, '請點擊電腦上傳論文');
});

test('hide()：手指與提醒全部隱藏、目標清空', () => {
  const g = createGuideEngine();
  g.pointAt('#a', { hint: 'hi' });
  g.hide();
  const s = g.getState();
  assert.equal(s.fingerVisible, false);
  assert.equal(s.hintVisible, false);
  assert.equal(s.target, null);
  assert.equal(s.hintText, '');
});

test('next(text)：清掉舊指向、顯示新一步提醒', () => {
  const g = createGuideEngine();
  g.pointAt('#a');
  assert.equal(g.next('證據收齊了，回到桌面'), true);
  const s = g.getState();
  assert.equal(s.fingerVisible, false, 'next 後舊手指應消失');
  assert.equal(s.target, null);
  assert.equal(s.hintVisible, true);
  assert.equal(s.hintText, '證據收齊了，回到桌面');
  assert.equal(g.next(''), false, '空文字不算下一步');
});

test('getState 回傳快照：外部修改不影響引擎內部狀態', () => {
  const g = createGuideEngine();
  g.pointAt('#a');
  const s = g.getState();
  s.hintText = 'hack';
  s.fingerVisible = false;
  assert.equal(g.getState().fingerVisible, true);
  assert.equal(g.getState().hintText, '');
});

test('subscribe：狀態變化時收到通知，取消訂閱後不再通知', () => {
  const g = createGuideEngine();
  let calls = 0;
  const unsubscribe = g.subscribe(() => (calls += 1));
  g.hint('a');
  g.hint('b');
  assert.equal(calls, 2);
  unsubscribe();
  g.hint('c');
  assert.equal(calls, 2);
});

console.log(`\nprequel.test：${passed} 個測試全數通過 ✅`);