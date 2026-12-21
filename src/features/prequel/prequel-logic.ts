// src/features/prequel/prequel-logic.ts — 前導畫面的分頁推導（純邏輯，node 測試用）
// 把 HALLUCINATION_INTRO（研究資料）轉成「一頁一個重點」的分頁序列，
// 每頁附鑑識教官的台詞（口語、學生聽得懂）。UI（Prequel.tsx）只負責渲染。

import type { HallucinationIntro } from './hallucination-intro.ts';

/** 完成前導時派發的全域事件名稱（主流程監聽這個）。 */
export const PREQUEL_DONE_EVENT = 'ib:prequel-done';

/** 頁內內容區塊：純文字、條列（成因）、卡片（類型）、來源清單。 */
export type PrequelBlock =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: { title: string; text: string }[] }
  | { kind: 'cards'; items: { name: string; example: string }[] }
  | { kind: 'sources'; items: { title: string; url: string }[] };

/** 前導畫面的一頁。 */
export interface PrequelPage {
  /** 穩定 id（分頁測試與錨點用）。 */
  id: string;
  /** 頁眉小標（如「第 1 步．是什麼」）。 */
  eyebrow: string;
  /** 頁標題。 */
  title: string;
  /** 教官台詞：這一頁教官會說的話（旁白）。 */
  instructorLine: string;
  /** 頁內區塊，依序渲染。 */
  blocks: PrequelBlock[];
  /** 是否為最後一頁（最後一頁的按鈕是「進入調查局 →」）。 */
  isFinal: boolean;
}

/**
 * 由教材資料推導分頁序列。分頁策略：一頁一個重點——
 *   0 開場＋定義 → 1 白話解釋 → 2 成因 → 3 類型 → 4 迷思 → 5 收尾（最後一頁）。
 */
export function buildPrequelPages(intro: HallucinationIntro): PrequelPage[] {
  const pages: PrequelPage[] = [
    {
      id: 'intro',
      eyebrow: '開場',
      title: intro.question,
      instructorLine:
        '同學，先別急著開始調查。在你是「幻覺調查局」的特務之前，我想花一分鐘，' +
        '跟你聊聊這次案件背後的兇手——AI 幻覺。',
      blocks: [
        { kind: 'text', text: intro.definition },
        {
          kind: 'text',
          text: '白話一點說：AI 有時會「一派正經地胡說八道」——講得又順又自信，內容卻是錯的、甚至是它掰的。'
        }
      ],
      isFinal: false
    },
    {
      id: 'plain',
      eyebrow: '為什麼會這樣',
      title: 'AI 不是資料庫，它是在「猜」',
      instructorLine:
        '你以為 AI 像字典一樣「查」答案？錯了。它比較像在接龍——憑訓練時學過的語感，' +
        '一個字一個字猜出「看起來最合理」的下一句。',
      blocks: [{ kind: 'text', text: intro.shortExplanation }],
      isFinal: false
    },
    {
      id: 'causes',
      eyebrow: '成因',
      title: '它為什麼會幻覺？四個原因',
      instructorLine:
        '幻覺不是 bug，是模型「正常運作」的結果。四個原因，一個比一個誇張，但你之後都會在案件裡遇到。',
      blocks: [{ kind: 'list', items: intro.causes.map((c) => ({ title: c.title, text: c.text })) }],
      isFinal: false
    },
    {
      id: 'types',
      eyebrow: '類型',
      title: '幻覺的五種面孔',
      instructorLine:
        '幻覺出現時不會掛警告牌。這五種面孔你要認得——它們長得都很「像真的」。',
      blocks: [{ kind: 'cards', items: intro.types.map((t) => ({ name: t.name, example: t.example })) }],
      isFinal: false
    },
    {
      id: 'myth',
      eyebrow: '迷思破解',
      title: '自信＝可信？錯。',
      instructorLine:
        '最後叮嚀一句：判斷真偽靠的不是語氣，是查證。AI 講得再篤定，也只是一種「生成結果」。',
      blocks: [
        { kind: 'text', text: intro.myth },
        {
          kind: 'text',
          text: '調查員守則：聽起來越有道理，越要回到一手資料核對。'
        }
      ],
      isFinal: false
    },
    {
      id: 'enter',
      eyebrow: '準備好了嗎',
      title: '出發，前往調查局！',
      instructorLine:
        '這就是今天的任務：一份 AI 幫學務組趕出來的報告，裡面藏著好幾個幻覺。' +
        '你的工作只有一個——用原始資料，一項一項查清楚。',
      blocks: [
        { kind: 'text', text: '複習一下：AI 會猜答案、會掰來源、會過度推論——但它從不會主動承認自己不知道。' },
        { kind: 'sources', items: intro.sources.map((s) => ({ title: s.title, url: s.url })) }
      ],
      isFinal: true
    }
  ];
  return pages;
}

/** 下一頁索引：已在最後一頁則回傳自身索引（不越界）。 */
export function nextPageIndex(current: number, total: number): number {
  if (total <= 0) return 0;
  if (current < 0) return 0;
  return Math.min(current + 1, total - 1);
}

/** 上一頁索引：在第一頁則回傳 0。 */
export function prevPageIndex(current: number): number {
  return current <= 0 ? 0 : current - 1;
}

/** 是否為最後一頁。 */
export function isLastPage(current: number, total: number): boolean {
  return total > 0 && current >= total - 1;
}