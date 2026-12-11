/* © 2026 Jean-Marc Cudrig – Tous droits réservés. Copie, modification et réutilisation interdites sans accord écrit de l'auteur.
   Appli Terrain – tableau de suivi, protocoles, documents. Fonctionne hors ligne.
   Toutes les données restent dans l'iPad (IndexedDB). Aucun envoi vers un serveur. */
'use strict';
const VERSION = '1.0.7';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const today = () => { const d = new Date(); return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear(); };
const isoDay = () => new Date().toISOString().slice(0, 10);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/* ---------- stockage ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('terrain', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('kv');
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('protos', { keyPath: 'id' });
      };
      r.onsuccess = () => { DB.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = DB.db.transaction(store, mode); const s = t.objectStore(store); let out;
      const q = fn(s); if (q) q.onsuccess = () => { out = q.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  get: (st, k) => DB.tx(st, 'readonly', (s) => s.get(k)),
  put: (st, v, k) => DB.tx(st, 'readwrite', (s) => (k === undefined ? s.put(v) : s.put(v, k))),
  del: (st, k) => DB.tx(st, 'readwrite', (s) => s.delete(k)),
  all: (st) => DB.tx(st, 'readonly', (s) => s.getAll()),
  clear: (st) => DB.tx(st, 'readwrite', (s) => s.clear()),
};

/* ---------- état ---------- */
const S = {
  tab: 'chantiers', chantiers: [], files: [], protos: [], set: { nom: '', tel: '', noms: [] },
  defs: [], gab: {}, sel: null, filtre: 'cours', q: '', cur: null, docFiltre: 'Tous', imported: null,
};
const chKey = (c) => c.NoChantier || c.NoDispo || c.Designation || '';
const chById = (k) => S.chantiers.find((c) => chKey(c) === k);
const defOf = (code) => S.defs.find((d) => d.code === code);

function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const m = String(s).match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (m) return new Date(+(m[3].length === 2 ? '20' + m[3] : m[3]), m[2] - 1, +m[1]);
  return null;
}
function statutCh(c) {
  const d = parseDate(c.Debut), f = parseDate(c.Fin) || d, t = new Date(); t.setHours(0, 0, 0, 0);
  if (!d) return 'inconnu';
  if (f && f < t) return 'fini';
  if (d <= new Date(t.getTime() + 7 * 864e5)) return 'cours';
  return 'avenir';
}

/* ---------- utilitaires interface ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function sheet(html) { const o = $('#overlay'); o.innerHTML = '<div class="sheet">' + html + '</div>'; o.hidden = false; }
function closeSheet() { const o = $('#overlay'); o.hidden = true; o.innerHTML = ''; }
$('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') closeSheet(); });
function setTitle(t, sub) { $('#title').textContent = t; $('#sub').textContent = sub || ''; }

/* actions déclarées par data-act */
const ACT = {};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const f = ACT[el.dataset.act]; if (f) { e.preventDefault(); f(el.dataset.arg, el, e); }
});
document.addEventListener('input', (e) => {
  const el = e.target; if (!el.dataset) return;
  if (el.dataset.bind && S.cur) { setPath(S.cur.data, el.dataset.bind, el.value); saveCur(); }
  if (el.dataset.set) { S.set[el.dataset.set] = el.value; DB.put('kv', S.set, 'set'); }
  if (el.id === 'q') { S.q = el.value; renderListeChantiers(); }
});
function setPath(o, p, v) {
  const k = p.split('.'); let x = o;
  for (let i = 0; i < k.length - 1; i++) { if (x[k[i]] == null) x[k[i]] = /^\d+$/.test(k[i + 1]) ? [] : {}; x = x[k[i]]; }
  x[k[k.length - 1]] = v;
}
function getPath(o, p) { return p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o); }
let saveT;
function saveCur() { clearTimeout(saveT); const c = S.cur; saveT = setTimeout(() => { c.updated = Date.now(); DB.put('protos', c); }, 300); }

/* ---------- navigation ---------- */
function go(tab) {
  S.tab = tab;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $('#topRight').innerHTML = '';
  ({ chantiers: viewChantiers, protocoles: viewProtocoles, documents: viewDocuments, historique: viewHistorique, maj: viewMaj }[tab])();
  $('#view').scrollTop = 0;
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) { S.cur = null; go(b.dataset.tab); } });

/* =========================================================
   CHANTIERS
   ========================================================= */
function viewChantiers() {
  setTitle('Mes chantiers', S.chantiers.length ? S.chantiers.length + ' chantiers dans l’iPad' : '');
  if (!S.chantiers.length) {
    $('#view').innerHTML = '<div class="card empty"><h2>Aucun chantier pour l’instant</h2><p>Va dans <b>Mettre à jour</b> et choisis le fichier <b>Chantiers_mobile.xlsx</b> dans OneDrive.</p><button class="btn dark big" data-act="goto" data-arg="maj">Mettre à jour</button></div>';
    return;
  }
  $('#view').innerHTML = '<div class="split"><div class="left" id="lst"></div><div class="right" id="fiche"></div></div>';
  renderListeChantiers(); renderFiche();
}
ACT.goto = (t) => go(t);
function renderListeChantiers() {
  const box = $('#lst'); if (!box) return;
  const cnt = { cours: 0, avenir: 0, tous: S.chantiers.length };
  S.chantiers.forEach((c) => { const s = statutCh(c); if (cnt[s] != null) cnt[s]++; });
  const q = norm(S.q);
  let list = S.chantiers.filter((c) => S.filtre === 'tous' || statutCh(c) === S.filtre);
  if (q) list = S.chantiers.filter((c) => norm(Object.values(c).join(' ')).includes(q));
  list.sort((a, b) => (parseDate(a.Debut) || 0) - (parseDate(b.Debut) || 0));
  const chip = (k, l) => '<button class="chip' + (S.filtre === k ? ' on' : '') + '" data-act="filtre" data-arg="' + k + '">' + l + ' · ' + cnt[k] + '</button>';
  const keep = document.activeElement && document.activeElement.id === 'q';
  box.innerHTML = '<div class="search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="q" type="search" placeholder="Chantier, tronçon, CS…" aria-label="Rechercher" value="' + esc(S.q) + '"></div>' +
    '<div class="row">' + chip('cours', 'En cours / 7 j') + chip('avenir', 'À venir') + chip('tous', 'Tous') + '</div>' +
    (list.length ? list.map((c) => {
      const k = chKey(c), s = statutCh(c);
      const b = { cours: ['ok', 'En cours'], avenir: ['', 'À venir'], fini: ['grey', 'Terminé'], inconnu: ['grey', 'Sans date'] }[s];
      return '<button class="item' + (S.sel === k ? ' on' : '') + '" data-act="sel" data-arg="' + esc(k) + '">' +
        '<div class="row" style="justify-content:space-between;width:100%"><span class="muted">' + esc([c.NoChantier, c.Troncon].filter(Boolean).join(' · ')) + '</span><span class="badge ' + b[0] + '">' + b[1] + '</span></div>' +
        '<div class="t">' + esc(c.Designation || k) + '</div>' +
        '<div class="muted">' + esc([c.Debut && (c.Debut + (c.Fin && c.Fin !== c.Debut ? ' – ' + c.Fin : '')), (c.KmDu || c.KmAu) && 'km ' + [c.KmDu, c.KmAu].filter(Boolean).join('–'), c.CS && 'CS ' + c.CS].filter(Boolean).join(' · ')) + '</div></button>';
    }).join('') : '<div class="empty">Aucun chantier ici.</div>');
  if (keep) { const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
ACT.filtre = (k) => { S.filtre = k; S.q = ''; renderListeChantiers(); };
ACT.sel = (k) => { S.sel = k; renderListeChantiers(); renderFiche(); if (window.innerWidth < 900) $('#fiche').scrollIntoView({ behavior: 'smooth' }); };

function docsOf(k) {
  return S.files.filter((f) => f.key === k);
}
function renderFiche() {
  const box = $('#fiche'); if (!box) return;
  const c = chById(S.sel);
  if (!c) { box.innerHTML = '<div class="card empty">Touche un chantier à gauche pour voir sa fiche.</div>'; return; }
  const k = chKey(c);
  const kv = (l, v, tel) => v ? '<div class="kv"><div class="k">' + l + '</div><div class="v">' + (tel ? '<a href="tel:' + esc(String(tel).replace(/[^\d+]/g, '')) + '">' + esc(v) + (tel ? ' · ' + esc(tel) : '') + '</a>' : esc(v)) + '</div></div>' : '';
  const docs = docsOf(k);
  const dispo = docs.filter((f) => f.kind === 'dispo'), det = docs.filter((f) => f.kind === 'det'), plans = docs.filter((f) => f.kind === 'plan'), autres = docs.filter((f) => f.kind === 'chdoc');
  const docBtn = (arr, lab) => arr.length ? arr.map((f) => '<button class="btn dark big" data-act="open" data-arg="' + f.id + '">Ouvrir ' + lab + (arr.length > 1 ? ' · ' + esc(f.name) : '') + '</button>').join('') : '<div class="muted">Pas encore de PDF ' + lab + ' pour ce chantier (à ajouter dans « Mettre à jour »).</div>';
  const protos = S.protos.filter((p) => p.chantier === k).sort((a, b) => b.updated - a.updated);
  box.innerHTML = '<div class="card col" style="gap:16px">' +
    '<div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="muted">' + esc([c.NoChantier, c.NoDispo && 'Dispo ' + c.NoDispo, c.Troncon].filter(Boolean).join(' · ')) + '</div><h2>' + esc(c.Designation || k) + '</h2></div><span class="badge">' + esc(c.Etat || '') + '</span></div>' +
    '<div class="grid3">' + kv('Dates', [c.Debut, c.Fin].filter(Boolean).join(' – ') + (c.JN ? ' · ' + c.JN : '')) + kv('Lieu', [c.Du, c.Au].filter(Boolean).join(' → ')) + kv('Km', [c.KmDu, c.KmAu].filter(Boolean).join(' – ')) +
    kv('Chef sécurité', c.CS, c.TelCS) + kv('Protecteur', c.Protecteur, c.TelProt) + kv('Coordinateur', c.Coordinateur) +
    kv('Entreprise', c.Entreprise) + kv('Mode de sécurité', c.Mode) + kv('Déclenchement', c.Declenchement) + kv('Coordination', c.Coordination) + kv('DS', c.DS, c.NatelDS) + kv('Instruction', [c.InstrDate, c.InstrHeure, c.InstrLieu].filter(Boolean).join(' · ')) + '</div>' +
    (c.Remarques ? '<div class="kv"><div class="k">Remarques</div><div class="v" style="white-space:pre-line">' + esc(c.Remarques) + '</div></div>' : '') +
    '<div class="grid2"><div class="card col" style="padding:16px"><div class="row" style="justify-content:space-between"><h3>Dispositif de sécurité</h3><span class="muted">' + esc(c.NoDispo || '') + '</span></div>' + docBtn(dispo, 'le dispositif') + '</div>' +
    '<div class="card col" style="padding:16px"><div class="row" style="justify-content:space-between"><h3>DET</h3><span class="muted">' + esc(c.DET ? 'n° ' + c.DET : '') + '</span></div>' + docBtn(det, 'la DET') + '</div></div>' +
    (plans.length || autres.length ? '<div class="row">' + plans.concat(autres).map((f) => '<button class="btn" data-act="open" data-arg="' + f.id + '">' + (f.kind === 'plan' ? 'Plan · ' : '') + esc(f.name) + '</button>').join('') + '</div>' : '') +
    '<div class="col"><h3>Protocoles de ce chantier</h3>' + (protos.length ? protos.map(protoRow).join('') : '<div class="muted">Aucun pour l’instant.</div>') + '</div>' +
    '<button class="btn acc big" data-act="newProto" data-arg="' + esc(k) + '">Remplir un protocole</button></div>';
}
function protoRow(p) {
  const d = defOf(p.code) || { titre: p.code };
  return '<button class="item" data-act="editProto" data-arg="' + p.id + '" style="flex-direction:row;align-items:center;justify-content:space-between"><span><b>' + esc(p.code) + '</b> · ' + esc(d.titre) + '<br><span class="muted">' + esc(new Date(p.created).toLocaleString('fr-CH', { dateStyle: 'short', timeStyle: 'short' })) + (chById(p.chantier) ? ' · ' + esc(chById(p.chantier).Designation || p.chantier) : '') + '</span></span><span class="badge ' + (p.status === 'fini' ? 'ok' : 'warn') + '">' + (p.status === 'fini' ? 'Terminé' : 'En cours') + '</span></button>';
}

/* =========================================================
   PROTOCOLES
   ========================================================= */
function viewProtocoles() {
  if (S.cur) return renderProto();
  setTitle('Protocoles', 'Choisis un protocole à remplir');
  const enCours = S.protos.filter((p) => p.status !== 'fini').sort((a, b) => b.updated - a.updated);
  $('#view').innerHTML = (enCours.length ? '<div class="sectiont">Pas encore terminés</div><div class="col">' + enCours.map(protoRow).join('') + '</div>' : '') +
    '<div class="sectiont">Nouveau protocole</div><div class="doclist">' + S.defs.map((d) =>
      '<button class="doc" data-act="newProto2" data-arg="' + esc(d.code) + '"><div class="ic proto">' + esc(d.code.replace('F-SV ', '').replace(/ \(.+\)/, '')) + '</div><div class="dt">' + esc(d.titre) + '</div><div class="muted">' + esc(d.code) + (hasTemplate(d.code) ? ' · formulaire officiel prêt' : '') + '</div></button>').join('') + '</div>';
}
const hasTemplate = (code) => !!S.files.find((f) => f.kind === 'template' && f.key === code);
ACT.newProto = (k) => { S.pendingCh = k; chooseForm(); };
function chooseForm() {
  sheet('<h2>Quel protocole ?</h2><div class="col">' + S.defs.map((d) => '<button class="item" data-act="newProto3" data-arg="' + esc(d.code) + '"><span class="muted">' + esc(d.code) + '</span><span class="t" style="font-size:16px">' + esc(d.titre) + '</span></button>').join('') + '</div><button class="btn" data-act="close">Annuler</button>');
}
ACT.close = closeSheet;
ACT.newProto2 = (code) => {
  const list = S.chantiers.slice().sort((a, b) => (statutCh(a) === 'cours' ? -1 : 0) - (statutCh(b) === 'cours' ? -1 : 0));
  S.pendingCode = code;
  sheet('<h2>Pour quel chantier ?</h2><div class="col">' + list.slice(0, 60).map((c) => '<button class="item" data-act="newProto4" data-arg="' + esc(chKey(c)) + '"><span class="muted">' + esc([c.NoChantier, c.Troncon, c.Debut].filter(Boolean).join(' · ')) + '</span><span class="t" style="font-size:16px">' + esc(c.Designation || chKey(c)) + '</span></button>').join('') +
    '<button class="item" data-act="newProto4" data-arg=""><span class="t" style="font-size:16px">Sans chantier (remplir à la main)</span></button></div><button class="btn" data-act="close">Annuler</button>');
};
ACT.newProto3 = (code) => { closeSheet(); startProto(code, S.pendingCh); };
ACT.newProto4 = (k) => { closeSheet(); startProto(S.pendingCode, k); };

function startProto(code, k) {
  const def = defOf(code), c = chById(k) || {};
  const head = {};
  const pre = {
    'date': today(), 'nom': S.set.nom, 'telephone': S.set.tel, 'heure': now(), 'det numero': c.DET, 'det': c.DET,
    'localisation du chantier entre et entre a': [c.Du, c.Au].filter(Boolean).join(' – '),
    'endroit km du km au km': [c.KmDu, c.KmAu].filter(Boolean).join(' – '),
    'genre de travaux': c.Designation, 'chantier': [c.NoChantier, c.Designation].filter(Boolean).join(' · '),
    'chef securite': c.CS || S.set.nom, 'instruit par': S.set.nom,
  };
  (def.entete || []).forEach((h) => { head[h] = pre[norm(h)] || ''; });
  const data = { head, names: { CS: S.set.nom || c.CS || '', CC: '', CVM: '', COC: '' }, lignes: [], fin: {}, check: [], sigs: {}, tab: {} };
  if (def.ligne) data.lignes.push(newLigne(def, c));
  S.cur = { id: uid(), code, chantier: k || '', created: Date.now(), updated: Date.now(), status: 'brouillon', data };
  DB.put('protos', S.cur); S.protos.push(S.cur);
  S.tab = 'protocoles'; document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'protocoles'));
  renderProto(); $('#view').scrollTop = 0;
}
function newLigne(def, c) {
  const l = { titre: '', champs: {}, steps: {} };
  if (code0040like(def) && c && c.Du) l.titre = '';
  if (def.code === 'BLOCAGE') l.steps[0] = { v: today() };
  return l;
}
const code0040like = () => false;
ACT.editProto = (id) => { S.cur = S.protos.find((p) => p.id === id); if (!S.cur) return; S.tab = 'protocoles'; document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'protocoles')); closeSheet(); renderProto(); $('#view').scrollTop = 0; };

function rolesOf(def) {
  const r = new Set();
  const add = (q) => (q || []).forEach((x) => r.add(x));
  if (def.ligne) def.ligne.etapes.forEach((e) => add(e.qui));
  (def.fin || []).forEach((e) => add(e.qui));
  r.delete('CS');
  return Array.from(r);
}
const roleName = { CC: 'Chef circulation (CC)', CVM: 'Chef de manœuvre (CVM)', COC: 'Coordinateur (COC)' };

function renderProto() {
  const p = S.cur, def = defOf(p.code), d = p.data, c = chById(p.chantier);
  setTitle(def.titre, def.code + (c ? ' · ' + (c.NoChantier || '') + ' ' + (c.Designation || '') : '') + ' · enregistré automatiquement');
  $('#topRight').innerHTML = '<button class="btn" data-act="protoBack">← Retour</button><button class="btn dark" data-act="finish">Terminer → PDF</button>';
  let h = '';
  // en-tête
  if (def.entete && def.entete.length) {
    h += '<div class="card col"><h3>' + (def.code === 'BLOCAGE' || def.code === 'MM95' ? 'En-tête' : 'Annonce du chantier') + '</h3><div class="grid3">' +
      def.entete.map((f) => '<label class="f">' + esc(f) + '<input data-bind="head.' + esc(f) + '" value="' + esc(d.head[f] || '') + '"' + (f === 'Téléphone' ? ' inputmode="tel"' : '') + '></label>').join('') + '</div></div>';
  }
  // interlocuteurs
  const roles = rolesOf(def);
  if (roles.length) {
    h += '<div class="card col"><h3>Interlocuteurs (leur nom s’inscrit à côté de chaque étape)</h3><div class="grid3"><label class="f">Moi (CS)<input data-bind="names.CS" value="' + esc(d.names.CS || '') + '"></label>' +
      roles.map((r) => '<label class="f">' + roleName[r] + '<input data-bind="names.' + r + '" value="' + esc(d.names[r] || '') + '" list="noms"></label>').join('') + '</div>' +
      '<datalist id="noms">' + (S.set.noms || []).map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist></div>';
  }
  h += '<div class="tip"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>Touche une étape au moment de l’appel : l’heure s’inscrit toute seule. Touche l’heure pour la corriger. Pour une remarque, touche le micro du clavier pour dicter.</span></div>';
  // tableau chantiers A-F (F-SV 0046 1/2)
  if (def.tableau_chantiers) {
    const tc = def.tableau_chantiers;
    h += '<div class="card col"><h3>Chantiers sur la ligne</h3><div style="overflow-x:auto"><table class="t"><tr><th></th><th>CS</th><th>Voie</th><th>Lieu du … au …</th><th>Communication</th><th>Annonce</th><th>Fin de chantier</th></tr>' +
      tc.chantiers.map((x) => {
        const r = d.tab[x] || {};
        const tb = (f) => '<td><button class="toggle' + (r[f] ? ' on' : '') + '" style="width:100%;justify-content:center" data-act="tabTime" data-arg="' + x + '.' + f + '">' + (r[f] || 'toucher') + '</button></td>';
        return '<tr><th>' + x + '</th><td><input data-bind="tab.' + x + '.cs" value="' + esc(r.cs || '') + '"></td><td><input data-bind="tab.' + x + '.voie" value="' + esc(r.voie || '') + '"></td><td><input data-bind="tab.' + x + '.lieu" value="' + esc(r.lieu || '') + '"></td>' + tb('com') + tb('ann') + tb('fin') + '</tr>';
      }).join('') + '</table></div></div>';
  }
  // checklist (MM95)
  if (def.checklist) {
    h += '<div class="card col"><h3>Points de l’instruction</h3>' + def.checklist.map((t, i) => '<button class="toggle' + (d.check[i] ? ' on' : '') + '" data-act="check" data-arg="' + i + '" style="min-height:58px;text-align:left"><span class="box">' + (d.check[i] ? '✓' : '') + '</span>' + esc(t) + '</button>').join('') + '</div>';
  }
  if (def.texte) h += '<div class="card">' + esc(def.texte) + '</div>';
  // lignes
  if (def.ligne) {
    h += d.lignes.map((l, i) => renderLigne(def, l, i)).join('');
    h += '<button class="btn big" style="border-style:dashed;border-width:2px" data-act="addLigne">+ Ajouter une ligne' + (def.ligne.titre ? ' (' + esc(def.ligne.titre) + ')' : '') + '</button>';
  }
  // fin
  (def.fin || []).forEach((e, j) => {
    const st = d.fin[j] || {};
    h += '<div class="card col"><h3>Protocole de fin de chantier</h3><div class="steps"><div class="step' + (st.t ? ' done' : '') + '"><button class="tapzone" data-act="finTime" data-arg="' + j + '"><span class="sl">' + esc(e.label) + '</span><span class="sq">' + esc((e.qui || []).join(' ↔ ')) + '</span><span class="sh">' + (st.t || 'toucher') + '</span></button></div></div></div>';
  });
  // signatures
  const sigs = def.signatures || (def.code === 'BLOCAGE' ? [] : ['Signature']);
  if (sigs.length) h += '<div class="card col"><h3>Signature' + (sigs.length > 1 ? 's' : '') + '</h3><div class="grid2">' + sigs.map((s) => '<div class="col">' + (sigs.length > 1 ? '<span class="muted">' + esc(s) + '</span>' : '') + '<button class="sig" data-act="sign" data-arg="sigs.' + esc(s) + '">' + (d.sigs[s] ? '<img alt="signature" src="' + d.sigs[s] + '">' : 'Toucher pour signer au doigt') + '</button></div>').join('') + '</div></div>';
  h += '<div class="row" style="justify-content:space-between"><button class="btn danger" data-act="delProto">Supprimer ce protocole</button><button class="btn dark big" data-act="finish">Terminer → PDF</button></div>';
  $('#view').innerHTML = '<div class="col" style="gap:14px;max-width:1200px">' + h + '</div>';
}
function renderLigne(def, l, i) {
  const L = def.ligne;
  let h = '<div class="ligne"><div class="lh">';
  if (def.code !== 'BLOCAGE') h += '<label class="f" style="flex:1;min-width:220px">' + esc(L.titre) + ' — ligne ' + (i + 1) + '<input data-bind="lignes.' + i + '.titre" value="' + esc(l.titre || '') + '"></label>';
  else h += '<b style="flex:1">Machine ' + (i + 1) + '</b>';
  (L.champs_ligne || []).forEach((f) => { h += '<label class="f" style="flex:1;min-width:180px">' + esc(f) + '<input data-bind="lignes.' + i + '.champs.' + esc(f) + '" value="' + esc((l.champs || {})[f] || '') + '"></label>'; });
  h += '<button class="btn ghost danger" data-act="delLigne" data-arg="' + i + '" aria-label="Supprimer la ligne">Supprimer</button></div><div class="steps">';
  L.etapes.forEach((e, j) => { h += renderStep(e, (l.steps || {})[j] || {}, 'lignes.' + i + '.steps.' + j); });
  return h + '</div></div>';
}
function renderStep(e, st, path) {
  const qui = (e.qui || []).join(' → ');
  const inp = (sub, ph, val, mode) => '<input placeholder="' + esc(ph) + '" data-bind="' + path + '.' + sub + '" value="' + esc(val || '') + '"' + (mode ? ' inputmode="' + mode + '"' : '') + '>';
  const extras = () => (e.extra || []).map((x) => x.type === 'de_a'
    ? '<div class="two">' + inp('de', 'De', st.de) + inp('a', 'à', st.a) + '</div>'
    : inp('lieu', x.label, st.lieu)).join('');
  const time = (lab) => '<button class="tapzone" data-act="tap" data-arg="' + path + '"><span class="sl">' + esc(lab) + '</span>' + (qui ? '<span class="sq">' + esc(qui) + '</span>' : '') + '<span class="sh">' + (st.t || 'toucher') + '</span></button>';
  const done = st.t || st.on || (st.cases && st.cases.some(Boolean)) || st.v || st.sig;
  let inner = '';
  switch (e.type) {
    case 'heure': inner = time(e.label) + (e.extra ? '<div class="mini">' + extras() + '</div>' : ''); break;
    case 'heure_texte': inner = time(e.label) + '<div class="mini">' + inp('txt', e.label.startsWith('Rem') ? 'Remarque' : e.label, st.txt) + '</div>'; break;
    case 'case': inner = '<button class="tapzone" data-act="toggle" data-arg="' + path + '"><span class="sl">' + esc(e.label) + '</span><span class="sh">' + (st.on ? '✓ Fait' : 'toucher') + '</span></button>'; break;
    case 'cases': inner = '<span class="sl">' + esc(e.label) + '</span>' + e.cases.map((cc, k) => '<button class="toggle' + ((st.cases || [])[k] ? ' on' : '') + '" data-act="toggleC" data-arg="' + path + '|' + k + '"><span class="box">' + ((st.cases || [])[k] ? '✓' : '') + '</span>' + esc(cc) + '</button>').join(''); break;
    case 'cases_heure': inner = time(e.label) + '<div class="mini">' + e.cases.map((cc, k) => '<button class="toggle' + ((st.cases || [])[k] ? ' on' : '') + '" data-act="toggleC" data-arg="' + path + '|' + k + '"><span class="box">' + ((st.cases || [])[k] ? '✓' : '') + '</span>' + esc(cc) + '</button>').join('') + inp('txt', 'Nom', st.txt) + '</div>'; break;
    case 'champs': inner = '<span class="sl">' + esc(e.label) + '</span><div class="mini">' + e.champs.map((f, k) => inp('ch' + k, f, st['ch' + k])).join('') + '</div>'; break;
    case 'autorisations': inner = '<span class="sl">' + esc(e.label) + '</span><div class="mini">' + e.chantiers.map((x) => '<button class="toggle' + ((st.au || {})[x] ? ' on' : '') + '" data-act="tapAu" data-arg="' + path + '|' + x + '">' + x + ' ' + (((st.au || {})[x]) || '') + '</button>').join('') + '</div>'; break;
    case 'date': inner = '<span class="sl">' + esc(e.label) + '</span><div class="mini">' + inp('v', 'jj.mm.aaaa', st.v) + '</div>'; break;
    case 'texte': inner = '<span class="sl">' + esc(e.label) + '</span><div class="mini">' + inp('v', e.label, st.v) + '</div>'; break;
    case 'signature': inner = '<span class="sl">' + esc(e.label) + '</span><button class="sig" style="height:80px" data-act="sign" data-arg="' + path + '.sig">' + (st.sig ? '<img alt="visa" src="' + st.sig + '">' : 'Signer') + '</button>'; break;
  }
  return '<div class="step' + (done ? ' done' : '') + '">' + inner + '</div>';
}
function rer() { const y = $('#view').scrollTop; renderProto(); $('#view').scrollTop = y; saveCur(); }
ACT.tap = (path) => {
  const st = getPath(S.cur.data, path) || {};
  if (!st.t) { st.t = now(); setPath(S.cur.data, path, st); rememberNames(); rer(); toast('Heure notée : ' + st.t); return; }
  editTime(path);
};
function editTime(path) {
  const st = getPath(S.cur.data, path) || {};
  S.editPath = path;
  sheet('<h2>Corriger l’heure</h2><input id="tEdit" class="inp" type="time" value="' + esc(st.t || '') + '" style="font-size:28px;min-height:64px"><div class="row"><button class="btn danger" data-act="tClear">Effacer l’heure</button><div style="flex:1"></div><button class="btn" data-act="close">Annuler</button><button class="btn dark" data-act="tSave">OK</button></div>');
}
ACT.tSave = () => { const v = $('#tEdit').value; const st = getPath(S.cur.data, S.editPath) || {}; st.t = v; setPath(S.cur.data, S.editPath, st); closeSheet(); rer(); };
ACT.tClear = () => { const st = getPath(S.cur.data, S.editPath) || {}; delete st.t; setPath(S.cur.data, S.editPath, st); closeSheet(); rer(); };
ACT.toggle = (path) => { const st = getPath(S.cur.data, path) || {}; st.on = !st.on; setPath(S.cur.data, path, st); rer(); };
ACT.toggleC = (arg) => { const [path, k] = arg.split('|'); const st = getPath(S.cur.data, path) || {}; st.cases = st.cases || []; st.cases[k] = !st.cases[k]; setPath(S.cur.data, path, st); rer(); };
ACT.tapAu = (arg) => { const [path, x] = arg.split('|'); const st = getPath(S.cur.data, path) || {}; st.au = st.au || {}; st.au[x] = st.au[x] ? '' : now(); setPath(S.cur.data, path, st); rer(); };
ACT.tabTime = (arg) => { const [x, f] = arg.split('.'); const t = S.cur.data.tab; t[x] = t[x] || {}; t[x][f] = t[x][f] ? '' : now(); rer(); };
ACT.finTime = (j) => { const path = 'fin.' + j; const st = getPath(S.cur.data, path) || {}; if (!st.t) { st.t = now(); setPath(S.cur.data, path, st); rer(); } else editTime(path); };
ACT.check = (i) => { S.cur.data.check[i] = !S.cur.data.check[i]; rer(); };
ACT.addLigne = () => { const def = defOf(S.cur.code); S.cur.data.lignes.push(newLigne(def)); rer(); setTimeout(() => { const v = $('#view'); v.scrollTop = v.scrollHeight; }, 50); };
ACT.delLigne = (i, el) => {
  if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Sûr ? Toucher encore'; setTimeout(() => { if (el.isConnected) { el.dataset.sure = ''; el.textContent = 'Supprimer'; } }, 3000); return; }
  S.cur.data.lignes.splice(+i, 1); rer();
};
ACT.delProto = (a, el) => {
  if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Sûr ? Toucher encore pour supprimer'; setTimeout(() => { if (el.isConnected) { el.dataset.sure = ''; el.textContent = 'Supprimer ce protocole'; } }, 3000); return; }
  DB.del('protos', S.cur.id); S.protos = S.protos.filter((p) => p !== S.cur); S.cur = null; go('protocoles'); toast('Protocole supprimé');
};
ACT.protoBack = () => { saveCur(); S.cur = null; go('protocoles'); };
function rememberNames() {
  const n = S.cur.data.names; const set = new Set(S.set.noms || []);
  ['CC', 'CVM', 'COC'].forEach((r) => { if (n[r]) set.add(n[r]); });
  S.set.noms = Array.from(set).slice(-40); DB.put('kv', S.set, 'set');
}

/* signature au doigt */
ACT.sign = (path) => {
  S.signPath = path;
  sheet('<h2>Signer au doigt</h2><div class="padwrap"><canvas id="pad"></canvas></div><div class="row"><button class="btn" data-act="padClear">Recommencer</button><div style="flex:1"></div><button class="btn" data-act="close">Annuler</button><button class="btn dark" data-act="padSave">Valider</button></div>');
  const cv = $('#pad'), r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0f172a';
  let down = false, last = null; S.padUsed = false;
  const pt = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.onpointerdown = (e) => { down = true; last = pt(e); cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = (e) => { if (!down) return; const p = pt(e); g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke(); last = p; S.padUsed = true; };
  cv.onpointerup = cv.onpointercancel = () => { down = false; };
};
ACT.padClear = () => { const cv = $('#pad'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); S.padUsed = false; };
ACT.padSave = () => {
  const cv = $('#pad');
  if (S.padUsed) {
    // recadrer pour une image légère
    const out = document.createElement('canvas'); out.width = 600; out.height = Math.round(600 * cv.height / cv.width);
    out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height);
    setPath(S.cur.data, S.signPath, out.toDataURL('image/png'));
  }
  closeSheet(); rer();
};

/* ---------- PDF ---------- */
const WIN = '’‘“”…–—œŒ€•';
const clean = (s) => String(s == null ? '' : s).replace(/→/g, '->').replace(/↔/g, '<->').replace(/[^\x20-\xff]/g, (c) => (WIN.includes(c) ? c : ''));
async function buildPdf(p) {
  const def = defOf(p.code);
  const tpl = S.files.find((f) => f.kind === 'template' && f.key === p.code);
  const gab = S.gab[p.code];
  if (tpl && gab) {
    try { return await overlayPdf(p, def, gab, await tpl.blob.arrayBuffer()); } catch (e) { console.warn(e); }
  }
  return genericPdf(p, def);
}
async function overlayPdf(p, def, gab, bytes) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.load(bytes);
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages(); const d = p.data; const blue = rgb(0.05, 0.15, 0.55);
  const txt = (pg, s, x, top, size, bold, maxW) => {
    s = clean(s); if (!s) return; const font = bold ? fb : f; size = size || 8;
    if (maxW) while (s.length > 1 && font.widthOfTextAtSize(s, size) > maxW) s = s.slice(0, -1);
    pg.drawText(s, { x, y: pg.getHeight() - top - size * 0.85, size, font, color: blue });
  };
  // en-tête
  const hk = Object.keys(gab.head);
  (def.entete || []).forEach((lab) => {
    const v = d.head[lab]; if (!v) return;
    const n = norm(lab); const key = hk.find((k) => norm(k) === n) || hk.find((k) => norm(k).startsWith(n.slice(0, 8)) && norm(k));
    if (key) txt(pages[0], v, gab.head[key].x, gab.head[key].y - 1, 9, false, 230);
  });
  // lignes
  const blocks = []; gab.pages.forEach((pg, pi) => pg.blocks.forEach((b) => blocks.push({ pi, b })));
  const nm = d.names || {};
  d.lignes.forEach((l, i) => {
    const B = blocks[i]; if (!B) return; const pg = pages[B.pi], b = B.b;
    const x0 = (b.cols[0] && b.cols[0].clock ? b.cols[0].clock.x - 12 : 190);
    const tw = x0 - 44; const words = clean(l.titre).split(' '); let line = '', ly = b.top + 4;
    words.forEach((w) => { if (f.widthOfTextAtSize(line + ' ' + w, 8) > tw && line) { txt(pg, line, 36, ly, 8, true); ly += 10; line = w; } else line = line ? line + ' ' + w : w; });
    if (line) txt(pg, line, 36, ly, 8, true);
    Object.values(l.champs || {}).filter(Boolean).forEach((v) => { ly += 10; txt(pg, v, 36, ly, 7.5, false, tw); });
    def.ligne.etapes.forEach((e, j) => {
      const col = b.cols[j], st = (l.steps || {})[j]; if (!col || !st) return;
      if (st.t && col.clock) txt(pg, st.t, col.clock.x, col.clock.y - 0.5, 8.5, true);
      const used = st.t || st.on || (st.cases || []).some(Boolean);
      let nx = null; for (let k = j + 1; k < b.cols.length && nx == null; k++) if (b.cols[k].clock) nx = b.cols[k].clock.x - 12 - (k - j - 1) * 60;
      const cw = (r) => Math.max(20, (nx != null ? nx : r.x + 60) - r.x - 3);
      if (used && st.t) col.roles.forEach((r) => { const n = r.t === 'CS' ? nm.CS : nm[r.t]; if (n) txt(pg, n, r.x, r.y, 6.5, false, cw(r)); });
      const seen = {};
      col.words.forEach((w) => {
        if (seen[w.t]) return; seen[w.t] = 1;
        let v = '';
        if (w.t === 'De' || w.t === 'DU') v = st.de; else if (w.t === 'à' || w.t === 'au') v = st.a;
        else if (w.t === 'LIEU' || w.t === 'Lieu') v = e.type === 'champs' ? st.ch0 : st.lieu;
        else if (w.t === 'Mis') v = st.ch1; else if (w.t === 'Retirer') v = st.ch2;
        else if (w.t === 'Mot' || w.t === 'Index') v = st.txt;
        const off = { Lieu: 16, Mis: 16, Retirer: 16, Mot: 30, Index: 38 }[w.t] || 0;
        if (v) txt(pg, v, w.x + 2 + off, w.y, 7, false, cw({ x: w.x + 2 + off }));
      });
      if (e.type === 'case' && st.on && col.boxes[0]) txt(pg, 'X', col.boxes[0].x + 1, col.boxes[0].y + 0.5, 9, true);
      if ((e.type === 'cases' || e.type === 'cases_heure') && st.cases) st.cases.forEach((on, k) => { if (on && col.boxes[k]) txt(pg, 'X', col.boxes[k].x + 1, col.boxes[k].y + 0.5, 9, true); });
      if (e.type === 'cases_heure' && st.txt && col.boxes[0]) txt(pg, st.txt, col.boxes[0].x + 16, col.boxes[0].y + 1, 7, false, 50);
      if (e.type === 'heure_texte' && st.txt && !col.words.some((w) => w.t === 'Mot' || w.t === 'Index') && col.clock) txt(pg, st.txt, col.clock.x + 26, col.clock.y, 7, false, 190);
    });
  });
  if (gab.fin && d.fin && d.fin[0] && d.fin[0].t) txt(pages[gab.fin.page], d.fin[0].t, gab.fin.x, gab.fin.y - 0.5, 9, true);
  // signature + mention
  const last = pages[pages.length - 1];
  if (d.sigs && d.sigs.Signature) {
    const img = await doc.embedPng(d.sigs.Signature); const w = 120, hh = w * img.height / img.width;
    last.drawText('Signature CS :', { x: last.getWidth() - 270, y: 22 + hh / 2, size: 8, font: f, color: blue });
    last.drawImage(img, { x: last.getWidth() - 200, y: 14, width: w, height: hh });
  }
  last.drawText(clean('Rempli sur iPad le ' + new Date(p.updated).toLocaleString('fr-CH')), { x: 30, y: 10, size: 6.5, font: f, color: rgb(0.4, 0.4, 0.4) });
  // lignes en trop : pages en plus
  if (d.lignes.length > blocks.length) {
    const extra = Object.assign({}, p, { data: Object.assign({}, d, { lignes: d.lignes.slice(blocks.length) }) });
    const more = await PDFDocument.load(await genericPdf(extra, def, ' (suite)'));
    (await doc.copyPages(more, more.getPageIndices())).forEach((pg) => doc.addPage(pg));
  }
  return await doc.save();
}
async function genericPdf(p, def, suffix) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842, H = 595, M = 32; let pg, y;
  const newPage = () => { pg = doc.addPage([W, H]); y = H - M; };
  const ensure = (h) => { if (y - h < M) newPage(); };
  const t = (s, x, size, bold, color, maxW) => {
    s = clean(s); const font = bold ? fb : f; size = size || 9;
    if (maxW) while (s.length > 1 && font.widthOfTextAtSize(s, size) > maxW) s = s.slice(0, -1);
    pg.drawText(s, { x, y, size, font, color: color || rgb(0, 0, 0) });
  };
  const ln = (x1, x2) => pg.drawLine({ start: { x: x1, y: y - 3 }, end: { x: x2, y: y - 3 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
  newPage();
  const d = p.data, blue = rgb(0.05, 0.15, 0.55);
  t(def.titre + (suffix || ''), M, 16, true); y -= 18; t(def.code + (def.version ? '  ·  version du ' + def.version : ''), M, 9, false, rgb(0.35, 0.35, 0.35)); y -= 22;
  // en-tête
  const he = def.entete || [];
  for (let i = 0; i < he.length; i += 2) {
    ensure(16);
    [0, 1].forEach((k) => { const lab = he[i + k]; if (!lab) return; const x = M + k * 390; t(lab + ' :', x, 9, true); t(d.head[lab] || '', x + 150, 9, false, blue, 230); });
    ln(M, W - M); y -= 16;
  }
  const nm = d.names || {}; const roles = Object.keys(nm).filter((r) => nm[r]);
  if (roles.length) { y -= 4; ensure(14); t('Interlocuteurs : ' + roles.map((r) => r + ' : ' + nm[r]).join('   ·   '), M, 9, false, blue); y -= 18; }
  if (def.texte) { ensure(14); t(def.texte, M, 8.5); y -= 18; }
  if (def.tableau_chantiers) {
    ensure(20); t('Chantiers', M, 11, true); y -= 15;
    const cols = [['', 20], ['CS', 140], ['Voie', 90], ['Lieu du … au …', 200], ['Communication', 90], ['Annonce', 90], ['Fin', 90]];
    let x = M; cols.forEach((c) => { t(c[0], x, 8.5, true); x += c[1]; }); y -= 13;
    def.tableau_chantiers.chantiers.forEach((ch) => { const r = d.tab[ch] || {}; let x2 = M; ensure(13); [ch, r.cs, r.voie, r.lieu, r.com, r.ann, r.fin].forEach((v, k) => { t(v || '', x2, 9, k === 0, k ? blue : null, cols[k][1] - 6); x2 += cols[k][1]; }); ln(M, W - M); y -= 13; });
    y -= 8;
  }
  if (def.checklist) {
    ensure(20); t('Points de l’instruction', M, 11, true); y -= 16;
    def.checklist.forEach((c, i) => { ensure(14); t(d.check[i] ? '[X]' : '[  ]', M, 10, true, blue); t(c, M + 30, 9.5); y -= 15; });
    y -= 6;
  }
  if (def.ligne) {
    const E = def.ligne.etapes;
    d.lignes.forEach((l, i) => {
      ensure(40); y -= 6;
      const ttl = def.code === 'BLOCAGE' ? 'Machine ' + (i + 1) : def.ligne.titre + ' : ' + (l.titre || '—');
      t(ttl, M, 10.5, true); const cl = Object.entries(l.champs || {}).filter((x) => x[1]).map((x) => x[0] + ' : ' + x[1]).join('  ·  ');
      if (cl) { y -= 13; t(cl, M, 8.5, false, blue, W - 2 * M); }
      y -= 15;
      E.forEach((e, j) => {
        const st = (l.steps || {})[j] || {};
        const det = [];
        if (st.de || st.a) det.push('De ' + (st.de || '…') + ' à ' + (st.a || '…'));
        if (st.lieu) det.push('Lieu : ' + st.lieu);
        if (e.champs) e.champs.forEach((c, k) => { if (st['ch' + k]) det.push(c + ' : ' + st['ch' + k]); });
        if (e.cases) e.cases.forEach((c, k) => det.push((st.cases && st.cases[k] ? '[X] ' : '[  ] ') + c));
        if (e.type === 'case') det.push(st.on ? '[X] fait' : '[  ]');
        if (st.au) det.push(Object.entries(st.au).filter((x) => x[1]).map((x) => x[0] + ' ' + x[1]).join('  '));
        if (st.txt) det.push(st.txt);
        if (st.v) det.push(st.v);
        const qui = (e.qui || []).map((r) => nm[r] ? nm[r] + ' (' + r + ')' : r).join(' -> ');
        const rowH = e.type === 'signature' && st.sig ? 34 : 13;
        ensure(rowH);
        t(e.label, M + 10, 8.5, false, null, 220); t(st.t || '', M + 235, 9, true, blue); t(st.t ? qui : '', M + 275, 8, false, blue, 190); t(det.join('   '), M + 470, 8, false, blue, W - M - 470 - M);
        if (e.type === 'signature' && st.sig) S._sigq = (S._sigq || []).concat([{ pg, x: M + 235, y: y - 4, src: st.sig }]);
        ln(M + 10, W - M); y -= rowH;
      });
    });
  }
  (def.fin || []).forEach((e, j) => { ensure(20); y -= 8; t(e.label + ' :', M, 10, true); t((d.fin[j] || {}).t || '', M + 200, 10, true, blue); y -= 16; });
  // signatures
  for (const q of S._sigq || []) { const img = await doc.embedPng(q.src); const w = 70; q.pg.drawImage(img, { x: q.x, y: q.y, width: w, height: w * img.height / img.width }); }
  S._sigq = [];
  const sigs = Object.entries(d.sigs || {}).filter((x) => x[1]);
  if (sigs.length) {
    ensure(90); y -= 10; let x = M;
    for (const [lab, src] of sigs) { const img = await doc.embedPng(src); const w = 150, hh = w * img.height / img.width; t(lab + ' :', x, 9, true); pg.drawImage(img, { x, y: y - hh - 4, width: w, height: hh }); x += 260; }
    y -= 90;
  }
  doc.getPages().forEach((pp, i, a) => pp.drawText(clean(def.code + '  ·  rempli sur iPad le ' + new Date(p.updated).toLocaleString('fr-CH') + '  ·  page ' + (i + 1) + '/' + a.length), { x: M, y: 14, size: 7, font: f, color: rgb(0.4, 0.4, 0.4) }));
  return await doc.save();
}
function pdfName(p) {
  const c = chById(p.chantier);
  return (isoDay() + ' ' + p.code.replace(/[()/]/g, '').replace(/\s+/g, ' ') + (c ? ' ' + (c.NoChantier || c.Designation || '') : '')).replace(/[\\/:*?"<>|]/g, '').trim() + '.pdf';
}
ACT.finish = async () => {
  const p = S.cur; toast('Création du PDF…');
  try {
    const bytes = await buildPdf(p);
    p.pdf = new Blob([bytes], { type: 'application/pdf' }); p.pdfName = pdfName(p); p.status = 'fini'; p.updated = Date.now();
    await DB.put('protos', p);
    protoDone(p);
  } catch (e) { console.error(e); toast('Erreur PDF : ' + e.message); }
};
function protoDone(p) {
  sheet('<h2>PDF prêt ✓</h2><p class="muted" style="font-size:15px">' + esc(p.pdfName) + '</p><div class="col"><button class="btn dark big" data-act="sharePdf" data-arg="' + p.id + '">Enregistrer dans OneDrive / Imprimer / Envoyer</button><button class="btn big" data-act="viewPdf" data-arg="' + p.id + '">Voir le PDF</button><button class="btn" data-act="close">Continuer à modifier</button></div><p class="muted">« Enregistrer dans OneDrive » : choisis <b>Enregistrer dans Fichiers</b>, puis <b>OneDrive</b>. Pour imprimer : <b>Imprimer</b>.</p>');
}
ACT.sharePdf = async (id) => {
  const p = S.protos.find((x) => x.id === id); if (!p || !p.pdf) return;
  const file = new File([p.pdf], p.pdfName || 'protocole.pdf', { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: p.pdfName }); } catch (e) { /* annulé */ }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  }
};
ACT.viewPdf = (id) => { const p = S.protos.find((x) => x.id === id); closeSheet(); if (p && p.pdf) openViewer(p.pdf, p.pdfName, id); };

/* ---------- visionneuse PDF ---------- */
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
async function openViewer(blob, name, protoId) {
  const v = document.createElement('div'); v.className = 'viewer'; v.id = 'viewer';
  v.innerHTML = '<div class="vb"><button class="btn" data-act="vClose">← Retour</button><b style="flex:1;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(name) + '</b><button class="btn" data-act="vZoom" data-arg="-1" aria-label="Plus petit">−</button><button class="btn" data-act="vZoom" data-arg="1" aria-label="Plus grand">+</button><button class="btn" data-act="vShare">Partager / Imprimer</button></div><div class="pages" id="vpages"><div style="color:#fff">Chargement…</div></div>';
  document.body.appendChild(v);
  S.viewer = { blob, name, zoom: 1, doc: null };
  try {
    S.viewer.doc = await pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    drawPages();
  } catch (e) { $('#vpages').innerHTML = '<div style="color:#fff">Impossible d’afficher ce PDF : ' + esc(e.message) + '</div>'; }
}
async function drawPages() {
  const V = S.viewer, box = $('#vpages'); box.innerHTML = '';
  const wAvail = box.clientWidth - 32;
  for (let i = 1; i <= V.doc.numPages; i++) {
    const page = await V.doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = (wAvail / base.width) * V.zoom, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: scale * dpr });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; cv.style.width = vp.width / dpr + 'px'; cv.style.height = vp.height / dpr + 'px';
    box.appendChild(cv);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  }
}
ACT.vClose = () => { const v = $('#viewer'); if (v) v.remove(); S.viewer = null; };
ACT.vZoom = (d) => { S.viewer.zoom = Math.max(0.5, Math.min(4, S.viewer.zoom * (d > 0 ? 1.35 : 1 / 1.35))); drawPages(); };
ACT.vShare = async () => {
  const file = new File([S.viewer.blob], S.viewer.name.endsWith('.pdf') ? S.viewer.name : S.viewer.name + '.pdf', { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { /* annulé */ } }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); }
};
ACT.open = async (id) => { const f = await DB.get('files', id); if (f) openViewer(f.blob, f.name); };

/* =========================================================
   DOCUMENTS
   ========================================================= */
const CATS = { doc: 'Documents', plan: 'Plans de voies', template: 'Formulaires vierges', det: 'DET', dispo: 'Dispositifs', chdoc: 'Documents de chantier' };
function viewDocuments() {
  setTitle('Documents', 'Disponibles sans réseau');
  const cats = ['Tous'].concat(Array.from(new Set(S.files.map((f) => f.cat || CATS[f.kind]))));
  let list = S.files.filter((f) => S.docFiltre === 'Tous' || (f.cat || CATS[f.kind]) === S.docFiltre);
  if (!S.files.length) { $('#view').innerHTML = '<div class="card empty"><h2>Aucun document</h2><p>Ajoute tes PDF (interdictions, protocoles, plans de voies, DET, dispositifs) dans <b>Mettre à jour</b>.</p><button class="btn dark big" data-act="goto" data-arg="maj">Mettre à jour</button></div>'; return; }
  const groups = {};
  list.forEach((f) => { const g = f.cat || CATS[f.kind]; (groups[g] = groups[g] || []).push(f); });
  $('#view').innerHTML = '<div class="row">' + cats.map((c) => '<button class="chip' + (S.docFiltre === c ? ' on' : '') + '" data-act="docF" data-arg="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' +
    Object.keys(groups).sort().map((g) => '<div class="sectiont">' + esc(g) + '</div><div class="doclist">' + groups[g].sort((a, b) => a.name.localeCompare(b.name)).map((f) => {
      const c = f.key && chById(f.key);
      return '<div class="doc"><button style="all:unset;display:flex;flex-direction:column;gap:10px;cursor:pointer" data-act="open" data-arg="' + f.id + '"><div class="ic ' + (f.kind === 'plan' ? 'plan' : f.kind === 'template' ? 'proto' : '') + '">PDF</div><div class="dt">' + esc(f.name.replace(/\.pdf$/i, '')) + '</div></button><div class="row" style="justify-content:space-between"><span class="muted">' + esc(c ? (c.NoChantier || '') + ' ' + (c.Designation || '') : f.kind === 'template' ? f.key : '') + '</span><button class="btn ghost" style="min-height:40px;padding:0 10px" data-act="editFile" data-arg="' + f.id + '">Ranger</button></div></div>';
    }).join('') + '</div>').join('');
}
ACT.docF = (c) => { S.docFiltre = c; viewDocuments(); };
ACT.editFile = (id) => {
  const f = S.files.find((x) => x.id === id); S.editFile = f;
  sheet('<h2>Ranger ce document</h2><p class="muted">' + esc(f.name) + '</p>' + fileForm(f, 'ef') + '<div class="row"><button class="btn danger" data-act="delFile">Supprimer de l’iPad</button><div style="flex:1"></div><button class="btn" data-act="close">Annuler</button><button class="btn dark" data-act="saveFile">OK</button></div>');
};
function fileForm(f, pre) {
  const kinds = [['doc', 'Document (général)'], ['plan', 'Plan de voies'], ['dispo', 'Dispositif d’un chantier'], ['det', 'DET d’un chantier'], ['chdoc', 'Autre document de chantier'], ['template', 'Formulaire vierge officiel (pour remplir)']];
  return '<label class="f">Genre<select id="' + pre + 'k">' + kinds.map((k) => '<option value="' + k[0] + '"' + (f.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>').join('') + '</select></label>' +
    '<label class="f">Chantier ou formulaire lié<select id="' + pre + 'c"><option value="">— aucun —</option>' + S.defs.map((d) => '<option value="' + esc(d.code) + '"' + (f.key === d.code ? ' selected' : '') + '>Formulaire ' + esc(d.code) + '</option>').join('') + S.chantiers.map((c) => '<option value="' + esc(chKey(c)) + '"' + (f.key === chKey(c) ? ' selected' : '') + '>' + esc([c.NoChantier, c.Designation].filter(Boolean).join(' · ')) + '</option>').join('') + '</select></label>' +
    '<label class="f">Catégorie (Documents)<input id="' + pre + 'g" value="' + esc(f.cat || '') + '" placeholder="ex. Interdictions, Protocoles…"></label>';
}
ACT.saveFile = async () => { const f = S.editFile; f.kind = $('#efk').value; f.key = $('#efc').value; f.cat = $('#efg').value.trim(); await DB.put('files', f); closeSheet(); go(S.tab); toast('Rangé'); };
ACT.delFile = async (a, el) => {
  if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Sûr ? Toucher encore'; return; }
  await DB.del('files', S.editFile.id); S.files = S.files.filter((x) => x !== S.editFile); closeSheet(); go(S.tab); toast('Supprimé de l’iPad');
};

/* =========================================================
   HISTORIQUE
   ========================================================= */
function viewHistorique() {
  setTitle('Historique', 'Protocoles remplis sur cet iPad');
  const l = S.protos.slice().sort((a, b) => b.updated - a.updated);
  $('#view').innerHTML = l.length ? '<div class="col" style="max-width:1000px">' + l.map((p) => '<div class="card row" style="justify-content:space-between;padding:14px 16px"><div style="flex:1;min-width:220px">' + protoRow(p).replace('class="item"', 'class="item" style="border:0;padding:0"') + '</div>' + (p.pdf ? '<button class="btn" data-act="viewPdf" data-arg="' + p.id + '">Voir</button><button class="btn dark" data-act="sharePdf" data-arg="' + p.id + '">Partager / Imprimer</button>' : '') + '</div>').join('') + '</div>'
    : '<div class="card empty">Aucun protocole rempli pour l’instant.</div>';
}

/* =========================================================
   METTRE À JOUR (import depuis OneDrive via Fichiers)
   ========================================================= */
async function viewMaj() {
  setTitle('Mettre à jour', 'À faire au bureau, avec du réseau');
  let est = '';
  try { const e = await navigator.storage.estimate(); est = Math.round(e.usage / 1048576) + ' Mo utilisés'; } catch (e) { /* */ }
  const tpl = S.defs.map((d) => '<span class="badge ' + (hasTemplate(d.code) ? 'ok' : 'grey') + '">' + esc(d.code) + (hasTemplate(d.code) ? ' ✓' : '') + '</span>').join(' ');
  $('#view').innerHTML = '<div class="col" style="max-width:900px;gap:16px">' +
    '<div class="card col"><h2>1. Choisir les fichiers</h2><p style="margin:0">Touche le bouton, puis dans <b>Parcourir → OneDrive</b> va dans ton dossier <b>tableau de suivis de chantier</b>. Choisis <b>Chantiers_mobile.xlsx</b> et tous les PDF utiles (DET, dispositifs, plans, interdictions, formulaires). Tu peux en sélectionner plusieurs d’un coup avec « Sélectionner ».</p>' +
    '<label class="btn acc big" style="cursor:pointer;position:relative;overflow:hidden">Choisir des fichiers<input id="imp" type="file" multiple aria-label="Choisir des fichiers" style="position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:200px;cursor:pointer"></label>' +
    '<div id="impRes"></div></div>' +
    '<div class="card col"><h2>Comment l’appli range les PDF</h2><div class="muted" style="font-size:14px;line-height:1.5">• Le nom contient le <b>n° de chantier, de dispositif ou de DET</b> → rattaché à ce chantier. Avec « DET » dans le nom → bouton « Ouvrir la DET » ; avec « dispo » → « Ouvrir le dispositif » ; avec « plan » → plan.<br>• Le nom contient <b>F-SV 0040…0046</b> ou « blocage » → formulaire vierge officiel, utilisé pour créer le PDF rempli.<br>• Le reste va dans Documents. Tu peux toujours corriger avec « Ranger ».</div><div>' + tpl + '</div></div>' +
    '<div class="card col"><h2>Réglages</h2><div class="grid2"><label class="f">Mon nom (CS)<input data-set="nom" value="' + esc(S.set.nom) + '"></label><label class="f">Mon téléphone<input data-set="tel" inputmode="tel" value="' + esc(S.set.tel) + '"></label></div>' +
    '<div class="muted">' + S.chantiers.length + ' chantiers · ' + S.files.length + ' documents · ' + S.protos.length + ' protocoles · ' + est + ' · version ' + VERSION + '<br>© 2026 Jean-Marc Cudrig – Tous droits réservés</div>' +
    '<div class="row"><button class="btn" data-act="exportAll">Sauvegarder les protocoles (fichier)</button><button class="btn" data-act="forceUpd">Forcer la mise à jour de l\u2019appli</button><button class="btn danger" data-act="wipe">Tout effacer de l’iPad</button></div></div></div>';
  $('#imp').addEventListener('change', (e) => importFiles(Array.from(e.target.files)));
}
async function importFiles(files) {
  const res = []; let nCh = null;
  for (const file of files) {
    const n = file.name;
    if (/\.xls[xm]?$/i.test(n)) {
      try { nCh = await importXlsx(file); res.push({ name: n, info: nCh + ' chantiers chargés' }); } catch (e) { res.push({ name: n, info: 'Erreur : ' + e.message }); }
      continue;
    }
    if (!/\.pdf$/i.test(n) && file.type !== 'application/pdf') { res.push({ name: n, info: 'ignoré (ni PDF ni Excel)' }); continue; }
    const g = guess(n);
    const old = S.files.find((f) => f.name === n);
    const rec = { id: old ? old.id : uid(), name: n, kind: g.kind, key: g.key, cat: g.cat, size: file.size, added: Date.now(), blob: file.slice(0, file.size, 'application/pdf') };
    if (g.kind === 'template') S.files.filter((f) => f.kind === 'template' && f.key === g.key && f.id !== rec.id).forEach((f) => { f.kind = 'doc'; f.cat = 'Formulaires (anciens)'; DB.put('files', f); });
    await DB.put('files', rec);
    if (old) Object.assign(old, rec); else S.files.push(rec);
    res.push({ name: n, id: rec.id, info: describe(rec) });
  }
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* */ }
  $('#impRes').innerHTML = '<h3 style="margin-top:8px">Résultat</h3>' + res.map((r) => '<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:8px 0"><span style="flex:1;min-width:200px;overflow-wrap:anywhere">' + esc(r.name) + '<br><span class="muted">' + esc(r.info) + '</span></span>' + (r.id ? '<button class="btn ghost" data-act="editFile" data-arg="' + r.id + '">Ranger</button>' : '') + '</div>').join('');
  toast(files.length + ' fichier(s) importé(s)');
}
function describe(f) {
  const c = chById(f.key);
  if (f.kind === 'template') return 'Formulaire vierge ' + f.key;
  if (c) return (CATS[f.kind] || f.kind) + ' · chantier ' + (c.NoChantier || '') + ' ' + (c.Designation || '');
  return f.cat || CATS[f.kind];
}
function guess(name) {
  const n = norm(name);
  const fsv = n.match(/f ?sv ?0?04([0-6])/);
  if (fsv) {
    let code = 'F-SV 004' + fsv[1];
    if (fsv[1] === '6') code += /2 ?2|22\b|partie 2|\b2 2\b/.test(n) ? ' (2/2)' : ' (1/2)';
    if (defOf(code)) return { kind: 'template', key: code };
  }
  if (/blocage/.test(n)) return { kind: 'template', key: 'BLOCAGE' };
  // chantier ?
  const digits = (s) => String(s || '').replace(/[^0-9a-z]/gi, '').toLowerCase();
  const flat = n.replace(/ /g, '');
  let ch = null;
  for (const c of S.chantiers) {
    for (const v of [c.NoChantier, c.NoDispo, c.DET]) { const d = digits(v); if (d.length >= 3 && flat.includes(d)) { ch = c; break; } }
    if (ch) break;
  }
  const kind = /\bdet\b/.test(n) ? 'det' : /dispo/.test(n) ? 'dispo' : /plan/.test(n) ? 'plan' : null;
  if (ch) return { kind: kind || 'chdoc', key: chKey(ch) };
  if (kind === 'plan') return { kind: 'plan', key: '', cat: 'Plans de voies' };
  const cat = /interdiction/.test(n) ? 'Interdictions' : /check|protocole|instruction|minimel/.test(n) ? 'Protocoles et instructions' : /urgence|alarme|secours/.test(n) ? 'Urgence' : 'Documents';
  return { kind: kind || 'doc', key: '', cat };
}
const COLS = [['Etat','état'],['NoChantier','n° chantier (tiers)'],['NoDispo','n° dispositif'],['Designation','désignation'],['Type','type'],['Mode','mode de sécurité'],['Troncon','tronçon'],['Du','du (gare / voie / pv)'],['Au','au (gare / voie / pv)'],['KmDu','km du'],['KmAu','km au'],['Intervalle','intervalle (sem. / we)'],['Entreprise','entreprise'],['Commettant','commettant'],['DS','ds'],['NatelDS','natel ds'],['CS','cs'],['TelCS','tél. cs'],['Protecteur','protecteur'],['TelProt','tél. protecteur'],['CTR','ctr'],['TelCTR','tél. ctr'],['Coordinateur','coordinateur'],['Centrale','centrale ce / rtf'],['Debut','début'],['Fin','fin'],['Semaine','semaine'],['JN','j / n'],['Chevauchement','chevauchement (même tronçon)'],['Coordination','coordination'],['DET','n° det'],['Declenchement','déclen- chement'],['InstrDate','date'],['InstrHeure','heure'],['InstrLieu','lieu'],['Remarques','remarques']];
function cellTxt(c) {
  if (!c) return '';
  if (c.t === 'd' || (c.t === 'n' && c.z && /[dmy]/i.test(c.z) && !/h/i.test(c.z))) { const d = c.t === 'd' ? c.v : XLSX.SSF.parse_date_code(c.v); if (d) return c.t === 'd' ? pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() : pad2(d.d) + '.' + pad2(d.m) + '.' + d.y; }
  return String(c.w != null ? c.w : c.v != null ? c.v : '').trim();
}
async function importXlsx(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!buf.length) throw new Error('le fichier est vide (pas encore téléchargé de OneDrive ? ouvre-le une fois dans l’app OneDrive puis réessaie)');
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b, isCfb = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
  if (isCfb) {
    const txt = new TextDecoder('utf-16le').decode(buf.slice(0, Math.min(buf.length, 400000)));
    if (/EncryptedPackage|DataSpaces|DRMEncrypted/.test(txt)) throw new Error('ce fichier est PROTÉGÉ (étiquette de confidentialité / chiffrement de l\u2019entreprise). L\u2019appli ne peut pas l\u2019ouvrir. Il faut une copie non protégée (voir message de Claude).');
  }
  if (new TextDecoder().decode(buf.slice(0, 64)).includes('MSMAMARPCRYPT')) throw new Error('ce fichier est PROTÉGÉ par l\u2019entreprise (Intune). L\u2019appli n\u2019a pas le droit de l\u2019ouvrir : c\u2019est voulu par l\u2019informatique. Voir le message de Claude.');
  if (!isZip && !isCfb) {
    const head = new TextDecoder().decode(buf.slice(0, 120)).replace(/[^\x20-\x7e\u00a0-\u024f]/g, '·');
    throw new Error('ce n\u2019est pas un vrai fichier Excel (début : « ' + head.slice(0, 80) + ' », ' + buf.length + ' octets)');
  }
  const wb = XLSX.read(buf, { type: 'array', cellDates: false, cellText: true });
  const n2 = (s) => norm(s).replace(/ /g, '');
  const byKey = {}, byLab = {};
  COLS.forEach(([k, l]) => { byKey[n2(k)] = k; byLab[n2(l)] = k; });
  const diag = [];
  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn]; if (!ws['!ref']) { diag.push(sn + ' (vide)'); continue; }
    const rg = XLSX.utils.decode_range(ws['!ref']);
    // si la plage déclarée est trop petite, l'élargir aux cellules présentes
    Object.keys(ws).forEach((a) => { if (a[0] === '!') return; const c = XLSX.utils.decode_cell(a); if (c.r > rg.e.r) rg.e.r = c.r; if (c.c > rg.e.c) rg.e.c = c.c; });
    let hr = -1, map = {};
    for (let r = rg.s.r; r <= Math.min(rg.e.r, rg.s.r + 40) && hr < 0; r++) {
      const m = {}; let hit = 0;
      for (let c = rg.s.c; c <= Math.min(rg.e.c, 200); c++) {
        const t = n2(cellTxt(ws[XLSX.utils.encode_cell({ r, c })])); if (!t) continue;
        const k = byKey[t] || byLab[t];
        if (k && m[k] == null) { m[k] = c; hit++; }
      }
      if ((m.Designation != null || m.NoChantier != null) && hit >= 3) { hr = r; map = m; }
    }
    if (hr < 0) {
      const seen = [];
      for (let r = rg.s.r; r <= Math.min(rg.e.r, rg.s.r + 2); r++) for (let c = rg.s.c; c <= Math.min(rg.e.c, rg.s.c + 5); c++) { const t = cellTxt(ws[XLSX.utils.encode_cell({ r, c })]); if (t) seen.push(XLSX.utils.encode_cell({ r, c }) + '=' + t.slice(0, 18)); }
      diag.push(sn + ' : en-têtes non trouvés (plage ' + ws['!ref'] + ', début : ' + (seen.join(' | ') || 'rien') + ')'); continue;
    }
    const out = [];
    for (let r = hr + 1; r <= rg.e.r; r++) {
      const o = {}; let any = false;
      for (const k in map) { const v = cellTxt(ws[XLSX.utils.encode_cell({ r, c: map[k] })]); if (v) { o[k] = v; any = true; } }
      if (any && (o.Designation || o.NoChantier || o.NoDispo)) out.push(o);
    }
    if (out.length) {
      S.chantiers = out; await DB.put('kv', out, 'chantiers'); await DB.put('kv', new Date().toISOString(), 'majDate');
      return out.length;
    }
    diag.push(sn + ' : en-têtes trouvés ligne ' + (hr + 1) + ' mais 0 ligne remplie (plage ' + ws['!ref'] + ')');
  }
  throw new Error('aucun chantier trouvé. Détail : ' + (diag.join(' ; ') || 'aucune feuille'));
}
ACT.forceUpd = async () => {
  toast('Mise à jour de l\u2019appli…');
  try { const regs = await navigator.serviceWorker.getRegistrations(); for (const r of regs) await r.unregister(); } catch (e) { /* */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch (e) { /* */ }
  location.replace(location.pathname + '?v=' + Date.now());
};
ACT.wipe = async (a, el) => {
  if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Sûr ? Toucher encore pour TOUT effacer'; return; }
  await DB.clear('files'); await DB.clear('protos'); await DB.clear('kv');
  S.files = []; S.protos = []; S.chantiers = []; S.set = { nom: '', tel: '', noms: [] }; go('maj'); toast('Tout est effacé');
};
ACT.exportAll = async () => {
  const list = [];
  for (const p of S.protos) { const q = Object.assign({}, p); delete q.pdf; list.push(q); }
  const blob = new Blob([JSON.stringify({ version: VERSION, date: new Date().toISOString(), protos: list }, null, 1)], { type: 'application/json' });
  const file = new File([blob], 'sauvegarde-protocoles-' + isoDay() + '.json', { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { /* */ } }
  else { const a2 = document.createElement('a'); a2.href = URL.createObjectURL(file); a2.download = file.name; a2.click(); }
};

/* ---------- démarrage ---------- */
(async function start() {
  try {
    await DB.open();
    const [defs, gab] = await Promise.all([fetch('protocoles.json').then((r) => r.json()), fetch('gabarits.json').then((r) => r.json()).catch(() => ({}))]);
    S.defs = defs.formulaires; S.gab = gab;
    S.chantiers = (await DB.get('kv', 'chantiers')) || [];
    S.set = Object.assign(S.set, (await DB.get('kv', 'set')) || {});
    S.files = await DB.all('files'); S.protos = await DB.all('protos');
  } catch (e) { $('#view').innerHTML = '<div class="card">Erreur au démarrage : ' + esc(e.message) + '</div>'; return; }
  go(S.chantiers.length ? 'chantiers' : 'maj');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
})();
