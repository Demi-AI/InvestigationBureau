// src/features/prequel/hallucination-intro.ts — AI 幻覺教材資料（前導畫面用）。
//
// 內容的單一來源是 src/data/ai-hallucination.tsx（feat/research 研究產出，
// 來源：Ji et al. (2023) arXiv:2202.03629；OpenAI (2025) arXiv:2509.04664；
// Wikipedia "Hallucination (artificial intelligence)"；IBM Think）。
// 本檔轉出其值，並提供型別定義（真檔未匯出型別）。

export { HALLUCINATION_INTRO, default } from '../../data/ai-hallucination.tsx';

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