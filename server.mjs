import { createServer as createHttpServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { extname, join, resolve, sep, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDashboardData, DEFAULT_CHAR_LIMIT } from './src/analytics.js';
import { loadWorkspace, DEMO_DATA_DIR } from './src/parsers/workspace.js';
import {
  WriterError,
  applyChange,
  buildProposalChange,
  previewChange,
  allowedRootsFromConfig,
  assertAllowedWritePath,
  resolveSafeTarget,
} from './src/writer.js';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 4173;

const ROOT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

const VALID_MODES = new Set(['demo', 'live']);
const VALID_SCOPES = new Set(['all', 'work', 'bench']);

function defaultConfig() {
  return {
    global_rules_path: join(DEMO_DATA_DIR, 'global-rules.md'),
    repo_paths: ['demo-web-app', 'bench-parser', 'bench-docs-tool'].map((name) =>
      join(DEMO_DATA_DIR, 'repos', name),
    ),
    char_limit: DEFAULT_CHAR_LIMIT,
  };
}

function resolveMaybeRelative(rootDir, value) {
  if (typeof value !== 'string' || value.trim() === '') return value;
  return isAbsolute(value) ? resolve(value) : resolve(rootDir, value);
}

/**
 * config.json を読み、相対パスを rootDir 基準で絶対パス化する。
 */
export function loadConfigFile(configPath, rootDir = ROOT_DIR) {
  const raw = readFileSync(configPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new WriterError(400, 'bad_request', 'config.json が不正な JSON です');
  }
  return normalizeConfig(parsed, rootDir);
}

export function normalizeConfig(input, rootDir = ROOT_DIR) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new WriterError(400, 'bad_request', '設定は JSON オブジェクトである必要があります');
  }
  const global_rules_path = input.global_rules_path;
  if (typeof global_rules_path !== 'string' || global_rules_path.trim() === '') {
    throw new WriterError(400, 'bad_request', 'global_rules_path は空でない文字列である必要があります');
  }
  if (!Array.isArray(input.repo_paths) || !input.repo_paths.every((p) => typeof p === 'string')) {
    throw new WriterError(400, 'bad_request', 'repo_paths は文字列の配列である必要があります');
  }
  const char_limit = input.char_limit;
  if (typeof char_limit !== 'number' || !Number.isFinite(char_limit) || !Number.isInteger(char_limit) || char_limit <= 0) {
    throw new WriterError(400, 'bad_request', 'char_limit は正の整数である必要があります');
  }
  return {
    global_rules_path: resolveMaybeRelative(rootDir, global_rules_path),
    repo_paths: input.repo_paths.map((p) => resolveMaybeRelative(rootDir, p)),
    char_limit,
  };
}

export function serializeConfig(config, rootDir = ROOT_DIR) {
  const toRel = (p) => {
    const rel = relative(rootDir, p);
    if (!rel.startsWith('..') && !isAbsolute(rel)) return rel.split(sep).join('/');
    return p;
  };
  return {
    global_rules_path: toRel(config.global_rules_path),
    repo_paths: config.repo_paths.map(toRel),
    char_limit: config.char_limit,
  };
}

function sendJson(res, status, body) {
  const payload = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function writerToHttp(res, err) {
  if (err instanceof WriterError) {
    sendError(res, err.statusCode, err.code, err.message);
    return true;
  }
  return false;
}

async function readJsonBody(req, { maxBytes = 1_000_000 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new WriterError(400, 'bad_request', 'リクエストボディが大きすぎます');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new WriterError(400, 'bad_request', 'リクエストボディが不正な JSON です');
  }
}

function assertJsonObject(body, label = 'リクエストボディ') {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new WriterError(400, 'bad_request', `${label} は JSON オブジェクトである必要があります`);
  }
  return body;
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new WriterError(400, 'bad_request', 'URL エンコードが不正です');
  }
}

function parseUrl(req) {
  return new URL(req.url ?? '/', 'http://127.0.0.1');
}

function findProposal(dashboard, id) {
  const queue = dashboard.approval_queue ?? {};
  for (const list of [queue.promote, queue.prune, queue.tier1_graduate]) {
    if (!Array.isArray(list)) continue;
    const hit = list.find((p) => p.id === id);
    if (hit) return hit;
  }
  return null;
}

function loadDashboardWorkspace(config, mode) {
  if (mode === 'demo') {
    return loadWorkspace({
      global_rules_path: join(DEMO_DATA_DIR, 'global-rules.md'),
      repo_paths: ['demo-web-app', 'bench-parser', 'bench-docs-tool'].map((name) =>
        join(DEMO_DATA_DIR, 'repos', name),
      ),
    });
  }
  return loadWorkspace({
    global_rules_path: config.global_rules_path,
    repo_paths: config.repo_paths,
  });
}

function safePublicPath(publicDir, urlPath) {
  let decoded;
  try {
    decoded = safeDecodeURIComponent(urlPath.split('?')[0]);
  } catch (err) {
    if (err instanceof WriterError) return { error: err.statusCode === 400 ? 400 : 403 };
    throw err;
  }
  if (decoded.includes('\0')) return { error: 403 };
  // URL の .. や絶対パスっぽい入力を先に拒否（%2e%2e 復号後も含む）
  if (decoded.includes('..') || decoded.includes('\\')) return { error: 403 };
  const relativePart = decoded === '/' ? 'index.html' : decoded.replace(/^\//, '');
  if (relativePart.startsWith('/') || relativePart.includes('..')) return { error: 403 };

  const publicRoot = resolve(publicDir);
  let publicReal;
  try {
    publicReal = realpathSync(publicRoot);
  } catch {
    return { error: 404 };
  }
  const candidate = resolve(publicRoot, relativePart);
  const rel = relative(publicRoot, candidate);
  if (rel.startsWith('..') || isAbsolute(rel)) return { error: 403 };

  // 存在するパスは realpath が public 配下であること（外部 symlink を拒否）
  const safeTarget = resolveSafeTarget(candidate);
  if (safeTarget === null) return { error: 403 };
  const prefix = publicReal.endsWith(sep) ? publicReal : publicReal + sep;
  if (safeTarget !== publicReal && !safeTarget.startsWith(prefix)) return { error: 403 };

  return { path: candidate, safeTarget };
}

/**
 * ローカル HTTP サーバを生成する。
 * @param {object} [options]
 * @param {string} [options.rootDir]
 * @param {string} [options.configPath]
 * @param {string} [options.publicDir]
 * @param {object} [options.config] 初期設定（テスト注入用）
 * @param {() => Date} [options.now]
 */
export function createServer(options = {}) {
  const rootDir = resolve(options.rootDir ?? ROOT_DIR);
  const configPath = resolve(options.configPath ?? join(rootDir, 'config.json'));
  const publicDir = resolve(options.publicDir ?? join(rootDir, 'public'));
  const now = options.now ?? (() => new Date());

  let config =
    options.config != null
      ? normalizeConfig(options.config, rootDir)
      : existsSync(configPath)
        ? loadConfigFile(configPath, rootDir)
        : normalizeConfig(defaultConfig(), rootDir);

  function saveConfig(next) {
    const normalized = normalizeConfig(next, rootDir);
    const serializable = serializeConfig(normalized, rootDir);
    writeFileSync(configPath, `${JSON.stringify(serializable, null, 2)}\n`, 'utf8');
    config = normalized;
    return serializable;
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;

    if (req.method === 'GET' && pathname === '/api/health') {
      const mode = url.searchParams.get('mode') ?? 'demo';
      sendJson(res, 200, { ok: true, mode: VALID_MODES.has(mode) ? mode : 'demo' });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/dashboard') {
      const mode = url.searchParams.get('mode') ?? 'demo';
      const scope = url.searchParams.get('scope') ?? 'all';
      const project = url.searchParams.get('project');
      const reportRubric = url.searchParams.get('report_rubric');
      if (!VALID_MODES.has(mode)) {
        sendError(res, 400, 'bad_request', 'mode は demo | live である必要があります');
        return;
      }
      if (!VALID_SCOPES.has(scope)) {
        sendError(res, 400, 'bad_request', 'scope は all | work | bench である必要があります');
        return;
      }
      const workspace = loadDashboardWorkspace(config, mode);
      const data = buildDashboardData(workspace, {
        scope,
        project: project || null,
        charLimit: config.char_limit,
        // 未知 ID は buildConditionComparison 側で既定ルールへ安全フォールバック
        reportRubricId: reportRubric || null,
      });
      sendJson(res, 200, { ...data, mode, scope, project: project || null });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, serializeConfig(config, rootDir));
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/config') {
      try {
        const body = assertJsonObject(await readJsonBody(req));
        const saved = saveConfig(body);
        sendJson(res, 200, saved);
      } catch (err) {
        if (writerToHttp(res, err)) return;
        throw err;
      }
      return;
    }

    const proposalMatch = pathname.match(/^\/api\/proposals\/([^/]+)\/(preview|apply)$/);
    if (proposalMatch && req.method === 'POST') {
      let proposalId;
      try {
        proposalId = safeDecodeURIComponent(proposalMatch[1]);
      } catch (err) {
        if (writerToHttp(res, err)) return;
        throw err;
      }
      const action = proposalMatch[2];
      let body = {};
      try {
        body = assertJsonObject(await readJsonBody(req));
      } catch (err) {
        if (writerToHttp(res, err)) return;
        throw err;
      }

      const mode = body.mode ?? url.searchParams.get('mode') ?? 'demo';
      if (!VALID_MODES.has(mode)) {
        sendError(res, 400, 'bad_request', 'mode は demo | live である必要があります');
        return;
      }

      // 判定順: 400 形式 → 403 許可外パス → 404 対象なし → 400 業務
      if (body.target_path != null && typeof body.target_path !== 'string') {
        sendError(res, 400, 'bad_request', 'target_path は文字列である必要があります');
        return;
      }

      const effectiveConfig =
        mode === 'demo'
          ? {
              global_rules_path: join(DEMO_DATA_DIR, 'global-rules.md'),
              repo_paths: ['demo-web-app', 'bench-parser', 'bench-docs-tool'].map((name) =>
                join(DEMO_DATA_DIR, 'repos', name),
              ),
              char_limit: config.char_limit,
            }
          : config;

      try {
        if (typeof body.target_path === 'string') {
          assertAllowedWritePath(body.target_path, allowedRootsFromConfig(effectiveConfig));
        }

        const workspace = loadDashboardWorkspace(config, mode === 'live' ? 'live' : 'demo');
        const dashboard = buildDashboardData(workspace, { charLimit: config.char_limit });
        const proposal = findProposal(dashboard, proposalId);
        if (!proposal) {
          sendError(res, 404, 'not_found', `提案が見つかりません: ${proposalId}`);
          return;
        }

        const globalRulesPath =
          mode === 'demo' ? join(DEMO_DATA_DIR, 'global-rules.md') : config.global_rules_path;
        const change = buildProposalChange(proposal, { globalRulesPath });

        if (action === 'preview') {
          const preview = previewChange(change, { charLimit: config.char_limit });
          sendJson(res, 200, preview);
          return;
        }

        const result = applyChange({
          change,
          mode,
          one_in_one_out: body.one_in_one_out ?? null,
          note: body.note ?? null,
          charLimit: config.char_limit,
          config: effectiveConfig,
          target_path: body.target_path ?? null,
          now,
        });
        sendJson(res, 200, result);
      } catch (err) {
        if (writerToHttp(res, err)) return;
        throw err;
      }
      return;
    }

    sendError(res, 404, 'not_found', `未知の API パスです: ${pathname}`);
  }

  function handleStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'method_not_allowed', 'Method Not Allowed');
      return;
    }
    if (!existsSync(publicDir) || !statSync(publicDir).isDirectory()) {
      sendError(res, 404, 'not_found', 'public/ がありません');
      return;
    }
    // WHATWG URL は %2e%2e を正規化して隠すため、生の req.url で検査する
    const rawPath = (req.url ?? '/').split('?')[0];
    const safe = safePublicPath(publicDir, rawPath || url.pathname);
    if (safe.error === 400) {
      sendError(res, 400, 'bad_request', 'URL エンコードが不正です');
      return;
    }
    if (safe.error === 403) {
      sendError(res, 403, 'forbidden_path', '静的ファイルのパストラバーサルは拒否されます');
      return;
    }
    if (safe.error === 404) {
      sendError(res, 404, 'not_found', `ファイルが見つかりません: ${url.pathname}`);
      return;
    }
    const filePath = safe.path;
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      sendError(res, 404, 'not_found', `ファイルが見つかりません: ${url.pathname}`);
      return;
    }
    // 配信直前にもう一度 realpath が public 配下であることを確認する
    let realFile;
    try {
      realFile = realpathSync(filePath);
    } catch {
      sendError(res, 404, 'not_found', `ファイルが見つかりません: ${url.pathname}`);
      return;
    }
    const publicReal = realpathSync(resolve(publicDir));
    const prefix = publicReal.endsWith(sep) ? publicReal : publicReal + sep;
    if (realFile !== publicReal && !realFile.startsWith(prefix)) {
      sendError(res, 403, 'forbidden_path', '静的ファイルのパストラバーサルは拒否されます');
      return;
    }
    const body = readFileSync(filePath);
    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': body.length,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
  }

  const server = createHttpServer(async (req, res) => {
    try {
      const url = parseUrl(req);
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
        return;
      }
      handleStatic(req, res, url);
    } catch (err) {
      if (writerToHttp(res, err)) return;
      console.error(err);
      sendError(res, 500, 'internal_error', '内部エラーが発生しました');
    }
  });

  return {
    server,
    getConfig: () => ({ ...config, repo_paths: [...config.repo_paths] }),
    setConfigForTest: (next) => {
      config = normalizeConfig(next, rootDir);
    },
    listen(port = DEFAULT_PORT, host = DEFAULT_HOST) {
      return new Promise((resolveListen, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolveListen(server.address());
        });
      });
    },
    close() {
      return new Promise((resolveClose, reject) => {
        server.close((err) => (err ? reject(err) : resolveClose()));
      });
    },
  };
}

function isMain() {
  const entry = process.argv[1] ? resolve(process.argv[1]) : '';
  return entry === fileURLToPath(import.meta.url);
}

if (isMain()) {
  const port = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : DEFAULT_PORT;
  const app = createServer();
  app.listen(port, DEFAULT_HOST).then((addr) => {
    const shown = typeof addr === 'object' && addr ? `${addr.address}:${addr.port}` : String(port);
    console.log(`self-improve-cockpit listening on http://${shown}`);
  });
}
