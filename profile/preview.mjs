import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CARDS_DIR = path.join(__dirname, 'cards');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const PORT = Number(process.env.PORT || 4173);

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHexMap(fromPalette, toPalette) {
  const map = new Map();
  const add = (a, b) => {
    if (a && b && a.toUpperCase() !== b.toUpperCase()) {
      map.set(a.toUpperCase(), b.toUpperCase());
    }
  };
  for (const key of ['card', 'border', 'text', 'secondary', 'shimmer']) {
    add(fromPalette[key], toPalette[key]);
  }
  for (const key of ['squares', 'portrait', 'gridMuted', 'languages']) {
    const a = fromPalette[key] || [];
    const b = toPalette[key] || [];
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) add(a[i], b[i]);
  }
  return map;
}

function recolorSvg(svgText, fromPalette, toPalette) {
  const map = buildHexMap(fromPalette, toPalette);
  if (!map.size) return svgText;
  return svgText.replace(/#[0-9a-fA-F]{6}\b/g, (hex) => map.get(hex.toUpperCase()) || hex);
}

function buildColumn(config, mode, activeTheme) {
  const projects = (config.projects || []).slice(0, 4);
  const links = (config.links || []).slice(0, 4);
  const bg = mode === 'dark' ? '#0d1117' : '#ffffff';
  const border = mode === 'dark' ? '#30363d' : '#d0d7de';
  const fg = mode === 'dark' ? '#e6edf3' : '#1f2328';
  const muted = mode === 'dark' ? '#8b949e' : '#656d76';

  const projectRows = [];
  for (let i = 0; i < projects.length; i += 2) {
    const p1 = projects[i];
    const p2 = projects[i + 1];
    projectRows.push(`
      <div class="row">
        <a class="half" href="${esc(p1.url)}" target="_blank" rel="noopener">
          <img alt="${esc(p1.name)}" data-card="project-${i + 1}-${mode}.svg" src="/cards/project-${i + 1}-${mode}.svg?theme=${esc(activeTheme)}">
        </a>
        ${
          p2
            ? `<a class="half" href="${esc(p2.url)}" target="_blank" rel="noopener">
                 <img alt="${esc(p2.name)}" data-card="project-${i + 2}-${mode}.svg" src="/cards/project-${i + 2}-${mode}.svg?theme=${esc(activeTheme)}">
               </a>`
            : ''
        }
      </div>`);
  }

  const linkRow = links
    .map(
      (l, i) => `
      <a class="quarter" href="${esc(l.url)}" target="_blank" rel="noopener">
        <img alt="${esc(l.label)}" data-card="link-${i + 1}-${mode}.svg" src="/cards/link-${i + 1}-${mode}.svg?theme=${esc(activeTheme)}">
      </a>`
    )
    .join('');

  return `
  <section class="readme-pane ${mode}" style="background:${bg};border-color:${border};color:${fg}">
    <div class="pane-head" style="border-color:${border};color:${muted}">
      <span>README.md · ${mode.toUpperCase()} MODE</span>
      <span>@894px GitHub width</span>
    </div>
    <div class="readme-body">
      <div class="row"><img class="full" alt="Header" data-card="header-${mode}.svg" src="/cards/header-${mode}.svg?theme=${esc(activeTheme)}"></div>
      <div class="row"><img class="full" alt="About" data-card="about-${mode}.svg" src="/cards/about-${mode}.svg?theme=${esc(activeTheme)}"></div>
      <div class="row"><img class="full" alt="Stack" data-card="stack-${mode}.svg" src="/cards/stack-${mode}.svg?theme=${esc(activeTheme)}"></div>
      <div class="row">
        <img class="half" alt="Stats" data-card="stats-${mode}.svg" src="/cards/stats-${mode}.svg?theme=${esc(activeTheme)}">
        <img class="half" alt="Languages" data-card="languages-${mode}.svg" src="/cards/languages-${mode}.svg?theme=${esc(activeTheme)}">
      </div>
      <div class="row"><img class="full" alt="Streak" data-card="streak-${mode}.svg" src="/cards/streak-${mode}.svg?theme=${esc(activeTheme)}"></div>
      <div class="row"><img class="full" alt="Projects Heading" data-card="projects-heading-${mode}.svg" src="/cards/projects-heading-${mode}.svg?theme=${esc(activeTheme)}"></div>
      ${projectRows.join('\n')}
      <div class="row links-row">${linkRow}</div>
      <div class="row"><img class="full" alt="Footer" data-card="footer-${mode}.svg" src="/cards/footer-${mode}.svg?theme=${esc(activeTheme)}"></div>
    </div>
  </section>`;
}

function renderHtml(config) {
  const themes = config.themes || {};
  const activeTheme = config.activeTheme && themes[config.activeTheme] ? config.activeTheme : Object.keys(themes)[0] || 'red';
  const accentHex = themes[activeTheme]?.dark?.squares?.[3] || '#e1141a';

  const themeButtons = Object.entries(themes)
    .map(([key, t]) => {
      const sw = t?.light?.squares?.[3] || '#e1141a';
      return `<button class="theme-btn${key === activeTheme ? ' active' : ''}" data-theme="${esc(key)}" data-accent="${esc(sw)}"><span class="swatch" style="background:${esc(sw)}"></span>${esc(t.label || key)}</button>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Profile Cards Preview — ${esc(config.username)}</title>
  <style>
    :root {
      color-scheme: dark light;
      --ui-bg: #111318;
      --ui-card: #181b22;
      --ui-border: #2a2f3a;
      --ui-fg: #e8ecf1;
      --ui-muted: #98a2b3;
      --accent: ${esc(accentHex)};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      background: var(--ui-bg);
      color: var(--ui-fg);
      padding: 20px 16px 60px;
    }
    header {
      max-width: 1840px;
      margin: 0 auto 20px;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      background: var(--ui-card);
      border: 1px solid var(--ui-border);
      border-radius: 12px;
    }
    .title {
      font-size: 14px;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      background: var(--accent);
      display: inline-block;
    }
    .controls, .themes {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .sep {
      width: 1px;
      height: 22px;
      background: var(--ui-border);
      margin: 0 4px;
    }
    button {
      font: inherit;
      font-size: 12px;
      font-weight: 700;
      padding: 7px 12px;
      border-radius: 8px;
      border: 1px solid var(--ui-border);
      background: #20242e;
      color: var(--ui-fg);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    button.active {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .swatch {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      display: inline-block;
      border: 1px solid rgba(255,255,255,0.35);
    }
    main {
      max-width: 1840px;
      margin: 0 auto;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 24px;
    }
    .readme-pane {
      width: 100%;
      max-width: 894px;
      border: 1px solid;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 18px 40px rgba(0,0,0,0.32);
    }
    .pane-head {
      display: flex;
      justify-content: space-between;
      padding: 10px 18px;
      font-size: 11.5px;
      font-weight: 700;
      border-bottom: 1px solid;
    }
    .readme-body {
      padding: 20px 24px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .row {
      display: flex;
      justify-content: center;
      align-items: stretch;
      gap: 1.5%;
      width: 100%;
    }
    .row img {
      display: block;
      height: auto;
    }
    .row .full { width: 100%; }
    .row .half { width: 49%; }
    .row .half img { width: 100%; }
    .links-row { gap: 2%; }
    .row .quarter { width: 23%; }
    .row .quarter img { width: 100%; }
    a { text-decoration: none; display: block; }
    body[data-view="light"] .readme-pane.dark { display: none; }
    body[data-view="dark"] .readme-pane.light { display: none; }
    @media (max-width: 640px) {
      .readme-body { padding: 12px; }
    }
  </style>
</head>
<body data-view="both">
  <header>
    <div class="title">
      <span class="dot"></span>
      <span>@${esc(config.username)} — Profile Cards Preview</span>
    </div>
    <div class="controls">
      <div class="themes">${themeButtons}</div>
      <div class="sep"></div>
      <button data-set="both" class="active">Side-by-side</button>
      <button data-set="light">Light only</button>
      <button data-set="dark">Dark only</button>
      <button id="reload">Replay</button>
    </div>
  </header>
  <main>
    ${buildColumn(config, 'light', activeTheme)}
    ${buildColumn(config, 'dark', activeTheme)}
  </main>
  <script>
    let currentTheme = ${JSON.stringify(activeTheme)};
    const viewButtons = document.querySelectorAll('button[data-set]');
    const themeButtons = document.querySelectorAll('button[data-theme]');
    const refreshImages = () => {
      const ts = Date.now();
      document.querySelectorAll('img[data-card]').forEach((img) => {
        img.src = '/cards/' + img.dataset.card + '?theme=' + encodeURIComponent(currentTheme) + '&t=' + ts;
      });
    };
    viewButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        document.body.dataset.view = btn.dataset.set;
        viewButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    themeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        currentTheme = btn.dataset.theme;
        document.documentElement.style.setProperty('--accent', btn.dataset.accent);
        themeButtons.forEach((b) => b.classList.toggle('active', b === btn));
        refreshImages();
      });
    });
    document.getElementById('reload').addEventListener('click', refreshImages);
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
      const html = renderHtml(config);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    if (url.pathname.startsWith('/cards/')) {
      const filename = path.basename(url.pathname);
      if (!filename.endsWith('.svg')) {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }
      const filePath = path.join(CARDS_DIR, filename);
      let svgText = await fs.readFile(filePath, 'utf8');

      const requestedTheme = url.searchParams.get('theme');
      if (requestedTheme) {
        const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
        const baseName = config.activeTheme || 'red';
        const mode = filename.includes('-dark.svg') ? 'dark' : 'light';
        const fromP = config.themes?.[baseName]?.[mode];
        const toP = config.themes?.[requestedTheme]?.[mode];
        if (fromP && toP && requestedTheme !== baseName) {
          svgText = recolorSvg(svgText, fromP, toP);
        }
      }

      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(svgText);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Preview server running at http://localhost:${PORT}/ (serving ${path.relative(ROOT, CARDS_DIR)})`);
});
