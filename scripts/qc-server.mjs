/**
 * QC 本地静态服务（仅本机使用）：
 *   - 托管 dist/ 构建产物，默认 http://127.0.0.1:4173/
 *   - GET /__qc/ping  健康检查，返回 'qc'（启动器用来判断服务是否已就绪）
 *   - GET /__qc/hb    SSE 心跳，页面打开期间保持连接；所有页面关闭后等待宽限期自动退出
 * 不联网、不上传；业务数据全部在浏览器本地 IndexedDB，本服务只负责把页面送出去。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'dist');
const HOST = '127.0.0.1';
const PORT = Number(process.env.QC_PORT || 4173);
const IDLE_GRACE_MS = 5000; // 关闭页面 / 刷新时的宽限期（毫秒）
const FIRST_CLIENT_TIMEOUT_MS = 90000; // 启动后迟迟没有页面连接（如浏览器没打开）则自动退出

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** 已连接的心跳页面 */
const clients = new Set();
let everConnected = false;
let idleTimer = null;
let firstClientTimer = null;

function scheduleIdleShutdown() {
  if (idleTimer) return;
  idleTimer = setTimeout(() => {
    if (clients.size === 0) shutdown('所有页面已关闭');
  }, IDLE_GRACE_MS);
}

function shutdown(reason) {
  // 先通知前端心跳结束，再关闭服务
  for (const res of clients) {
    try {
      res.end();
    } catch {
      /* 忽略 */
    }
  }
  clients.clear();
  console.log(`[QC] ${reason}，本地服务退出`);
  server.close(() => process.exit(0));
  // 兜底：若有保持中的连接未释放，1 秒后强制退出
  setTimeout(() => process.exit(0), 1000).unref();
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', `http://${HOST}:${PORT}`).pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  // 健康检查
  if (pathname === '/__qc/ping') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('qc');
    return;
  }

  // SSE 心跳
  if (pathname === '/__qc/hb') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    clients.add(res);
    everConnected = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (firstClientTimer) {
      clearTimeout(firstClientTimer);
      firstClientTimer = null;
    }
    const drop = () => {
      if (!clients.delete(res)) return;
      if (clients.size === 0) scheduleIdleShutdown();
    };
    req.on('close', drop);
    res.on('close', drop);
    return;
  }

  // 静态文件
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(ROOT, `.${rel}`);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isAsset = pathname.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  });
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    // 端口被占用：若占用者就是 QC 自己，则静默退出（启动器会直接打开页面）
    const probe = http.get({ host: HOST, port: PORT, path: '/__qc/ping', timeout: 1000 }, (r) => {
      let body = '';
      r.on('data', (c) => (body += c));
      r.on('end', () => process.exit(body === 'qc' ? 0 : 3));
    });
    probe.on('error', () => process.exit(3));
    probe.on('timeout', () => {
      probe.destroy();
      process.exit(3);
    });
    return;
  }
  console.error('[QC] 本地服务启动失败：', err);
  process.exit(1);
});

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error(`[QC] 未找到构建产物：${path.join(ROOT, 'index.html')}`);
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(`[QC] 本地服务已启动：http://localhost:${PORT}/`);
  // 启动后若一直没有页面连接（比如用户关掉了浏览器窗口），超时自动退出
  firstClientTimer = setTimeout(() => {
    if (!everConnected && clients.size === 0) shutdown('启动后无页面连接');
  }, FIRST_CLIENT_TIMEOUT_MS);
});
