// tests/css-hook.ts — Node 測試環境的 CSS 載入樁
// 功能模組在檔頭以 import './x.css' 靜態載入樣式（由 vite 於瀏覽器端處理），
// 但 Node --test 的型別剝離執行環境不認識 .css 副檔名。
// 這裡用 module.registerHooks 註冊解析鉤子，把 *.css 映射成空的資料模組。
// 用法：測試檔第一行 import './css-hook.tsx'（必須在被測模組之前求值）。

import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return { url: 'data:text/javascript,export default {};', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});