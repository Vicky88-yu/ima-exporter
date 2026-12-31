// These functions run only in the top frame selected via the toolbar.
export function choices() {
  if (location.origin !== 'https://ima.qq.com' || !/^\/wikis(?:\/|$)/.test(location.pathname)) return null;
  const current = document.title.match(/^腾讯ima\s*-\s*(.+)$/)?.[1]?.trim() || (document.querySelector('.ant-breadcrumb-link')?.innerText || '').replace(/内容\(\d+\)/, '').trim();
  const names = [...document.querySelectorAll('[class*="_knowledgeListItem_"]')]
    .filter(el => el.getBoundingClientRect().width > 0).map(el => el.innerText.trim());
  return {current, names};
}

export async function collect(name, from, to, limit, reload = false) {
  const origin = 'https://ima.qq.com';
  if (location.origin !== origin || !/^\/wikis(?:\/|$)/.test(location.pathname)) return {error:'site'};
  const pageId = () => new URL(location.href).searchParams.get('knowledgeBaseId');
  const current = () => document.title.match(/^腾讯ima\s*-\s*(.+)$/)?.[1]?.trim() || (document.querySelector('.ant-breadcrumb-link')?.innerText || '').replace(/内容\(\d+\)/, '').trim();
  const hits = () => [...document.querySelectorAll('[class*="_knowledgeListItem_"]')]
    .filter(el => el.getBoundingClientRect().width > 0 && el.innerText.trim() === name);
  if (!name || (!reload && hits().length !== 1)) return {error:'target'};
  const historyPath = '/cgi-bin/history/get_history_list';
  const messagePath = '/cgi-bin/session_logic/get_message';
  const original = window.fetch;
  const fail = reason => {throw reason;};
  let scope, headers, messageSession, ambiguous = false;
  // Observe only the fresh knowledge-base selection. Never expose headers to the extension.
  const observe = function(input, init) {
    try {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.origin === origin && url.pathname === messagePath && current() === name && pageId() && typeof init?.body === 'string') {
        const sid = JSON.parse(init.body).session_id;
        if (sid) {
          if ((messageSession && sid !== messageSession) || (scope && scope !== pageId())) ambiguous = true;
          messageSession = sid;
          scope = pageId();
          headers = new Headers(init.headers);
        }
      }
      if (url.origin === origin && url.pathname === historyPath && typeof init?.body === 'string') {
        const b = JSON.parse(init.body);
        const id = b.by_knowledge_base_id;
        if (Number(b.filter) === 3 && typeof id === 'string' && id && !b.cursor && !b.session_id) {
          if (scope && scope !== id) ambiguous = true;
          scope = id;
          headers = new Headers(init.headers);
        }
      }
    } catch {}
    return original.apply(this, arguments);
  };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const restore = () => { if (window.fetch === observe) window.fetch = original; };
  let guard;
  try {
    window.fetch = observe;
    guard = setTimeout(restore, 18000);
    if (!reload) {
      if (current() === name && pageId()) return {error:'fresh'};
      hits()[0].click();
    }
    const until = Date.now()+15000;
    while (Date.now()<until && (!scope || current()!==name || !hits().length)) await pause(180);
    if (!scope) return {error:'fresh'};
    if (ambiguous || current() !== name || hits().length !== 1 || (pageId() && pageId() !== scope)) return {error:'target'};
  } catch {return {error:'target'};}
  finally {clearTimeout(guard);restore();}

  const check = () => {
    if ((pageId() && pageId() !== scope) || current() !== name || location.origin !== origin || !/^\/wikis(?:\/|$)/.test(location.pathname)) fail('target');
  };
  async function post(path, body) {
    check();
    const res = await original.call(window, origin+path, {
      method:'POST', mode:'same-origin', redirect:'error', credentials:'same-origin',
      headers, body:JSON.stringify(body), cache:'no-store', signal:AbortSignal.timeout(30000)
    });
    if (!res.ok) fail(res.status===429?'busy':res.status===401||res.status===403?'denied':'network');
    const d = await res.json().catch(()=>fail('format'));
    check();
    if (d?.code !== 0) fail(path===historyPath?'history':'api');
    return d;
  }
  const history = async () => {
    const h = await post(historyPath, {by_knowledge_base_id:scope,folder_id:'',session_id:'',limit:20,cursor:'',filter:3});
    const s = h.last_session?.session;
    if (messageSession && s?.id !== messageSession) fail('scope');
    if (h.is_end !== true || !s?.id || !Array.isArray(s.msgs)) fail('scope');
    if (h.histories != null && (!Array.isArray(h.histories) ||
        h.histories.some(x => x.ai_session?.id !== s.id))) fail('scope');
    return s;
  };
  const since = from ? Date.parse(from+'T00:00:00+08:00') : 0;
  const until = to ? Date.parse(to+'T00:00:00+08:00')+86400000 : Infinity;
  const all = new Map();
  function add(batch) {
    let oldest = Infinity;
    for (const m of batch) {
      const q = m.qa_msg, ts = Number(q?.create_ts);
      if (!Number.isSafeInteger(ts) || ts < 1e12 || ts >= 1e13) fail('date');
      oldest = Math.min(ts,oldest);
      if (ts<since || ts>=until) continue;
      const libraries = q.question?.knowledge_base_info_list;
      if (Array.isArray(libraries) && libraries.length && libraries.every(x=>x.knowledge_base_id) &&
          !libraries.some(x=>x.knowledge_base_id === scope)) fail('target');
      const prompt = q.question?.text ?? '';
      let answer = q.format_answer?.answer ?? '';
      if (typeof prompt !== 'string' || typeof answer !== 'string') fail('api');
      try {
        const obj = JSON.parse(answer);
        if (typeof obj?.Text === 'string') answer = obj.Text;
      } catch {}
      const key = q.id || m.msg_id || q.msg_id;
      const identity = key ? 'id:'+key : JSON.stringify([ts,prompt,answer]);
      const old = all.get(identity);
      if (old && (ts !== old.ts || old.q !== prompt || old.a !== answer)) fail('changed');
      all.set(identity,{ts,q:prompt,a:answer});
    }
    return oldest;
  }
  try {
    const first = await history();
    let cursor = add(first.msgs);
    if (!Number.isFinite(cursor)) fail('empty');
    const finish = async () => {
      const final = await history();
      if (final.id !== first.id || first.msgs[0]?.qa_msg?.create_ts !== final.msgs[0]?.qa_msg?.create_ts) fail('changed');
      const rows=[...all.values()];
      return {rows:limit ? rows.sort((a,b)=>b.ts-a.ts).slice(0,limit) : rows};
    };
    for (let page=0; page<2000; page++) {
      if (cursor < since || (limit>0 && all.size>=limit)) return await finish();
      const d = await post(messagePath,{session_id:first.id,limit:10,last_ts:cursor});
      if (!Array.isArray(d.msgs) || (d.session_id && d.session_id !== first.id)) fail('scope');
      const next = add(d.msgs);
      if (d.is_end === true) return await finish();
      if (!(next < cursor)) fail('incomplete');
      cursor = next;
    }
    fail('incomplete');
  } catch (e) {
    return {error:typeof e === 'string' ? e : e?.name==='TimeoutError'?'timeout':'network'};
  } finally {headers = null;}
}
