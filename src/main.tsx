import React from 'react';
import ReactDOM from 'react-dom/client';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import App from './app';
import './styles/global.css';

// AntD 中文语言包配合 dayjs 中文，日期与分页等内置文案统一显示中文
dayjs.locale('zh-cn');

const container = document.getElementById('root');
if (!container) {
  throw new Error('未找到根节点 #root');
}

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
