// Connection to the PALE Web Host. The Host signs the page in with the access link and forwards
// only the Agent's permitted MCP tools; every read and write below is one of those tools.
let csrf = '', version = null, tools = [];

async function request(url, method = 'GET', value) {
  const response = await fetch(url, {method, headers:method === 'POST' ? {'Content-Type':'application/json', 'X-Pale-CSRF':csrf} : {},
    ...(value ? {body:JSON.stringify(value)} : {})});
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error || 'The appointment system could not be reached.'), {code:response.status === 401 ? 'no_session' : 'request_failed'});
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

// Refusals by the platform's own checks speak of bundles and schemas, which mean nothing to an applicant.
const INTERNAL = ['invalid_bundle', 'invalid_seed', 'invalid_plugin_result'];

export async function call(name, args = {}) {
  const r = await request('/api/call', 'POST', {name, arguments:args});
  if (!['ok', 'committed', 'ready'].includes(r.status)) throw Object.assign(Error(INTERNAL.includes(r.status) ? 'This could not be saved. Nothing was changed.' : r.message || r.status), {code:r.status});
  if (r.version) {
    // A reset starts a new epoch and may change the run's profile, and with it the tools this page may use.
    const reset = version && r.version.epoch !== version.epoch; version = r.version;
    if (reset) tools = (await request('/api/tools')).tools.map(t => t.name);
  }
  return r;
}

export const currentVersion = () => version;

// A write carries the version the page last read and a request ID, so a retry cannot apply twice.
// When something else changed the appointment system first (another applicant took a slot), the page reads
// the new version and sends the same request once more, so the answer shown is the business one.
// `epoch` is the epoch of the reading the page was drawn from. A reset starts a new epoch and replaces every record,
// and an ID or a record version can repeat in the new records. What the applicant confirmed is then no longer
// there, so nothing is sent, neither at first nor after the new version is read.
export async function write(name, args, reread, epoch) {
  const request_id = 'visaslot-web-' + crypto.randomUUID();
  const replaced = () => {
    if (version && version.epoch !== epoch) throw Object.assign(Error('Your appointments have changed since this page was opened. The page now shows them as they are.'), {code:'replaced'});
  };
  replaced();
  try { return await call(name, {...args, expected_version:version, request_id}); }
  catch (e) {
    if (e.code !== 'stale_version') throw e;
    await reread(); replaced();
    return call(name, {...args, expected_version:version, request_id});
  }
}
