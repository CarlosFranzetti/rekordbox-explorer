// Serves dist/ with the exact headers from vercel.json, so a browser check
// runs under the production Content-Security-Policy rather than none.
//
// `vite preview` sends no CSP. Every format played there while native playback
// was blocked in production, because the policy had no `media-src blob:`.
// Check the player against this, not against the preview server.
//
//   npm run build && node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json"
//   -> http://127.0.0.1:4173   (a different port may be given as a third argument)
const http = require('http'), fs = require('fs'), path = require('path');
const root = process.argv[2], cfg = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const headers = Object.fromEntries((cfg.headers || []).flatMap(h => h.headers.map(x => [x.key, x.value])));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(root, 'index.html');
  res.writeHead(200, { ...headers, 'content-type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(Number(process.argv[4] || 4173), '127.0.0.1');
