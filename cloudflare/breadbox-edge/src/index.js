const ACTIVE_KEY = 'active_origin';
const PRIMARY_HEALTH_KEY = 'primary_health';
const PENDING_KEY = 'pending_backup';
const PRIMARY_HEALTHY_SINCE_KEY = 'primary_healthy_since';
const PROBE_TIMEOUT_MS = 4_000;
const CONTROLLER_TIMEOUT_MS = 15_000;
const PENDING_MAX_AGE_MS = 15 * 60_000;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function maintenanceResponse(reason) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Breadbox is switching backends</title><style>body{font:16px system-ui;background:#f4f4f2;color:#1a1a1a;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;background:white;border:1px solid #ddd;border-radius:12px;padding:24px;box-shadow:0 8px 30px #0001}h1{font-size:20px;margin:0 0 10px}p{line-height:1.5;color:#555}</style></head><body><main><h1>Breadbox is switching backends</h1><p>${reason}</p><p>This page retries automatically in 15 seconds. Your projects and account data are stored in durable cloud storage (AWS S3).</p><script>setTimeout(()=>location.reload(),15000)</script></main></body></html>`, {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '15' },
  });
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cf: { cacheTtl: 0 } });
  } finally {
    clearTimeout(timer);
  }
}

async function probeOrigin(origin, env) {
  try {
    const response = await fetchWithTimeout(
      new URL('/health', origin),
      { headers: { 'x-api-key': env.ORIGIN_SHARED_SECRET, 'user-agent': 'breadbox-edge-monitor' } },
      PROBE_TIMEOUT_MS,
    );
    if (!response.ok) return false;
    const payload = await response.json();
    return payload?.ok === true && payload?.name === 'breadbox-api';
  } catch {
    return false;
  }
}

function primaryState(env) {
  return { name: 'account3', role: 'primary', origin: env.PRIMARY_ORIGIN, instanceId: null };
}

function parseControllers(env) {
  try {
    const parsed = JSON.parse(env.BACKUP_CONTROLLERS || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.name === 'string' && typeof item.url === 'string' && typeof item.token === 'string')
      .map((item) => ({ name: item.name, url: item.url.replace(/\/$/, ''), token: item.token }));
  } catch {
    return [];
  }
}

async function readJson(kv, key) {
  try {
    const raw = await kv.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function writeJson(kv, key, value) {
  try {
    await kv.put(key, JSON.stringify(value));
    return true;
  } catch (error) {
    // KV free-tier write quotas (HTTP 429) must never take the edge offline.
    // Routing still works from the last readable state or the primary default.
    console.warn(`KV write skipped for ${key}: ${String(error?.message || error)}`);
    return false;
  }
}

async function safePutString(kv, key, value) {
  try {
    await kv.put(key, value);
  } catch (error) {
    console.warn(`KV write skipped for ${key}: ${String(error?.message || error)}`);
  }
}

async function safeDelete(kv, key) {
  try {
    await kv.delete(key);
  } catch (error) {
    console.warn(`KV delete skipped for ${key}: ${String(error?.message || error)}`);
  }
}

async function recordPrimaryHealth(env, healthy) {
  const previous = await readJson(env.ROUTING, PRIMARY_HEALTH_KEY);
  if (previous && previous.healthy === healthy) return;
  await writeJson(env.ROUTING, PRIMARY_HEALTH_KEY, { healthy, checkedAt: Date.now() });
}

async function callController(controller, action, body = {}) {
  try {
    const response = await fetchWithTimeout(
      `${controller.url}/${action}`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${controller.token}`,
          'content-type': 'application/json',
          'user-agent': 'breadbox-edge-failover',
        },
        body: JSON.stringify(body),
      },
      CONTROLLER_TIMEOUT_MS,
    );
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    return await response.json();
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function activeOrigin(env) {
  return (await readJson(env.ROUTING, ACTIVE_KEY)) || primaryState(env);
}

async function setActiveOrigin(env, value) {
  const previous = await readJson(env.ROUTING, ACTIVE_KEY);
  if (previous && previous.name === value.name && previous.role === value.role && previous.origin === value.origin) return;
  await writeJson(env.ROUTING, ACTIVE_KEY, value);
}

async function pollPendingBackup(env) {
  const pending = await readJson(env.ROUTING, PENDING_KEY);
  if (!pending) return null;
  if (Date.now() - Number(pending.startedAt || 0) > PENDING_MAX_AGE_MS) {
    await safeDelete(env.ROUTING, PENDING_KEY);
    return null;
  }
  const controller = parseControllers(env).find((item) => item.name === pending.controllerName);
  if (!controller) {
    await safeDelete(env.ROUTING, PENDING_KEY);
    return null;
  }
  const status = await callController(controller, 'status', { instanceId: pending.instanceId });
  if (!status?.ok) return null;
  if (status.origin) {
    const candidate = {
      name: controller.name,
      role: 'backup',
      origin: status.origin,
      instanceId: status.instanceId || pending.instanceId,
      controllerName: controller.name,
    };
    if (await probeOrigin(candidate.origin, env)) {
      await setActiveOrigin(env, candidate);
      await safeDelete(env.ROUTING, PENDING_KEY);
      await safeDelete(env.ROUTING, PRIMARY_HEALTHY_SINCE_KEY);
      return candidate;
    }
  }
  if (['terminated', 'shutting-down', 'stopped', 'stopping'].includes(String(status.state || '').toLowerCase())) {
    await safeDelete(env.ROUTING, PENDING_KEY);
  }
  return null;
}

async function startNextBackup(env, skipNames = []) {
  const existingPending = await readJson(env.ROUTING, PENDING_KEY);
  if (existingPending && !skipNames.includes(existingPending.controllerName)) return null;
  for (const controller of parseControllers(env)) {
    if (skipNames.includes(controller.name)) continue;
    const started = await callController(controller, 'start', { reason: 'primary-health-check-failed' });
    if (!started?.ok) continue;
    if (started.origin && await probeOrigin(started.origin, env)) {
      const active = { name: controller.name, role: 'backup', origin: started.origin, instanceId: started.instanceId, controllerName: controller.name };
      await setActiveOrigin(env, active);
      await safeDelete(env.ROUTING, PENDING_KEY);
      return active;
    }
    if (started.instanceId) {
      await writeJson(env.ROUTING, PENDING_KEY, {
        controllerName: controller.name,
        instanceId: started.instanceId,
        startedAt: Date.now(),
      });
    }
    return null;
  }
  return null;
}

async function stopBackup(env, origin) {
  if (!origin || origin.role !== 'backup' || !origin.controllerName) return;
  const controller = parseControllers(env).find((item) => item.name === origin.controllerName);
  if (!controller) return;
  await callController(controller, 'stop', { instanceId: origin.instanceId || null });
}

async function triggerFailover(env, skipNames = []) {
  const pendingCandidate = await pollPendingBackup(env);
  if (pendingCandidate) return pendingCandidate;
  const pending = await readJson(env.ROUTING, PENDING_KEY);
  if (pending && !skipNames.includes(pending.controllerName)) return null;
  return startNextBackup(env, skipNames);
}

async function monitor(env) {
  const primaryHealthy = await probeOrigin(env.PRIMARY_ORIGIN, env);
  // Only write on health transitions: a per-minute health write exhausts the
  // Workers KV free tier (1,000 puts/day). Reads are cheap and routing state is
  // already persisted only when it actually changes.
  await recordPrimaryHealth(env, primaryHealthy);
  let active = await activeOrigin(env);

  if (active.role === 'primary') {
    if (primaryHealthy) return; // already primary; no KV write needed
    await triggerFailover(env);
    return;
  }

  const backupHealthy = await probeOrigin(active.origin, env);
  if (backupHealthy) {
    if (!primaryHealthy) {
      const sinceRaw = await env.ROUTING.get(PRIMARY_HEALTHY_SINCE_KEY);
      if (sinceRaw) await safeDelete(env.ROUTING, PRIMARY_HEALTHY_SINCE_KEY);
      return;
    }
    const sinceRaw = await env.ROUTING.get(PRIMARY_HEALTHY_SINCE_KEY);
    const since = Number(sinceRaw || 0);
    const failbackAfterMs = Number(env.FAILBACK_AFTER_MS || 300000);
    if (!since) {
      await safePutString(env.ROUTING, PRIMARY_HEALTHY_SINCE_KEY, String(Date.now()));
      return;
    }
    if (Date.now() - since >= failbackAfterMs) {
      await setActiveOrigin(env, primaryState(env));
      await safeDelete(env.ROUTING, PRIMARY_HEALTHY_SINCE_KEY);
      await stopBackup(env, active);
    }
    return;
  }

  await safeDelete(env.ROUTING, PRIMARY_HEALTHY_SINCE_KEY);
  if (primaryHealthy) {
    await setActiveOrigin(env, primaryState(env));
    await stopBackup(env, active);
    return;
  }
  await triggerFailover(env, [active.controllerName].filter(Boolean));
}

async function proxyTo(origin, request, env) {
  const target = new URL(request.url);
  const upstreamOrigin = new URL(origin);
  target.protocol = upstreamOrigin.protocol;
  target.host = upstreamOrigin.host;
  const upstream = new Request(target.toString(), request);
  upstream.headers.set('x-api-key', env.ORIGIN_SHARED_SECRET);
  upstream.headers.set('x-forwarded-host', new URL(request.url).host);
  upstream.headers.set('x-forwarded-proto', 'https');
  return fetch(upstream);
}

async function routeRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/__breadbox/status' && request.method === 'GET') {
    const active = await activeOrigin(env);
    const primary = await readJson(env.ROUTING, PRIMARY_HEALTH_KEY);
    const pending = await readJson(env.ROUTING, PENDING_KEY);
    return jsonResponse({
      ok: true,
      active: { name: active.name, role: active.role },
      primary,
      pending: pending ? { controller: pending.controllerName, startedAt: new Date(pending.startedAt).toISOString() } : null,
      failbackAfterMs: Number(env.FAILBACK_AFTER_MS || 300000),
    });
  }

  let active = await activeOrigin(env);
  const retryableBody = !['GET', 'HEAD'].includes(request.method) ? request.clone() : null;
  try {
    const response = await proxyTo(active.origin, retryableBody || request, env);
    if (response.status !== 502 && response.status !== 504) return response;
    throw new Error(`Upstream returned ${response.status}`);
  } catch {
    if (active.role === 'primary') {
      await recordPrimaryHealth(env, false);
      const candidate = await triggerFailover(env);
      if (candidate) {
        try {
          return await proxyTo(candidate.origin, retryableBody || request, env);
        } catch {
          /* maintenance response below */
        }
      }
      return maintenanceResponse('The primary backend is unavailable and a Cloudflare failover clone is starting.');
    }

    if (await probeOrigin(env.PRIMARY_ORIGIN, env)) {
      active = primaryState(env);
      await setActiveOrigin(env, active);
      try {
        return await proxyTo(active.origin, retryableBody || request, env);
      } catch {
        /* maintenance response below */
      }
    } else {
      const candidate = await triggerFailover(env, [active.controllerName].filter(Boolean));
      if (candidate) {
        try {
          return await proxyTo(candidate.origin, retryableBody || request, env);
        } catch {
          /* maintenance response below */
        }
      }
    }
    return maintenanceResponse('The active backend is unavailable and Cloudflare is selecting another failover backend.');
  }
}

export default {
  async fetch(request, env) {
    return routeRequest(request, env);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(monitor(env));
  },
};
