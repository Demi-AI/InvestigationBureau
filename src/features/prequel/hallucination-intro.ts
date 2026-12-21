// src/features/prequel/hallucination-intro.ts — AI 幻覺教材資料（前導畫面用）
//
// ⚠ 整合注意：正式資料檔在 feat/research 分支的 src/data/ai-hallucination.tsx，
// 主 worktree 尚未合入。本檔是「結構相同」的在地鏡像（內容逐字一致），
// 讓前導畫面元件與測試在獨立分支即可通過 tsc 與 node --test。
// 整合階段請把本檔改為：
//   export { HALLUCINATION_INTRO } from '../../data/ai-hallucination.tsx';
//   export type { ... } 或沿用真檔型別。
//
// 內容來源：Ji et al. (2023) arXiv:2202.03629；OpenAI (2025) arXiv:2509.04664；
// Wikipedia "Hallucination (artificial intelligence)"；IBM Think。

/** 單一成因：標題＋白話說明。 */
export interface HallucinationCause {
  title: string;
  text: string;
}

/** 單一幻覺類型：名稱＋範例。 */
export interface HallucinationType {
  key: string;
  name: string;
  example: string;
}

/** 資料來源引用。 */
export interface HallucinationSource {
  title: string;
  url: string;
}

/** 前導畫面教材的完整內容形狀（與 src/data/ai-hallucination.tsx 結構相同）。 */
export interface HallucinationIntro {
  question: string;
  definition: string;
  shortExplanation: string;
  causes: HallucinationCause[];
  types: HallucinationType[];
  myth: string;
  sources: HallucinationSource[];
}

export const HALLUCINATION_INTRO: HallucinationIntro = {
  question: '你知道 AI 幻覺是什麼嗎？',
  definition: 'AI 生成看似合理、但與事實不符或查無依據的內容。',
  shortExplanation:
    'AI 不是資料庫，不會「查」答案，而是根據訓練時學到的文字，接連猜出「看起來最合理」的內容。' +
    '所以它偶爾會用很有把握的語氣，講出錯誤、甚至憑空虛構的資訊——這就叫 AI 幻覺。' +
    '它不是當機、也不是說謊，而是模型本身的行為缺陷，目前的模型都無法完全消除。',
  causes: [
    {
      title: '它在猜下一句話，不是在查資料',
      text: '語言模型的訓練目標是「接出最合理的文字」，不是「說保證為真的話」，所以流暢不代表正確。'
    },
    {
      title: '訓練資料本身就有人雲亦雲',
      text: '模型從網路等文本學習，裡面的錯誤、偏見和過期資訊也被一併學進去了。'
    },
    {
      title: '它不知道「自己其實不知道」',
      text: '模型沒有可靠的知識邊界感，對沒學過的內容，照樣用充滿自信的語氣編出答案。'
    },
    {
      title: '「硬答」比「說不知道」更常被獎勵',
      text: '許多評鑑只看對錯，猜錯頂多零分、猜對就有得分，模型因此學會硬掰，而不是承認不清楚。'
    }
  ],
  types: [
    {
      key: 'fabricated_citation',
      name: '虛構引用／來源',
      example: 'AI 引用的《校園數位學習白皮書》根本不存在，查無作者、查無出版單位。'
    },
    {
      key: 'factual_error',
      name: '事實錯誤',
      example: '把錯誤的年份、數字當事實講，語氣還無比篤定。'
    },
    {
      key: 'reasoning_leap',
      name: '過度推論',
      example: '用一個班、四週、沒有對照組的試辦，推論「所有學生都喜歡 AI 教學」。'
    },
    {
      key: 'selective_evidence',
      name: '片面引用',
      example: '只報「82% 滿意的問卷結果」，卻不提樣本只有 100 人、也未調查成績。'
    },
    {
      key: 'outdated_information',
      name: '資料過期',
      example: '用十幾年前的舊資料回答「現在」的問題，自己絲毫沒有察覺。'
    }
  ],
  myth:
    '常見迷思：「AI 講得這麼自信，應該是真的。」 澄清：AI 的自信語氣和對錯完全無關——' +
    '錯誤答案與正確答案是同一種方式生成出來的。聽起來越有道理，越要回到一手資料核對。',
  sources: [
    {
      title: 'Ji et al. (2023)：Survey of Hallucination in Natural Language Generation（arXiv:2202.03629）',
      url: 'https://arxiv.org/abs/2202.03629'
    },
    {
      title: 'OpenAI (2025)：Why Language Models Hallucinate（arXiv:2509.04664）',
      url: 'https://arxiv.org/abs/2509.04664'
    },
    {
      title: 'Wikipedia：Hallucination (artificial intelligence)',
      url: 'https://en.wikipedia.org/wiki/AI_hallucination'
    },
    {
      title: 'IBM Think：What are AI hallucinations?',
      url: 'https://www.ibm.com/think/topics/ai-hallucinations'
    }
  ]
};

export default HALLUCINATION_INTRO;