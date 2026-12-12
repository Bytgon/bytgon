// api/admin-mcp-oauth-callback.js
// Dedicated OAuth callback endpoint for MCP connectors.
// Delegates to api/admin-mcp.js's completeOAuthCallback().
import { completeOAuthCallback } from './admin-mcp.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'GET') return res.status(405).send('Use GET');
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!ghToken || !repo) return res.status(500).send('Server not configured');
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const err = url.searchParams.get('error');
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if (err) return res.status(400).end(`<html><body style="font-family:system-ui;padding:32px"><h2>❌ OAuth denied</h2><pre>${String(err).replace(/[<>]/g,'')}</pre></body></html>`);
  if (!code || !state) return res.status(400).end('<html><body>Missing code or state</body></html>');
  try {
    const r = await completeOAuthCallback(repo, branch, ghToken, code, state);
    return res.status(200).end(`<html><body style="font-family:system-ui;padding:32px;background:#0f172a;color:#e2e8f0">
      <h2 style="color:#4ade80">✅ Conector "${r.connector_id}" conectado</h2>
      <p>Puedes cerrar esta ventana. Los tokens se guardaron de forma segura.</p>
      <script>
        try { window.opener && window.opener.postMessage(${JSON.stringify({ type:'mcp_oauth_done', ...r })},'*'); } catch(e){}
        setTimeout(()=>window.close(), 1500);
      </script>
    </body></html>`);
  } catch (e) {
    return res.status(400).end(`<html><body style="font-family:system-ui;padding:32px"><h2>❌ Error OAuth</h2><pre>${String(e.message).replace(/[<>]/g,'')}</pre></body></html>`);
  }
}
