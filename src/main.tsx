// main.tsx — 進入點：掛載 React App，並集中載入所有樣式（.css）。
import { createRoot } from 'react-dom/client';
import App from './view/App.tsx';

// 樣式集中載入（TS7 原生編譯器不认 wildcard CSS 宣告，故集中於此）。
// 元件自帶的 css（prequel.css／paperflow.css）由元件自行 import，這裡只補全域與歷史區。
import './styles/global.css';
import './scene/scene3d.css';
import './features/history/history.css';
import './features/prequel/prequel.css';

createRoot(document.getElementById('root')!).render(<App />);