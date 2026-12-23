/* The Recipist on the web (Dec 22, 2026).
   The Recipist keeps the recipe box in the person's iCloud, which a website can't read. What already
   lives on our server is what the household shares (Plus): eaters, the meal plan, the grocery list, and
   themes (recipist_household_pull/push, same rows the app syncs), plus family vault recipes
   (recipist_my_vaults, recipist_vault_recipe_save). So this page shows those, with the same gates as the
   app: the shared plan and list need a household with Plus; vault recipes need vault membership.
   Changes here sync to the app the same way another family member's phone would. */
'use strict';

const SUPABASE_URL = 'https://bkrhwgffmqufqlpgsssj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-LWGYK6tH8J8PkJgu-_YEw_-Fl0L4aG';
const APP_STORE = 'https://apps.apple.com/us/app/the-recipist-recipes-meals/id6843519981';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'recipist.web.session' },
});

const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
const SLOT_NAME = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
const AISLES = ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'spices', 'frozen', 'drinks', 'other'];
const AISLE_NAME = { produce: 'Produce', meat: 'Meat and fish', dairy: 'Dairy and eggs', bakery: 'Bakery', pantry: 'Pantry', spices: 'Spices', frozen: 'Frozen', drinks: 'Drinks', other: 'Other' };
const PETS = ['dog', 'cat'];

const S = { session: null, home: undefined, items: new Map(), vaults: null, tab: 'plan', week: null, recipe: null, edit: null,
  signStep: 'password', email: '', busy: false, err: '', loadErr: '' };
const $ = (s, el = document) => el.querySelector(s);
const root = $('#root');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kept = (s) => esc(s).replace(/ (\S+)$/, '&nbsp;$1');
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3400); }
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); })).toUpperCase();

/* ---------- dates ---------- */
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const todayISO = () => isoOf(new Date());
const weekStart = (iso) => addDays(iso, -dateOf(iso).getDay()); // Sunday, like the app's weekday 1
const shortDay = (iso) => dateOf(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/* ---------- server ---------- */
async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(/JWT|sign in/i.test(error.message) ? 'Please sign in again.' : error.message);
  return data;
}
const canEdit = () => !!(S.home && S.home.owner_plus);
const live = (kind) => [...S.items.values()].filter((i) => i.kind === kind && !i.deleted);

async function load() {
  S.loadErr = '';
  try {
    const [home, vaults] = await Promise.all([rpc('recipist_household_mine'), rpc('recipist_my_vaults').catch(() => [])]);
    S.home = home; S.vaults = vaults || [];
    if (home) {
      const pulled = await rpc('recipist_household_pull', { p_since: null });
      S.items = new Map();
      for (const it of pulled.items || []) S.items.set(it.kind + ':' + String(it.item_id).toUpperCase(), it);
    }
  } catch (e) { S.loadErr = e.message; }
  render();
}
// Sends one item the way the app does; the newer updated_at wins on the server.
async function push(kind, id, payload, deleted = false) {
  if (!canEdit()) { toast('Shared planning needs Plus. The household owner can turn it back on in the app.'); return false; }
  const item = { kind, item_id: id, payload: deleted ? {} : payload, deleted, updated_at: new Date().toISOString() };
  try {
    await rpc('recipist_household_push', { p_items: [item] });
    S.items.set(kind + ':' + id, { ...item, server_at: item.updated_at });
    render(); return true;
  } catch (e) { toast(e.message); return false; }
}

/* ---------- sign in ---------- */
function vSignIn() {
  const sent = S.signStep === 'sent', code = S.signStep === 'code';
  return `<section class="sign card stack">
    <h1>Your kitchen, <em>on the web</em></h1>
    <p class="muted">${kept('Sign in with the account you use in The Recipist app.')}</p>
    ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
    <form id="signForm" class="stack" novalidate>
      <label>Email<input id="em" type="email" autocomplete="email" required value="${esc(S.email)}" ${sent ? 'readonly' : ''}></label>
      ${code || sent ? '' : '<label>Password<input id="pw" type="password" autocomplete="current-password" required></label>'}
      ${sent ? '<label>6-digit code<input id="cd" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>' : ''}
      <button class="btn" type="submit" ${S.busy ? 'disabled' : ''}>${code ? 'Email me a code' : 'Sign in'}</button>
    </form>
    <p class="small muted">${code || sent
      ? '<button class="link" type="button" data-act="usePw">Use my password instead</button>'
      : `${kept('No password saved yet?')} <button class="link" type="button" data-act="useCode">Email me a code</button>`}</p>
    <p class="small muted">${kept('New to The Recipist? Start in the app, then come back here.')} <a href="${APP_STORE}" target="_blank" rel="noopener">Get the app</a></p>
  </section>`;
}
async function onSign(e) {
  e.preventDefault(); if (S.busy) return;
  const email = ($('#em')?.value || '').trim().toLowerCase(); S.email = email; S.err = ''; S.busy = true; render();
  try {
    if (S.signStep === 'password') {
      const { error } = await sb.auth.signInWithPassword({ email, password: $('#pw')?.value || '' });
      if (error) throw new Error("That email and password didn't match. No password saved yet? We can email you a code instead.");
    } else if (S.signStep === 'code') {
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) throw new Error(/not found|signups not allowed/i.test(error.message) ? 'We couldn’t find that account. Sign up in The Recipist app first.' : error.message);
      S.signStep = 'sent';
    } else {
      const { error } = await sb.auth.verifyOtp({ email, token: ($('#cd')?.value || '').trim(), type: 'email' });
      if (error) throw new Error('That code didn’t work. Check the newest email, or send a new one.');
    }
  } catch (err) { S.err = err.message; }
  S.busy = false; render();
}

/* ---------- meal plan ---------- */
function eaters() { return live('eater').map((e) => ({ id: String(e.item_id).toUpperCase(), ...e.payload })); }
function people() { return eaters().filter((e) => !PETS.includes(e.kind)); }
function vPlan() {
  const start = S.week || weekStart(todayISO()), today = todayISO();
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const meals = live('meal').map((m) => ({ id: String(m.item_id).toUpperCase(), p: m.payload || {} }));
  const ed = canEdit();
  const col = (d) => {
    const mine = meals.filter((m) => m.p.day === d).sort((a, b) => SLOTS.indexOf(a.p.slot) - SLOTS.indexOf(b.p.slot));
    return `<div class="dayc ${d === today ? 'today' : ''}"><h3>${esc(dateOf(d).toLocaleDateString('en-US', { weekday: 'long' }))}<span>${esc(dateOf(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</span></h3>
      ${mine.length ? mine.map((m) => `<div class="meal ${m.p.cooked ? 'cooked' : ''}"><span class="slot">${esc(SLOT_NAME[m.p.slot] || m.p.slot || '')}</span><span class="t">${esc(m.p.title || 'Meal')}</span>${m.p.servings ? `<span class="small muted"> · serves ${esc(m.p.servings)}</span>` : ''}
        ${ed ? `<div class="acts"><button class="link" data-act="cooked" data-id="${m.id}">${m.p.cooked ? 'Not cooked' : 'Cooked'}</button><button class="link" data-act="delMeal" data-id="${m.id}" aria-label="Remove ${esc(m.p.title || 'meal')}">Remove</button></div>` : ''}</div>`).join('')
      : '<p class="empty small">Nothing planned.</p>'}</div>`;
  };
  return `<div class="weeknav"><h2>${esc(shortDay(start))} to ${esc(shortDay(addDays(start, 6)))}</h2>
      <button class="btn ghost sm" data-act="wk" data-n="-7" aria-label="Previous week">‹</button><button class="btn ghost sm" data-act="wk" data-n="0">This week</button><button class="btn ghost sm" data-act="wk" data-n="7" aria-label="Next week">›</button></div>
    <div class="week">${days.map(col).join('')}</div>
    ${ed ? `<form id="addMeal" class="card stack" style="margin-top:16px"><h3>Add a <em>meal</em></h3>
      <div class="row2"><label>What's cooking<input id="mT" maxlength="120" required placeholder="Lemon chicken"></label>
      <label>Day<select id="mD">${days.map((d) => `<option value="${d}" ${d === today ? 'selected' : ''}>${esc(shortDay(d))}</option>`).join('')}</select></label>
      <label>Meal<select id="mS">${SLOTS.map((s) => `<option value="${s}" ${s === 'dinner' ? 'selected' : ''}>${SLOT_NAME[s]}</option>`).join('')}</select></label></div>
      <p class="small muted">${kept('Everyone usually eating is counted. Pick a recipe from your box, set servings, and fill the grocery list in the app.')}</p>
      <div><button class="btn sm" type="submit">Add to the plan</button></div></form>` : ''}`;
}

/* ---------- grocery list ---------- */
function vGrocery() {
  const items = live('grocery').map((g) => ({ id: String(g.item_id).toUpperCase(), p: g.payload || {} }));
  const by = {};
  for (const g of items) { const a = AISLES.includes(g.p.aisle) ? g.p.aisle : 'other'; (by[a] = by[a] || []).push(g); }
  const ed = canEdit(), done = items.filter((g) => g.p.checked).length;
  return `<div class="grid"><section class="card"><h2>Grocery <em>list</em></h2>
      ${items.length ? AISLES.filter((a) => by[a]).map((a) => `<div class="aisle"><h3>${AISLE_NAME[a]}</h3>${by[a].sort((x, y) => (x.p.checked - y.p.checked) || String(x.p.name).localeCompare(String(y.p.name))).map((g) => `
        <div class="gi ${g.p.checked ? 'done' : ''}"><button class="check" role="checkbox" aria-checked="${!!g.p.checked}" aria-label="${esc(g.p.name)}" data-act="check" data-id="${g.id}" ${ed ? '' : 'disabled'}>${g.p.checked ? '✓' : ''}</button>
        <span class="n">${esc(g.p.name)}${g.p.amount ? ` <span class="muted">· ${esc(g.p.amount)}</span>` : ''}${g.p.from ? `<span class="from">For ${esc(g.p.from)}</span>` : ''}</span>
        ${ed ? `<button class="link" data-act="delItem" data-id="${g.id}" aria-label="Remove ${esc(g.p.name)}">Remove</button>` : ''}</div>`).join('')}</div>`).join('')
      : `<p class="empty" style="margin-top:8px">${kept('Your list is empty. Plan meals in the app and it fills in, or add things here.')}</p>`}
      ${ed && done ? `<p style="margin-top:14px"><button class="btn ghost sm" data-act="clearDone">Clear ${done} checked</button></p>` : ''}
    </section>
    ${ed ? `<form id="addItem" class="card stack"><h3>Add to the <em>list</em></h3>
      <label>Item<input id="gN" maxlength="80" required placeholder="Oat milk"></label>
      <label>Amount (optional)<input id="gA" maxlength="40" placeholder="2 cartons"></label>
      <label>Aisle<select id="gS">${AISLES.map((a) => `<option value="${a}" ${a === 'other' ? 'selected' : ''}>${AISLE_NAME[a]}</option>`).join('')}</select></label>
      <div><button class="btn sm" type="submit">Add</button></div></form>` : ''}</div>`;
}

/* ---------- family recipes ---------- */
function allRecipes() { return (S.vaults || []).flatMap((v) => (v.recipes || []).map((r) => ({ ...r, vault: v }))); }
function lines(arr) {
  return (arr || []).map((l) => (/^## /.test(l) ? `<li class="sec">${esc(l.slice(3))}</li>` : `<li>${esc(l)}</li>`)).join('');
}
function vRecipe(r) {
  const b = r.body || {};
  return `<article class="card cook stack"><p><button class="link" data-act="back">‹ All family recipes</button></p>
    <h1>${esc(r.title || 'Recipe')}</h1>
    <p class="small muted">${esc(r.vault.name)} · added by ${esc(r.added_by)}${b.servings ? ` · serves ${esc(b.servings)}` : ''}${b.minutes ? ` · ${esc(b.minutes)} min` : ''}</p>
    ${b.summary ? `<p>${esc(b.summary)}</p>` : ''}
    ${(b.ingredients || []).length ? `<h2>Ingredients</h2><ul>${lines(b.ingredients)}</ul>` : ''}
    ${(b.steps || []).length ? `<h2>Steps</h2><ol>${lines(b.steps)}</ol>` : ''}
    ${b.story ? `<h2>The story</h2><p>${esc(b.story)}</p>` : ''}
    <p><button class="btn ghost sm" data-act="editRecipe" data-id="${esc(r.id)}">Edit</button></p></article>`;
}
function vEdit() {
  const r = S.edit.id ? allRecipes().find((x) => x.id === S.edit.id) : null, b = (r && r.body) || {};
  return `<form id="recipeForm" class="card stack cook"><h2>${r ? 'Edit' : 'Add a'} <em>family recipe</em></h2>
    ${r ? '' : `<label>Family recipes<select id="rV">${S.vaults.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')}</select></label>`}
    <label>Title<input id="rT" maxlength="120" required value="${esc(r ? r.title : '')}"></label>
    <label>Serves<input id="rS" type="number" min="0" max="99" value="${esc(b.servings || '')}"></label>
    <label>Minutes<input id="rM" type="number" min="0" max="2000" value="${esc(b.minutes || '')}"></label>
    <label>Ingredients, one per line. Start a line with ## for a section.<textarea id="rI">${esc((b.ingredients || []).join('\n'))}</textarea></label>
    <label>Steps, one per line<textarea id="rP">${esc((b.steps || []).join('\n'))}</textarea></label>
    <label>The story (optional)<textarea id="rN" style="min-height:80px">${esc(b.story || '')}</textarea></label>
    <div><button class="btn sm" type="submit" ${S.busy ? 'disabled' : ''}>Save for the family</button> <button class="btn ghost sm" type="button" data-act="back">Cancel</button></div></form>`;
}
function vRecipes() {
  if (S.edit) return vEdit();
  if (S.recipe) { const r = allRecipes().find((x) => x.id === S.recipe); if (r) return vRecipe(r); S.recipe = null; }
  if (!S.vaults.length) return `<section class="card stack" style="max-width:640px"><h2>Family <em>recipes</em> <button class="info" type="button" data-tip="vTip" aria-expanded="false" aria-label="About family recipes">i</button></h2>
    <p class="tip" id="vTip" hidden>${kept('Family recipes are a shared box your family keeps together and passes down. Start one with Plus in the app, or join one with an invite from family.')}</p>
    <p>${kept('You’re not in a family recipe box yet. Start one or join with an invite in the app, and its recipes show up here.')}</p>
    <p><a class="btn sm" href="${APP_STORE}" target="_blank" rel="noopener">Open The Recipist</a></p></section>`;
  const rs = allRecipes();
  return `<div class="weeknav"><h2>Family <em>recipes</em></h2><button class="btn sm" data-act="newRecipe">Add a recipe</button></div>
    ${S.vaults.map((v) => `<section style="margin-bottom:20px"><h3 style="margin-bottom:10px">${esc(v.name)} <span class="small muted">· ${(v.members || []).length} ${(v.members || []).length === 1 ? 'member' : 'members'}</span></h3>
      ${(v.recipes || []).length ? `<div class="recipes">${v.recipes.map((r) => `<button class="rc" data-act="open" data-id="${esc(r.id)}"><b>${esc(r.title || 'Recipe')}</b><span>Added by ${esc(r.added_by)}</span></button>`).join('')}</div>` : '<p class="empty">No recipes yet.</p>'}</section>`).join('')}
    ${rs.length ? '' : ''}`;
}

/* ---------- page ---------- */
function vAppCard() {
  return `<section class="card" style="margin-top:22px"><div class="app"><img src="qr-app-store.png" alt="QR code for The Recipist on the App Store"><div>
    <h3 style="margin-bottom:6px">In <em>the app</em></h3>
    <ul><li>Your whole recipe box, with imports from any link or photo</li><li>Cook mode with timers and scaling</li><li>Set menus, themes, and a list that follows the plan</li><li>Who's eating, with allergies and diets</li></ul>
    <a class="btn sm" href="${APP_STORE}" target="_blank" rel="noopener">Get The Recipist</a></div></div></section>`;
}
function vNoHousehold() {
  return `<section class="card stack" style="max-width:640px"><h2>Plan together <em>with Plus</em> <button class="info" type="button" data-tip="hTip" aria-expanded="false" aria-label="About households">i</button></h2>
    <p class="tip" id="hTip" hidden>${kept('A household shares one meal plan, grocery list, and who’s eating across everyone’s phones and this page.')}</p>
    <p>${kept('Your meal plan and grocery list come to the web when you share them as a household. Start one with Plus in the app (You, then Share with your family), or join with an invite from someone who has Plus.')}</p>
    <p><a class="btn sm" href="${APP_STORE}" target="_blank" rel="noopener">Open The Recipist</a></p></section>`;
}
function vWho() {
  if (!S.session) return '';
  return `<span>${esc(S.session.user.email || '')}</span><button class="link" data-act="pw">Password</button><button class="link" data-act="out">Sign out</button>`;
}
function render() {
  $('#who').innerHTML = vWho();
  if (!S.session) { root.innerHTML = vSignIn(); $('#signForm').addEventListener('submit', onSign); return; }
  if (S.loadErr && S.home === undefined) { root.innerHTML = `<section class="sign card stack"><p class="err">${esc(S.loadErr)}</p><p><button class="btn sm" data-act="reload">Try again</button></p></section>`; return; }
  if (S.home === undefined) { root.innerHTML = '<p class="muted">Loading…</p>'; return; }
  const tabs = [['plan', 'Meal plan'], ['list', 'Grocery list'], ['recipes', 'Family recipes']];
  const head = S.home ? `<p class="small muted" style="margin-bottom:6px">${esc(S.home.name || 'Your household')} · ${(S.home.members || []).length} ${(S.home.members || []).length === 1 ? 'person' : 'people'}</p>` : '';
  const lapsed = S.home && !S.home.owner_plus ? `<div class="notice">${kept(S.home.is_owner ? 'Plus is off, so the shared plan and list are read-only. Renew Plus in the app to plan together again.' : 'The household owner’s Plus is off, so the shared plan and list are read-only for now.')}</div>` : '';
  let body;
  if (S.tab === 'recipes') body = vRecipes();
  else if (!S.home) body = vNoHousehold();
  else body = lapsed + (S.tab === 'plan' ? vPlan() : vGrocery());
  root.innerHTML = `${head}<div class="tabs" role="tablist">${tabs.map(([k, n]) => `<button class="tab" role="tab" aria-selected="${S.tab === k}" data-act="tab" data-tab="${k}">${n}</button>`).join('')}</div>${body}${vAppCard()}`;
  $('#addMeal')?.addEventListener('submit', onAddMeal);
  $('#addItem')?.addEventListener('submit', onAddItem);
  $('#recipeForm')?.addEventListener('submit', onSaveRecipe);
}

async function onAddMeal(e) {
  e.preventDefault(); const title = $('#mT').value.trim(); if (!title) return;
  const ok = await push('meal', uuid(), { day: $('#mD').value, slot: $('#mS').value, title, servings: 0, cooked: false, eaters: [], occasion: '', created_at: new Date().toISOString() });
  if (ok) toast('Added to the plan.');
}
async function onAddItem(e) {
  e.preventDefault(); const name = $('#gN').value.trim(); if (!name) return;
  const ok = await push('grocery', uuid(), { name, amount: $('#gA').value.trim(), aisle: $('#gS').value, checked: false, from: '', manual: true, created_at: new Date().toISOString() });
  if (ok) { toast('Added to the list.'); $('#gN')?.focus(); }
}
async function onSaveRecipe(e) {
  e.preventDefault(); if (S.busy) return;
  const r = S.edit.id ? allRecipes().find((x) => x.id === S.edit.id) : null;
  const title = $('#rT').value.trim(); if (!title) return toast('Give it a title.');
  const split = (v) => v.split('\n').map((l) => l.trim()).filter(Boolean);
  const body = { ...((r && r.body) || {}), summary: (r && r.body && r.body.summary) || '', story: $('#rN').value.trim(),
    servings: +$('#rS').value || 0, minutes: +$('#rM').value || 0, ingredients: split($('#rI').value), steps: split($('#rP').value) };
  S.busy = true;
  try {
    const id = await rpc('recipist_vault_recipe_save', { p_vault: r ? r.vault.id : $('#rV').value, p_id: r ? r.id : null, p_title: title, p_body: body });
    S.edit = null; S.recipe = id; toast('Saved for the family.');
    S.vaults = await rpc('recipist_my_vaults');
  } catch (err) { toast(err.message); }
  S.busy = false; render();
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act, id = t.dataset.id;
  if (a === 'useCode') { S.signStep = 'code'; S.email = $('#em')?.value.trim() || S.email; S.err = ''; return render(); }
  if (a === 'usePw') { S.signStep = 'password'; S.err = ''; return render(); }
  if (a === 'out') { await sb.auth.signOut({ scope: 'local' }); return; }
  if (a === 'reload') return load();
  if (a === 'tab') { S.tab = t.dataset.tab; S.recipe = null; S.edit = null; return render(); }
  if (a === 'wk') { const n = +t.dataset.n; S.week = n ? addDays(S.week || weekStart(todayISO()), n) : null; return render(); }
  if (a === 'cooked' || a === 'delMeal') {
    const m = S.items.get('meal:' + id); if (!m) return;
    if (a === 'delMeal') return push('meal', id, {}, true);
    return push('meal', id, { ...m.payload, cooked: !m.payload.cooked });
  }
  if (a === 'check' || a === 'delItem') {
    const g = S.items.get('grocery:' + id); if (!g) return;
    if (a === 'delItem') return push('grocery', id, {}, true);
    return push('grocery', id, { ...g.payload, checked: !g.payload.checked });
  }
  if (a === 'clearDone') {
    if (!canEdit()) return;
    const done = live('grocery').filter((g) => g.payload && g.payload.checked), now = new Date().toISOString();
    try {
      await rpc('recipist_household_push', { p_items: done.map((g) => ({ kind: 'grocery', item_id: String(g.item_id).toUpperCase(), payload: {}, deleted: true, updated_at: now })) });
      for (const g of done) S.items.set('grocery:' + String(g.item_id).toUpperCase(), { ...g, deleted: true });
      toast('Cleared.'); render();
    } catch (err) { toast(err.message); }
    return;
  }
  if (a === 'open') { S.recipe = id; render(); return window.scrollTo(0, 0); }
  if (a === 'back') { S.recipe = S.edit && S.edit.id ? S.edit.id : null; S.edit = null; return render(); }
  if (a === 'editRecipe') { S.edit = { id }; return render(); }
  if (a === 'newRecipe') { S.edit = { id: null }; return render(); }
  if (a === 'pw') return openPassword();
});
document.addEventListener('click', (e) => {
  const i = e.target.closest('.info'); if (!i) return;
  const tip = document.getElementById(i.dataset.tip); if (!tip) return;
  tip.hidden = !tip.hidden; i.setAttribute('aria-expanded', String(!tip.hidden));
});
function openPassword() {
  if ($('#pwBox')) return;
  root.insertAdjacentHTML('afterbegin', `<section class="card stack" id="pwBox" style="max-width:420px;margin:0 auto 18px"><h3>Save a <em>password</em></h3><p class="small muted">${kept('Use it to sign in here and in the app.')}</p><label>New password<input id="npw" type="password" autocomplete="new-password" minlength="8"></label><div><button class="btn sm" id="pwGo">Save</button> <button class="btn ghost sm" id="pwX">Cancel</button></div></section>`);
  $('#pwX').onclick = () => $('#pwBox').remove();
  $('#pwGo').onclick = async () => {
    const v = $('#npw').value;
    if (v.length < 8) return toast('Use at least 8 characters, and one you don’t use anywhere else.');
    const { error } = await sb.auth.updateUser({ password: v });
    if (error) return toast(/reauth|nonce/i.test(error.message) ? 'For safety, sign in with an emailed code first, then save the password.' : error.message);
    $('#pwBox').remove(); toast('Password saved.');
  };
}

/* ---------- get-the-app bar ---------- */
(() => { let hide = false; try { hide = localStorage.getItem('recipist.web.getbar') === 'x'; } catch {} const bar = $('#getbar'); if (!hide) bar.hidden = false;
  $('#getx').onclick = () => { bar.hidden = true; try { localStorage.setItem('recipist.web.getbar', 'x'); } catch {} }; })();

/* ---------- start ---------- */
sb.auth.onAuthStateChange((_ev, session) => {
  const was = S.session?.user?.id; S.session = session;
  if (!session) { S.home = undefined; S.items = new Map(); S.vaults = null; render(); return; }
  if (was !== session.user.id) { S.home = undefined; render(); load(); }
});
sb.auth.getSession().then(({ data }) => { S.session = data.session; if (S.session) load(); else render(); });
// Pick up what family phones send while this page is open.
setInterval(() => { if (S.session && !document.hidden && !S.edit && !document.activeElement?.matches('input,select,textarea')) load(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.session && !S.edit) load(); });
