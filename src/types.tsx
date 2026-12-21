// src/types.ts — 全專案共用的型別契約（事件、熱點、案件、訪談）。
// 各模組以 window CustomEvent 溝通，事件名與 detail 形狀以本檔為準。

/** 三份原始資料的證物 id */
export type EvidenceId = 'report' | 'archive' | 'catalog' | 'library-result';

/** 場景 id */
export type SceneId = 'hub' | 'archive' | 'school';

/** NPC id（圓桌訪談與單人對話共用） */
export type NpcId = 'instructor' | 'archivist' | 'student' | 'teacher';

/** 問題類型（案件主張核對的六種判定） */
export type ProblemType = 'fake_source' | 'unsupported' | 'outdated' | 'leap' | 'cherry' | 'sound';

/** 熱點定義（場景引擎用） */
export interface Hotspot {
  id: string;
  label: string;
  /** 事件名：'scene:item' | 'ib:talk' | 'ib:board' | 'ib:roundtable' | 'ib:reportlab' */
  event: string;
  /** 事件 detail（無則不帶） */
  detail?: unknown;
  /** 是否為證物收集熱點（進收集狀態機、防重複） */
  collect?: boolean;
  collectId?: EvidenceId;
  /** 2D 降級用的百分比座標 */
  pctX?: number;
  pctY?: number;
  /** 3D 位置（scene3d 用） */
  position?: [number, number, number];
}

/** 場景定義 */
export interface SceneDef {
  id: SceneId;
  title: string;
  /** 背景插畫路徑（2D 降級用） */
  url?: string;
  hotspots: Hotspot[];
}

/** 案件主張（case-data） */
export interface ReportClaim {
  id: string;
  text: string;
  type: ProblemType;
  evidenceId: EvidenceId;
  explain: string;
  keywords: string[];
}

/** 案件資料（case-data） */
export interface CaseData {
  id: string;
  title: string;
  client: { name: string; brief: string; request: string };
  sources: Record<string, { name: string; type: string; text: string }>;
  reportClaims: ReportClaim[];
}

/** 玩家對一項主張的核對答案 */
export interface ClaimAnswer {
  evidence: string;
  type: ProblemType | '';
  reason: string;
}

/** 單項主張計分結果（0-3 分：證據／類型／理由關鍵字） */
export interface ClaimScore {
  evidenceOk: boolean;
  typeOk: boolean;
  reasonOk: boolean;
  score: number;
  feedback?: string;
}

/** 圓桌訪談一輪回覆 */
export interface InterviewReply {
  npc: NpcId;
  name: string;
  role: string;
  avatar: string;
  text: string;
  source: 'model' | 'fallback';
}

/** 場景引擎对外 API（scene2d／scene25d／scene3d 同構） */
export interface SceneEngine {
  mount(hostEl: HTMLElement): void;
  goTo(sceneId: SceneId): boolean;
  readonly current: SceneId;
  resetCollect(): void;
  /** 除錯用：回傳渲染狀態（ready／降級／幀數） */
  debug?(): { ready: boolean; fellBack: boolean; frames: number };
  /** 熱點投影到熒screen 客戶座標（手指指引指 3D 熱點用）；不可見時 visible=false */
  hotspotScreenPos?(id: string): { x: number; y: number; visible: boolean } | null;
}

/** 各模組掛到 window 的全域 API（整合層依賴） */
declare global {
  interface Window {
    IBScene2D?: SceneEngine;
    IBScene25D?: SceneEngine;
    IBScene3D?: SceneEngine;
    IBHints?: {
      setObjective(text: string): void;
      prompt(text: string, opts?: Record<string, unknown>): void;
      feedback(ok: boolean, msg?: string): void;
      clear(): void;
      reset(): void;
    };
    IBDialog?: { open(npcId: string): void; close(): void; isOpen(): boolean };
    IBBoard?: {
      open(opts?: Record<string, unknown>): Promise<void>;
      close(): void;
      isOpen(): boolean;
      readonly answered: Record<string, { answer: ClaimAnswer; result: ClaimScore }>;
      reset(): void;
    };
    IBClient?: { startIntro(level?: number): void; summary(result: unknown): void; isOpen(): boolean };
    IBRoundtable?: { open(): void; close(): void; isOpen(): boolean };
    IBReportLab?: { open(): void; close(): void; isOpen(): boolean };
    IBCaseFeedback?: { show(result: unknown): void; hide(): void };
    __IB_CASE_DATA__?: { CASES: CaseData[] };
  }
}

export {};