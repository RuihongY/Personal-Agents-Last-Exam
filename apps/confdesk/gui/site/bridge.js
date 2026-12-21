// Connection to the PALE Web Host. The Host signs the page in with the access link and forwards
// only the Agent's permitted MCP tools; every read and write below is one of those tools.
let csrf = '', version = null, tools = [];

async function request(url, method = 'GET', value) {
  const response = await fetch(url, {method, headers:method === 'POST' ? {'Content-Type':'application/json', 'X-Pale-CSRF':csrf} : {},
    ...(value ? {body:JSON.stringify(value)} : {})});
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error || 'The registration desk could not be reached.'), {code:response.status === 401 ? 'no_session' : 'request_failed'});
  return result;
}

export async function connect() {
  const token = new URLSearchParams(location.hash.slice(1)).get('access');
  if (token) {
    history.replaceState(history.state, '', location.pathname + location.search);
    csrf = (await request('/session', 'POST', {token})).csrf;
  } else csrf = (await request('/session')).csrf;
  tools = (await request('/api/tools')).tools.map(t => t.name);
}

export const can = name => tools.includes(name);

export async function call(name, args = {}) {
  const r = await request('/api/call', 'POST', {name, arguments:args});
  if (!['ok', 'committed', 'ready'].includes(r.status)) throw Object.assign(Error(r.message || r.status), {code:r.status});
  if (r.version) {
    // A reset starts a new epoch and may change the run's profile, and with it the tools this page may use.
    const reset = version && r.version.epoch !== version.epoch; version = r.version;
    if (reset) tools = (await request('/api/tools')).tools.map(t => t.name);
  }
  return r;
}

export const currentVersion = () => version;

// A write carries the version the page last read and a request ID, so a retry cannot apply twice.
// When something else changed the desk first (the window opened, a letter was issued), the page reads
// the new version and sends the same request once more, so the answer shown is the business one.
export async function write(name, args, reread) {
  const request_id = 'confdesk-web-' + crypto.randomUUID();
  try { return await call(name, {...args, expected_version:version, request_id}); }
  catch (e) {
    if (e.code !== 'stale_version') throw e;
    await reread();
    return call(name, {...args, expected_version:version, request_id});
  }
}
