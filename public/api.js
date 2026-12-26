import { errorMessageFromBody } from './view-helpers.js';

/**
 * @typedef {{ ok: true, data: any } | { ok: false, status: number, error: { code?: string, message: string }, body: any }} ApiResult
 */

/**
 * @param {string} path
 * @param {RequestInit} [init]
 * @returns {Promise<ApiResult>}
 */
export async function apiRequest(path, init = {}) {
  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: { code: 'network_error', message: err?.message || 'ネットワークエラー' },
      body: null,
    };
  }

  let body = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: {
        code: body?.error?.code,
        message: errorMessageFromBody(body, `HTTP ${res.status}`),
      },
      body,
    };
  }

  return { ok: true, data: body };
}

/**
 * @param {{
 *   mode?: string,
 *   scope?: string,
 *   project?: string | null,
 *   report_rubric?: string | null,
 * }} params
 */
export function fetchDashboard(params = {}) {
  const q = new URLSearchParams();
  q.set('mode', params.mode ?? 'demo');
  q.set('scope', params.scope ?? 'all');
  if (params.project) q.set('project', params.project);
  if (typeof params.report_rubric === 'string' && params.report_rubric.trim()) {
    q.set('report_rubric', params.report_rubric.trim());
  }
  return apiRequest(`/api/dashboard?${q.toString()}`);
}

export function fetchConfig() {
  return apiRequest('/api/config');
}

/**
 * @param {{ global_rules_path: string, repo_paths: string[], char_limit: number }} body
 */
export function putConfig(body) {
  return apiRequest('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * @param {string} id
 * @param {{ mode?: string }} [body]
 */
export function previewProposal(id, body = {}) {
  return apiRequest(`/api/proposals/${encodeURIComponent(id)}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * @param {string} id
 * @param {{ mode?: string, one_in_one_out?: object | null, note?: string | null }} [body]
 */
export function applyProposal(id, body = {}) {
  return apiRequest(`/api/proposals/${encodeURIComponent(id)}/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
