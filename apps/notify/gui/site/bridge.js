// Connection to the PALE Web Host. The Host signs the page in with the access link and forwards
// only the Agent's permitted MCP tools; every read and write below is one of those tools.
let csrf = '', version = null, tools = [];

// A request that gets no answer, or an answer the Host could not have written itself, leaves its outcome unknown:
// the code is "unreachable". Any other failure is the Host's own answer, so the request was not carried out.
//
// The Host also answers 400 for a tool call it did pass on and then lost: no reply from the phone in time, or the
// connection to it gone. The call may have been carried out, so that is "unreachable" too. A 400 on a tool call is a
// refusal only when it is one the Host makes before passing the call on, or the phone's own error reply to it.
const BEFORE_THE_CALL = ['Invalid business request', 'Request too large'];
function refusedCall(error) {
  if (BEFORE_THE_CALL.includes(error)) return true;
  try { const reply = JSON.parse(error); return reply !== null && typeof reply === 'object' && typeof reply.code === 'number'; } catch { return false; }
}
async function request(url, method = 'GET', value) {
  let response, result;
  try {
    response = await fetch(url, {method, headers:method === 'POST' ? {'Content-Type':'application/json', 'X-Pale-CSRF':csrf} : {},
      ...(value ? {body:JSON.stringify(value)} : {})});
    result = await response.json();
  } catch { throw Object.assign(Error('The phone could not be reached.'), {code:'unreachable'}); }
  if (!response.ok) throw Object.assign(Error((result && result.error) || 'The phone could not be reached.'),
    {code:response.status === 401 ? 'no_session' : response.status >= 500 ? 'unreachable' :
      url === '/api/call' && response.status === 400 && !refusedCall(result.error) ? 'unreachable' : 'request_failed'});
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
  if (r.version) version = r.version;
  return r;
}

export const currentVersion = () => version;

// A write carries the version the page last read and a request ID. Core keeps the answer to each request ID,
// so the same request sent again is answered from that record and is never carried out twice.
//
// - When something else changed the phone first (a reminder fired, a push arrived), the page reads the new version
//   and sends the request once more, so the answer shown is the business one.
// - When no answer arrives, the request may or may not have been carried out. It is sent again exactly as it was,
//   after a moment and then after a longer one. If there is still no answer the caller gets "unreachable", and
//   `slot` keeps the request: the next write of the same change through the same slot is the same request again,
//   which is how a form's Try Again learns what became of the first attempt without making a second one.
const pause = ms => new Promise(done => setTimeout(done, ms));
export async function write(name, args, reread, slot = {}) {
  const body = JSON.stringify([name, args]);
  if (!slot.request || slot.request.body !== body) slot.request = {body, request_id:'notify-web-' + crypto.randomUUID(), expected_version:version};
  const req = slot.request;
  const once = async () => {
    try { return await call(name, {...args, expected_version:req.expected_version, request_id:req.request_id}); }
    catch (e) {
      if (e.code !== 'stale_version') throw e;
      await reread();
      req.expected_version = version;
      return call(name, {...args, expected_version:req.expected_version, request_id:req.request_id});
    }
  };
  for (const wait of [400, 1200, null]) {
    try { const result = await once(); slot.request = null; return result; }
    catch (e) {
      if (e.code !== 'unreachable') { slot.request = null; throw e; }
      if (wait === null) throw e;
      await pause(wait);
    }
  }
}
