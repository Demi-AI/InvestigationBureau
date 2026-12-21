// SceneMount.tsx — 3D 場景引擎的薄掛載元件（React 版）
// scene3d.ts 是 three.js 引擎，本元件不改它：只渲染一個容器 <div class="scene">，
// 在 useEffect 裡動態 import('../scene/scene3d.tsx') 載入引擎。
//
// 掛載方式（已讀 scene3d.ts 確認）：
//   - scene3d.ts 在模組載入完成時會自動執行 window.IBScene3D = createScene3D()
//     （檔尾 side effect），因此這裡「不再重複註冊」window.IBScene3D，
//     直接取用引擎自己註冊的實例並呼叫 mount(hostEl)。
//   - mount 之後引擎接管容器 DOM（tabs／stage／tooltip 等），並自動前往 'hub' 場景；
//     three 執行期才動態載入，無 WebGL 時引擎自動降級為純 DOM 呈現。
//
// 清理：SceneEngine 契約（types.ts）只有 mount／goTo／current／resetCollect，
// 沒有 destroy；元件卸載時以「清空容器」做最大努力清理（React 隨後移除容器節點）。
// StrictMode 雙次掛載安全：模組只載入一次（import 快取），mount 冪等重建。

import { useEffect, useRef } from 'react';

/**
 * 3D 場景掛載容器。渲染與 index.html 相同的 <div class="scene">，
 * 讓全域 CSS（global.css 的 .scene 版面）與引擎掛載行為保持一致。
 */
export default function SceneMount() {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 非同步時序守門：import 完成前元件已卸載就不再掛載。
    let disposed = false;

    (async () => {
      try {
        // 動態載入引擎；模組 side effect 會註冊 window.IBScene3D（此處不重複註冊）。
        await import('./scene3d.tsx');
        if (disposed) return;
        const engine = window.IBScene3D;
        if (!engine) {
          console.error('3D 場景引擎未註冊 window.IBScene3D，跳過掛載。');
          return;
        }
        engine.mount(host);
      } catch (err) {
        console.error('3D 場景引擎載入失敗：', err);
      }
    })();

    return () => {
      disposed = true;
      // 引擎未提供 destroy：清掉它建在容器裡的 DOM，剩餘資源由 GC 回收。
      host.textContent = '';
    };
  }, []);

  return <div className="scene" aria-label="調查場景" ref={hostRef} />;
}