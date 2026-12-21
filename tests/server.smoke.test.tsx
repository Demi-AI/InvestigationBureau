// server.smoke.test.ts — 伺服器煙霧測試（新增）。
// 兩部分：
// 1. 純函式單元測：buildCaseContext／toTraditional（直接 import，不起 server）。
// 2. 起停 smoke：以子程序跑 node server/server.ts，驗證 API 路徑與狀態碼語意
//    （未設定模型服務時 /api/chat 沿用原 server.mjs 行為回 502「模型服務未設定」；
//    非 POST 回 405；白名單內靜態檔 200、白名單外 404）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { buildCaseContext, toTraditional, INTERVIEW_ORDER, INTERVIEW_CHARACTERS } from '../src/data/interview-data.tsx';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PORT = 4399;
const BASE = `http://127.0.0.1:${PORT}`;

// ---- 純函式單元測 ----

test('buildCaseContext 依 level 回傳案件一／案件二脈絡', () => {
  assert.ok(buildCaseContext(0).includes('案件一'));
  assert.ok(buildCaseContext(1).includes('案件二'));
  // 非 1 的值一律視為案件一（與原行為一致：Number(level)===1?1:0）
  assert.ok(buildCaseContext('x').includes('案件一'));
  assert.ok(buildCaseContext('1').includes('案件二'));
});

test('toTraditional 將常見簡體字轉為繁體，非字串原樣回傳', () => {
  // \u8aaa=說 \u8a18=記 \u6578=數（此處以簡體原形構造輸入，避免本檔含簡體字形）
  const simp = '\u8bf4\u8bb0\u6570';
  assert.equal(toTraditional(simp), '\u8aaa\u8a18\u6578');
  // 非字串输入直接回傳（保留原防呆行為）
  assert.equal(toTraditional(undefined as unknown as string), undefined);
});

test('訪談資料：四人順序與角色定義齊全', () => {
  assert.deepEqual(INTERVIEW_ORDER, ['student', 'teacher', 'archivist', 'instructor']);
  for (const id of INTERVIEW_ORDER) {
    const c = INTERVIEW_CHARACTERS[id];
    assert.ok(c.name && c.role && c.persona, `${id} 角色定義不完整`);
    assert.ok(Array.isArray(c.fallback.default) && c.fallback.default.length > 0, `${id} 缺預設備援`);
  }
});

// ---- 起停 server 的 smoke 測試 ----

let child: ChildProcess | null = null;

/** 等待 server 就緒：輪詢 / 直到拿到 HTTP 回應或逾時。 */
async function waitForServer(proc: ChildProcess, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error('server 提前結束：' + lastErr);
    try {
      const res = await fetch(BASE + '/nonexistent-smoke-probe', { headers: { Host: `127.0.0.1:${PORT}` } });
      await res.arrayBuffer();
      return;
    } catch (e) {
      lastErr = e;
      await new Promise(r => setTimeout(r, 200));
    }
  }
  throw new Error('server 啟動逾時');
}

test('server smoke：API 語意與靜態檔路由', async t => {
  // 以子程序啟動（worktree 無 .env，LLM_ENDPOINT 為空 → 模型服務未設定）
  const tsxCli = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  child = spawn(process.execPath, [tsxCli, join(ROOT, 'server', 'server.tsx')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), LLM_ENDPOINT: '', LLM_MODEL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });
  t.after(() => { if (child && child.exitCode === null) child.kill(); });

  await waitForServer(child);

  // /api/chat：模型未設定時沿用原行為 → 502＋error 訊息（非 5xx 以外的形狀改變）
  const chatRes = await fetch(BASE + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: ' hi ' }] }),
  });
  assert.equal(chatRes.status, 502);
  const chatBody = await chatRes.json();
  assert.match(String(chatBody.error), /模型服務未設定/);
  assert.equal(chatBody.source, undefined); // 錯誤回應不帶正常回傳的 choices

  // /api/chat 非 POST → 405
  const chatGet = await fetch(BASE + '/api/chat');
  assert.equal(chatGet.status, 405);

  // 未定義的 API 路徑 → 404
  const api404 = await fetch(BASE + '/api/nope');
  assert.equal(api404.status, 404);

  // 白名單內靜態檔（repo 根 fallback）→ 200
  const indexRes = await fetch(BASE + '/');
  assert.equal(indexRes.status, 200);
  assert.match(String(indexRes.headers.get('content-type')), /text\/html/);

  // 白名單外路徑 → 404
  const outside = await fetch(BASE + '/package.json');
  assert.equal(outside.status, 404);

  // 路徑穿越 → 404
  const traversal = await fetch(BASE + '/../package.json', { redirect: 'manual' });
  assert.ok(traversal.status === 404 || traversal.status === 400);

  assert.equal(child.exitCode, null, 'server 不應在測試期間崩潰，stderr=' + stderr);
});