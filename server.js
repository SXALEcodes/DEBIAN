// OmniAgent Linux Desktop: one port serving
//   /               -> redirects (with valid ?token=) into the noVNC desktop
//   /vnc.html ...   -> noVNC static files (public, harmless)
//   /websockify     -> WebSocket <-> local VNC (token required)
//   /terminal       -> WebSocket <-> shell in a shared tmux session (token required, OmniAgent protocol)
//   /api/history/:id, /healthz
// The shell runs inside tmux session "omni", and the desktop's terminal window attaches to the
// same session, so whatever Omni types appears live on the desktop.
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');

const PORT = process.env.PORT || 10000;
const TOKEN = process.env.AUTH_TOKEN || '';
const GEOMETRY = process.env.SCREEN_SIZE || '1280x720';
const NOVNC_DIR = ['/usr/share/novnc', '/usr/share/novnc/'].find(fs.existsSync) || '/usr/share/novnc';
if (TOKEN.length < 16) { console.error('AUTH_TOKEN must be set (16+ chars). Refusing to start.'); process.exit(1); }

const DISPLAY = ':1';
const baseEnv = { ...process.env, AUTH_TOKEN: undefined, DISPLAY, HOME: process.env.HOME || '/home/user', TERM: 'xterm-256color' };

// ---------- desktop processes ----------
function run(cmd, args, name) {
  const p = spawn(cmd, args, { env: baseEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = (d) => String(d).split('\n').filter(Boolean).slice(-5).forEach((l) => console.log('[' + name + '] ' + l));
  p.stdout.on('data', log); p.stderr.on('data', log);
  p.on('error', (e) => console.error(name + ' failed to start: ' + e.message));
  p.on('exit', (c) => console.log(name + ' exited (' + c + ')'));
  return p;
}
function writeFile(p, content, mode) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  if (mode) fs.chmodSync(p, mode);
}

// Friendlier "average OS" look: light terminal, normal fonts, desktop icons, simple bottom panel.
function writeConfigs() {
  const H = baseEnv.HOME;
  const wall = path.join(__dirname, 'wallpaper.png');
  try {
    writeFile(H + '/.config/gtk-3.0/settings.ini',
      '[Settings]\ngtk-font-name=Noto Sans 11\ngtk-icon-theme-name=Papirus\ngtk-theme-name=Adwaita\ngtk-application-prefer-dark-theme=false\n');
    writeFile(H + '/.config/lxterminal/lxterminal.conf',
      '[general]\nfontname=DejaVu Sans Mono 13\nscrollback=5000\nbgcolor=rgb(250,250,252)\nfgcolor=rgb(38,38,48)\n' +
      'cursorblinks=true\naudiblebell=false\nhideclosebutton=true\nhidescrollbar=false\nhidemenubar=false\n');
    writeFile(H + '/.config/mimeapps.list', '[Default Applications]\n' +
      ['image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/svg+xml', 'image/webp', 'image/tiff']
        .map((t) => t + '=gpicview.desktop').join('\n') + '\n');
    writeFile(H + '/.tmux.conf', 'set -g status off\nset -g mouse on\nset -g history-limit 20000\n');
    writeFile(H + '/.config/libfm/libfm.conf', '[config]\nquick_exec=1\n');
    writeFile(H + '/.config/pcmanfm/default/desktop-items-0.conf',
      '[*]\nwallpaper_mode=crop\nwallpaper_common=1\nwallpaper=' + wall + '\ndesktop_bg=#1b1b4b\ndesktop_fg=#ffffff\n' +
      'desktop_shadow=#000000\ndesktop_font=Noto Sans 12\nshow_wm_menu=0\nsort=name;ascending;\nshow_documents=0\nshow_trash=0\nshow_mounts=0\n');
    const entry = (name, exec, icon) =>
      '[Desktop Entry]\nType=Application\nName=' + name + '\nExec=' + exec + '\nIcon=' + icon + '\nTerminal=false\n';
    writeFile(H + '/Desktop/Terminal.desktop', entry('Terminal', 'lxterminal --geometry=90x26 -e tmux new-session -A -s omni', 'utilities-terminal'), 0o755);
    writeFile(H + '/Desktop/Files.desktop', entry('Files', 'pcmanfm', 'system-file-manager'), 0o755);
    writeFile(H + '/Desktop/Browser.desktop', entry('Browser', 'python3 ' + path.join(__dirname, 'browser.py'), 'web-browser'), 0o755);
    writeFile(H + '/Desktop/Browser (Basic).desktop', entry('Browser (Basic)', 'netsurf-gtk', 'applications-internet'), 0o755);
    writeFile(H + '/Desktop/Text Editor.desktop', entry('Text Editor', 'mousepad', 'accessories-text-editor'), 0o755);
    writeFile(H + '/.config/tint2/tint2rc', [
      'rounded = 0', 'border_width = 0', 'background_color = #1e1b3a 92', 'border_color = #000000 0', '',
      'rounded = 6', 'border_width = 0', 'background_color = #ffffff 10', 'border_color = #000000 0', '',
      'rounded = 6', 'border_width = 0', 'background_color = #ffffff 28', 'border_color = #000000 0', '',
      'panel_items = TSC', 'panel_size = 100% 44', 'panel_position = bottom center horizontal', 'panel_margin = 0 0',
      'panel_padding = 8 6 8', 'panel_background_id = 1', 'wm_menu = 1', 'panel_layer = top',
      'taskbar_mode = single_desktop', 'taskbar_padding = 4 2 6',
      'task_text = 1', 'task_icon = 1', 'task_centered = 0', 'task_maximum_size = 220 34', 'task_padding = 10 4 10',
      'task_font = Noto Sans 11', 'task_font_color = #ffffff 100', 'task_active_font_color = #ffffff 100',
      'task_background_id = 2', 'task_active_background_id = 3',
      'systray_padding = 4 2 4', 'systray_background_id = 0',
      'time1_format = %I:%M %p', 'time1_font = Noto Sans 12', 'time2_format = %a %d %b', 'time2_font = Noto Sans 9',
      'clock_font_color = #ffffff 100', 'clock_padding = 12 0', 'clock_background_id = 0', ''
    ].join('\n'));
  } catch (e) { console.error('config write failed: ' + e.message); }
}

function startDesktop() {
  const xvnc = ['/usr/bin/Xtigervnc', '/usr/bin/Xvnc'].find(fs.existsSync);
  if (!xvnc) { console.error('No Xvnc found'); return; }
  writeConfigs();
  run(xvnc, [DISPLAY, '-geometry', GEOMETRY, '-depth', '16', '-SecurityTypes', 'None',
    '-localhost', '-rfbport', '5900', '-AlwaysShared',
    '-BlacklistThreshold', '1000000', '-BlacklistTimeout', '1'], 'Xvnc');
  setTimeout(() => {
    run('feh', ['--no-fehbg', '--bg-fill', path.join(__dirname, 'wallpaper.png')], 'wallpaper'); // fallback; pcmanfm below takes over
    run('openbox-session', [], 'openbox');
    setTimeout(() => {
      run('pcmanfm', ['--desktop', '--profile', 'default'], 'desktop-icons');
      run('tint2', [], 'tint2');
      run('lxterminal', ['--geometry=90x26', '-e', 'tmux', 'new-session', '-A', '-s', 'omni'], 'terminal');
    }, 1000);
  }, 2000);
}
startDesktop();

// ---------- http ----------
const sessions = new Map();
const MAX_OUTPUT = 20000;
function tokenOk(url) {
  const a = Buffer.from(url.searchParams.get('token') || ''), b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wav': 'audio/wav', '.oga': 'audio/ogg', '.mp3': 'audio/mpeg' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (url.pathname === '/healthz') { res.writeHead(200, cors); return res.end('ok'); }

  const h = url.pathname.match(/^\/api\/history\/([\w-]+)$/);
  if (h) {
    if (!tokenOk(url)) { res.writeHead(401, cors); return res.end('unauthorized'); }
    const s = sessions.get(h[1]);
    if (req.method === 'DELETE') { if (s) { s.history = []; s.current = null; } res.writeHead(200, cors); return res.end('{}'); }
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(s ? s.history.slice(-50) : []));
  }

  if (url.pathname === '/') {
    if (!tokenOk(url)) { res.writeHead(401, { 'Content-Type': 'text/plain' }); return res.end('Add ?token=YOUR_AUTH_TOKEN to the URL.'); }
    const t = encodeURIComponent(url.searchParams.get('token'));
    const p = encodeURIComponent('websockify?token=' + t);
    res.writeHead(302, { Location: `/vnc.html?autoconnect=1&resize=scale&path=${p}` });
    return res.end();
  }

  // noVNC static files
  const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[\/\\])+/, '');
  const file = path.join(NOVNC_DIR, rel);
  if (!file.startsWith(NOVNC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    // noVNC 1.3 crashes on touch screens when a touchend arrives for an untracked touch
    // ("Cannot set properties of undefined (setting 'active')"). Guard that write.
    if (file.endsWith('gesturehandler.js')) {
      data = Buffer.from(data.toString().replace(/([\w$.\[\]]+)\.active = false;/g, 'if ($1) $1.active = false;'));
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- websockets ----------
const termWss = new WebSocketServer({ noServer: true });
const vncWss = new WebSocketServer({ noServer: true, handleProtocols: (p) => (p.has('binary') ? 'binary' : false) });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (!tokenOk(url)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  if (url.pathname === '/terminal') return termWss.handleUpgrade(req, socket, head, (ws) => termWss.emit('connection', ws));
  if (url.pathname === '/websockify') return vncWss.handleUpgrade(req, socket, head, (ws) => vncWss.emit('connection', ws));
  socket.destroy();
});

vncWss.on('connection', (ws) => {
  console.log('[proxy] browser connected, subprotocol=' + (ws.protocol || 'none'));
  const sock = net.connect(5900, '127.0.0.1');
  let first = true;
  sock.on('data', (d) => { if (ws.readyState === 1) ws.send(d, { binary: true }); });
  sock.on('close', () => { console.log('[proxy] vnc socket closed'); ws.close(); });
  sock.on('error', (e) => { console.log('VNC connect error: ' + e.message + ' (desktop process not running?)'); ws.close(); });
  ws.on('message', (d) => { if (first) { first = false; console.log('[proxy] first bytes from browser: ' + JSON.stringify(d.slice(0, 12).toString('latin1'))); } sock.write(d); });
  ws.on('close', (code) => { console.log('[proxy] browser closed, code=' + code); sock.destroy(); });
  ws.on('error', () => sock.destroy());
});

termWss.on('connection', (ws) => {
  const id = crypto.randomUUID();
  // Attach to the shared tmux session so the desktop's terminal mirrors everything live.
  const term = pty.spawn('tmux', ['new-session', '-A', '-s', 'omni'], {
    name: 'xterm-256color', cols: 100, rows: 30, cwd: baseEnv.HOME, env: baseEnv
  });
  const session = { history: [], current: null };
  sessions.set(id, session);
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  send({ type: 'session', id });
  term.onData((data) => {
    send({ type: 'output', data });
    if (session.current && session.current.output.length < MAX_OUTPUT) session.current.output += data;
  });
  term.onExit(() => { send({ type: 'output', data: '\r\n[terminal detached]\r\n' }); ws.close(); });
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'input' && typeof msg.data === 'string') term.write(msg.data);
    else if (msg.type === 'command' && typeof msg.data === 'string') {
      session.current = { command: msg.data, output: '', at: Date.now() };
      session.history.push(session.current);
      if (session.history.length > 200) session.history.shift();
      term.write(msg.data + '\n');
    } else if (msg.type === 'resize') {
      const c = Math.max(10, Math.min(500, msg.cols | 0)), r = Math.max(5, Math.min(200, msg.rows | 0));
      try { term.resize(c, r); } catch {}
    }
  });
  ws.on('close', () => { try { term.kill(); } catch {} setTimeout(() => sessions.delete(id), 10 * 60 * 1000); });
});

server.listen(PORT, () => console.log('Linux desktop listening on ' + PORT));
