/* =====================================================================
   NUBE DEL TALLER EN FIREBASE
   Se entra desde cualquier equipo con el usuario y la contraseña de siempre.
   - La contraseña nunca sale del equipo: se envía una clave derivada (PBKDF2)
     con una sal propia de la nube, distinta de la guardada en los datos.
   - Cada usuario tiene una cuenta interna; quien no figura en «miembros» no ve nada.
   - Si Firebase no está configurado (window.POHL_FB sin apiKey) nada de esto se activa.
   ===================================================================== */
window.POHL_FB = window.POHL_FB || {apiKey: 'AIzaSyCTeeRm0CAlJyr-BkK6Xh3wBlx4ax5N6Sc', project: 'pohl-taller'};
const FB = window.POHL_FB, FB_ON = !!(FB.apiKey && FB.project);
const FB_SES = 'pohl_fb', FB_ATT = 'pohl_fb_unir', FB_PEND = 'pohl_sin_subir', FB_COPIA = 'pohl_fb_copia';
const FB_ROOT = 'projects/' + FB.project + '/databases/(default)/documents', FB_URL = 'https://firestore.googleapis.com/v1/' + FB_ROOT;
const FB_PARTE = 900000;
let FB_TOK = null;
const fbErr = (msg, status) => Object.assign(new Error(msg), {status});
const fbSes = () => { try { return JSON.parse(localStorage.getItem(FB_SES)); } catch (e) { return null; } };
const fbActive = () => FB_ON && !!fbSes();
const fbHex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
const fbName = async u => (await sha('pohl-usuario|' + u.trim()));

/* ---------- cuentas ---------- */
async function fbAuth(ep, body) {
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:' + ep + '?key=' + FB.apiKey, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw fbErr(String((j.error || {}).message || 'error').split(' ')[0], r.status);
  return j;
}
function fbSetSession(a, id, rol) { FB_TOK = {t: a.idToken, exp: Date.now() + 50 * 60e3, uid: a.localId}; localStorage.setItem(FB_SES, JSON.stringify({uid: a.localId, rt: a.refreshToken, id, rol})); }
async function fbToken() {
  const s = fbSes(); if (!s) throw fbErr('sin sesión', 401);
  if (FB_TOK && FB_TOK.uid === s.uid && FB_TOK.exp > Date.now()) return FB_TOK.t;
  const r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + FB.apiKey, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(s.rt)});
  if (!r.ok) throw fbErr('sesión vencida', r.status === 400 ? 401 : r.status);
  const j = await r.json(); FB_TOK = {t: j.id_token, exp: Date.now() + 50 * 60e3, uid: s.uid};
  const now = fbSes(); if (now && now.uid === s.uid && j.refresh_token) localStorage.setItem(FB_SES, JSON.stringify({...now, rt: j.refresh_token}));
  return FB_TOK.t;
}

/* ---------- base de datos (REST) ---------- */
const fbEnc = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? {integerValue: String(v)} : typeof v === 'boolean' ? {booleanValue: v} : {stringValue: String(v)}]));
const fbDec = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, 'integerValue' in v ? Number(v.integerValue) : 'booleanValue' in v ? v.booleanValue : v.stringValue]));
async function fbGet(path, token) {   // token null = lectura pública
  const r = await fetch(FB_URL + '/' + path, {cache: 'no-store', headers: token ? {Authorization: 'Bearer ' + token} : {}});
  if (r.status === 404) return null;
  if (!r.ok) throw fbErr('nube ' + r.status, r.status);
  const j = await r.json(); return {d: fbDec(j.fields), ut: j.updateTime};
}
async function fbCommit(writes, token) {
  const r = await fetch(FB_URL + ':commit', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify({writes})});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const st = (j.error || {}).status; throw fbErr('nube ' + r.status, ['FAILED_PRECONDITION', 'ABORTED', 'ALREADY_EXISTS'].includes(st) ? 409 : r.status); }
  return j;
}
const fbSet = (path, o, cond) => ({update: {name: FB_ROOT + '/' + path, fields: fbEnc(o)}, ...(cond ? {currentDocument: cond} : {})});
const fbDel = path => ({delete: FB_ROOT + '/' + path});

/* ---------- datos: un encabezado y partes comprimidas ---------- */
async function fbPack(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === 'undefined') return {z: false, s: toB64(raw)};
  return {z: true, s: toB64(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())};
}
async function fbUnpack(z, s) {
  const b = fromB64(s);
  if (!z) return JSON.parse(new TextDecoder().decode(b));
  if (typeof DecompressionStream === 'undefined') throw fbErr('Actualizá el navegador para leer la nube', 0);
  return JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
async function fbReadSet(name, onlyIfChanged) {
  for (let i = 0; i < 3; i++) {
    const t = await fbToken(), h = await fbGet('taller/' + name, t);
    if (!h) return null;
    if (onlyIfChanged && SYNC.etag === h.ut) return 'igual';
    const p = await Promise.all(Array.from({length: h.d.n}, (_, k) => fbGet('taller/' + name + '_' + k, t)));
    if (p.every(x => x && x.d.v === h.d.v)) { const data = await fbUnpack(h.d.z, p.map(x => x.d.d).join('')); if (name === 'datos') SYNC.etag = h.ut; return {sha: h.ut, data, ts: h.d.ts}; }
  }
  throw fbErr('lectura incompleta', 0);   // otro equipo está escribiendo: se reintenta después
}
async function fbWriteSet(name, obj, prev) {   // todo o nada, y solo si nadie escribió antes
  const {z, s} = await fbPack(obj), v = fbHex(8), n = Math.ceil(s.length / FB_PARTE) || 1, w = [];
  w.push(fbSet('taller/' + name, {n, v, z, ts: Date.now()}, prev === undefined ? null : prev ? {updateTime: prev} : {exists: false}));
  for (let i = 0; i < n; i++) w.push(fbSet('taller/' + name + '_' + i, {v, d: s.slice(i * FB_PARTE, (i + 1) * FB_PARTE)}));
  const r = await fbCommit(w, await fbToken());
  return r.writeResults && r.writeResults[0].updateTime;
}
async function fbDailyCopy(R) {   // una copia por día de la semana: quedan los últimos 7 días con uso
  if (!R || isEmptyDB(R) || localStorage.getItem(FB_COPIA) === today()) return;
  try {
    const name = 'copia_' + new Date().getDay(), h = await fbGet('taller/' + name, await fbToken());
    if (!h || dayKey(h.d.ts) !== today()) await fbWriteSet(name, R);
    localStorage.setItem(FB_COPIA, today());
  } catch (e) {}
}

/* Interfaz común con la nube anterior (GitHub) */
const cloudRead = async only => { if (SYNC.cfg.fb) return fbReadSet('datos', only); const f = await ghGet(DATA_FILE, only); return f && f !== 'igual' ? {sha: f.sha, data: await dec(f.text)} : f; };
async function cloudWrite(M, f) {
  if (SYNC.cfg.fb) { if (f) await fbDailyCopy(f.data); SYNC.etag = await fbWriteSet('datos', M, f ? f.sha : ''); return; }
  await ghPut(DATA_FILE, await enc(M), 'Datos del taller · ' + new Date().toLocaleString('es-AR'), f && f.sha); SYNC.etag = null;
}
async function cloudPutPhoto(pid, d) {
  if (!SYNC.cfg.fb) return ghPut('fotos/' + pid + '.enc', await enc(d), 'Foto', null);
  if (d.length > 1000000) d = await fbShrink(d);
  await fbCommit([fbSet('fotos/' + pid, {d})], await fbToken());
}
async function cloudGetPhoto(pid) {
  if (!SYNC.cfg.fb) { const f = await ghGet('fotos/' + pid + '.enc'); return f ? dec(f.text) : null; }
  const f = await fbGet('fotos/' + pid, await fbToken()); return f && f.d.d;
}
function fbShrink(d) { return new Promise((res, rej) => { const img = new Image(); img.onload = () => { const sc = 900 / Math.max(img.width, img.height), c = document.createElement('canvas'); c.width = img.width * Math.min(1, sc); c.height = img.height * Math.min(1, sc); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', .6)); }; img.onerror = rej; img.src = d; }); }

/* Un equipo que ya tenía datos se une: manda la nube en lo que ya existe y se agrega lo que solo estaba acá. */
function fbJoinBase(L, R) {
  const B = JSON.parse(JSON.stringify(L));
  for (const c of COLS) if (c !== 'users') { const ids = new Set((R[c] || []).map(x => x.id)); B[c] = (B[c] || []).filter(x => ids.has(x.id)); }
  B.users = L.users.filter(u => R.users.some(x => x.id === u.id || x.user === u.user));   // los empleados que solo estaban acá se agregan
  if (isEmptyDB(R)) B.config = null;   // la nube recién empieza: vale la configuración de este taller
  return B;
}

/* ---------- usuarios ---------- */
/* 'ok' entró · 'mal' datos incorrectos · 'sin' el usuario no está en la nube · 'red' no se pudo consultar */
async function fbLogin(u, p) {
  try {
    const a = await fbGet('alias/' + await fbName(u), null); if (!a) return 'sin';
    let s; try { s = await fbAuth('signInWithPassword', {email: a.d.e, password: await pbkdf(p, a.d.s, a.d.it), returnSecureToken: true}); }
    catch (e) { return ['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED'].includes(e.message) ? 'mal' : 'red'; }
    const m = await fbGet('miembros/' + s.localId, s.idToken).catch(e => { if (e.status === 403) return null; throw e; }); if (!m) return 'mal';
    if (!fbSes()) localStorage.setItem(FB_ATT, '1');
    fbSetSession(s, m.d.id, m.d.rol); return 'ok';
  } catch (e) { return 'red'; }
}
const fbIsDefault = async p => sameStr(await pbkdf(p, DEFAULT_PWD.salt, DEFAULT_PWD.it), DEFAULT_PWD.hash);
const FB_MSG_DEF = 'La contraseña inicial del sistema es conocida: para entrar desde otros equipos elegí una propia (puede ser la que quieras)';
/* Crea (o renueva) el acceso de un usuario. Al renovar, los equipos con la contraseña vieja quedan afuera. */
async function fbEnable(user, p, code) {
  if (await fbIsDefault(p)) throw fbErr(FB_MSG_DEF, 0);
  const s = toB64(crypto.getRandomValues(new Uint8Array(16))), e = 'u' + fbHex(12) + '@' + FB.project + '.firebaseapp.com', h = await fbName(user.user);
  const old = await fbGet('alias/' + h, null);
  const acc = await fbAuth('signUp', {email: e, password: await pbkdf(p, s, PBKDF_IT), returnSecureToken: true});
  try {
    const w = [fbSet('miembros/' + acc.localId, {id: user.id, rol: user.role, ...(code ? {codigo: code.auto || code} : {})}, {exists: false}), fbSet('alias/' + h, {e, s, it: PBKDF_IT, uid: acc.localId})];
    if (old) w.push(fbDel('miembros/' + old.d.uid));
    if (code) w.push(code.auto ? fbSet('config/activado', {ts: Date.now()}, {exists: false}) : fbDel('config/alta'));
    await fbCommit(w, code ? acc.idToken : await fbToken());
  } catch (x) { await fbAuth('delete', {idToken: acc.idToken}).catch(() => {}); throw x; }
  const ses = fbSes(); if (code || (ses && ses.id === user.id)) fbSetSession(acc, user.id, user.role);
}
/* Se llama antes de guardar cambios de un usuario: si la nube no los acepta, no se guarda nada. */
async function fbUserSaved(old, d, p) {
  if (!fbActive()) return;
  if (fbSes().rol !== 'admin') throw fbErr('Para cambiar usuarios, entrá como administrador', 0);
  if (old) {
    const a = await fbGet('alias/' + await fbName(old.user), null);
    if (a && !p && (old.user !== d.user || old.role !== d.role)) {
      const w = [fbSet('miembros/' + a.d.uid, {id: old.id, rol: d.role})];
      if (old.user !== d.user) w.push(fbSet('alias/' + await fbName(d.user), a.d), fbDel('alias/' + await fbName(old.user)));
      await fbCommit(w, await fbToken());
    }
    if (p) {
      if (a && old.user !== d.user) await fbCommit([fbSet('alias/' + await fbName(d.user), a.d), fbDel('alias/' + await fbName(old.user))], await fbToken());
      await fbEnable({...old, ...d}, p);
    }
  } else await fbEnable(d, p);
}
async function fbUserDeleted(u) {
  if (!fbActive()) return; const h = await fbName(u.user), a = await fbGet('alias/' + h, null);
  if (a) await fbCommit([fbDel('miembros/' + a.d.uid), fbDel('alias/' + h)], await fbToken());
}
const fbWhy = e => e.status === 0 ? e.message : e.status === 403 ? 'La nube no lo permitió: revisá los permisos o el código' : 'No se pudo guardar en la nube. Revisá la conexión y probá de nuevo';

/* Trae la nube y suma lo que haya en este equipo */
async function fbJoin() {
  if (SYNC.cfg && SYNC.cfg.fb && !localStorage.getItem(FB_ATT) && DB.users.some(x => x.id === fbSes().id)) return;
  SYNC.cfg = {fb: true}; SYNC.etag = null; queueAllPhotos();
  if (!ME) modal('<div class="p-8 text-center"><i class="fas fa-cloud-arrow-down fa-2x text-brand-600"></i><p class="font-extrabold text-lg mt-3">Trayendo los datos del taller…</p></div>', {locked: true});
  for (let i = 0; i < 40 && SYNC.busy; i++) await new Promise(z => setTimeout(z, 500));
  await syncNow(true); if (!ME) closeModal(); else render();
}
/* Sincronización sola: al entrar, este equipo se conecta con la misma contraseña, sin links ni códigos.
   La primera vez de todas la nube se activa desde un equipo que ya estaba vinculado (tiene la clave del taller). */
const fbHayClave = () => { try { return JSON.parse(localStorage.getItem('pohl_nube')).k || ''; } catch (e) { return ''; } };
async function fbAuto(p, modo) {
  if (!FB_ON || fbActive() || !ME || !navigator.onLine) return;
  try {
    const hay = await fbGet('alias/' + await fbName(ME.user), null);
    if (!hay && !(isAdmin() && fbHayClave())) return;
    if (!p) return sessionStorage.getItem('pohl_nube_despues') ? null : fbBar('pass');
    if (hay) {
      const r = await fbLogin(ME.user, p);
      if (r === 'mal') return fbBar(modo ? 'mal' : 'otra'); if (r !== 'ok') return modo && toast('Sin conexión con la nube. Probá de nuevo.');
    } else {
      if (modo !== 'nueva' && !await checkPwd(ME, p)) return fbBar('mal');
      if (await fbIsDefault(p)) return fbBar('nueva');
      const auto = await sha('pohl-alta|' + fbHayClave());
      localStorage.setItem(FB_ATT, '1'); await fbEnable(ME, p, {auto});
      if (modo === 'nueva') { ME.pwd = await makePwd(p); delete ME.pass; save(); }
    }
    fbBar(); const id = ME.id; await fbJoin(); ME = DB.users.find(u => u.id === (fbSes() || {}).id) || DB.users.find(u => u.id === id); touchSession(); render();
    toast(SYNC.err ? '⚠️ ' + SYNC.err : '☁️ Este equipo ya se sincroniza solo', 5000);
  } catch (e) { if (!fbSes()) localStorage.removeItem(FB_ATT); if (modo) toast(fbWhy(e), 7000); }
}
function fbBar(m) {
  const v = $('#fb-bar'); if (v) v.remove(); if (!m) return;
  const t = {pass: 'Escribí tu contraseña una vez para que este equipo se sincronice solo con los demás.', otra: 'En la nube tu usuario tiene otra contraseña. Escribila una vez para sincronizar este equipo.', mal: 'Esa contraseña no es. Probá de nuevo.', nueva: 'Para sincronizar entre equipos elegí una contraseña propia: la inicial del sistema es conocida. Va a ser la nueva para entrar.'}[m];
  const d = document.createElement('div'); d.id = 'fb-bar'; d.className = 'card p-4 shadow-xl'; d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:84px;max-width:28rem;margin:0 auto;z-index:40';
  d.innerHTML = `<p class="text-sm font-bold"><i class="fas fa-cloud text-brand-600 mr-1"></i>${t}</p><form class="flex gap-2 mt-3"><input class="inp" type="password" autocomplete="${m === 'nueva' ? 'new-password' : 'current-password'}" placeholder="${m === 'nueva' ? 'Contraseña nueva' : 'Contraseña'}"><button class="btn btn-p">${m === 'nueva' ? 'Guardar' : 'Sincronizar'}</button></form><button type="button" class="text-xs text-slate-400 underline mt-2">Ahora no</button>`;
  d.querySelector('form').onsubmit = async e => { e.preventDefault(); const p = d.querySelector('input').value, b = d.querySelector('.btn'); if (!p) return; b.disabled = true; await fbAuto(p, m === 'nueva' ? 'nueva' : 'si'); b.disabled = false; };
  d.lastElementChild.onclick = () => { sessionStorage.setItem('pohl_nube_despues', '1'); d.remove(); };
  document.body.append(d);
}

/* Activación con código, por si no queda ningún equipo vinculado */
async function fbActivate() {
  const code = $('#fb-code').value.trim(), p = $('#fb-pass').value; if (!code || !p) return toast('Completá el código y tu contraseña');
  const btn = $('#fb-btn'); btn.disabled = true;
  try {
    if (!await checkPwd(ME, p)) throw fbErr('La contraseña no es correcta', 0);
    if (SYNC.cfg && !SYNC.cfg.fb) { for (let i = 0; i < 40 && SYNC.busy; i++) await new Promise(r => setTimeout(r, 500)); await syncNow(); if (SYNC.err && !await ask('No se pudo leer la nube anterior (' + SYNC.err + '). Se van a subir los datos de este equipo. ¿Seguir?', 'Seguir')) return; }
    localStorage.setItem(FB_ATT, '1');
    await fbEnable(ME, p, code);
    SYNC.cfg = {fb: true}; SYNC.etag = null; SYNC.err = ''; localStorage.setItem(FB_PEND, '1'); queueAllPhotos();
    await syncNow(true); render();
    if (!SYNC.err) toast('☁️ Listo: ya podés entrar desde cualquier equipo con tu usuario y contraseña', 6000);
  } catch (e) { if (!fbSes()) localStorage.removeItem(FB_ATT); toast(fbWhy(e), 7000); }
  finally { if (btn.isConnected) btn.disabled = false; }
}
async function fbCopies() {
  modal(`${mHead('Copias automáticas', 'Nube del taller')}<div class="p-5 text-sm" id="fb-copies">Buscando…</div>`);
  try {
    const t = await fbToken(), l = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map(async i => ({i, h: await fbGet('taller/copia_' + i, t)})))).filter(x => x.h).sort((a, b) => b.h.d.ts - a.h.d.ts);
    $('#fb-copies').innerHTML = l.length ? '<p class="text-slate-500 mb-3">Se guarda una por día de uso, hasta siete.</p>' + l.map(x => `<button class="btn btn-l w-full mb-2" onclick="fbRestore(${x.i})">${fDT(x.h.d.ts)}</button>`).join('') : 'Todavía no hay copias.';
  } catch (e) { $('#fb-copies').textContent = 'No se pudo leer la nube.'; }
}
async function fbRestore(i) {
  if (!await ask('¿Volver a los datos de esa copia? Reemplaza los datos en todos los equipos (los usuarios no cambian). Antes se guarda un respaldo en este equipo.', 'Restaurar', true)) return;
  try {
    const r = await fbReadSet('copia_' + i); if (!r) throw 0;
    try { localStorage.setItem(BACKUP_KEY, JSON.stringify({fecha: Date.now(), version: APP_VERSION, data: DB})); } catch (e) {}
    const users = DB.users; DB = migrate(r.data); DB.users = users; save(); closeModal(); render(); toast('Copia restaurada');
  } catch (e) { toast('No se pudo restaurar la copia'); }
}
