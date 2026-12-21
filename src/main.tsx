// main.tsx — 進入點：掛載 React App，並集中載入所有樣式（.css）。
import { createRoot } from 'react-dom/client';
import App from './view/App.tsx';

// 樣式集中載入（TS7 原生編譯器不认 wildcard CSS 宣告，故集中於此）
import './styles/global.css';
import './scene/scene3d.css';
import './features/board/board.css';
import './features/dialog/dialog.css';
import './features/hints/hints.css';
import './features/client/client.css';
import './features/llm/llm.css';
import './features/roundtable/roundtable.css';
import './features/reportlab/reportlab.css';
import './features/casefeedback/casefeedback.css';

createRoot(document.getElementById('root')!).render(<App />);