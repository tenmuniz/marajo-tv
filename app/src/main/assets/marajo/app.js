/* =====================================================================
   Marajó TV — versão web
   Xtream Codes + M3U, player HLS, navegação por controle (setas/Enter).
   Tudo passa por /proxy e /hls (serve.py) para furar o CORS do servidor.
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);

/* versão deste app — comparada com a última release do GitHub */
// dentro do APK a versão vem do app (MarajoServidor injeta); no navegador é esta
const VERSAO = (typeof window !== 'undefined' && window.__MARAJO_VERSAO__) || '0.1.0';
const REPO_ATUALIZACAO = 'tenmuniz/marajo-tv';
const P = '/proxy?u=';
const H = '/hls?u=';
const enc = encodeURIComponent;

const LS = {
  get(k, d) { try { const v = localStorage.getItem('marajo.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('marajo.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('marajo.' + k); } catch {} },
};

let CFG = LS.get('cfg2', null);
(function migraConfig() {
  const antigo = LS.get('cfg', null);
  if (!CFG && antigo && antigo.mode === 'demo') CFG = { mode: 'demo', servers: [] };
  else if (!CFG && antigo) {
    CFG = {
      mode: antigo.mode || 'xtream',
      servers: [antigo.mode === 'm3u'
        ? { id: 's1', name: 'Lista M3U', m3u: antigo.m3u, on: true }
        : { id: 's1', name: 'Servidor 1', url: antigo.url, user: antigo.user, pass: antigo.pass, on: true }],
    };
    LS.set('cfg2', CFG);
  }
  if (CFG && !Array.isArray(CFG.servers) && CFG.url) {
    CFG = { mode: 'xtream', servers: [{ id: 's1', name: 'Servidor 1', url: CFG.url, user: CFG.user, pass: CFG.pass, on: true }] };
    LS.set('cfg2', CFG);
  }
  if (CFG && CFG.mode === 'demo') CFG = { mode: 'demo', servers: [] };
})();
const ACCENTS = ['#477D73', '#5B7C99', '#B08A5A', '#A25B5B', '#8A9490'];
let ACCENT = LS.get('accent', '#477D73');
if (!ACCENTS.includes(ACCENT)) ACCENT = '#477D73';   // accent antigo (turquesa neon) volta ao padrão
let LAYOUT = LS.get('layout', 'stage');
let MENU = LS.get('menu', 'names');
const TUNE_DEF = { title: 54, card: 138, radius: 8, gap: 14, rail: 96, desc: 3, railw: 212, dim: 0, ratio: '2/3' };
let TUNE = LS.get('tune3', { ...TUNE_DEF });
let TOG = LS.get('toggles', { clock: true, chips: true, desc: true, rating: true,
  rows: { cont: true, fav: true, live: true, movies: true, series: true } });

let FAV = new Set(LS.get('fav', []));
let CONT = LS.get('cont', {});
/* sinopses que já vieram do servidor (a página do título guarda aqui, o banner reaproveita) */
const SINOPSES = {};
const SINOPSES_BUSY = new Set();

/* busca a sinopse só do título em destaque, uma vez, e troca só o parágrafo */
async function puxaSinopse(it) {
  if (!it || CFG.mode !== 'xtream' || it.kind === 'live') return;
  const k = key(it);
  if (SINOPSES[k] || SINOPSES_BUSY.has(k)) return;
  const srv = servidorPorId(it.s);
  if (!srv) return;
  SINOPSES_BUSY.add(k);
  try {
    const r = it.kind === 'series'
      ? await jget(apiUrlSrv(srv, 'get_series_info', '&series_id=' + it.id))
      : await jget(apiUrlSrv(srv, 'get_vod_info', '&vod_id=' + it.id));
    const inf = (r && r.info) || {};
    const plot = (inf.plot || inf.description || '').trim();
    if (!plot) return;
    SINOPSES[k] = plot;
    const p = document.querySelector('#hero .desc');
    if (p && S.section === 'home' && !S.detail) p.textContent = plot;
  } catch { /* sem sinopse, fica a frase curta */ }
}

const S = {
  section: 'home',
  cat: { live: '', movies: '', series: '' },
  cats: { live: [], movies: [], series: [] },
  live: [], movies: [], series: [],
  loading: false,
  stack: [],          // pilha de telas (para o Esc voltar)
  detail: null,       // página do título aberta
  focus: null,
};


/* ===================== VÁRIOS SERVIDORES =====================
   O catálogo é a UNIÃO dos servidores: o mesmo filme aparece uma vez só,
   com o servidor 1 como principal e os outros como reserva. Se não tocar
   num, o player pula sozinho para o próximo que tem aquele título.      */

function slug(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(4k|uhd|hd|sd|fhd|fullhd|h265|hevc|dublado|legendado|dub|leg)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
function anoDe(nome) {
  const m = String(nome || '').match(/\((19|20)\d{2}\)/);
  return m ? m[0].replace(/[()]/g, '') : '';
}
const chaveDedup = (it) => slug(it.n).slice(0, 70) + '|' + anoDe(it.n);

function servidores() {
  return (CFG && Array.isArray(CFG.servers) ? CFG.servers : []).filter(s => s.on !== false);
}
function servidorPorId(id) {
  return (CFG.servers || []).find(s => s.id === id) || null;
}

/* junta listas de servidores, sem repetir título */
function mergeListas(pares) {
  const mapa = new Map();
  for (const [srv, itens] of pares) {
    for (const it of itens) {
      const k = chaveDedup(it);
      const existente = mapa.get(k);
      if (!existente) {
        mapa.set(k, Object.assign({}, it, { s: srv.id, alts: [] }));
      } else {
        existente.alts.push({ s: srv.id, id: it.id, ext: it.ext, n: it.n });
      }
    }
  }
  return [...mapa.values()];
}

/* ---- endereços do servidor ---------------------------------------------
   Um servidor pode ter VÁRIOS endereços (espelhos). A ordem é a que está
   escrita na configuração; o app guarda em `atual` o último que respondeu e
   começa por ele nas próximas vezes.                                        */
function normalizaBase(u) {
  return String(u || '').trim().replace(/\/+$/, '');
}
function basesDe(srv) {
  if (!srv) return [];
  let lista = (Array.isArray(srv.urls) ? srv.urls : []).map(normalizaBase).filter(Boolean);
  if (!lista.length && srv.url) lista = [normalizaBase(srv.url)];
  if (srv.atual && lista.includes(srv.atual)) return [srv.atual, ...lista.filter(u => u !== srv.atual)];
  return lista;
}
function baseAtual(srv) { return basesDe(srv)[0] || ''; }

function apiUrlNaBase(srv, base, act, extra = '') {
  let u = `${base}/player_api.php?username=${enc(srv.user)}&password=${enc(srv.pass)}`;
  if (act) u += `&action=${act}`;
  return u + extra;
}
function apiUrlSrv(srv, act, extra = '') {
  return apiUrlNaBase(srv, baseAtual(srv), act, extra);
}

/* pede à API tentando cada endereço; o que responder vira o preferido */
async function pedeApi(srv, act, extra = '', ms = 60000) {
  const bases = basesDe(srv);
  if (!bases.length) throw new Error('nenhum servidor ligado');
  let ultimo = null;
  for (const b of bases) {
    try {
      const r = await jget(apiUrlNaBase(srv, b, act, extra), ms);
      if (r && typeof r === 'object' && r.error && !r.user_info) {
        // o painel recusou com uma explicação própria — ela vale mais que "erro"
        throw Object.assign(new Error(String(r.reason || r.error)), { detalhe: String(r.reason || r.error) });
      }
      if (srv.atual !== b) { srv.atual = b; srv.url = b; LS.set('cfg2', CFG); }
      return r;
    } catch (e) { ultimo = e; }
  }
  throw ultimo || new Error('nenhum endereço do servidor respondeu');
}

/* ------------------------------ rede ------------------------------ */
async function jget(url, ms = 60000) {
  // sem prazo, um servidor fora do ar segura a tela até o navegador desistir
  const ctl = new AbortController();
  const relogio = setTimeout(() => ctl.abort(), ms);
  let r;
  try {
    r = await fetch(P + enc(url), { cache: 'no-store', signal: ctl.signal });
  } catch (e) {
    clearTimeout(relogio);
    if (e && e.name === 'AbortError') {
      throw Object.assign(new Error('demorou mais de ' + Math.round(ms / 1000) + 's para responder'), { status: 0, detalhe: 'timeout' });
    }
    throw e;
  }
  clearTimeout(relogio);
  if (!r.ok) {
    // o /proxy devolve {"error": "..."} com o motivo real (DNS, 403, queda)
    let detalhe = '';
    try { const j = await r.json(); detalhe = String((j && j.error) || ''); } catch {}
    const e = new Error('HTTP ' + r.status + (detalhe ? ' — ' + detalhe : ''));
    e.status = r.status;
    e.detalhe = detalhe;
    throw e;
  }
  const t = await r.text();
  try { return JSON.parse(t); } catch { throw new Error('resposta não é JSON'); }
}

/* traduz a falha de um endereço para algo que o cliente entenda */
function motivoFalha(e) {
  const s = Number(e && e.status) || 0;
  const d = String((e && e.detalhe) || '');
  if (/timeout|demorou mais/i.test(d + ' ' + String(e && e.message))) {
    return 'o servidor demorou demais para responder';
  }
  if (/getaddrinfo|name or service not known|nodename|no address/i.test(d)) {
    return 'esse endereço não existe (o DNS não encontrou o domínio)';
  }
  if (s === 403) return 'o servidor recusou o acesso (403) — bloqueio de firewall/Cloudflare no endereço';
  if (s === 401 || s === 407) return 'acesso pedido com senha (401)';
  if (s === 404) return 'nada nesse caminho (404)';
  if (s >= 500) return 'o servidor não respondeu';
  return (e && e.message) || 'falhou';
}

/* o servidor de um item: o dele, ou o primeiro ligado (vale para catálogo e EPG) */
function srvDoItem(it) {
  return (it && servidorPorId(it.s)) || servidores()[0] || null;
}

function apiUrl(act, extra = '', srv = null) {
  const s = srv || servidores()[0];
  if (!s || !basesDe(s).length) throw new Error('nenhum servidor ligado');
  return apiUrlSrv(s, act, extra);
}

const api = {
  info: (srv) => pedeApi(srv || servidores()[0], ''),
  liveCats: (srv) => pedeApi(srv || servidores()[0], 'get_live_categories'),
  liveStreams: (srv) => pedeApi(srv || servidores()[0], 'get_live_streams'),
  vodCats: (srv) => pedeApi(srv || servidores()[0], 'get_vod_categories'),
  vodStreams: (srv) => pedeApi(srv || servidores()[0], 'get_vod_streams'),
  seriesCats: (srv) => pedeApi(srv || servidores()[0], 'get_series_categories'),
  seriesList: (srv) => pedeApi(srv || servidores()[0], 'get_series'),
  seriesInfo: (id, srv, ms) => pedeApi(srv || servidores()[0], 'get_series_info', '&series_id=' + id, ms || 12000),
  vodInfo: (id, srv, ms) => pedeApi(srv || servidores()[0], 'get_vod_info', '&vod_id=' + id, ms || 12000),
};

function streamUrl(it, alvo) {
  const a = alvo || { s: it.s, id: it.id, ext: it.ext };
  const srv = servidorPorId(a.s) || servidores()[0];
  if (!srv) return '';
  const b = baseAtual(srv);
  const ext = a.ext || it.ext || 'mp4';
  if (it.kind === 'live') return `${b}/live/${srv.user}/${srv.pass}/${a.id}.m3u8`;
  if (it.kind === 'movie') return `${b}/movie/${srv.user}/${srv.pass}/${a.id}.${ext}`;
  return `${b}/series/${srv.user}/${srv.pass}/${a.id}.${ext}`;
}

/* todos os lugares onde este título existe: principal + reservas */
function fontes(it) {
  const lista = [{ s: it.s, id: it.id, ext: it.ext, n: it.n }];
  (it.alts || []).forEach(a => lista.push(a));
  return lista;
}

/* --------------------------- normalização -------------------------- */
const clean = (s) => (s || '').replace(/^\s*[\| ]+\s*/, '');
const item = (o) => ({
  id: o.id, kind: o.kind, n: clean(o.n),
  img: o.img || '', cat: o.cat || '', rating: o.rating || '', ext: o.ext || '',
});

function normLive(a) {
  return (a || []).map(s => Object.assign(item({
    id: s.stream_id, kind: 'live', n: s.name, img: s.stream_icon, cat: String(s.category_id || ''),
  }), { num: s.num || '', epg: s.epg_channel_id || '' }));
}
function normVod(a) {
  a = a || [];
  return ((a || []).map(s => item({
    id: s.stream_id, kind: 'movie', n: s.name, img: s.stream_icon,
    cat: String(s.category_id || ''), rating: s.rating, ext: s.container_extension,
  }))).map((x, i) => Object.assign(x, { added: (a[i] && a[i].added) || 0 }));
}
function normSeries(a) {
  a = a || [];
  return ((a || []).map(s => item({
    id: s.series_id, kind: 'series', n: s.name, img: s.cover,
    cat: String(s.category_id || ''), rating: s.rating,
  }))).map((x, i) => Object.assign(x, { added: (a[i] && a[i].added) || 0 }));
}

/* Enche a Home com fileiras de gênero conforme o painel responde (uma por vez,
   para não derrubar o servidor do cliente com 20 pedidos ao mesmo tempo). */
async function loadGenreRows() {
  if (CFG.mode !== 'xtream') return;
  const cats = (S.cats.movies || []).filter(c => c.id).slice(0, 5);
  for (const c of cats) {
    await ensureKind('movies', c.id);
    if (S.section === 'home' && !S.detail) render();
  }
  const sc = (S.cats.series || []).filter(c => c.id).slice(0, 3);
  for (const c of sc) {
    await ensureKind('series', c.id);
    if (S.section === 'home' && !S.detail) render();
  }
}

/* ------------------------------ demo ------------------------------ */
function demoData() {
  const g = (a, b, t) => `linear-gradient(140deg,${a},${b})`;
  const hues = [['#1B2729', '#0B0F10'], ['#232A2C', '#0C1011'], ['#2A2622', '#100E0D'],
                ['#1E262A', '#0A0D0E'], ['#272226', '#0E0C0D'], ['#1F2A24', '#0A0F0C']];
  const mk = (kind, n, i) => ({
    id: 1000 + i, kind, n, img: '', cat: String((i % 3) + 1), rating: (7 + (i % 3) * 0.6).toFixed(1),
    ext: 'mp4', g: g(...hues[i % hues.length]),
  });
  const nomes = {
    movie: ['A Travessia', 'Maré Alta', 'Noite de Breu', 'O Último Porto', 'Ilha Grande',
            'Vozes do Rio', 'Areia Preta', 'Cinza e Sal', 'A Margem', 'Canoa Quebrada'],
    series: ['Raízes', 'Sangue de Búfalo', 'Foz', 'Casa de Farinha', 'Vigia'],
    live: ['CINEMA 4K', 'ESPORTES HD', 'NOTÍCIAS 24H', 'INFANTIL', 'DOCUMENTÁRIO', 'MÚSICA',
           'CANAIS ABERTOS', 'FILMES AÇÃO', 'SÉRIES CLÁSSICAS', 'REGIONAL',
           'ESPN', 'SPORTV', 'SPORTV 2', 'PREMIERE', 'TNT SPORTS', 'BAND SPORTS', 'COMBATE'],
  };
  return {
    live: nomes.live.map((n, i) => mk('live', n, i)),
    movies: nomes.movie.map((n, i) => mk('movie', n, i)),
    series: nomes.series.map((n, i) => mk('series', n, i)),
    cats: {
      live: [{ id: '1', n: 'Todos' }, { id: '2', n: 'Canais HD' }, { id: '3', n: 'Regionais' }],
      movies: [{ id: '1', n: 'Todos' }, { id: '2', n: 'Lançamentos' }, { id: '3', n: 'Ação' }],
      series: [{ id: '1', n: 'Todos' }, { id: '2', n: 'Drama' }, { id: '3', n: 'Suspense' }],
    },
  };
}

/* ------------------- carregamento sob demanda -------------------
   Painel grande devolve dezenas de milhares de filmes numa resposta só; o
   proxy estoura o tempo e a lista vinha vazia (era o "só ao vivo funciona").
   Agora filmes e séries são buscados POR CATEGORIA, com cache.            */
const CACHE = { live: new Map(), movies: new Map(), series: new Map() };
const KIND_API = { movies: 'get_vod_streams', series: 'get_series' };

async function ensureKind(kind, catId, opts = {}) {
  if (kind === 'live' || CFG.mode !== 'xtream') return null;
  const k = catId || '';
  if (CACHE[kind].has(k)) return CACHE[kind].get(k);

  const servs = (S.ativos && S.ativos.length ? S.ativos : servidores());
  const cat = (S.cats[kind] || []).find(c => String(c.id) === String(k));
  const nome = kind === 'movies' ? 'filmes' : 'séries';
  if (!opts.quieto) setLegend(`carregando ${nome}${k ? ' · ' + (cat ? cat.n : '') : ' (todos — pode demorar)'}…`);

  const pares = [];
  await Promise.all(servs.map(async s => {
    const idNoSrv = cat && cat.ids ? cat.ids[s.id] : null;
    // sem id desta categoria nesse servidor: ele não tem nada a somar aqui
    if (k && !idNoSrv) return;
    try {
      const extra = idNoSrv ? '&category_id=' + enc(idNoSrv) : '';
      const raw = await jget(apiUrlSrv(s, KIND_API[kind], extra));
      const lista = kind === 'movies' ? normVod(raw) : normSeries(raw);
      pares.push([s, lista]);
    } catch (e) {
      if (!opts.quieto) setLegend(`"${s.name}" falhou em ${nome}: ${e.message}`);
    }
  }));

  const lista = mergeListas(pares);
  CACHE[kind].set(k, lista);
  // toda categoria que chega engorda o catálogo completo (é ele que a busca usa)
  guardaNoCatalogo(kind, lista);
  if (!opts.quieto) setLegend(`${nome}: ${lista.length} itens${pares.length > 1 ? ` de ${pares.length} servidores` : ''}`);
  return lista;
}

/* ---------------------- catálogo completo ----------------------
   O painel entrega filmes e séries POR CATEGORIA. Antes o app baixava só as
   cinco primeiras e a busca enxergava uma categoria só — era por isso que um
   título visto na Home "sumia" na hora de procurar (caso Os Goonies).
   Agora, depois de conectar, todas as categorias são baixadas em segundo
   plano e fundidas numa lista única, sem repetir título.                 */
const TUDO = { movies: new Map(), series: new Map() };
const CARGA = {
  movies: { feitas: 0, total: 0, on: false, erro: '' },
  series: { feitas: 0, total: 0, on: false, erro: '' },
};

function guardaNoCatalogo(kind, lista) {
  const mapa = TUDO[kind];
  for (const it of (lista || [])) {
    const k = chaveDedup(it);
    const ex = mapa.get(k);
    if (!ex) { mapa.set(k, it); continue; }
    // mesmo título que já veio de outro servidor (ou de outra categoria): vira reserva
    if (!ex.alts) ex.alts = [];
    const mesmo = String(ex.id) === String(it.id) && ex.s === it.s;
    const jaTem = ex.alts.some(a => a.s === it.s && String(a.id) === String(it.id));
    if (!mesmo && !jaTem) ex.alts.push({ s: it.s, id: it.id, ext: it.ext, n: it.n });
  }
  const cheia = [...mapa.values()];
  if (kind === 'movies') S.movies = cheia; else S.series = cheia;
  return cheia.length;
}

async function carregaTudo(kind) {
  const st = CARGA[kind];
  if (CFG.mode !== 'xtream' || st.on) return;
  const ids = (S.cats[kind] || []).filter(c => c.id).map(c => String(c.id));
  if (!ids.length) return;
  st.on = true; st.total = ids.length; st.feitas = 0; st.erro = '';

  const nome = kind === 'movies' ? 'filmes' : 'séries';
  const fila = ids.slice();
  // três de cada vez: rápido sem afogar o painel do cliente
  const opera = async () => {
    while (fila.length) {
      const id = fila.shift();
      try { await ensureKind(kind, id, { quieto: true }); }
      catch (e) { st.erro = String((e && e.message) || e); }
      st.feitas++;
      if (st.feitas % 2 === 0 || !fila.length) {
        setLegend(`catálogo · ${nome} ${st.feitas}/${st.total} categorias · ${TUDO[kind].size} títulos`);
        // o contador do rodapé sobe na frente do cliente: dá para ver o catálogo enchendo
        setOnline(`${S.nomes || 'conectado'} · ${S.live.length} canais · ${TUDO.movies.size} filmes · ${TUDO.series.size} séries`);
        if (S.section === 'home' && !S.detail) render();
        if (S.section === kind) render();   // a tela de filmes acompanha o carregamento
      }
    }
  };
  try {
    await Promise.all([opera(), opera()]);
  } finally {
    st.on = false;   // nunca deixa a tela presa em "carregando"
  }
  if (!TUDO[kind].size) {
    setLegend(`${nome}: o servidor não devolveu os títulos${st.erro ? ' — ' + st.erro : ''}`);
  } else {
    setLegend(`catálogo completo: ${TUDO.movies.size} filmes · ${TUDO.series.size} séries`);
  }
  setOnline(`${S.nomes || 'conectado'} · ${S.live.length} canais · ${TUDO.movies.size} filmes · ${TUDO.series.size} séries`);
  if (S.section === 'home' && !S.detail) render();
  if (S.section === 'movies' || S.section === 'series') render();
}


/* ============================ EPG ============================
   Programação do canal pelo próprio painel (get_short_epg).
   Carrega sob demanda e fica em cache: 2164 canais de uma vez é inviável. */
const EPG = new Map();

/* o painel manda o texto do EPG em base64. atob() devolve BYTES crus, n\u00E3o texto:
   sem decodificar como UTF-8 a acentua\u00E7\u00E3o vira "Programa\u00C3\u00A7\u00C3\u00A3o". */
function b64(s) {
  if (!s) return '';
  let t;
  try { t = atob(s); } catch { return s; }          // n\u00E3o era base64: veio texto puro
  if (!t) return s;
  const bytes = Uint8Array.from(t, c => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try { return new TextDecoder('windows-1252').decode(bytes); }
    catch { return t; }
  }
}

function epgTimes(e) {
  let s = Number(e.start_timestamp || 0), t = Number(e.stop_timestamp || 0);
  if (s && s < 1e12) s *= 1000;
  if (t && t < 1e12) t *= 1000;
  if (!s && e.start) s = Date.parse(String(e.start).replace(' ', 'T') + 'Z') || 0;
  if (!t && e.end) t = Date.parse(String(e.end).replace(' ', 'T') + 'Z') || 0;
  return { s, e: t };
}

/* programação inventada só para o modo demonstração (o painel real devolve a dele) */
const PROG_DEMO = [
  'UEFA Champions League: Real Madrid x Manchester City',
  'Brasileirão: Flamengo x Vasco',
  'Premier League: Arsenal x Liverpool',
  'La Liga: Barcelona x Atlético de Madrid',
  'Libertadores: Palmeiras x Boca Juniors',
  'NBA: Boston Celtics x Washington Wizards',
  'Copa do Brasil: Corinthians x Grêmio',
  'Premier League: Chelsea x Tottenham',
];
function demoEpg(id) {
  const meia = 30 * 60 * 1000;
  const base = Math.floor(Date.now() / meia) * meia - 2 * meia;
  const k = Math.abs(Number(id) || 0);
  return Array.from({ length: 6 }, (_, i) => ({
    t: PROG_DEMO[(k + i) % PROG_DEMO.length],
    d: '',
    s: base + i * meia * 2,
    e: base + (i + 1) * meia * 2,
  }));
}

async function epgFor(id, srvEpg) {
  if (EPG.has(id)) return EPG.get(id);
  if (CFG.mode === 'demo') { const l = demoEpg(id); EPG.set(id, l); return l; }
  if (CFG.mode !== 'xtream') { EPG.set(id, []); return []; }
  try {
    const srv = srvEpg || servidores()[0];
    const r = await pedeApi(srv || servidores()[0], 'get_short_epg', '&stream_id=' + id + '&limit=18');
    const list = (r.epg_listings || []).map(e => {
      const { s, e: fim } = epgTimes(e);
      return { t: b64(e.title || '').trim(), d: b64(e.description || ''), s, e: fim };
    }).filter(x => x.t);
    EPG.set(id, list);
    return list;
  } catch (e) {
    EPG.set(id, []);
    return [];
  }
}

function agoraDe(list) {
  const now = Date.now();
  const i = list.findIndex(p => p.s && p.e && now >= p.s && now < p.e);
  if (i < 0) return { now: null, next: list[0] || null };
  return { now: list[i], next: list[i + 1] || null };
}

const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-BR',
  { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

/* --------------------------- carregamento -------------------------- */
async function loadAll() {
  S.loading = true;
  setLegend('Conectando…');

  if (CFG.mode === 'demo') {
    const d = demoData();
    S.live = d.live; S.movies = d.movies; S.series = d.series;
    S.cats = { live: d.cats.live, movies: d.cats.movies, series: d.cats.series };
    S.loading = false; setOnline('Demonstração');
    setLegend('');
    render(); return;
  }

  const servs = servidores();

  // ---- M3U: uma lista por servidor, também unificada ----
  if (CFG.mode === 'm3u') {
    const pares = [];
    for (const s of servs) {
      try {
        const r = await fetch(P + enc(s.m3u), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const txt = await r.text();
        pares.push([s, parseM3U(txt)]);
      } catch (e) {
        setLegend(`lista "${s.name}" falhou: ${e.message}`);
      }
    }
    S.live = mergeListas(pares);
    const grupos = [...new Set(S.live.map(c => c.cat).filter(Boolean))].sort();
    S.cats = { live: [{ id: '', n: 'Todos' }, ...grupos.map(g => ({ id: g, n: g }))], movies: [], series: [] };
    S.movies = []; S.series = [];
    S.loading = false;
    setOnline(`M3U · ${S.live.length} canais`);
    render(); return;
  }

  // ---- Xtream: junta o catálogo de todos os servidores ligados ----
  const infos = await Promise.all(servs.map(async s => {
    // 15 s: servidor fora do ar não pode segurar a abertura do app
    try { return { s, info: await jget(apiUrlSrv(s, ''), 15000) }; }
    catch (e) { return { s, erro: e.message }; }
  }));

  const ok = [];
  for (const r of infos) {
    if (r.erro || !r.info || !r.info.user_info || String(r.info.user_info.auth) === '0') {
      setLegend(`servidor "${r.s.name}" recusou o login`);
      continue;
    }
    ok.push(r.s);
  }
  if (!ok.length) throw new Error('nenhum servidor respondeu — confira os dados em Configurações');

  S.ativos = ok;

  // canais e categorias de todos, em paralelo
  const porSrv = await Promise.all(ok.map(async s => {
    const [lc, lv, vc, sc] = await Promise.all([
      jget(apiUrlSrv(s, 'get_live_categories')).catch(() => []),
      jget(apiUrlSrv(s, 'get_live_streams')).catch(() => []),
      jget(apiUrlSrv(s, 'get_vod_categories')).catch(() => []),
      jget(apiUrlSrv(s, 'get_series_categories')).catch(() => []),
    ]);
    return { s, lc: lc || [], lv: lv || [], vc: vc || [], sc: sc || [] };
  }));

  // categorias: uma lista só, guardando o id de cada servidor
  const catsDe = (tipo) => {
    const mapa = new Map();
    for (const p of porSrv) {
      const arr = tipo === 'movies' ? p.vc : p.sc;
      for (const c of arr) {
        const key = slug(c.category_name);
        if (!key) continue;
        if (!mapa.has(key)) mapa.set(key, { id: key, n: c.category_name, ids: {} });
        mapa.get(key).ids[p.s.id] = String(c.category_id);
      }
    }
    return [{ id: '', n: 'Todos', ids: {} }, ...mapa.values()];
  };

  S.cats = {
    live: [{ id: '', n: 'Todos' }, ...(() => {
      const m = new Map();
      for (const p of porSrv) for (const c of p.lc) {
        const k = slug(c.category_name); if (k && !m.has(k)) m.set(k, { id: k, n: c.category_name });
      }
      return [...m.values()];
    })()],
    movies: catsDe('movies'),
    series: catsDe('series'),
  };

  // canais: junta e remove repetido
  S.live = mergeListas(porSrv.map(p => [p.s, normLive(p.lv).map(c => Object.assign(c, { ck: slug(catNomeLive(p, c.cat)) }))]));
  S.cat.movies = (S.cats.movies.find(c => c.id) || { id: '' }).id;
  S.cat.series = (S.cats.series.find(c => c.id) || { id: '' }).id;

  const nomes = ok.map(s => s.name).join(' + ');
  setOnline(`${nomes} · ${S.live.length} canais`);
  S.loading = false;
  render();

  await Promise.all([
    ensureKind('movies', S.cat.movies),
    ensureKind('series', S.cat.series),
  ]);
  S.nomes = nomes;
  setOnline(`${nomes} · ${S.live.length} canais · ${S.movies.length} filmes · ${S.series.length} séries`);
  render();
  loadGenreRows();
  // e, em segundo plano, o catálogo inteiro: é ele que a busca enxerga
  carregaTudo('movies');
  carregaTudo('series');
}

/* a lista de canais guarda o nome da categoria para o filtro funcionar entre servidores */
function catNomeLive(p, idCat) {
  const c = p.lc.find(x => String(x.category_id) === String(idCat));
  return c ? c.category_name : '';
}

function parseM3U(txt) {
  const out = [];
  const lines = txt.split(/\r?\n/);
  let cur = null, id = 1;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTINF')) {
      const name = l.slice(l.lastIndexOf(',') + 1).trim();
      const logo = (l.match(/tvg-logo="([^"]*)"/) || [])[1] || '';
      const grp = (l.match(/group-title="([^"]*)"/) || [])[1] || '';
      cur = { id: id++, kind: 'live', n: clean(name), img: logo, cat: grp, rating: '', ext: '' };
    } else if (!l.startsWith('#')) {
      if (cur) { cur.src = l; out.push(cur); cur = null; }
    }
  }
  return out;
}

/* ------------------------------ render ----------------------------- */
const RAIL = [
  ['home', 'Início', '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'],
  ['search', 'Buscar', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'],
  ['live', 'Ao vivo', '<rect x="2" y="7" width="20" height="13" rx="2"/><path d="m8 3 4 4 4-4"/>'],
  ['football', 'Futebol', '<circle cx="12" cy="12" r="9"/><path d="m12 7 3.5 2.5-1.3 4h-4.4l-1.3-4z"/><path d="M12 3v2M4.5 9l2 1M19.5 9l-2 1M6 19l2-3M18 19l-2-3"/>'],
  ['guide', 'Guia', '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>'],
  ['movies', 'Filmes', '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M7 5v14M17 5v14"/>'],
  ['series', 'Séries', '<path d="M4 6h16v12H4z"/><path d="M4 10h16M9 6v12"/>'],
  ['fav', 'Favoritos', '<path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/>'],
];

function renderRail() {
  const rail = $('#rail');
  rail.classList.toggle('compact', MENU === 'icons');
  rail.innerHTML = `<div class="logo">
      <div class="lg"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></div>
      <div class="name">Marajó TV<small>player</small></div>
    </div>`
    + RAIL.map(([k, t, d]) => `<div class="ico ${S.section === k ? 'on' : ''}" data-focus data-nav="${k}" title="${t}">
        <svg viewBox="0 0 24 24">${d}</svg><span>${t}</span></div>`).join('')
    + `<div class="grow"></div>
       <div class="foot">
         <div class="ico ${S.section === 'config' ? 'on' : ''}" data-focus data-nav="config" title="Ajustes">
           <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg><span>Ajustes</span></div>
       </div>`;
  rail.querySelectorAll('[data-nav]').forEach(el => {
    el.onclick = () => {
      const k = el.dataset.nav;
      if (k === 'config') { go('config'); return; }
      if (k === 'setup') { openSetup(); return; }
      go(k);
    };
  });
}

function go(section) {
  // sair de qualquer tela sobreposta antes de trocar de aba
  S.detail = null;
  fechaTransmissoes();
  const cfg = document.getElementById('futmodal'); if (cfg) cfg.remove();
  $('#detail').hidden = true;
  S.section = section; S.stack = [];
  render();
  if (section === 'movies' || section === 'series') showGrid(section);
}

async function showGrid(kind) {
  const cat = S.cat[kind] || '';
  if (kind === 'movies' || kind === 'series') {
    if (cat) await ensureKind(kind, cat);
    // "Todos" não pede a lista inteira numa tacada só (era o que estourava o
    // tempo do proxy): usa o catálogo que o carregamento de fundo já montou.
    else if (!CARGA[kind].on) carregaTudo(kind);
  }
  if (S.section === kind) render();
}

function setLegend(t) { $('#legend-txt').textContent = t; }
function setOnline(t) {
  S.conn = t;
  const el = $('#conn-txt'); if (el) el.textContent = t;
  const c = $('#conn'); if (c) c.classList.remove('off');
}
function setOffline(t) {
  S.conn = t;
  const el = $('#conn-txt'); if (el) el.textContent = t;
  const c = $('#conn'); if (c) c.classList.add('off');
}

function poster(it, wideArt) {
  const hue = [...(it.n || 'x')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  const iniciais = esc((it.n || '').replace(/[^A-Za-zÀ-ÿ0-9 ]/g, '').split(' ')
    .filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase());
  // reserva discreta: tom frio dessaturado, nada de gradiente colorido competindo com o pôster
  const l = 15 + (hue % 9);
  const fundo = `<div class="ph" style="position:absolute;inset:0;background:
      linear-gradient(152deg, hsl(${hue} 11% ${l}%), hsl(${hue} 9% ${Math.max(7, l - 8)}%))">
      <span>${iniciais || '▶'}</span></div>`;
  const src = it.img ? P + enc(it.img) : '';
  const img = src ? `<img src="${src}" loading="lazy" onerror="this.remove()">` : '';
  // fileira wide: a mesma arte vai atrás, desfocada, para a capa aparecer inteira
  // (sem isso, pôster 2:3 num card 16:9 vira um recorte aleatório do meio da imagem)
  const bg = (wideArt && src)
    ? `<img class="bg" src="${src}" loading="lazy" aria-hidden="true" onerror="this.remove()">` : '';
  return fundo + bg + img;
}

function cardHTML(it, opts = {}) {
  const prog = CONT[key(it)];
  const wideArt = opts.wide && !opts.sq && it.kind !== 'live';
  return `<div class="card${opts.sq ? ' sq' : ''}${wideArt ? ' wideart' : ''}"
      data-focus data-kind="${it.kind}" data-id="${it.id}">
    ${opts.rank ? `<span class="rank">${opts.rank}</span>` : ''}
    <div class="thumb">${poster(it, wideArt)}
      ${prog ? `<div class="bar"><i style="width:${Math.min(95, prog.pct || 30)}%"></i></div>` : ''}
    </div>
    <p>${esc(it.n)}</p>
    ${it.rating && !opts.sq ? `<small>★ ${esc(it.rating)}</small>` : ''}
  </div>`;
}
const esc = (s) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const key = (it) => it.kind + ':' + it.id;

function byKind(kind) {
  if (kind === 'live') return S.live;
  if (CFG.mode === 'demo') return kind === 'movies' ? S.movies : S.series;
  const c = S.cat[kind] || '';
  if (c && CACHE[kind].has(c)) return CACHE[kind].get(c);
  // "Todos" = catálogo completo (o que já foi baixado de todas as categorias)
  const cheio = kind === 'movies' ? S.movies : S.series;
  if (cheio.length) return cheio;
  const first = [...CACHE[kind].values()][0];
  return first || [];
}

function filtered(kind) {
  return byKind(kind);
}

/** Identidade do item em foco, para sobreviver a um redesenho da tela. */
function chaveFoco(el) {
  if (!el || !el.dataset || !el.classList) return '';
  if (el.closest && el.closest('#rail')) return 'nav:' + (el.dataset.nav || '');
  const d = el.dataset;
  if (d.id) return 'id:' + (d.kind || '') + ':' + d.id;
  if (d.live) return 'live:' + d.live;
  if (d.lcat) return 'lcat:' + d.lcat;
  if (d.cat) return 'cat:' + d.cat;
  if (d.go) return 'go:' + d.go;
  if (d.manut) return 'manut:' + d.manut;
  if (d.play) return 'play:' + d.play;
  if (d.details) return 'det:' + d.details;
  if (d.season) return 'temp:' + d.season;
  return '';
}

/**
 * Depois de redesenhar, devolve o foco ao MESMO item.
 *
 * Sem isso todo redesenho (o destaque gira sozinho, o catálogo enche e
 * redesenha a Home) jogava o foco para o primeiro item do menu — era o
 * "eu descia com a seta e ele subia".
 */
function devolveFoco(chave) {
  if (!chave) return false;
  const alvo = focusables().find(e => chaveFoco(e) === chave);
  if (!alvo) return false;
  focusEl(alvo);
  return true;
}

function render() {
  const chaveAntes = chaveFoco(S.focus);
  renderRail();
  if (S.detail) {
    $('#detail').hidden = false;
    $('#rows').hidden = true; $('#gridwrap').hidden = true;
    $('#hero').style.display = 'none'; $('#quicktop').style.display = 'none';
    renderDetail();
    wireCards();
    requestAnimationFrame(() => {
      fitTv(); applyAccent();
      // mesma regra da tela normal: quem estava focado continua focado
      if (chaveAntes) devolveFoco(chaveAntes);
    });
    return;
  }
  $('#detail').hidden = true;
  const isHome = S.section === 'home';
  const isFut = S.section === 'football';
  const isLive = S.section === 'live' || S.section === 'guide' || isFut;
  const isCfg = S.section === 'config';
  const isGrid = ['movies', 'series', 'search', 'fav'].includes(S.section);
  $('#rows').hidden = !isHome;
  $('#gridwrap').hidden = !isGrid;
  $('#livewrap').hidden = !isLive;
  $('#configwrap').hidden = !isCfg;
  $('#hero').style.display = isHome ? '' : 'none';
  $('#quicktop').style.display = isHome ? '' : 'none';
  // o fundo cinematográfico é do banner da tela inicial; nas outras telas ele só atrapalha
  $('#art').style.display = isHome ? '' : 'none';

  if (isHome) renderHome();
  else if (S.section === 'config') renderConfig();
  else if (S.section === 'guide') renderGuide();
  else if (isFut) renderFootball();
  else if (S.section === 'live') renderLive();
  else if (isGrid) renderGrid();

  wireCards();
  requestAnimationFrame(() => {
    fitTv(); applyAccent();
    // o foco volta para onde estava, não para o topo do menu
    if (chaveAntes) devolveFoco(chaveAntes);
  });
}

/* -------------------------------- home ----------------------------- */
function renderHome() {
  const q = $('#quicktop');
  q.innerHTML = `<div class="clock">${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>`;

  // ---- destaque (troca sozinho, mas para se você estiver navegando nele) ----
  const pool = [...S.movies, ...S.series];
  if (!pool.length && S.live.length) pool.push(...S.live);
  if (!S.heroIdx || S.heroIdx >= pool.length) S.heroIdx = 0;
  if (S.heroPool !== pool.length) { S.heroPool = pool.length; S.heroIdx = 0; }
  const hero = pool[S.heroIdx];

  const art = $('#art');
  if (hero) {
    const img = hero.img ? P + enc(hero.img) : '';
    // só troca o fundo quando o título muda — reescrever igual reiniciava a animação e piscava
    if (S.artUrl !== img) {
      S.artUrl = img;
      art.innerHTML = img
        ? `<div class="bgimg" style="background-image:url('${img}')"></div><div class="veil"></div>`
        : `<div class="veil"></div>`;
      art.classList.toggle('has-img', !!img);
    }
  }

  if (hero) {
    const g = hero.genre || catName(hero);
    const ano = anoDe(hero.n);
    const sinopse = SINOPSES[key(hero)] || sinopseGenerica(hero);
    const tipo = hero.kind === 'movie' ? 'FILME' : hero.kind === 'series' ? 'SÉRIE' : 'AO VIVO';
    const sep = '<span class="sep">·</span>';
    $('#hero').innerHTML = `
      <div class="eyebrow"><span>EM DESTAQUE</span>
        <span class="tag">${tipo}</span>
        ${g ? `<span class="tag">${esc(String(g).toUpperCase())}</span>` : ''}</div>
      <h1>${esc(hero.n)}</h1>
      <div class="meta">
        ${hero.rating ? `<span class="star">★ ${esc(hero.rating)}</span>${sep}` : ''}
        ${ano ? `<span>${ano}</span>${sep}` : ''}
        <span>${hero.kind === 'live' ? 'Ao vivo agora' : hero.kind === 'series' ? 'Série completa' : 'Filme'}</span>
        ${hero.ext && hero.kind !== 'live' ? `${sep}<span>${esc(hero.ext.toUpperCase())}</span>` : ''}
      </div>
      <p class="desc">${esc(sinopse)}</p>
      <div class="actions">
        <div class="a primary" data-focus data-play="${hero.kind}|${hero.id}">
          <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg> Assistir</div>
        <div class="a" data-focus data-details="${hero.kind}|${hero.id}">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg> Mais informações</div>
        <div class="a round" data-focus data-fav="${key(hero)}" title="Favoritar">
          <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/></svg></div>
      </div>
      <div class="segs">${pool.slice(0, 8).map((_, i) =>
        `<i class="${i === S.heroIdx ? 'on' : ''}"></i>`).join('')}</div>`;
    puxaSinopse(hero);
  } else {
    $('#hero').innerHTML = `<h1>Marajó TV</h1><p class="desc">Conecte um servidor para começar.</p>`;
  }

  // ---- fileiras ----
  const rows = [];
  const on = TOG.rows || {};
  const push = (t, list, opt = {}) => { if (list && list.length) rows.push({ t, list, ...opt }); };

  const cont = contList();
  if (on.cont !== false) push('Continue assistindo', cont.slice(0, 14).map(x => x.it), { wide: true });

  const top = [...S.movies, ...S.series]
    .filter(x => Number(x.rating) > 0)
    .sort((a, b) => Number(b.rating) - Number(a.rating))
    .slice(0, 10);
  if (top.length >= 5) push('Top 10 hoje', top, { rank: true, nav: 'movies' });

  if (on.live !== false) push('Ao vivo agora', S.live.slice(0, 16), { sq: true, nav: 'live', wide: true });

  const recentes = [...S.movies].sort((a, b) => Number(b.added || 0) - Number(a.added || 0)).slice(0, 14);
  if (on.movies !== false) push('Lançamentos', recentes, { nav: 'movies' });

  // gêneros de verdade, conforme o painel carrega cada categoria
  if (on.movies !== false) {
    (S.cats.movies || []).filter(c => c.id).forEach(c => {
      const l = CACHE.movies.get(c.id);
      push(c.n, l ? l.slice(0, 14) : null, { nav: 'movies' });
    });
  }
  if (on.series !== false) {
    (S.cats.series || []).filter(c => c.id).forEach(c => {
      const l = CACHE.series.get(c.id);
      push(c.n, l ? l.slice(0, 14) : null, { nav: 'series' });
    });
  }

  if (!rows.length) push('Nada por aqui ainda', []);

  $('#rows').innerHTML = rows.map(({ t, list, sq, rank, nav, wide }) => `
    <div class="rowhead"><h3>${esc(t)}</h3>
      ${nav ? `<span class="more" data-focus data-go="${nav}">Ver tudo
        <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>` : ''}</div>
    <div class="cards${wide ? ' wide' : ''}">${list.map((it, i) =>
      cardHTML(it, { sq: sq && it.kind === 'live', rank: rank ? i + 1 : 0, wide })).join('')
      || '<div class="empty">vazio</div>'}</div>`).join('');

  $('#rows').querySelectorAll('[data-go]').forEach(el => el.onclick = () => go(el.dataset.go));

  // nada de contadores nem de detalhe técnico na tela do cliente
  setLegend('');
}

const catName = (it) => {
  const c = [...S.cats.live, ...S.cats.movies, ...S.cats.series].find(x => String(x.id) === String(it.cat));
  return c ? c.n : 'Geral';
};

/* enquanto a sinopse real não chega, uma frase honesta em vez de texto de mentira */
function sinopseGenerica(it) {
  const g = (it.genre || catName(it) || '').toString();
  if (it.kind === 'live') return `Transmissão ao vivo${g ? ' · ' + g : ''}.`;
  if (it.kind === 'series') return `Série${g ? ' de ' + g.toLowerCase() : ''} com todos os episódios disponíveis.`;
  return `Filme${g ? ' de ' + g.toLowerCase() : ''} disponível na sua biblioteca.`;
}
const sourceName = () => {
  try { return CFG.mode === 'xtream' ? new URL(CFG.url).hostname : (CFG.mode === 'm3u' ? 'lista' : 'demo'); }
  catch { return 'servidor'; }
};
function lastTitle() {
  const l = contList();
  return l.length ? l[0].it.n.slice(0, 22) : '—';
}
function contList() {
  return Object.values(CONT)
    .sort((a, b) => b.at - a.at)
    .map(x => ({ it: findItem(x.kind, x.id) , ...x }))
    .filter(x => x.it);
}
function favList() {
  return [...FAV].map(k => { const [kind, id] = k.split(':'); return findItem(kind === 'movie' ? 'movie' : kind === 'series' ? 'series' : 'live', id); }).filter(Boolean);
}
function findItem(kind, id) {
  const list = kind === 'movie' ? byKind('movies') : kind === 'series' ? byKind('series') : S.live;
  let it = list.find(x => String(x.id) === String(id));
  if (it) return it;
  const pool = kind === 'movie' ? [...CACHE.movies.values()].flat()
             : kind === 'series' ? [...CACHE.series.values()].flat() : [];
  return pool.find(x => String(x.id) === String(id));
}


/* ------------------------------- ao vivo ---------------------------- */
let GUIA_OFFSET = 0;   // deslocamento da janela, em horas

function renderGuide() {
  const cats = S.cats.live || [];
  const cur = S.cat.live || '';
  const todos = cur ? S.live.filter(c => catKeyDe(c) === String(cur)) : S.live;
  const canais = todos.slice(0, 28);

  const agora = Date.now();
  const base = new Date(agora);
  base.setMinutes(base.getMinutes() < 30 ? 0 : 30, 0, 0);
  const winStart = base.getTime() + GUIA_OFFSET * 3600e3;
  const winMs = 3 * 3600e3;
  const winEnd = winStart + winMs;

  $('#rows').hidden = true;
  $('#gridwrap').hidden = true;
  $('#livewrap').hidden = false;
  $('#hero').style.display = 'none';
  $('#quicktop').style.display = 'none';

  // cabeçalho de horários (6 fatias de 30 min)
  const slots = [];
  for (let i = 0; i < 6; i++) {
    const t = winStart + i * 30 * 60e3;
    slots.push(`<div class="gslot">${hhmm(t)}</div>`);
  }
  const hora = new Date(winStart).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const horaFim = new Date(winEnd).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  $('#livewrap').innerHTML = `
    <div class="guidewrap">
      <div class="gbar">
        <div class="catrow gcats">
          ${cats.map(c => `<div class="cat ${String(cur) === String(c.id) ? 'on' : ''}"
              data-focus data-lcat="${esc(String(c.id))}">${esc(c.n)}</div>`).join('')}
        </div>
        <div class="gnav">
          <div class="pico" data-focus data-gnav="-1">‹</div>
          <span class="gwhen">${hora} — ${horaFim}</span>
          <div class="pico" data-focus data-gnav="1">›</div>
        </div>
      </div>

      <div class="ghead">
        <div class="ghead-ch">Canal</div>
        <div class="ghead-times">${slots.join('')}</div>
      </div>

      <div class="gbody" id="gbody">
        ${canais.map(c => `
          <div class="grow" data-ch="${esc(String(c.id))}">
            <div class="gch" data-focus data-prev="${esc(String(c.id))}" data-live="${esc(String(c.id))}">
              <span class="glogo">${poster({ n: c.n, img: c.img })}</span>
              <span class="gname">${esc(c.n)}</span>
            </div>
            <div class="gtrack" data-track="${esc(String(c.id))}">
              <div class="gload">carregando programação…</div>
            </div>
          </div>`).join('')}
        ${canais.length ? '' : '<div class="empty">nenhum canal nesta categoria</div>'}
      </div>
    </div>`;

  // linha do "agora"
  if (agora >= winStart && agora < winEnd) {
    const pct = ((agora - winStart) / winMs) * 100;
    const body = $('#gbody');
    if (body) body.insertAdjacentHTML('afterbegin',
      `<div class="gnow" style="left:calc(200px + (100% - 200px) * ${pct / 100})"></div>`);
  }

  $('#livewrap').querySelectorAll('[data-lcat]').forEach(el => el.onclick = () => {
    S.cat.live = el.dataset.lcat; render();
  });
  $('#livewrap').querySelectorAll('[data-gnav]').forEach(el => el.onclick = () => {
    GUIA_OFFSET += Number(el.dataset.gnav); render();
  });
  $('#livewrap').querySelectorAll('[data-live]').forEach(el => el.onclick = () => {
    const it = findItem('live', el.dataset.live); if (it) play(it);
  });

  setLegend('Guia de programação · use ‹ › para andar no horário');
  preencheGuia(canais, winStart, winEnd);
}

/* busca a programação dos canais visíveis e desenha os blocos */
async function preencheGuia(canais, winStart, winEnd) {
  const fila = [...canais];
  const winMs = winEnd - winStart;
  const agora = Date.now();

  const desenha = (id, lista) => {
    const track = document.querySelector(`[data-track="${id}"]`);
    if (!track) return;
    const dentro = lista.filter(p => p.e > winStart && p.s < winEnd);
    if (!dentro.length) { track.innerHTML = '<div class="gvazio">sem programação</div>'; return; }
    track.innerHTML = dentro.map(p => {
      const ini = Math.max(p.s, winStart), fim = Math.min(p.e, winEnd);
      const left = ((ini - winStart) / winMs) * 100;
      const w = Math.max(0.6, ((fim - ini) / winMs) * 100);
      const ativo = agora >= p.s && agora < p.e;
      return `<div class="gprog ${ativo ? 'ativo' : ''}" style="left:${left}%;width:${w}%"
                 title="${esc(p.t)}${p.d ? ' — ' + esc(p.d) : ''}">
                <b>${esc(p.t)}</b><i>${hhmm(p.s)} · ${hhmm(p.e)}</i></div>`;
    }).join('');
  };

  const workers = Array.from({ length: 4 }, async () => {
    while (fila.length) {
      const c = fila.shift();
      const lista = await epgFor(c.id, servidorPorId(c.s));
      desenha(c.id, lista);
    }
  });
  await Promise.all(workers);
}

function renderLive(guia) {
  const cats = S.cats.live || [];
  const cur = S.cat.live || '';
  const list = cur ? S.live.filter(c => catKeyDe(c) === String(cur)) : S.live;
  const nomeCat = (cats.find(c => String(c.id) === String(cur)) || { n: 'Todos os canais' }).n;

  $('#livewrap').hidden = false;
  $('#gridwrap').hidden = true;
  $('#rows').hidden = true;
  $('#hero').style.display = 'none';
  $('#quicktop').style.display = 'none';

  $('#livewrap').innerHTML = `
    <aside class="lcat">
      <div class="lcat-t">Categorias</div>
      <div class="lcat-list">
        ${cats.map(c => `<div class="lcat-i ${String(cur) === String(c.id) ? 'on' : ''}"
            data-focus data-lcat="${esc(String(c.id))}">${esc(c.n)}</div>`).join('')}
      </div>
    </aside>

    <section class="lch">
      <div class="lhead">
        <b>${esc(nomeCat)}</b>
        <span>${list.length} ${list.length === 1 ? 'canal' : 'canais'}</span>
      </div>
      <div class="llist" id="llist">
        ${list.length ? list.map(c => `
          <div class="chrow ${guia ? 'guiarow' : ''}" data-focus data-prev="${esc(String(c.id))}"
               data-live="${esc(String(c.id))}" data-epgch="${esc(String(c.id))}">
            <span class="chnum">${esc(String(c.num || ''))}</span>
            <span class="chlogo">${poster({ n: c.n, img: c.img })}</span>
            <span class="chname">${esc(c.n)}
              ${guia ? '<em class="chprog" data-prog="1">carregando…</em>' : ''}</span>
          </div>`).join('') : '<div class="empty">nenhum canal nesta categoria</div>'}
      </div>
    </section>

    <aside class="lprev" id="lprev"></aside>`;

  $('#livewrap').querySelectorAll('[data-lcat]').forEach(el => el.onclick = () => {
    S.cat.live = el.dataset.lcat; render();
  });
  $('#livewrap').querySelectorAll('[data-live]').forEach(el => el.onclick = () => {
    const it = findItem('live', el.dataset.live);
    if (it) play(it);
  });

  const first = list[0];
  if (first) updateLivePreview(first);

  if (guia) carregaGuia(list.slice(0, 40));
  setLegend(guia ? `Guia · ${nomeCat}` : nomeCat);
}

/* Guia: busca a programação dos canais visíveis, 3 por vez, e vai preenchendo */
async function carregaGuia(canais) {
  const fila = [...canais];
  const workers = Array.from({ length: 3 }, async () => {
    while (fila.length) {
      const c = fila.shift();
      const lista = await epgFor(c.id, servidorPorId(c.s));
      const el = document.querySelector(`[data-epgch="${c.id}"] [data-prog]`);
      if (!el) continue;
      const { now, next } = agoraDe(lista);
      el.textContent = now
        ? `Agora: ${now.t}${next ? '  ·  ' + hhmm(next.s) + ' ' + next.t : ''}`
        : 'sem programação deste canal';
      el.classList.toggle('vazio', !now);
    }
  });
  await Promise.all(workers);
}

async function updateLivePreview(it) {
  const box = $('#lprev');
  if (!box || !it) return;
  const cat = (S.cats.live || []).find(c => String(c.id) === String(it.cat));
  S.previewId = String(it.id);
  box.innerHTML = `
    <div class="pvlogo">${it.img ? `<img src="${P + enc(it.img)}" onerror="this.remove()">` : ''}</div>
    <b>${esc(it.n)}</b>
    <small>${esc(cat ? cat.n : 'canal')}${it.num ? ' · canal ' + esc(String(it.num)) : ''}</small>
    <div class="pvepg-slot"><div class="pvtxt dim">carregando programação…</div></div>
    <div class="a primary" data-pvplay="1">
      <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg> Assistir</div>`;
  const b = box.querySelector('[data-pvplay]');
  if (b) b.onclick = () => play(it);

  // programação do canal (chega depois, sem travar a tela)
  const { now, next } = agoraDe(await epgFor(it.id, srvDoItem(it)));
  if (!box.isConnected || S.previewId !== String(it.id)) return;
  const line = now
    ? `<div class="pvepg"><div class="pvtxt"><b>Agora</b> ${esc(now.t)}</div>
         <div class="pvbar"><i style="width:${Math.max(2, Math.min(100, ((Date.now() - now.s) / Math.max(1, now.e - now.s)) * 100))}%"></i></div>
         ${next ? `<div class="pvtxt dim"><b>Depois</b> ${esc(next.t)} · ${hhmm(next.s)}</div>` : ''}</div>`
    : '';
  const slot = box.querySelector('.pvepg-slot');
  if (slot) slot.innerHTML = line;
}

/* ------------------------------- grid ------------------------------ */
function renderGrid() {
  const kind = S.section === 'fav' ? 'fav' : S.section === 'search' ? 'search' : S.section;
  $('#gridwrap').hidden = false;
  $('#livewrap').hidden = true;

  const cats = $('#cats');
  const grid = $('#grid');
  const tit = $('#gtitle');
  const titulo = (t, sub) => {
    if (tit) tit.innerHTML = `<h2>${esc(t)}</h2>${sub ? `<small>${esc(sub)}</small>` : ''}`;
  };

  if (kind === 'fav') {
    cats.innerHTML = '';
    titulo('Favoritos');
    const list = favList();
    grid.className = 'grid';
    grid.innerHTML = list.length
      ? list.map(it => cardHTML(it)).join('')
      : '<div class="empty">Nenhum favorito ainda — aperte o coração num título.</div>';
    setLegend('');
    return;
  }

  if (kind === 'search') {
    titulo('Buscar');
    cats.innerHTML = `
      <div class="searchbox">
        <svg class="si" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" placeholder="Filme, série ou canal…" autocomplete="off" spellcheck="false">
        <span class="qcount" id="qcount"></span>
      </div>`;

    const inp = $('#q');
    grid.className = 'searchout';

    const REC = () => LS.get('recent', []);
    const pushRec = (t) => LS.set('recent', [t, ...REC().filter(x => x !== t)].slice(0, 8));

    const desenhaVazio = () => {
      const rec = REC();
      const altas = [...S.movies, ...S.series]
        .filter(x => Number(x.rating) >= 7).slice(0, 10)
        .concat(S.live.slice(0, 6));
      grid.innerHTML = `
        ${rec.length ? `<div class="sblock">
          <h4>Buscas recentes</h4>
          <div class="chips">${rec.map(t =>
            `<span class="tagbtn" data-focus data-term="${esc(t)}">${esc(t)}</span>`).join('')}</div>
        </div>` : ''}
        <div class="sblock">
          <h4>Em alta no seu catálogo</h4>
          <div class="chips">${altas.length
            ? altas.slice(0, 12).map(it =>
                `<span class="tagbtn" data-focus data-term="${esc(it.n)}">${esc(it.n)}</span>`).join('')
            : '<span class="empty">nada por aqui ainda</span>'}</div>
        </div>
        <div class="sblock">
          <h4>Atalhos</h4>
          <div class="chips">
            <span class="tagbtn" data-focus data-go="movies">Todos os filmes</span>
            <span class="tagbtn" data-focus data-go="series">Todas as séries</span>
            <span class="tagbtn" data-focus data-go="live">Canais ao vivo</span>
            <span class="tagbtn" data-focus data-go="football">Esporte</span>
          </div>
        </div>`;
      grid.querySelectorAll('[data-term]').forEach(el => el.onclick = () => {
        inp.value = el.dataset.term; inp.focus(); desenha();
      });
      grid.querySelectorAll('[data-go]').forEach(el => el.onclick = () => go(el.dataset.go));
      wireCards();
    };

    const desenha = () => {
      const t = inp.value.trim();
      const t2 = semAcento(t);
      const qc = document.getElementById('qcount');

      if (!t2) { if (qc) qc.textContent = ''; desenhaVazio(); return; }

      // busca no catálogo INTEIRO, não só na categoria aberta
      const filmes = (S.movies.length ? S.movies : byKind('movies'))
        .filter(x => semAcento(x.n).includes(t2)).slice(0, 60);
      const series = (S.series.length ? S.series : byKind('series'))
        .filter(x => semAcento(x.n).includes(t2)).slice(0, 60);
      const canais = S.live.filter(x => semAcento(x.n).includes(t2)).slice(0, 60);
      const total = filmes.length + series.length + canais.length;
      if (qc) qc.textContent = total ? `${total} resultado${total > 1 ? 's' : ''}` : '';

      if (!total) {
        grid.innerHTML = `<div class="sempty">
          <b>Nada encontrado para “${esc(t)}”</b>
          <span>Tente outro nome, ou procure por um gênero como “ação”, “drama” ou “comédia”.</span>
        </div>`;
        return;
      }

      const bloco = (tit, list, extra) => list.length ? `
        <div class="sblock">
          <h4>${tit} <i>${list.length}</i></h4>
          <div class="sgrid">${list.map(it => cardHTML(it, extra)).join('')}</div>
        </div>` : '';

      grid.innerHTML = bloco('Filmes', filmes)
        + bloco('Séries', series)
        + bloco('Canais', canais, { sq: true });
      wireCards();
    };

    inp.oninput = desenha;
    inp.onchange = () => { const t = inp.value.trim(); if (t) pushRec(t); };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const t = inp.value.trim(); if (t) pushRec(t); desenha(); }
      e.stopPropagation();
    };
    desenha();
    setTimeout(() => inp.focus(), 60);
    setLegend('');
    return;
  }

  // filmes / séries
  const list = filtered(kind);
  const nomeCat = (S.cats[kind] || []).find(c => String(c.id) === String(S.cat[kind] || ''));
  cats.innerHTML = `
    <div class="catrow">
      ${(S.cats[kind] || []).map(c =>
        `<div class="cat ${String(S.cat[kind] || '') === String(c.id) ? 'on' : ''}"
            data-focus data-cat="${esc(String(c.id))}">${esc(c.n)}</div>`).join('')}
    </div>
    <span class="count">${list.length} ${kind === 'movies' ? 'títulos' : 'séries'}</span>`;

  cats.querySelectorAll('[data-cat]').forEach(el => el.onclick = () => {
    S.cat[kind] = el.dataset.cat; render(); showGrid(kind);
  });

  titulo(kind === 'movies' ? 'Filmes' : 'Séries',
    nomeCat ? `${nomeCat.n} · ${list.length} títulos` : `${list.length} títulos`);

  grid.className = 'grid';
  if (!list.length) {
    const st = CARGA[kind] || { on: false, feitas: 0, total: 0 };
    let msg;
    if (CACHE[kind].has(S.cat[kind] || '')) msg = 'Nada nesta categoria por enquanto.';
    else if (st.on) msg = `Carregando o catálogo… ${st.feitas}/${st.total} categorias`
      + (st.erro ? ` · último erro: ${st.erro}` : '');
    else msg = 'Não veio nada do servidor. Confira em Ajustes se o endereço responde '
      + 'e tente "recarregar dos servidores".';
    grid.innerHTML = `<div class="empty">${esc(msg)}</div>`;
  } else {
    // catálogo inteiro pode ter milhares de títulos: desenha em blocos de 120
    // conforme a rolagem, em vez de montar tudo de uma vez e travar o aparelho
    let mostrados = 0;
    const passo = 120;
    grid.innerHTML = '';
    const despeja = () => {
      const pedaco = list.slice(mostrados, mostrados + passo);
      mostrados += pedaco.length;
      grid.insertAdjacentHTML('beforeend', pedaco.map(it => cardHTML(it)).join(''));
      wireCards();
    };
    grid.onscroll = () => {
      if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 400 && mostrados < list.length) despeja();
    };
    despeja();
  }

  setLegend('');
}

/* ======================= página do título ======================= */
/* Pede a ficha do título no servidor dele e, se falhar, nos outros que têm o
   mesmo título — é o que evita 12 segundos parados quando o primeiro caiu. */
async function infoDeAlgumServidor(it, busca) {
  const tentativas = [{ s: it.s, id: it.id }]
    .concat((it.alts || []).map(a => ({ s: a.s, id: a.id })));
  const prazo = Date.now() + 20000;   // teto total: a tela não fica parada mais que isso
  let ultimo = null;
  for (const t of tentativas) {
    const resta = prazo - Date.now();
    if (resta < 2500) break;
    const srv = servidorPorId(t.s) || srvDoItem(it);
    if (!srv) continue;
    try {
      const r = await busca(t.id, srv, Math.min(12000, resta));
      if (r && (r.info || r.movie_data || r.episodes)) {
        if (t.s !== it.s) setLegend('essa ficha veio de outro servidor — o primeiro não respondeu');
        return r;
      }
    } catch (e) { ultimo = e; }
  }
  throw ultimo || new Error('nenhum servidor respondeu');
}

async function openDetail(it) {
  S.detailOrigem = chaveFoco(S.focus);   // para voltar à mesma capa ao fechar
  S.detail = { item: it, info: null, seasons: [], eps: {}, season: null, loading: true };
  render();
  // numa TV, abrir a ficha leva o foco para o "Voltar" dela — senão a primeira
  // seta cairia de volta no menu lateral
  requestAnimationFrame(() => {
    const volta = document.querySelector('#detail [data-dback]');
    const primeiro = volta || focusables().find(e => e.closest('#detail'));
    if (primeiro) focusEl(primeiro);
  });

  if (CFG.mode === 'demo') {
    S.detail.loading = false;
    S.detail.info = {
      plot: 'Sinopse de exemplo. Conecte seu servidor para ver a sinopse real, o elenco, '
          + 'a duração e os episódios organizados por temporada.',
      cast: 'Elenco de exemplo', director: 'Direção de exemplo',
      genre: 'Drama', releasedate: '2026-01-01', rating: it.rating, duration: '1h 45min',
    };
    if (it.kind === 'series') {
      S.detail.seasons = [1, 2];
      S.detail.eps = {
        1: Array.from({ length: 8 }, (_, i) => ({
          id: 5000 + i, n: `Episódio ${i + 1}`, ext: 'mp4', dur: '45min',
          plot: 'Sinopse do episódio de exemplo.', img: '',
        })),
        2: Array.from({ length: 6 }, (_, i) => ({
          id: 5100 + i, n: `Episódio ${i + 1}`, ext: 'mp4', dur: '48min',
          plot: 'Sinopse do episódio de exemplo.', img: '',
        })),
      };
      S.detail.season = 1;
    }
    render();
    return;
  }

  // lista M3U não tem API de detalhe: mostra o que já sabemos, sem tela de erro
  if (CFG.mode !== 'xtream' || !srvDoItem(it)) {
    S.detail.loading = false;
    S.detail.info = { genre: catName(it) };
    render();
    return;
  }

  const primeiro = (servidorPorId(it.s) || srvDoItem(it) || {}).name;
  if (primeiro) setLegend(`lendo "${it.n}" em ${primeiro}…`);

  try {
    if (it.kind === 'series') {
      const r = await infoDeAlgumServidor(it, (id, srv, ms) => api.seriesInfo(id, srv, ms));
      const info = r.info || {};
      const eps = {};
      const raw = r.episodes || {};
      Object.keys(raw).forEach(season => {
        eps[season] = (raw[season] || []).map(e => ({
          id: e.id,
          n: clean(e.title) || `Episódio ${e.episode_num}`,
          num: e.episode_num,
          ext: e.container_extension || 'mp4',
          dur: (e.info && (e.info.duration || e.info.duration_secs)) || '',
          plot: (e.info && e.info.plot) || '',
          img: (e.info && e.info.movie_image) || '',
          rating: (e.info && e.info.rating) || '',
        }));
      });
      const seasons = Object.keys(eps).sort((a, b) => Number(a) - Number(b));
      S.detail.info = info;
      S.detail.eps = eps;
      S.detail.seasons = seasons;
      S.detail.season = seasons[0] || null;
      // temporadas nomeadas (quando o painel manda)
      const named = {};
      (r.seasons || []).forEach(s => { named[String(s.season_number)] = s.name; });
      S.detail.seasonNames = named;
    } else {
      const r = await infoDeAlgumServidor(it, (id, srv, ms) => api.vodInfo(id, srv, ms));
      S.detail.info = r.info || {};
      const md = r.movie_data || {};
      if (md.container_extension) S.detail.item.ext = md.container_extension;
      if (md.stream_id) S.detail.item.id = md.stream_id;
      if (r.info && r.info.movie_image) S.detail.item.img = r.info.movie_image;
    }
    S.detail.loading = false;
    render();
  } catch (e) {
    S.detail.loading = false;
    S.detail.error = e.message;
    render();
  }
}

function relacionadosHTML(it) {
  const list = byKind(it.kind === 'movie' ? 'movies' : 'series')
    .filter(x => String(x.id) !== String(it.id)).slice(0, 10);
  if (!list.length) return '';
  return `<div class="rel"><h3>Também ${it.kind === 'movie' ? 'em filmes' : 'em séries'}</h3>
    <div class="cards">${list.map(x => cardHTML(x)).join('')}</div></div>`;
}

/* ficha técnica: aproveita o espaço que antes ficava vazio embaixo do pôster */
/* com mais de um servidor, mostra em que ordem o título vai ser tentado */
function ordemHTML(it) {
  const nomes = fontes(it).map(f => (servidorPorId(f.s) || {}).name).filter(Boolean);
  if (nomes.length < 2) return '';
  return `<div class="ondetem">Onde está: ${nomes.map((n, i) => `${i + 1}º ${esc(n)}`).join(' → ')}</div>`;
}

function fichaHTML({ ano, dur, genero, nota, inf, it }) {
  const linhas = [
    ['Gênero', genero],
    ['Ano', ano],
    ['Duração', dur],
    ['Nota', nota ? `★ ${nota}` : ''],
    ['País', inf.country],
    ['Direção', inf.director],
    ['Elenco', inf.cast],
    ['Formato', it.ext ? String(it.ext).toUpperCase() : ''],
  ].filter(([, v]) => v && String(v).trim());
  if (!linhas.length) return '';
  return `<div class="fichabox">
    <h4>Ficha técnica</h4>
    <dl>${linhas.map(([k, v]) =>
      `<dt>${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join('')}</dl>
  </div>`;
}

function closeDetail() {
  const origem = S.detailOrigem || '';
  S.detail = null;
  S.detailOrigem = '';
  render();
  // volta para a capa de onde a ficha foi aberta
  if (origem) requestAnimationFrame(() => { devolveFoco(origem); });
}

function renderDetail() {
  const d = S.detail;
  const it = d.item;
  const inf = d.info || {};
  const box = $('#detail');

  // o pôster é retrato 2:3; o backdrop é widescreen. Usar o backdrop no pôster cortava a arte.
  const posterImg = it.img || inf.movie_image || inf.cover || '';
  const bd = Array.isArray(inf.backdrop_path) ? inf.backdrop_path[0] : inf.backdrop_path;
  const img = posterImg || (typeof bd === 'string' ? bd : '');
  const fundo = (typeof bd === 'string' && bd) || posterImg;

  const ano = (inf.releasedate || inf.releaseDate || inf.released || '').toString().slice(0, 4);
  const dur = inf.duration || (inf.episode_run_time ? inf.episode_run_time + 'min' : '');
  const nota = inf.rating || it.rating || '';
  const genero = inf.genre || inf.genres || '';
  const isSeries = it.kind === 'series';

  const eps = d.season && d.eps[d.season] ? d.eps[d.season] : [];
  const seasonLabel = (n) => (d.seasonNames && d.seasonNames[String(n)]) || ('Temporada ' + n);

  const bgImg = fundo ? `style="background-image:url('${P + enc(fundo)}')"` : '';

  // guarda a sinopse para o banner da tela inicial reaproveitar
  const plot = inf.plot || inf.description || '';
  if (plot) SINOPSES[key(it)] = plot;

  box.innerHTML = `
    <div class="dbg" ${bgImg}></div>
    <div class="dveil"></div>
    <div class="dscroll">
    <div class="back" data-focus data-dback="1">
      <svg viewBox="0 0 24 24" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2">
        <path d="m15 18-6-6 6-6"/></svg> Voltar
    </div>

    <div class="dtop">
      <div class="poster">${poster({ n: it.n, img })}</div>
      <div class="dinfo">
        <div class="eyebrow"><span>${isSeries ? 'SÉRIE' : 'FILME'}</span>
          ${genero ? `<span class="tag">${esc(String(genero).split(',').slice(0, 3).join(' · '))}</span>` : ''}
        </div>
        <h1>${esc(it.n)}</h1>
        <div class="meta">
          ${[ano,
             dur ? esc(String(dur)) : '',
             isSeries && d.seasons.length ? `${d.seasons.length} temporada${d.seasons.length > 1 ? 's' : ''}` : '',
             it.ext ? esc(it.ext.toUpperCase()) : '']
            .filter(Boolean).join('<span class="sep">·</span>')}
          ${nota ? `${ano || dur || isSeries ? '<span class="sep">·</span>' : ''}<span class="star">★ ${esc(String(nota))}</span>` : ''}
        </div>
        <p class="desc">${esc(plot || 'Sem sinopse cadastrada neste título.')}</p>
        ${ordemHTML(it)}
        ${isSeries && inf.cast ? `<div class="credits"><b>Elenco:</b> ${esc(inf.cast)}</div>` : ''}
        ${isSeries && inf.director ? `<div class="credits"><b>Direção:</b> ${esc(inf.director)}</div>` : ''}
        <div class="actions">
          <div class="a primary" data-focus data-dplay="1">
            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
            ${isSeries ? 'Assistir T' + (d.season || 1) + ' E1' : 'Assistir'}</div>
          <div class="a" data-focus data-dfav="1">
            <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/></svg>
            ${FAV.has('series:' + it.id) || FAV.has('movie:' + it.id) ? 'Nos favoritos' : 'Favoritar'}</div>
          ${inf.youtube_trailer ? `<div class="a" data-focus data-trailer="${esc(inf.youtube_trailer)}">
            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg> Trailer</div>` : ''}
        </div>
      </div>
    </div>

    ${isSeries ? `
      <div class="seasonbar">
        ${d.seasons.map(n => `<div class="cat ${String(d.season) === String(n) ? 'on' : ''}"
            data-focus data-season="${n}">${esc(seasonLabel(n))} · ${d.eps[n].length}</div>`).join('')}
      </div>
      <div class="eplist">
        ${d.loading ? '<div class="loading">carregando episódios…</div>' : ''}
        ${d.error ? `<div class="loading">não consegui abrir: ${esc(d.error)}</div>` : ''}
        ${eps.map((e, i) => {
          const c = CONT['series:' + e.id];
          const pct = c && c.dur ? Math.min(100, Math.round((c.pos / c.dur) * 100)) : 0;
          return `
          <div class="ep" data-focus data-ep="${i}">
            <div class="epthumb">
              ${e.img ? `<img src="${P + enc(e.img)}" onerror="this.remove()">` : '<div class="ph">EP</div>'}
              <div class="pl">▶</div>
              ${pct ? `<div class="pbar"><i style="width:${pct}%"></i></div>` : ''}
            </div>
            <div class="t"><b>${esc(e.n)}</b>
              <small>${esc((e.plot || (e.dur ? String(e.dur) : 'Sem descrição')).slice(0, 120))}</small></div>
            <div class="dur">${esc(String(e.dur || ''))}</div>
          </div>`; }).join('')}
      </div>
      ${relacionadosHTML(it)}
    ` : `
      <div class="dficha">
        ${d.loading ? '<div class="loading">carregando informações…</div>' : ''}
        ${d.error ? `<div class="loading">não consegui abrir: ${esc(d.error)}</div>` : ''}
        ${fichaHTML({ ano, dur, genero, nota, inf, it })}
      </div>
      ${relacionadosHTML(it)}
    `}
    </div>`;

  // interações
  box.querySelector('[data-dback]').onclick = closeDetail;
  box.querySelector('[data-dplay]').onclick = () => {
    if (isSeries) {
      const first = eps[0];
      if (first) play({ id: first.id, kind: 'series', ext: first.ext, n: `${it.n} — ${first.n}` });
    } else play(it);
  };
  box.querySelector('[data-dfav]').onclick = () => {
    const k = (isSeries ? 'series:' : 'movie:') + it.id;
    FAV.has(k) ? FAV.delete(k) : FAV.add(k);
    LS.set('fav', [...FAV]); render();
  };
  const tr = box.querySelector('[data-trailer]');
  if (tr) tr.onclick = () => window.open('https://www.youtube.com/watch?v=' + tr.dataset.trailer, '_blank');

  box.querySelectorAll('[data-season]').forEach(el => el.onclick = () => {
    S.detail.season = el.dataset.season; render();
  });

  box.querySelectorAll('[data-ep]').forEach(el => el.onclick = () => {
    const e = eps[+el.dataset.ep];
    if (!e) return;
    play({ id: e.id, kind: 'series', ext: e.ext, n: `${it.n} — ${e.n}` });
  });

  setLegend(isSeries
    ? `${it.n} · temporada ${d.season} · ${eps.length} episódios`
    : it.n + (d.loading ? ' · carregando…' : ''));
}

/* ---------------------------- interação ---------------------------- */
function wireCards() {
  document.querySelectorAll('[data-play]').forEach(el => el.onclick = () => {
    const [kind, id] = el.dataset.play.split('|');
    const it = findItem(kind, id); if (it) play(it);
  });
  document.querySelectorAll('[data-go]').forEach(el => el.onclick = () => go(el.dataset.go));
  document.querySelectorAll('[data-details]').forEach(el => el.onclick = () => {
    const [kind, id] = el.dataset.details.split('|');
    const it = findItem(kind, id); if (it) openDetail(it);
  });
  document.querySelectorAll('[data-fav]').forEach(el => el.onclick = () => {
    const k = el.dataset.fav;
    FAV.has(k) ? FAV.delete(k) : FAV.add(k);
    LS.set('fav', [...FAV]); render();
  });
  document.querySelectorAll('[data-cont]').forEach(el => el.onclick = () => {
    const l = contList(); if (l.length) play(l[0].it);
  });
  document.querySelectorAll('.card').forEach(el => el.onclick = () => open(el.dataset.kind, el.dataset.id));
}

function open(kind, id) {
  const it = findItem(kind, id);
  if (!it) return;
  openDetail(it);
}

async function openSeries(it) {
  if (CFG.mode === 'demo') { play(it); return; }
  S.stack.push(S.section);
  $('#grid').innerHTML = '<div class="empty">carregando episódios…</div>';
  try {
    const info = await api.seriesInfo(it.id, srvDoItem(it));
    const eps = [];
    const bySeason = info.episodes || {};
    Object.keys(bySeason).sort((a, b) => a - b).forEach(se => {
      bySeason[se].forEach(ep => eps.push({
        id: ep.id, kind: 'series', ext: ep.container_extension || 'mp4',
        n: `T${se} E${ep.episode_num || '?'} — ${clean(ep.title) || 'Episódio'}`,
        img: ep.info && ep.info.movie_image ? ep.info.movie_image : it.img, cat: '', rating: '',
      }));
    });
    $('#grid').className = 'grid';
    $('#grid').innerHTML = eps.length
      ? eps.map(e => cardHTML(e)).join('')
      : '<div class="empty">essa série não tem episódios listados</div>';
    wireCards();
    setLegend('');
  } catch (e) {
    $('#grid').innerHTML = `<div class="empty">não consegui abrir a série: ${esc(e.message)}</div>`;
  }
}

/* ------------------------------ player ----------------------------- */
let hls = null;
let playTimer = null;

function playerFail(title, msg) {
  document.getElementById('pfail-title').textContent = title || 'Não abriu';
  document.getElementById('pfail-txt').textContent = msg || '';
  $('#pfail').classList.add('on');
  $('#ptop').classList.remove('hide');
  $('#spin').classList.remove('on');
  clearTimeout(playTimer);
}

function playerClearFail() {
  $('#pfail').classList.remove('on');
  $('#spin').classList.remove('on');
  clearTimeout(playTimer);
}

document.getElementById('pfail-back').onclick = () => closePlayer();

function play(it, tentativa = 0) {
  if (CFG.mode === 'demo') {
    setLegend('Modo demonstração não reproduz — conecte seu servidor para assistir.');
    return;
  }
  const fontesDisp = fontes(it);
  const alvo = fontesDisp[Math.min(tentativa, fontesDisp.length - 1)];
  const url = streamUrl(it, alvo);
  if (!url) {   // servidor desligado/removido: não adianta abrir o player vazio
    setLegend('Esse título está num servidor que não está mais ligado.');
    return;
  }
  const v = $('#video');
  const box = $('#player');
  box.classList.add('on');
  playerClearFail();

  S.atual = it;
  S.aoVivo = it.kind === 'live';

  $('#spin').classList.add('on');
  $('#ptitle').textContent = it.n;
  const srvNome = (servidorPorId(alvo.s) || {}).name || 'servidor';
  $('#psub').textContent = (it.kind === 'live' ? 'ao vivo' : (it.kind === 'series' ? 'episódio' : 'filme'))
    + (fontesDisp.length > 1 ? ` · ${srvNome} (${tentativa + 1}/${fontesDisp.length})` : ` · ${srvNome}`);
  $('#pnow').hidden = true;
  $('#pnow').textContent = '';

  // ao vivo não tem barra de tempo; filme e episódio têm
  $('#pseek').hidden = S.aoVivo;
  $('#plive').hidden = !S.aoVivo;
  $('#pback10').style.opacity = S.aoVivo ? '.35' : '';
  $('#pfwd10').style.opacity = S.aoVivo ? '.35' : '';

  // tentar o próximo título/servidor — usado por todos os erros abaixo
  var tentaProximo = (motivo) => {
    const proximo = tentativa + 1;
    if (proximo < fontesDisp.length) {
      const s = servidorPorId(fontesDisp[proximo].s);
      setLegend(`não abriu em "${srvNome}" — tentando "${(s || {}).name || 'outro servidor'}"…`);
      playerFail('Trocando de servidor', `${motivo} Tentando "${(s || {}).name || 'outro servidor'}"…`);
      setTimeout(() => { if (S.atual === it) play(it, proximo); }, 900);
      return true;
    }
    return false;
  };

  const isHls = /\.m3u8(\?|$)/i.test(url) || it.kind === 'live';
  const src = (it.kind === 'live' || isHls) ? H + enc(url) : P + enc(url);

  if (hls) { hls.destroy(); hls = null; }
  if (isHls && window.Hls && window.Hls.isSupported()) {
    hls = new window.Hls({ enableWorker: true, lowLatencyMode: true });
    hls.loadSource(src);
    hls.attachMedia(v);
    hls.on(window.Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (tentaProximo('O servidor recusou o stream (' + d.details + ').')) return;
      playerFail('Esse canal não abriu',
        'O servidor recusou o stream (' + d.details + '). Tente outro canal ou confira se está no ar.');
    });
  } else {
    v.removeAttribute('src');
    v.src = src;
  }

  const ext = (it.ext || 'mp4').toUpperCase();
  const dica = it.kind === 'live'
    ? 'O canal pode estar fora do ar ou ser protegido. Tente outro.'
    : `O arquivo é .${ext}. Se for MKV/AVI, o navegador não toca — o app da TV toca normal. `
      + 'Se for MP4, pode ser o servidor recusando o pedido.';

  v.play().catch(() => {});

  clearTimeout(playTimer);
  const ultimaFonte = tentativa >= fontesDisp.length - 1;
  playTimer = setTimeout(() => {
    if (v.currentTime > 0 || v.readyState >= 3 || S.atual !== it) return;
    if (!ultimaFonte) {
      // não perde tempo: se o primeiro servidor não começou, já vai para o próximo
      if (tentaProximo(`Passaram-se 7 segundos sem o vídeo começar em "${srvNome}".`)) return;
    }
    // última fonte: pode ser só LENTA. Avisa, mas deixa o vídeo carregando.
    playerFail('Ainda carregando', `"${srvNome}" está demorando para entregar o vídeo. `
      + 'Se ele abrir, começa sozinho. Se não abrir em um minuto, volte e tente outra fonte.');
    playTimer = setTimeout(() => {
      if (v.currentTime > 0 || v.readyState >= 3 || S.atual !== it) return;
      playerFail('Demorou demais para abrir', 'Nenhum servidor entregou o vídeo. ' + dica);
    }, 45000);
  }, ultimaFonte ? 9000 : 7000);

  v.onplaying = () => {
    playerClearFail();
    $('#pvbig').textContent = '❚❚';
    $('#pplay').textContent = '❚❚';
    mostraControles();
  };
  v.onerror = () => {
    const code = v.error ? v.error.code : 0;
    if (tentaProximo('Esse servidor não entregou o arquivo.')) return;
    playerFail('Esse arquivo não abriu',
      dica + (code ? ` (código ${code} do navegador)` : '') + ' Já tentei todos os servidores.');
  };
  v.onwaiting = () => $('#spin').classList.add('on');
  v.oncanplay = () => $('#spin').classList.remove('on');

  // retomar de onde parou (filme e episódio)
  v.onloadedmetadata = () => {
    const salvo = CONT[key(it)];
    if (!S.aoVivo && salvo && salvo.pos > 15 && v.duration && salvo.pos < v.duration - 20) {
      v.currentTime = salvo.pos;
      setLegend(`Retomando de ${fmt(salvo.pos)}`);
    }
  };

  // barra de progresso + gravação do ponto
  v.ontimeupdate = () => {
    if (S.aoVivo || !v.duration || !isFinite(v.duration)) return;
    const pct = (v.currentTime / v.duration) * 100;
    const sk = $('#seek');
    if (document.activeElement !== sk) sk.value = String(Math.round(pct * 10));
    $('#tcur').textContent = fmt(v.currentTime);
    $('#tdur').textContent = fmt(v.duration);
    CONT[key(it)] = { kind: it.kind, id: it.id, at: Date.now(), pos: v.currentTime,
                      dur: v.duration, pct: Math.round(pct) };
    LS.set('cont', CONT);
  };

  // programação do canal no topo do player
  if (S.aoVivo) {
    epgFor(it.id, srvDoItem(it)).then(list => {
      if (S.atual !== it) return;
      const { now, next } = agoraDe(list);
      if (!now) return;
      $('#pnow').hidden = false;
      $('#pnow').textContent = 'Agora: ' + now.t + (next ? '   ·   Depois: ' + next.t + ' ' + hhmm(next.s) : '');
    });
  }
}

const fmt = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), seg = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(seg).padStart(2, '0')}`
           : `${m}:${String(seg).padStart(2, '0')}`;
};

function closePlayer() {
  clearTimeout(playTimer);
  clearTimeout(ctrlTimer);
  playerClearFail();
  S.atual = null;
  $('#player').classList.remove('ctrls');
  $('#ptop').classList.remove('hide');
  $('#pbot').classList.remove('hide');
  const v = $('#video');
  v.pause(); v.removeAttribute('src'); v.load();
  if (hls) { hls.destroy(); hls = null; }
  $('#player').classList.remove('on');
  $('#ptop').classList.remove('hide');
}
$('#pback').onclick = closePlayer;

/* ------------------------------ navegação -------------------------- */
function focusables() {
  // com uma janela aberta (ex.: "onde assistir"), o foco fica preso dentro dela
  const modal = document.getElementById('futmodal');
  const setup = document.getElementById('setup');
  const raiz = modal || (setup && setup.classList.contains('on') ? setup : document);
  return [...raiz.querySelectorAll('[data-focus]')].filter(el => {
    if (el.closest('[hidden]')) return false;
    // controle remoto: o que está desligado no CSS (display:none) também fica de fora
    if (!el.offsetParent && el.tagName !== 'BODY') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function ehCampo(el) {
  return !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/** No app, o teclado da TV é do Android: a página só pede para abrir. */
function pedeTeclado() {
  try {
    const n = window.MarajoNativo;
    if (n && n.pedirTeclado) n.pedirTeclado();
  } catch {}
}

function focusEl(el) {
  if (!el) return;
  document.querySelectorAll('.focus').forEach(x => x.classList.remove('focus'));
  el.classList.add('focus');
  S.focus = el;
  // Campo de texto NÃO recebe foco automático: no controle remoto isso abriria
  // o teclado da TV a cada seta e prenderia o cursor dentro do campo. O teclado
  // abre no OK (ver trataTecla), como em qualquer app de TV.
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (el.dataset && el.dataset.prev) {
    const it = findItem('live', el.dataset.prev);
    if (it) updateLivePreview(it);
  }
}

/** Primeiro item da janela que está aberta (tela de servidores, ajustes…). */
function focaPrimeiro() {
  const els = focusables();
  if (els.length) focusEl(els[0]);
}

/** Formulário de servidor em primeiro plano: navegação é pela ordem dos campos. */
function noSetup() {
  const s = document.getElementById('setup');
  return !!s && s.classList.contains('on') && !document.getElementById('futmodal');
}

/**
 * Setas andam de item em item, na ordem do documento.
 * [filtro] limita a um grupo (o menu lateral, por exemplo) — num menu em
 * coluna a ordem é obvia e não pode depender de medida na tela: era isso que
 * fazia a seta para baixo voltar para cima quando o menu rolava.
 */
function moveLinear(dir, filtro) {
  const todos = focusables();
  const els = filtro ? todos.filter(filtro) : todos;
  if (!els.length) return;
  const i = els.indexOf(S.focus);
  if (i < 0) { focusEl(els[0]); return; }
  const passo = (dir === 'down' || dir === 'right') ? 1 : -1;
  const alvo = els[Math.max(0, Math.min(els.length - 1, i + passo))];
  focusEl(alvo);
}

const noRail = el => !!(el && el.closest && el.closest('#rail'));
const noMenu = el => noRail(el);
const noConteudo = el => !noRail(el);

/** Primeiro item do conteúdo: os botões do destaque vêm antes de qualquer capa. */
function focaConteudo() {
  const hero = focusables().find(e => e.closest('#hero'));
  if (hero) { focusEl(hero); return; }
  const primeiro = focusables().find(noConteudo);
  if (primeiro) focusEl(primeiro);
}

/** Seta para a esquerda sem nada à esquerda: volta ao menu lateral. */
function focaMenu() {
  const itens = focusables().filter(noMenu);
  if (!itens.length) return;
  const atual = itens.find(e => e.classList.contains('on')) || itens[0];
  focusEl(atual);
}

function center(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r };
}

function moveDir(dir) {
  const els = focusables();
  if (!els.length) return;
  if (!S.focus || !els.includes(S.focus)) { focusEl(els[0]); return; }

  // menu lateral: coluna, então cima/baixo é a ordem da lista. A direita leva
  // aos botões do destaque (e não para uma capa qualquer).
  if (noRail(S.focus)) {
    if (dir === 'up' || dir === 'down') { moveLinear(dir, noRail); return; }
    if (dir === 'right') { focaConteudo(); return; }
    return;
  }

  const c = center(S.focus);
  let best = null, bestScore = Infinity;
  els.forEach(el => {
    if (el === S.focus) return;
    if (noRail(el) && dir !== 'left') return;   // o menu só é alcançado pela esquerda
    const t = center(el);
    let ok = false, primary = 0, secondary = 0;
    if (dir === 'left' && t.x < c.x - 4) { ok = true; primary = c.x - t.x; secondary = Math.abs(t.y - c.y); }
    if (dir === 'right' && t.x > c.x + 4) { ok = true; primary = t.x - c.x; secondary = Math.abs(t.y - c.y); }
    if (dir === 'up' && t.y < c.y - 4) { ok = true; primary = c.y - t.y; secondary = Math.abs(t.x - c.x); }
    if (dir === 'down' && t.y > c.y + 4) { ok = true; primary = t.y - c.y; secondary = Math.abs(t.x - c.x); }
    if (!ok) return;
    const score = primary + secondary * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  });
  if (best) { focusEl(best); return; }
  // nada à esquerda: volta para o menu, como em qualquer app de TV
  if (dir === 'left') focaMenu();
}

/* Uma função só trata a tecla, venha ela do navegador (keydown) ou do app
   (controle remoto da TV pela ponte nativa). Sem isso a tela de servidores
   ficava parada: seta não move foco e OK não clica em nada no WebView. */
function trataTecla(key, ev) {
  const pd = () => { if (ev) ev.preventDefault(); };
  const ativo = document.activeElement;
  const typing = ehCampo(ativo);

  if ($('#player').classList.contains('on')) {
    if (key === 'Escape' || key === 'Backspace') { pd(); closePlayer(); return; }
    if (key === ' ' || key === 'Enter') { pd(); togglePlay(); return; }
    if (key === 'ArrowLeft') { pd(); pular(-10); return; }
    if (key === 'ArrowRight') { pd(); pular(10); return; }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      pd();
      const v = $('#video');
      v.volume = Math.max(0, Math.min(1, v.volume + (key === 'ArrowUp' ? .1 : -.1)));
      $('#vol').value = String(Math.round(v.volume * 100));
      mostraControles();
      return;
    }
    mostraControles();
    return;
  }

  if (typing) {
    // dentro do campo, as setas são do teclado da TV; sair é com Voltar/Esc
    if (key === 'Escape') { ativo.blur(); pd(); return; }
    // OK num campo de uma linha fecha o teclado e devolve o foco à navegação
    if (key === 'Enter' && ativo.tagName === 'INPUT') { ativo.blur(); pd(); return; }
    return;
  }

  const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  if (map[key]) {
    pd();
    // nada em foco (primeira abertura, troca de tela): marca o primeiro item
    if (!S.focus || !document.contains(S.focus) || !S.focus.classList.contains('focus')) focaPrimeiro();
    // formulário de servidor: ordem dos campos, não posição na tela — num
    // formulário a seta para baixo tem que ir para o campo de baixo
    else if (noSetup()) moveLinear(map[key]);
    else moveDir(map[key]);
    return;
  }
  if (key === 'Enter') {
    pd();
    const alvo = S.focus && document.contains(S.focus) ? S.focus : null;
    if (!alvo) { focaPrimeiro(); return; }
    if (ehCampo(alvo)) {
      try { alvo.focus({ preventScroll: true }); } catch { alvo.focus(); }
      pedeTeclado();
      return;
    }
    alvo.click();
    return;
  }
  if (key === 'Escape' || key === 'Backspace') {
    if (ehCampo(ativo)) { ativo.blur(); pd(); return; }
    if (document.getElementById('futmodal')) { fechaTransmissoes(); return; }
    if (S.detail) { closeDetail(); return; }
    if (S.stack.length) { const s = S.stack.pop(); S.section = s; render(); }
    else go('home');
  }
}

document.addEventListener('keydown', e => {
  // no app quem manda a tecla é a ponte nativa (senão ela contaria duas vezes)
  if (window.__marajoPonte && e.isTrusted) return;
  trataTecla(e.key, e);
});

/** Chamada pelo app quando o controle manda seta/OK. */
window.__marajoTecla = function (nome) {
  try { trataTecla(nome, null); } catch (err) { /* tecla nunca derruba a tela */ }
};



/* ============================ futebol ============================
   Duas fontes, como tem que ser:
   1) CATÁLOGO (Xtream/EPG) — quais partidas têm transmissão em algum canal
      seu. A evidência é o título do programa: "Real Madrid x Man City" na ESPN.
   2) CALENDÁRIO (TheSportsDB, API pública) — escudo, placar e situação reais.
   O que não cruzar com o catálogo não aparece: nada de jogo que você não pode ver.
   Se a segunda fonte falhar, a tela continua de pé com o que veio do EPG.      */

const ESPORTE = /(esporte|sport|sportv|espn|premiere|tnt|combate|ufc|fight|dazn|conmebol|copa|futebol|soccer|arena|band ?sport|fox ?sport|eurosport|nba|nfl|f1|motorsport|liga)/i;

const CAMPS = [
  ['Brasileirão', /brasileir/i],
  ['Champions League', /champions/i],
  ['Libertadores', /libertadores/i],
  ['Sul-Americana', /sul.?americana/i],
  ['Copa do Brasil', /copa do brasil/i],
  ['Premier League', /premier league|ingl[eê]s/i],
  ['La Liga', /la liga|espanhol/i],
  ['Serie A', /serie a|italian/i],
  ['Bundesliga', /bundesliga|alem[aã]o/i],
  ['Ligue 1', /ligue 1|franc[eê]s/i],
  ['Copa do Mundo', /copa do mundo|mundial/i],
  ['Paulistão', /paulist/i],
  ['Carioca', /carioca/i],
  ['Mineiro', /mineiro/i],
  ['Copa do Nordeste', /nordeste/i],
  ['NBA', /\bnba\b/i],
  ['NFL', /\bnfl\b/i],
  ['Fórmula 1', /f[oó]rmula 1|\bf1\b/i],
  ['UFC', /\bufc\b/i],
  ['Vôlei', /v[oô]lei/i],
  ['Tênis', /t[eê]nis|atp|wta/i],
];

/* ordem em que as competições aparecem na tela */
const ORDEM_CAMP = ['Brasileirão', 'Champions League', 'Libertadores', 'Premier League',
  'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1', 'Copa do Brasil', 'Sul-Americana',
  'NBA', 'NFL', 'Vôlei', 'Fórmula 1', 'UFC', 'Tênis', 'Copa do Mundo'];

const FUT = {
  jogos: null, at: 0, carregando: false,
  dia: 0, status: 'todos', camp: '', busca: '',
  fonteOk: null,          // null = ainda não tentou, false = calendário indisponível
};

const TIMES_FAV = new Set(LS.get('times', []));

function canaisEsporte() {
  return S.live.filter(c => ESPORTE.test(c.n || '') || ESPORTE.test(catNomeDoCanal(c)));
}
function catNomeDoCanal(c) {
  const x = (S.cats.live || []).find(k => String(k.id) === String(c.ck));
  return x ? x.n : '';
}
/* a categoria do canal é a CHAVE (slug do nome), não o id numérico do painel */
function catKeyDe(c) { return String(c.ck != null ? c.ck : (c.cat || '')); }

/* ------------------------------ texto ------------------------------ */
/* comparação de busca sem acento: "vinganca" acha "Vingança" */
const semAcento = (s) => String(s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const SEP_TIME =/\s+(?:x|X|×|vs\.?|VS\.?|V\.?)\s+/;
const FASE = /\b(oitavas|quartas|semifinais?|semi|final|finalíssima|jornada|rodada|round|matchday|leg|ida|volta|grupo [a-z]|playoffs?|qualificat[oó]ria|disputa de 3|3[ºo] lugar)\b/i;

const CAUDA = /\b(ao vivo|live|direto|direct|exclusivo|hd|fhd|uhd|4k|sd|reprise|gravado)\b/i;

/* "Real Madrid x Manchester City" → { a, b, campeonato } */
function separaTimes(titulo) {
  if (!titulo) return null;
  let t = String(titulo).trim();

  let campeonato = '';
  const pre = t.match(/^([^:]{2,42}):\s*(.+)$/);
  if (pre && SEP_TIME.test(pre[2])) { campeonato = pre[1].trim(); t = pre[2]; }

  const partes = t.split(SEP_TIME);
  if (partes.length !== 2) return null;

  const tiraFase = (x) => {
    const m = x.match(/^(.+?)\s+[-–—]\s+(.{3,44})$/);
    if (m && (FASE.test(m[2]) || CAUDA.test(m[2])) && !FASE.test(m[1])) return m[1];
    return x;
  };
  const tiraComp = (x) => {
    const m = x.match(/^(.{2,28}?)\s+[-–—]\s+(.{4,})$/);
    if (!m) return x;
    const cab = m[1].trim(), resto = m[2].trim();
    if (CAUDA.test(cab) || FASE.test(cab)) return x;
    if (!campeonato) campeonato = cab;
    return resto;
  };
  const limpa = (x) => {
    let v = x
      .replace(/\((?:ao vivo|live|hd|fhd|uhd|4k|sd|hdr|reprise|vt|direto|direct|exclusivo|legendado|dublado)\)/ig, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    v = tiraFase(v);
    v = tiraComp(v);
    return v.replace(/\s+[-–—]$/, '').trim();
  };

  const a = limpa(partes[0]), b = limpa(partes[1]);
  if (a.length < 3 || b.length < 3) return null;
  if (a.length > 38 || b.length > 38) return null;
  if (/\d{1,2}[:h]\d{2}/.test(a + b)) return null;
  if (/programa|igreja|culto|gradua|universp|missa|sorteio|debate|mesa redonda|reprise de/i.test(a + b)) return null;

  return { a, b, campeonato };
}

function campeonatoDe(prefixo, texto) {
  const tudo = (prefixo || '') + ' ' + (texto || '');
  for (const [nome, re] of CAMPS) if (re.test(tudo)) return nome;
  const p = (prefixo || '').replace(/\s+/g, ' ').trim();
  if (p && p.length >= 3 && p.length <= 34 && !/\|/.test(p)) {
    return p.replace(/\b\w/g, ch => ch.toUpperCase());
  }
  return '';
}

/* ------------------------- comparação de nomes ------------------------- */
const STOP_TIME = new Set(['fc', 'sc', 'cf', 'ac', 'ec', 'club', 'clube', 'de', 'do', 'da', 'dos', 'das', 'the', 'cd', 'sd', 'fk', 'sk', 'bk']);
const ALIAS = {
  man: 'manchester', utd: 'united', city: 'city', wolves: 'wolverhampton',
  psg: 'paris', bayern: 'bayern', juve: 'juventus', barca: 'barcelona',
  atletico: 'atletico', inter: 'internazionale', milan: 'milan',
};

const tokensTime = (s) => semAcento(s)
  .replace(/[.]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ')
  .split(/\s+/)
  .filter(w => w && !STOP_TIME.has(w) && w.length > 1)
  .map(w => ALIAS[w] || w);

/* nomes de time batem? exige TODOS os tokens do menor lado presentes no outro */
function timeParecido(a, b) {
  const A = tokensTime(a), B = tokensTime(b);
  if (!A.length || !B.length) return false;
  const [curto, longo] = A.length <= B.length ? [A, B] : [B, A];
  let achou = 0;
  for (const x of curto) {
    if (longo.some(y => y === x
      || (x.length >= 3 && y.startsWith(x.slice(0, 3)))
      || (y.length >= 3 && x.startsWith(y.slice(0, 3))))) achou++;
  }
  return achou === curto.length;
}

/* ------------------------------ tempo ------------------------------ */
const FUSO = 'America/Sao_Paulo';
const diaChave = (ms) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms));
  return p; // YYYY-MM-DD
};
const diaChaveDe = (off) => {
  const d = new Date(); d.setDate(d.getDate() + off);
  return diaChave(d.getTime());
};

/* --------------------- calendário externo (ESPN, API pública) ---------------------
   Um pedido por esporte por dia devolve TODAS as partidas daquele dia, já com
   escudo do time, placar e relógio — inclusive o minuto quando está rolando.
   Sem chave, sem login. Se a rede falhar, a tela continua só com o EPG.        */
/* SÓ FUTEBOL. A aba não mostra basquete, futebol americano nem outro esporte,
   então nem buscamos essas rotas — uma requisição por dia, não três.        */
const ESPN_LIGAS = [
  { rota: 'soccer/all', esporte: 'futebol', nome: '' },
];
/* as chamadas passam pelo serve.py (/espn): ele grava em disco, enfileira uma
   por vez e devolve a copia antiga quando a API limita o IP (429) - sem isso a
   tela de futebol fica vazia depois de algumas recargas. */
const CAL_CACHE = { mem: new Map() };

// a versão no nome do cache invalida o que ficou gravado de uma fonte antiga
const calKey = (dia) => 'cal3.' + dia;

async function buscaEspn(rota, dataYmd) {
  const url = `/espn?rota=${enc(rota)}&d=${dataYmd}`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
  finally { clearTimeout(t); }
}

function normalizaEvento(e, esporte, liga) {
  const c = (e.competitions || [])[0] || {};
  const comps = c.competitors || [];
  const casa = comps.find(x => x.homeAway === 'home') || comps[0] || {};
  const fora = comps.find(x => x.homeAway === 'away') || comps[1] || {};
  const st = c.status || e.status || {};
  const tipo = st.type || {};
  return {
    casa: (casa.team || {}).displayName || (casa.team || {}).name || '',
    fora: (fora.team || {}).displayName || (fora.team || {}).name || '',
    casaCurto: (casa.team || {}).abbreviation || '',
    foraCurto: (fora.team || {}).abbreviation || '',
    casaLogo: (casa.team || {}).logo || '',
    foraLogo: (fora.team || {}).logo || '',
    casaScore: casa.score != null && casa.score !== '' ? String(casa.score) : '',
    foraScore: fora.score != null && fora.score !== '' ? String(fora.score) : '',
    nota: String(c.altGameNote || '').split(',')[0].trim() || liga || '',
    estado: tipo.state || '',              // pre | in | post
    relogio: st.displayClock || '',
    periodo: st.period || 0,
    esporte: esporte || 'futebol',
    detalhe: tipo.shortDetail || '',
    inicio: Date.parse(c.date || e.date || '') || 0,
  };
}

async function calendarioDoDia(dia) {
  if (CAL_CACHE.mem.has(dia)) return CAL_CACHE.mem.get(dia);

  const salvo = LS.get(calKey(dia), null);
  // hoje envelhece rápido (placar muda); os outros dias quase não mudam
  const validade = (dia === diaChaveDe(0) ? 10 : 360) * 60 * 1000;
  if (salvo && Date.now() - salvo.at < validade) {
    CAL_CACHE.mem.set(dia, salvo.eventos);
    FUT.fonteOk = salvo.ok !== false;
    return salvo.eventos;
  }
  // se a última tentativa falhou, espera antes de insistir (não martela a API)
  if (salvo && salvo.ok === false && Date.now() - salvo.at < 3 * 60 * 1000) {
    CAL_CACHE.mem.set(dia, salvo.eventos || []);
    FUT.fonteOk = false;
    return salvo.eventos || [];
  }

  const ymd = dia.replace(/-/g, '');
  const respostas = await Promise.all(ESPN_LIGAS.map(l => buscaEspn(l.rota, ymd)));

  let ok = false;
  const eventos = [];
  respostas.forEach((j, i) => {
    if (!j || !Array.isArray(j.events)) return;
    ok = true;
    const cfg = ESPN_LIGAS[i] || {};
    j.events.forEach(e => {
      const n = normalizaEvento(e, cfg.esporte || 'futebol', cfg.nome || '');
      if (n.casa && n.fora) eventos.push(n);
    });
  });

  FUT.fonteOk = ok;
  // falhou mas já tínhamos um calendário: mostra o antigo em vez de ficar vazio
  const usar = !ok && salvo && Array.isArray(salvo.eventos) && salvo.eventos.length ? salvo.eventos : eventos;
  LS.set(calKey(dia), { at: Date.now(), eventos: usar, ok });
  CAL_CACHE.mem.set(dia, usar);
  return usar;
}

/* procura a partida do nosso EPG dentro do calendário */
function casarEvento(jogo, eventos) {
  for (const e of eventos) {
    const casa = timeParecido(jogo.a, e.casa) && timeParecido(jogo.b, e.fora);
    const fora = timeParecido(jogo.a, e.fora) && timeParecido(jogo.b, e.casa);
    if (casa || fora) return { ev: e, invertido: fora && !casa };
  }
  return null;
}

/* ------------------------------ coleta ------------------------------ */
function slugTimeKey(s) { return tokensTime(s).join(''); }

async function coletaJogos(forcar) {
  if (!forcar && FUT.jogos && Date.now() - FUT.at < 5 * 60 * 1000) return FUT.jogos;

  if (CFG.mode === 'demo') {
    const demo = await jogosDeDemonstracao();
    if (demo.length) { FUT.jogos = demo; FUT.at = Date.now(); return demo; }
  }

  const canais = canaisEsporte();
  const fila = [...canais];
  const mapa = new Map();
  const limite = Date.now() + 7 * 24 * 3600 * 1000;

  const workers = Array.from({ length: 4 }, async () => {
    while (fila.length) {
      const c = fila.shift();
      let lista = [];
      try { lista = await epgFor(c.id, servidorPorId(c.s)); } catch { lista = []; }
      for (const p of lista) {
        if (!p.s || p.s > limite) continue;
        const times = separaTimes(p.t);
        if (!times) continue;
        const k = [slugTimeKey(times.a), slugTimeKey(times.b)].sort().join('|') + '|' + diaChave(p.s);
        let j = mapa.get(k);
        if (!j) {
          j = { id: k, a: times.a, b: times.b, ini: p.s, fim: p.e, camp: '', canais: [], ev: null };
          mapa.set(k, j);
        }
        j.ini = Math.min(j.ini, p.s);
        j.fim = Math.max(j.fim, p.e);
        if (!j.camp) j.camp = campeonatoDe(times.campeonato, p.t + ' ' + (p.d || ''));
        if (!j.canais.some(x => String(x.id) === String(c.id))) {
          j.canais.push({ id: c.id, n: c.n, img: c.img, s: c.s, ini: p.s, fim: p.e, prog: p.t });
        }
      }
    }
  });
  await Promise.all(workers);

  let jogos = [...mapa.values()];

  // enriquece com escudo / placar / situação
  const dias = [...new Set(jogos.map(j => diaChave(j.ini)))];
  for (const dia of dias) {
    let eventos = [];
    try { eventos = await calendarioDoDia(dia); } catch { eventos = []; }
    if (!eventos.length) continue;
    for (const j of jogos) {
      if (diaChave(j.ini) !== dia) continue;
      const achado = casarEvento(j, eventos);
      if (!achado) continue;
      const { ev, invertido } = achado;
      j.ev = ev;
      j.esporte = ev.esporte || j.esporte || 'futebol';
      j.escA = invertido ? ev.foraLogo : ev.casaLogo;
      j.escB = invertido ? ev.casaLogo : ev.foraLogo;
      guardaEscudo(j.a, j.escA); guardaEscudo(j.b, j.escB);
      // nome oficial do time quando o do EPG vinha abreviado ("Man. United")
      const nomeA = invertido ? ev.fora : ev.casa;
      const nomeB = invertido ? ev.casa : ev.fora;
      if (nomeA && nomeB && (timesMuitoDiferentes(j.a, nomeA) || timesMuitoDiferentes(j.b, nomeB))) {
        j.a = nomeA; j.b = nomeB;
      }
      if ((!j.camp || j.camp === 'Futebol') && ev.nota) j.camp = ev.nota;
    }
  }

  jogos.sort((x, y) => x.ini - y.ini);
  FUT.jogos = jogos; FUT.at = Date.now();
  return jogos;
}

/* Nome de competição que vai para o cabeçalho do grupo. O calendário da ESPN
   traz dezenas de torneios ("Copa del Rey", "KNVB Beker", "Eliteserien Pro/Rel");
   numa TV isso vira uma lista de grupos de 1 cartão. Só as competições grandes
   ganham grupo próprio — o resto cai em "Outras competições".               */
function competicaoCurta(nota) {
  const t = String(nota || '').trim();
  if (!t) return 'Outras competições';
  for (const [nome, re] of CAMPS) if (re.test(t)) return nome;    // nome conhecido
  return t.length > 32 ? t.slice(0, 32).trim() : t;               // ou o nome real
}

async function jogosDeDemonstracao() {
  const canais = canaisEsporte();
  const out = [];
  const limite = [40, 24];   // hoje mostra mais, amanhã menos

  for (const off of [0, 1]) {
    // três requisições por dia (futebol, NBA, NFL) — o calendário geral já
    // traz o nome da competição em altGameNote, não precisa buscar por liga
    const eventos = await calendarioDoDia(diaChaveDe(off));
    const peso = (e) => e.estado === 'in' ? 0 : e.estado === 'pre' ? 1 : 2;
    const lista = eventos.slice()
      .sort((a, b) => peso(a) - peso(b) || (a.inicio || 0) - (b.inicio || 0))
      .slice(0, limite[off]);

    lista.forEach((e, i) => {
      const c = canais.length ? canais[i % canais.length] : null;
      const ini = e.inicio || (Date.now() + off * 86400000 + i * 3600000);
      out.push({
        id: 'demo-' + off + '-' + i, a: e.casa, b: e.fora,
        ini, fim: ini + 2 * 3600000,
        camp: competicaoCurta(e.nota), esporte: e.esporte || 'futebol',
        canais: c ? [{ id: c.id, n: c.n, img: c.img, s: c.s, ini, fim: ini + 2 * 3600000,
                       demo: true, prog: e.casa + ' x ' + e.fora }] : [],
        ev: e, escA: e.casaLogo, escB: e.foraLogo,
      });
      guardaEscudo(e.casa, e.casaLogo); guardaEscudo(e.fora, e.foraLogo);
    });
  }
  return out.sort((x, y) => x.ini - y.ini);
}

function timesMuitoDiferentes(nosso, oficial) {
  const a = semAcento(nosso), b = semAcento(oficial);
  if (a === b) return false;
  return b.length > a.length + 4 || /[.]/.test(nosso);
}

/* ------------------------------ estado ------------------------------ */
function statusJogo(j) {
  if (j.ev && j.ev.estado) {
    if (j.ev.estado === 'in') return 'vivo';
    if (j.ev.estado === 'post') return 'fim';
    if (j.ev.estado === 'pre') return 'breve';
  }
  const n = Date.now();
  return n < j.ini ? 'breve' : n > j.fim ? 'fim' : 'vivo';
}

/* placar só quando a partida começou — "0–0" antes do apito é mentira */
function placarJogo(j) {
  const ev = j.ev;
  if (!ev || !ev.estado || ev.estado === 'pre') return null;
  if (ev.casaScore === '' || ev.foraScore === '') return null;
  const invertido = timeParecido(j.a, ev.fora) && !timeParecido(j.a, ev.casa);
  return invertido ? [ev.foraScore, ev.casaScore] : [ev.casaScore, ev.foraScore];
}

/* futebol: "68'"; basquete/NFL: "3º · 08:12" */
function minutoDoEvento(ev) {
  if (!ev) return '';
  const rel = String(ev.relogio || '').trim();
  if ((ev.esporte || 'futebol') === 'futebol') {
    const m = rel.match(/(\d{1,3})/);
    return m ? m[1] + "'" : '';
  }
  const per = ev.periodo ? ev.periodo + 'º' : '';
  return [per, rel].filter(Boolean).join(' · ');
}

/* ------------------------------ tela ------------------------------ */
const DIAS_NOME = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function rotuloDia(off) {
  if (off === -1) return 'Ontem';
  if (off === 0) return 'Hoje';
  if (off === 1) return 'Amanhã';
  const d = new Date(); d.setDate(d.getDate() + off);
  return DIAS_NOME[d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0');
}

function diasComJogos(jogos) {
  const set = new Set([0]);
  const hoje = diaChaveDe(0);
  const dias = {};
  for (let i = -1; i <= 6; i++) dias[diaChaveDe(i)] = i;
  jogos.forEach(j => { const k = diaChave(j.ini); if (k in dias) set.add(dias[k]); });
  return [...set].sort((a, b) => a - b);
}

const jogosDoDia = (jogos, off) => {
  const k = diaChaveDe(off);
  return jogos.filter(j => diaChave(j.ini) === k);
};

/* em que dia a partida cai, em relação a hoje (-1 ontem, 0 hoje, 1 amanhã…) */
function difDiaDe(ms) {
  const k = diaChave(ms);
  for (let off = -7; off <= 7; off++) if (diaChaveDe(off) === k) return off;
  return null;
}

async function renderFootball() {
  $('#rows').hidden = true;
  $('#gridwrap').hidden = true;
  $('#configwrap').hidden = true;
  $('#livewrap').hidden = false;
  $('#hero').style.display = 'none';
  $('#quicktop').style.display = 'none';

  const caixa = $('#livewrap');
  caixa.innerHTML = `
    <div class="futpage">
      <div class="futhead2">
        <div>
          <h2>Futebol</h2>
          <small>Encontre a partida e escolha onde assistir.</small>
        </div>
        <div class="futsearch">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="futq" placeholder="Buscar time…" autocomplete="off" value="${esc(FUT.busca)}">
        </div>
      </div>
      <div class="futdays" id="futdays"></div>
      <div class="futlist" id="futlist"><div class="empty">lendo a programação dos canais…</div></div>
      <p class="futnota">${CFG.mode === 'demo'
        ? 'Modo demonstração: partidas, escudos e placares vêm do calendário público da ESPN; o canal exibido é ilustrativo.'
        : 'Partidas do calendário público da ESPN, cruzadas com a programação (EPG) dos seus canais de esporte. Horários no fuso de Brasília.'}</p>
    </div>`;

  const inp = $('#futq');
  inp.oninput = () => { FUT.busca = inp.value; desenhaListaJogos(); };
  inp.onkeydown = (e) => e.stopPropagation();

  if (!canaisEsporte().length) {
    $('#futlist').innerHTML = `<div class="sempty"><b>Nenhum canal de esporte neste servidor.</b>
      <span>A aba Futebol cruza a programação dos seus canais de esporte com o calendário real
      de partidas. Se o seu servidor tem ESPN, SporTV, Premiere e afins, eles aparecem aqui.</span></div>`;
    setLegend('');
    return;
  }

  FUT.carregando = true;
  desenhaListaJogos();

  const jogos = await coletaJogos(false);
  FUT.carregando = false;
  if (S.section !== 'football') return;
  desenhaTudo(jogos);
  setLegend('');
}

function desenhaTudo(jogos) {
  const dias = diasComJogos(jogos);
  if (!dias.includes(FUT.dia)) FUT.dia = dias.includes(0) ? 0 : (dias[0] ?? 0);

  $('#futdays').innerHTML = dias.map(d => `
    <div class="fday ${FUT.dia === d ? 'on' : ''}" data-focus data-fday="${d}">${rotuloDia(d)}</div>`).join('');
  $('#futdays').querySelectorAll('[data-fday]').forEach(el => el.onclick = () => {
    FUT.dia = Number(el.dataset.fday); desenhaTudo(FUT.jogos || []);
  });

  const doDia = jogosDoDia(jogos, FUT.dia);
  const chips = [
    ['todos', 'Todas'], ['vivo', 'Ao vivo'], ['breve', 'Em breve'], ['fim', 'Encerradas'],
    ...(TIMES_FAV.size ? [['fav', 'Meus times']] : []),
  ];
  const linhaChips = document.createElement('div');
  linhaChips.className = 'futchips';
  linhaChips.innerHTML = chips.map(([k, t]) =>
    `<div class="chip2 ${FUT.status === k ? 'on' : ''}" data-focus data-fstat="${k}">${t}</div>`).join('');
  const antigo = document.querySelector('.futchips');
  if (antigo) antigo.replaceWith(linhaChips); else $('#futdays').after(linhaChips);
  linhaChips.querySelectorAll('[data-fstat]').forEach(el => el.onclick = () => {
    FUT.status = el.dataset.fstat; desenhaTudo(FUT.jogos || []);
  });

  desenhaListaJogos();
}

/* agrupa por competição, na ordem de ORDEM_CAMP.
   Competição com uma partida só não merece um grupo próprio — cai em
   "Outras competições", que fica sempre no fim.                            */
const COMPETICAO_GRANDE = (n) => CAMPS.some(([nome]) => nome === n);

function agrupaPorCampeonato(lista) {
  const reais = lista.map(j => competicaoCurta(j.camp));
  const contagem = new Map();
  reais.forEach(c => contagem.set(c, (contagem.get(c) || 0) + 1));

  const mapa = new Map();
  lista.forEach((j, i) => {
    const c = reais[i];
    const k = (contagem.get(c) > 1 || COMPETICAO_GRANDE(c)) ? c : 'Outras competições';
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(j);
  });

  const ordem = (nome) => {
    if (nome === 'Outras competições') return 999;
    const i = ORDEM_CAMP.indexOf(nome);
    return i < 0 ? 99 : i;
  };
  return [...mapa.entries()].sort((a, b) => ordem(a[0]) - ordem(b[0]) || a[0].localeCompare(b[0]));
}

function desenhaListaJogos() {
  const alvo = $('#futlist');
  if (!alvo) return;
  const jogos = FUT.jogos || [];

  if (FUT.carregando && !jogos.length) {
    alvo.innerHTML = '<div class="empty">lendo a programação dos canais…</div>';
    return;
  }

  let lista = jogosDoDia(jogos, FUT.dia);
  if (FUT.status === 'fav') lista = lista.filter(j => TIMES_FAV.has(j.a) || TIMES_FAV.has(j.b));
  else if (FUT.status !== 'todos') lista = lista.filter(j => statusJogo(j) === FUT.status);
  if (FUT.busca.trim()) {
    const q = semAcento(FUT.busca).trim();
    lista = lista.filter(j => semAcento(j.a).includes(q) || semAcento(j.b).includes(q));
  }

  if (!lista.length) {
    alvo.innerHTML = `<div class="sempty"><b>Nenhuma partida ${FUT.busca ? 'para esse time ' : ''}aqui.</b>
      <span>${jogos.length
        ? 'Tente outro dia ou tire os filtros.'
        : 'A programação dos canais de esporte não trouxe partidas. Isso depende do EPG que o seu servidor fornece.'}</span></div>`;
    return;
  }

  alvo.innerHTML = agrupaPorCampeonato(lista).map(([camp, itens]) => `
    <section class="futgroup">
      <div class="ghead2">
        <span class="gdot"></span>
        <h3>${esc(camp)}</h3>
        <span class="gcount">${itens.length} ${itens.length > 1 ? 'partidas' : 'partida'}</span>
      </div>
      <div class="gcards">${itens.map(cardJogo).join('')}</div>
    </section>`).join('');

  pintaEscudos();
  alvo.querySelectorAll('[data-jogo]').forEach(el => el.onclick = () => {
    const j = (FUT.jogos || []).find(x => x.id === el.dataset.jogo);
    if (j) abreTransmissoes(j);
  });
  alvo.querySelectorAll('[data-estrela]').forEach(el => el.onclick = (ev) => {
    ev.stopPropagation();
    const alvoTime = el.dataset.time;
    TIMES_FAV.has(alvoTime) ? TIMES_FAV.delete(alvoTime) : TIMES_FAV.add(alvoTime);
    LS.set('times', [...TIMES_FAV]); desenhaTudo(FUT.jogos || []);
  });
  wireCards();
}

const iniciaisTime = (n) => (n || '').split(/[\s.]+/).filter(Boolean)
  .map(x => x[0]).join('').slice(0, 3).toUpperCase();

/* ---- escudo do time ----------------------------------------------------
   O calendário da ESPN traz o escudo pronto quando a partida é encontrada.
   Quando não é (EPG do servidor sem correspondência), o time fica guardado
   aqui e o escudo é buscado pelo NOME e memorizado — na próxima vez ele já
   aparece sem depender de rede.                                            */
const ESCUDOS = LS.get('escudos', {}) || {};
const BUSCANDO_ESCUDO = new Map();

function guardaEscudo(nome, url) {
  if (!nome || !url) return;
  const k = semAcento(nome);
  if (!k || ESCUDOS[k] === url) return;
  ESCUDOS[k] = url;
  const chaves = Object.keys(ESCUDOS);
  if (chaves.length > 900) chaves.slice(0, 300).forEach(c => delete ESCUDOS[c]);
  LS.set('escudos', ESCUDOS);
}

const escudoSalvo = (nome) => ESCUDOS[semAcento(nome)] || '';

const SEM_ESCUDO = new Set();   // times que a ESPN não conhece — não insistir

async function buscaEscudo(nome) {
  const k = semAcento(nome);
  if (!k) return '';
  if (ESCUDOS[k]) return ESCUDOS[k];
  if (SEM_ESCUDO.has(k)) return '';
  if (BUSCANDO_ESCUDO.has(k)) return BUSCANDO_ESCUDO.get(k);
  const p = (async () => {
    try {
      const r = await fetch('/escudo?time=' + enc(nome));
      if (!r.ok) return '';
      const j = await r.json();
      if (j && j.logo) { guardaEscudo(nome, j.logo); return j.logo; }
      SEM_ESCUDO.add(k);
      return '';
    } catch { return ''; }
    finally { BUSCANDO_ESCUDO.delete(k); }
  })();
  BUSCANDO_ESCUDO.set(k, p);
  return p;
}

/* troca as iniciais pelo escudo assim que ele chega */
async function pintaEscudos() {
  const vazios = [...document.querySelectorAll('.mcard [data-escudo].ini')];
  if (!vazios.length) return;
  const nomes = [...new Set(vazios.map(el => el.dataset.escudo))].filter(Boolean).slice(0, 8);
  await Promise.all(nomes.map(async nome => {
    const url = await buscaEscudo(nome);
    if (!url) return;
    document.querySelectorAll('.mcard [data-escudo]').forEach(el => {
      if (el.dataset.escudo !== nome || !el.classList.contains('ini')) return;
      // nada de loading="lazy" aqui: a imagem é criada fora do documento e o
      // navegador nunca a carregaria dentro de um cartão já desenhado
      const img = new Image();
      img.alt = nome;
      img.onload = () => { el.classList.remove('ini'); el.textContent = ''; el.appendChild(img); };
      img.src = P + enc(url);
    });
  }));
}

function escudo(url, nome, classe) {
  const src = url || escudoSalvo(nome);
  const dado = esc(nome || '');
  if (!src) return `<span class="${classe} ini" data-escudo="${dado}">${esc(iniciaisTime(nome))}</span>`;
  return `<span class="${classe}" data-escudo="${dado}"><img src="${P + enc(src)}" loading="lazy" alt="${dado}"
    onerror="this.parentNode.classList.add('ini');this.parentNode.textContent='${esc(iniciaisTime(nome))}'"></span>`;
}

function cardJogo(j) {
  const st = statusJogo(j);
  const aoVivo = j.canais.some(c => Date.now() >= c.ini && Date.now() < c.fim);
  const classe = st === 'vivo' ? (aoVivo || j.ev ? 'vivo' : 'mudo') : st;
  const rotulo = st === 'vivo' ? (aoVivo || j.ev ? 'AO VIVO' : 'SEM SINAL')
    : st === 'fim' ? 'ENCERRADO' : 'EM BREVE';

  const placar = placarJogo(j);
  const centro = placar
    ? `<b class="score">${esc(String(placar[0]))}<i>–</i>${esc(String(placar[1]))}</b>`
    : `<b class="score vs">VS</b>`;

  // topo à direita: o dia, e só quando não é hoje (a hora fica no miolo do card)
  const dif = difDiaDe(j.ini);
  const sub = dif === 0 || dif === null ? '' : rotuloDia(dif);

  // miolo: hora do jogo, minuto ao vivo ou "fim de jogo"
  const info = st === 'vivo'
    ? (minutoDoEvento(j.ev) || 'em andamento')
    : st === 'fim' ? 'fim de jogo' : hhmm(j.ini);

  const favA = TIMES_FAV.has(j.a), favB = TIMES_FAV.has(j.b);
  const n = j.canais.length;

  return `<article class="mcard ${classe}" data-focus data-jogo="${esc(j.id)}">
    <header class="mcard-top">
      <span class="mstatus ${classe}"><i></i>${rotulo}</span>
      <span class="mtime">${sub}</span>
    </header>

    <div class="mcard-body">
      <div class="mside">
        ${escudo(j.escA, j.a, 'shield')}
        <span class="mname" title="${esc(j.a)}">${esc(j.a)}</span>
        <span class="star ${favA ? 'on' : ''}" data-estrela="${esc(j.id)}" data-time="${esc(j.a)}"
          title="Acompanhar ${esc(j.a)}">★</span>
      </div>

      <div class="mmid">${centro}
        <span class="mmin ${st}">${esc(info)}</span>
      </div>

      <div class="mside right">
        ${escudo(j.escB, j.b, 'shield')}
        <span class="mname" title="${esc(j.b)}">${esc(j.b)}</span>
        <span class="star ${favB ? 'on' : ''}" data-estrela="${esc(j.id)}" data-time="${esc(j.b)}"
          title="Acompanhar ${esc(j.b)}">★</span>
      </div>
    </div>

    <button class="mwatch ${n ? '' : 'off'}">
      <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
      ${n ? 'Ver transmissões' : 'Sem transmissão'}
      ${n ? `<span class="wq">${n} ${n > 1 ? 'opções' : 'opção'}</span>` : ''}
    </button>
  </article>`;
}

/* --------------------- onde assistir (janela) --------------------- */
function abreTransmissoes(j) {
  fechaTransmissoes();
  const st = statusJogo(j);
  const placar = placarJogo(j);
  const caixa = document.createElement('div');
  caixa.className = 'modal on';
  caixa.id = 'futmodal';
  const dif = difDiaDe(j.ini);
  const quando = dif === 0 || dif === null ? hhmm(j.ini) : rotuloDia(dif) + ' · ' + hhmm(j.ini);
  const meio = placar
    ? `<b class="mscore">${esc(String(placar[0]))}<i>–</i>${esc(String(placar[1]))}</b>`
    : `<i class="mx">×</i>`;
  caixa.innerHTML = `
    <div class="mbox">
      <div class="mhead">
        <div class="mhinfo">
          <small>${esc(j.camp || 'Futebol')} · ${quando}</small>
          <div class="mteams">
            <span class="mteam">${escudo(j.escA, j.a, 'mshield')}<b>${esc(j.a)}</b></span>
            ${meio}
            <span class="mteam dir">${escudo(j.escB, j.b, 'mshield')}<b>${esc(j.b)}</b></span>
          </div>
          <span class="mstatus ${st === 'vivo' ? 'vivo' : st}">${
            st === 'vivo' ? 'AO VIVO AGORA' : st === 'fim' ? 'ENCERRADO' : 'EM BREVE'}${
            st === 'vivo' && minutoDoEvento(j.ev) ? ' · ' + esc(minutoDoEvento(j.ev)) : ''}</span>
        </div>
        <div class="mclose" data-focus data-fclose="1">✕</div>
      </div>
      <h4>Onde assistir</h4>
      <div class="mchans">
        ${j.canais.length ? j.canais.map(c => {
          const noAr = Date.now() >= c.ini && Date.now() < c.fim;
          return `<div class="mchan" data-focus data-ch="${esc(String(c.id))}">
            <div class="mclogo">${c.img
              ? `<img src="${P + enc(c.img)}" onerror="this.remove()">`
              : `<span>${esc(iniciaisTime(c.n))}</span>`}</div>
            <div class="mcinfo">
              <b>${esc(c.n)}</b>
              <small>${noAr ? 'transmitindo agora' : (st === 'fim' ? 'transmissão encerrada' : 'começa ' + hhmm(c.ini))}</small>
            </div>
            <span class="mplay ${noAr ? 'on' : ''}">▶<i>${noAr ? 'Assistir' : 'Ver canal'}</i></span>
          </div>`;
        }).join('') : '<div class="empty">Nenhum canal do seu catálogo está anunciando esta partida.</div>'}
      </div>
      <p class="mfoot-note">${j.canais.some(c => c.demo)
        ? 'Modo demonstração: as partidas são reais (calendário público da ESPN), mas o canal mostrado é apenas um exemplo. Conecte o seu servidor para ver onde a partida passa de verdade.'
        : 'Os canais vêm da programação (EPG) do seu servidor — não são uma lista fixa.'}</p>
    </div>`;
  $('#tv').appendChild(caixa);

  const fecha = () => caixa.remove();
  caixa.querySelector('[data-fclose]').onclick = fecha;
  caixa.onclick = (e) => { if (e.target === caixa) fecha(); };
  caixa.querySelectorAll('[data-ch]').forEach(el => el.onclick = () => {
    const it = findItem('live', el.dataset.ch);
    if (it) { fecha(); play(it); }
  });
  setTimeout(() => focusEl(caixa.querySelector('[data-focus]')), 30);
}

function fechaTransmissoes() {
  document.getElementById('futmodal')?.remove();
}

/* ======================= atualização ======================= */
let UPD = LS.get('upd', null);        // { at, tag, notas, apk, apkX86, url }
let UPD_BUSY = false;

function versaoNum(t) {
  return String(t || '').replace(/^v/i, '').split(/[.\-+]/).map(n => parseInt(n, 10) || 0);
}
function comparaVersao(a, b) {
  const A = versaoNum(a), B = versaoNum(b);
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const x = A[i] || 0, y = B[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
const temNovaVersao = () => !!(UPD && UPD.tag && comparaVersao(UPD.tag, VERSAO) > 0);

async function checaAtualizacao(pinta) {
  if (UPD_BUSY) return UPD;
  UPD_BUSY = true;
  try {
    const url = `https://api.github.com/repos/${REPO_ATUALIZACAO}/releases/latest`;
    const r = await fetch(P + enc(url) + '&t=' + Date.now());
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const assets = Array.isArray(j.assets) ? j.assets : [];
    const apkDe = (re) => (assets.find(a => re.test(a.name)) || {}).browser_download_url || '';
    UPD = {
      at: Date.now(),
      tag: j.tag_name || '',
      notas: String(j.body || '').split('\n').slice(0, 6).join('\n').trim(),
      apk: apkDe(/^(?!.*x86_64).*\.apk$/i),
      apkX86: apkDe(/x86_64.*\.apk$/i),
      url: j.html_url || '',
    };
    LS.set('upd', UPD);
    if (temNovaVersao()) setLegend(`Versão ${UPD.tag} disponível — veja em Ajustes`);
    return UPD;
  } catch (e) {
    UPD = UPD || { at: 0, erro: String(e.message || e) };
    return UPD;
  } finally {
    UPD_BUSY = false;
    if (pinta) pintaAtualizacao();
  }
}

function textoAtualizacao() {
  if (UPD_BUSY) return '<span class="upd-mini">verificando…</span>';
  if (!UPD || !UPD.tag) {
    return UPD && UPD.erro
      ? `<span class="upd-mini">não consegui verificar agora (${esc(UPD.erro)}). Tente de novo.</span>`
      : '<span class="upd-mini">toque em “verificar” para procurar uma versão nova.</span>';
  }
  if (!temNovaVersao()) {
    return `<span class="upd-mini ok">você está na última versão (${esc(UPD.tag)}).</span>`;
  }
  return `<div class="upd-new">
      <b>Versão ${esc(UPD.tag)} disponível</b>
      <small>${UPD.notas ? esc(UPD.notas).replace(/\n/g, '<br>') : 'atualização publicada no GitHub'}</small>
      <div class="upd-btns">
        <a class="mini on" data-focus href="${esc(UPD.apk || UPD.url)}" target="_blank" rel="noopener">baixar o APK</a>
        ${UPD.apkX86 ? `<a class="mini" data-focus href="${esc(UPD.apkX86)}" target="_blank" rel="noopener">versão x86_64</a>` : ''}
      </div>
      <small class="upd-hint">Na TV, abra o arquivo baixado e confirme a instalação.</small>
    </div>`;
}

function pintaAtualizacao() {
  const alvo = document.getElementById('updbox');
  if (alvo) alvo.innerHTML = textoAtualizacao();
}

/* ======================= configurações ======================= */
let editandoId = null;

/* o que aparece embaixo do nome do servidor na lista de Ajustes */
function resumoServidor(s) {
  if (s.mode === 'm3u' || (CFG && CFG.mode === 'm3u')) return s.m3u || '';
  const n = basesDe(s).length;
  return baseAtual(s) + (n > 1 ? `  +${n - 1} endereço${n > 2 ? 's' : ''}` : '');
}

function renderConfig() {
  $('#rows').hidden = true;
  $('#gridwrap').hidden = true;
  $('#livewrap').hidden = true;
  $('#configwrap').hidden = false;
  $('#hero').style.display = 'none';
  $('#quicktop').style.display = 'none';
  $('#detail').hidden = true;

  const lista = (CFG && CFG.servers) ? CFG.servers : [];
  const modo = CFG ? CFG.mode : '-';

  $('#configwrap').innerHTML = `
  <div class="cfgpage">
    <h2 class="cfgtitle">Configurações <small>servidores, catálogo e aparência</small></h2>
    <div class="cfgcols">
    <div class="cfgcol">
      <div class="cfgbox">
        <h3>Servidores <span>${modo === 'demo' ? 'modo demonstração' : modo.toUpperCase()}</span></h3>
        ${lista.length ? lista.map((s, i) => `
          <div class="srvrow" data-focus>
            <span class="dot ${s.on === false ? 'off' : ''}"></span>
            <span class="info">
              <b>${esc(s.name || 'Servidor ' + (i + 1))}</b>
              <small>${esc(resumoServidor(s))}${s.on === false ? ' · desligado' : ''}</small>
            </span>
            <span class="acts">
              <span class="mini" data-srv-up="${s.id}">↑</span>
              <span class="mini" data-srv-down="${s.id}">↓</span>
              <span class="mini" data-srv-on="${s.id}">${s.on === false ? 'ligar' : 'desligar'}</span>
              <span class="mini" data-srv-edit="${s.id}">editar</span>
              <span class="mini perigo" data-srv-del="${s.id}">remover</span>
            </span>
          </div>`).join('') : '<div class="empty" style="padding:8px 0">nenhum servidor — adicione o primeiro</div>'}
        <div class="addbtn" data-focus data-srv-add="1">+ adicionar servidor</div>
      </div>

      <div class="cfgbox">
        <h3>Como funciona com vários</h3>
        <p style="font-size:11.5px;line-height:1.6;color:#9aa3b8">
          O catálogo é a <b style="color:#e8eaf0">união</b> de todos os servidores ligados: o mesmo filme
          aparece <b style="color:#e8eaf0">uma vez só</b>. A ordem acima é a da preferência — o título
          toca primeiro no servidor de cima e, se não abrir, o player pula sozinho para o próximo
          que também tem aquele título.
        </p>
      </div>

      <div class="cfgbox">
        <h3>Manutenção</h3>
        <div class="cfgline">
          <label>Catálogo</label>
          <span class="mini" data-focus data-manut="recarregar">recarregar dos servidores</span>
          <span class="mini" data-focus data-manut="limpar">limpar cache</span>
        </div>
        <div class="cfgline">
          <label>Começar de novo</label>
          <span class="mini perigo" data-focus data-manut="zerar">apagar tudo e voltar ao início</span>
        </div>
        <p style="font-size:11px;color:#79818f;margin-top:8px;line-height:1.5">
          “Recarregar” busca o catálogo de novo sem perder nada. “Apagar tudo” remove servidores,
          favoritos e preferências deste aparelho.
        </p>
      </div>
    </div>

    <div class="cfgcol">
      ${(typeof window !== 'undefined' && window.MarajoNativo) ? `
      <div class="cfgbox">
        <h3>Aplicativo</h3>
        <div class="cfgline">
          <label>Este é o modo Marajó</label>
          <span class="mini" data-focus data-nativo="1">abrir app nativo</span>
        </div>
        <p style="font-size:11px;color:#79818f;margin-top:8px;line-height:1.5">
          O app nativo toca MKV, tem guia de programação e gravação. Use quando o vídeo não abrir aqui.
        </p>
      </div>` : ''}
      <div class="cfgbox">
        <h3>Atualização <span>versão ${VERSAO}</span></h3>
        <div class="cfgline">
          <label>Procurar uma versão nova</label>
          <span class="mini" data-focus data-upd="1">verificar</span>
        </div>
        <div id="updbox">${textoAtualizacao()}</div>
      </div>
      <div class="cfgbox">
        <h3>Este aparelho</h3>
        <p style="font-size:11px;color:#79818f;line-height:1.6;word-break:break-word">
          ${esc(diagnosticoAparelho())}
        </p>
      </div>

      <div class="cfgbox">
        <h3>Aparência</h3>
        <div class="cfgline"><label>Cor de destaque</label>
          <div class="sws">
            ${['#477D73', '#5B7C99', '#B08A5A', '#A25B5B', '#8A9490'].map(c =>
              `<span class="sw ${ACCENT === c ? 'on' : ''}" data-acc="${c}" style="background:${c}"></span>`).join('')}
          </div>
        </div>
        <div class="cfgline"><label>Destaque da tela inicial</label>
          <span class="mini ${LAYOUT === 'stage' ? 'on' : ''}" data-lay="stage">Lateral</span>
          <span class="mini ${LAYOUT === 'cinematic' ? 'on' : ''}" data-lay="cinematic">Tela inteira</span>
        </div>
        <div class="cfgline"><label>Formato dos pôsteres</label>
          ${[['2/3', 'Pôster'], ['16/9', 'Wide'], ['1/1', 'Quadrado']].map(([v, t]) =>
            `<span class="mini ${TUNE.ratio === v ? 'on' : ''}" data-ratio="${v}">${t}</span>`).join('')}
        </div>
        <div class="cfgline"><label>Largura dos cards</label>
          <input type="range" id="t-card2" min="100" max="240" value="${TUNE.card}">
          <span class="val">${TUNE.card}</span>
        </div>
        <div class="cfgline"><label>Largura do menu</label>
          <input type="range" id="t-railw2" min="150" max="280" value="${TUNE.railw}">
          <span class="val">${TUNE.railw}</span>
        </div>
        <div class="cfgline"><label>Escurecer o fundo</label>
          <input type="range" id="t-dim2" min="0" max="80" value="${TUNE.dim}">
          <span class="val">${TUNE.dim}%</span>
        </div>
      </div>
    </div>
    </div>
  </div>`;

  // ---- ações ----
  const salva = () => { LS.set('cfg2', CFG); };

  $('#configwrap').querySelectorAll('[data-srv-add]').forEach(el => el.onclick = () => abrirEditor(null));
  $('#configwrap').querySelectorAll('[data-srv-edit]').forEach(el => el.onclick = () => abrirEditor(el.dataset.srvEdit));
  $('#configwrap').querySelectorAll('[data-srv-del]').forEach(el => el.onclick = () => {
    CFG.servers = CFG.servers.filter(s => s.id !== el.dataset.srvDel);
    salva(); CACHE.live.clear(); CACHE.movies.clear(); CACHE.series.clear();
    render(); start();
  });
  $('#configwrap').querySelectorAll('[data-srv-on]').forEach(el => el.onclick = () => {
    const s = servidorPorId(el.dataset.srvOn); if (!s) return;
    s.on = s.on === false;
    salva(); CACHE.live.clear(); CACHE.movies.clear(); CACHE.series.clear();
    render(); start();
  });
  const move = (id, dir) => {
    const i = CFG.servers.findIndex(s => s.id === id);
    const j2 = i + dir;
    if (i < 0 || j2 < 0 || j2 >= CFG.servers.length) return;
    const [x] = CFG.servers.splice(i, 1);
    CFG.servers.splice(j2, 0, x);
    salva(); CACHE.movies.clear(); CACHE.series.clear();
    render(); start();
  };
  $('#configwrap').querySelectorAll('[data-srv-up]').forEach(el => el.onclick = () => move(el.dataset.srvUp, -1));
  $('#configwrap').querySelectorAll('[data-srv-down]').forEach(el => el.onclick = () => move(el.dataset.srvDown, 1));

  $('#configwrap').querySelectorAll('[data-nativo]').forEach(el => el.onclick = () => {
    try { window.MarajoNativo.abrirAppNativo(); } catch (e) { setLegend('o app nativo não respondeu'); }
  });

  $('#configwrap').querySelectorAll('[data-upd]').forEach(el => el.onclick = async () => {
    el.textContent = 'verificando…';
    pintaAtualizacao();
    await checaAtualizacao(true);
    el.textContent = 'verificar';
  });

  $('#configwrap').querySelectorAll('[data-acc]').forEach(el => el.onclick = () => {
    ACCENT = el.dataset.acc; LS.set('accent', ACCENT); applyAccent(); render();
  });
  $('#configwrap').querySelectorAll('[data-lay]').forEach(el => el.onclick = () => {
    LAYOUT = el.dataset.lay; LS.set('layout', LAYOUT); applyLayout(); render();
  });
  $('#configwrap').querySelectorAll('[data-ratio]').forEach(el => el.onclick = () => {
    TUNE.ratio = el.dataset.ratio; LS.set('tune3', TUNE); applyTune(); render();
  });
  const liga = (id, key, suf) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.oninput = () => {
      TUNE[key] = +el.value; LS.set('tune3', TUNE); applyTune();
      const v = el.parentElement.querySelector('.val');
      if (v) v.textContent = el.value + (suf || '');
    };
  };
  liga('t-card2', 'card'); liga('t-railw2', 'railw'); liga('t-dim2', 'dim', '%');

  $('#configwrap').querySelectorAll('[data-manut]').forEach(el => el.onclick = () => {
    const acao = el.dataset.manut;
    if (acao === 'limpar' || acao === 'recarregar') {
      CACHE.live.clear(); CACHE.movies.clear(); CACHE.series.clear(); EPG.clear();
      if (acao === 'limpar') { setLegend('Cache do catálogo limpo'); return; }
      S.cat = { live: '', movies: '', series: '' };
      start();
      return;
    }
    if (acao === 'zerar') {
      ['cfg2', 'cfg', 'accent', 'layout', 'tune3', 'toggles', 'menu', 'fav', 'cont']
        .forEach(k => LS.del(k));
      location.reload();   // volta ao estado de primeira execução
    }
  });

  setLegend('');
}

/* -------- editor de servidor (usa a janela do primeiro acesso) -------- */
function abrirEditor(id) {
  editandoId = id;
  editorDeConfig = true;
  const s = id ? servidorPorId(id) : null;
  setupMode = s && s.m3u ? 'm3u' : 'xtream';
  closeSetup();
  $('#setup').classList.add('on');
  $('#s-err').textContent = '';
  $('#s-go').textContent = id ? 'Salvar' : 'Adicionar';
  syncSetup();
  if (s) {
    $('#i-url').value = basesDe(s).join('\n');
    $('#i-user').value = s.user || '';
    $('#i-pass').value = s.pass || '';
    $('#i-m3u').value = s.m3u || '';
  } else {
    $('#i-url').value = ''; $('#i-user').value = ''; $('#i-pass').value = ''; $('#i-m3u').value = '';
  }
  focaPrimeiro();
}

/* ------------------------------- setup ----------------------------- */
let setupMode = 'xtream';
let editorDeConfig = false;   // aberto por Ajustes: não pode oferecer "entrar sem servidor"

function openSetup() {
  editorDeConfig = false;
  $('#setup').classList.add('on'); $('#s-err').textContent = ''; syncSetup();
  focaPrimeiro();   // controle remoto: já entra com o primeiro item marcado
}
function closeSetup() { $('#setup').classList.remove('on'); }
function syncSetup() {
  document.querySelectorAll('.setup .tabs button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === setupMode);
    // dentro do editor de um servidor não faz sentido "demonstração"
    if (b.dataset.mode === 'demo') b.style.display = editorDeConfig ? 'none' : '';
  });
  $('#f-xtream').hidden = setupMode !== 'xtream';
  $('#f-m3u').hidden = setupMode !== 'm3u';
  $('#s-go').style.display = setupMode === 'demo' ? 'none' : '';
  // "entrar sem servidor" apagaria a configuração: nunca a partir de Ajustes
  $('#s-demo').style.display = editorDeConfig ? 'none' : '';
}

document.querySelectorAll('.setup .tabs button').forEach(b => b.onclick = () => {
  setupMode = b.dataset.mode; syncSetup(); focusEl(b);
});

$('#s-demo').onclick = () => { CFG = { mode: 'demo', servers: [] }; LS.set('cfg2', CFG); closeSetup(); start(); };
$('#s-go').onclick = async () => {
  const err = $('#s-err'); err.textContent = ''; err.classList.remove('lista');
  try {
    let novo = null;
    if (setupMode === 'xtream') {
      const urls = $('#i-url').value.split(/[\r\n]+/)
        .map(l => l.trim().replace(/\/+$/, ''))
        .filter(Boolean)
        .map(u => (/^https?:\/\//.test(u) ? u : 'http://' + u));
      if (!urls.length) throw new Error('preencha o endereço do servidor');
      const user = $('#i-user').value.trim(), pass = $('#i-pass').value.trim();
      if (!user || !pass) throw new Error('preencha usuário e senha');

      err.textContent = 'testando ' + (urls.length > 1 ? 'os endereços…' : '…');
      let bom = '', recusado = false;
      const falhas = [];
      for (const u of urls) {
        const host = u.replace(/^https?:\/\//, '');
        try {
          const r = await jget(apiUrlNaBase({ user, pass }, u, ''));
          if (r && r.user_info && String(r.user_info.auth) !== '0') { bom = u; break; }
          if (r && r.error) {
            // mensagem do próprio painel (banimento, conta suspensa, etc.)
            falhas.push(host + ': ' + String(r.reason || r.error));
            continue;
          }
          recusado = true;
          falhas.push(host + ': usuário ou senha recusados');
        } catch (e) {
          falhas.push(host + ': ' + motivoFalha(e));
        }
      }
      if (!bom) {
        // mostra o motivo de CADA endereço: "não conectou" não ajuda ninguém
        const e = new Error(recusado && !falhas.length
          ? 'usuário ou senha recusados por esse servidor'
          : falhas.join('\n'));
        e.lista = true;
        throw e;
      }
      let nome = 'Servidor';
      try { nome = new URL(bom).hostname; } catch {}
      novo = {
        id: editandoId || ('s' + Date.now()), name: nome,
        url: bom, urls, atual: bom, user, pass, on: true,
      };
    } else {
      const m = $('#i-m3u').value.trim();
      if (!m) throw new Error('cole o link da lista');
      novo = { id: editandoId || ('s' + Date.now()), name: 'Lista M3U', m3u: m, on: true };
    }

    if (!CFG || !Array.isArray(CFG.servers)) CFG = { mode: setupMode, servers: [] };
    CFG.mode = setupMode;
    if (editandoId) {
      const i = CFG.servers.findIndex(s => s.id === editandoId);
      if (i >= 0) CFG.servers[i] = Object.assign({}, CFG.servers[i], novo);
      else CFG.servers.push(novo);
    } else {
      CFG.servers.push(novo);
    }
    LS.set('cfg2', CFG);
    editandoId = null;
    err.textContent = '';
    closeSetup();
    CACHE.live.clear(); CACHE.movies.clear(); CACHE.series.clear(); EPG.clear();
    start();
  } catch (e) {
    err.classList.toggle('lista', !!e.lista);
    err.textContent = e.message.includes('Failed to fetch')
      ? 'não consegui falar com o servidor (endereço, porta ou internet)'
      : e.message;
  }
};

/* ------------------------------- geral ----------------------------- */
function focoPrimeiro() {
  const f = focusables();
  if (f.length) focusEl(f[0]);
}

function applyAccent() {
  document.documentElement.style.setProperty('--accent', ACCENT);
}

/* O WebView de muitas TVs é antigo e não conhece `aspect-ratio`. Sem ele o
   palco ficava com altura 0 e a tela toda preta com só a legenda aparecendo.
   Aqui o tamanho é sempre calculado em pixels, sem depender do CSS novo. */
const TEM_ASPECTO = (() => {
  // ?semar força o modo compatível: serve para testar num navegador novo
  // exatamente o que a TV antiga vai fazer
  if (/[?&]semar/.test(location.search) || window.__MARAJO_SEM_AR) return false;
  try { return !!(window.CSS && CSS.supports && CSS.supports('aspect-ratio', '1 / 1')); }
  catch { return false; }
})();
if (!TEM_ASPECTO) document.documentElement.classList.add('sem-ar');

/**
 * Tamanho do quadro de desenho (ver fitTv).
 * Dentro do app (tecla Menu / ponte) usa 1280x720: TV é vista de longe.
 * No navegador fica 1600x900; `?pequeno` força o modo da TV e `?grande` o do monitor.
 */
const CANVAS = (() => {
  const q = location.search;
  if (/[?&]grande/.test(q)) return { w: 1600, h: 900 };
  if (/[?&]pequeno/.test(q) || window.MarajoNativo) return { w: 1280, h: 720 };
  return { w: 1600, h: 900 };
})();

function razaoEmPorcento(razao) {
  const [a, b] = String(razao || '2/3').split('/').map(n => parseFloat(n));
  if (!a || !b) return '150%';
  return (b / a * 100).toFixed(3) + '%';
}

/**
 * Tamanho e posição do palco, calculados só com o tamanho da janela.
 *
 * Na TV do Muniz (WebView 138, janela 960x540) o `.stage` media 0x0 — o
 * `height:calc(100vh - 30px)` e o `max-height:100%` do pai deixavam o palco
 * sem altura e a interface sumia. Por isso aqui o palco é `position:fixed`,
 * com largura, altura e posição em pixels: não depende de `vh` nem do pai.
 */
function medidaJanela() {
  const d = document.documentElement;
  return {
    w: Math.max(320, window.innerWidth || d.clientWidth || 960),
    h: Math.max(180, window.innerHeight || d.clientHeight || 540),
  };
}

function fitTv() {
  const tv = $('#tv');
  const fit = $('#fit');
  if (!tv || !fit) return;
  // O desenho é feito num quadro fixo e depois encolhido para a tela. Na TV,
  // quadro menor = tudo maior. 1600x900 é tamanho de monitor; na televisão
  // (assistida de longe) 1280x720 deixa o texto ~25% maior.
  const desenho = CANVAS;
  fit.style.width = desenho.w + 'px';
  fit.style.height = desenho.h + 'px';
  const { w: vw, h: vh } = medidaJanela();
  const dispW = Math.max(320, vw - 16);          // 8px de folga de cada lado
  const dispH = Math.max(180, vh - 30 - 16);     // 30px da barra de teclas
  let w = Math.min(desenho.w, dispW);
  let h = w * desenho.h / desenho.w;
  if (h > dispH) { h = dispH; w = Math.round(h * desenho.w / desenho.h); }
  w = Math.round(w); h = Math.round(h);
  tv.style.position = 'fixed';
  tv.style.left = Math.round((vw - w) / 2) + 'px';
  tv.style.top = Math.round((vh - 30 - h) / 2) + 'px';
  tv.style.right = 'auto';
  tv.style.bottom = 'auto';
  tv.style.width = w + 'px';
  tv.style.height = h + 'px';
  tv.style.maxHeight = 'none';   // o pai não manda mais na altura
  tv.style.maxWidth = 'none';
  fit.style.setProperty('--s', (w / desenho.w).toFixed(5));
}

new ResizeObserver(fitTv).observe(document.documentElement);
window.addEventListener('resize', fitTv);
window.addEventListener('orientationchange', () => setTimeout(fitTv, 250));
// a janela do WebView pode chegar depois do primeiro desenho
setTimeout(fitTv, 300);
setTimeout(fitTv, 1500);

/** O que este aparelho é: aparece em Ajustes e nas mensagens de erro. */
function diagnosticoAparelho() {
  const tv = $('#tv');
  const chrome = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1]
    || (navigator.userAgent.match(/Version\/([\d.]+)/) || [])[1] || 'desconhecido';
  const tela = (window.screen && screen.width ? screen.width + 'x' + screen.height : 'n/d');
  const dpr = (window.devicePixelRatio || 1).toFixed(1);
  return 'WebView ' + chrome
    + ' · janela ' + window.innerWidth + 'x' + window.innerHeight
    + ' · tela ' + tela + ' dpr ' + dpr
    + ' · palco ' + (tv ? tv.clientWidth : 0) + 'x' + (tv ? tv.clientHeight : 0)
    + ' · aspect-ratio ' + (TEM_ASPECTO ? 'ok' : 'ausente (modo compatível)');
}

/**
 * Tela preta não diz nada a ninguém. Se a interface não montar, o motivo
 * aparece escrito no aparelho — dá para fotografar e mandar.
 */
function mostraFalhaVisivel(titulo, detalhe) {
  if (document.getElementById('falha-visivel')) return;
  const d = document.createElement('div');
  d.id = 'falha-visivel';
  d.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#080A0B;color:#F3F4F2;'
    + 'font-family:system-ui,sans-serif;padding:48px;display:flex;flex-direction:column;'
    + 'justify-content:center;gap:14px;text-align:left';
  d.innerHTML = '<b style="font-size:26px"></b><p style="font-size:15px;color:#A9B2B0;line-height:1.6"></p>'
    + '<p style="font-size:12px;color:#79818f;line-height:1.6">Se esta mensagem aparecer, mande uma foto '
    + 'dela: as duas linhas abaixo dizem o motivo.</p>';
  d.querySelector('b').textContent = titulo;
  d.querySelector('p').textContent = detalhe;
  document.body.appendChild(d);
}

window.addEventListener('error', e => {
  const m = String((e && e.message) || 'erro');
  // falha de imagem/capa não derruba a interface, não precisa avisar
  if (/load|resource/i.test(m) || (e && e.target && e.target !== window)) return;
  mostraFalhaVisivel('A interface parou', m + ' · ' + diagnosticoAparelho());
});

function vigiaTela() {
  setTimeout(() => {
    if (document.getElementById('falha-visivel')) return;
    const tv = $('#tv');
    const vazio = !tv || tv.clientWidth < 100 || tv.clientHeight < 100
      || !document.querySelectorAll('#rail [data-focus]').length;
    if (vazio) mostraFalhaVisivel('A tela não montou', diagnosticoAparelho());
  }, 8000);
}

/* o aviso "gire o aparelho" (celular em pé) precisa cobrir a tela inteira,
   não o retângulo 16:9 — por isso ele é preso ao .stage. */
(() => {
  const g = document.querySelector('.gire');
  const st = document.querySelector('.stage');
  if (g && st) st.appendChild(g);
})();

/* o layout agora só é escolhido na tela de Configurações */
function applyLayout() {
  $('#tv').classList.toggle('cinematic', LAYOUT === 'cinematic');
  applyAccent();
}

async function start() {
  applyLayout();
  fitTv();
  try {
    await loadAll();
    fitTv();   // depois do conteúdo: as fontes/capas mudam a altura disponível
    requestAnimationFrame(() => { focusEl(focusables()[0]); });
    vigiaTela();
  } catch (e) {
    setOffline(e.message);
    setLegend('Falhou: ' + e.message);
    openSetup();
    $('#s-err').textContent = e.message;
  }
}


/* ------------------- painel de ajuste do layout ------------------- */

function applyTune() {
  const r = document.documentElement.style;
  r.setProperty('--hero-title', TUNE.title + 'px');
  r.setProperty('--card-w', TUNE.card + 'px');
  r.setProperty('--radius', TUNE.radius + 'px');
  r.setProperty('--row-gap', TUNE.gap + 'px');
  r.setProperty('--rail-alpha', (TUNE.rail / 100).toFixed(2));
  r.setProperty('--desc-lines', String(TUNE.desc));
  r.setProperty('--show-clock', TOG.clock ? 'block' : 'none');
  r.setProperty('--show-chips', TOG.chips ? 'flex' : 'none');
  r.setProperty('--show-desc', TOG.desc ? 'block' : 'none');
  r.setProperty('--rail-w', TUNE.railw + 'px');
  r.setProperty('--art-dim', (TUNE.dim / 100).toFixed(2));
  r.setProperty('--card-ratio', TUNE.ratio);
  // mesma proporção, em porcentagem, para o WebView antigo (ver fitTv)
  r.setProperty('--card-pb', razaoEmPorcento(TUNE.ratio));
  r.setProperty('--show-rating', TOG.rating ? 'block' : 'none');
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  set('v-title', TUNE.title); set('v-card', TUNE.card); set('v-radius', TUNE.radius);
  set('v-gap', TUNE.gap); set('v-rail', TUNE.rail); set('v-desc', TUNE.desc);
  set('v-railw', TUNE.railw); set('v-dim', TUNE.dim);
  ['clock', 'chips', 'desc', 'rating'].forEach(k => {
    const b = document.getElementById('g-' + k);
    if (b) b.classList.toggle('on', !!TOG[k]);
  });
  document.querySelectorAll('[data-ratio]').forEach(b => b.classList.toggle('on', b.dataset.ratio === TUNE.ratio));
  document.querySelectorAll('[data-row]').forEach(b => b.classList.toggle('on', !!TOG.rows[b.dataset.row]));
}

function wireTune() {
  const bind = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = TUNE[key];
    el.oninput = () => { TUNE[key] = +el.value; LS.set('tune3', TUNE); applyTune(); };
  };
  bind('t-title', 'title'); bind('t-card', 'card'); bind('t-radius', 'radius');
  bind('t-gap', 'gap'); bind('t-rail', 'rail'); bind('t-desc', 'desc');
  bind('t-railw', 'railw'); bind('t-dim', 'dim');

  document.querySelectorAll('[data-ratio]').forEach(b => b.onclick = () => {
    TUNE.ratio = b.dataset.ratio; LS.set('tune3', TUNE); applyTune();
    document.querySelectorAll('[data-ratio]').forEach(x => x.classList.toggle('on', x === b));
    render();
  });

  document.querySelectorAll('[data-row]').forEach(b => b.onclick = () => {
    const k = b.dataset.row;
    TOG.rows[k] = !TOG.rows[k];
    LS.set('toggles', TOG); applyTune(); render();
  });

  ['clock', 'chips', 'desc', 'rating'].forEach(k => {
    const b = document.getElementById('g-' + k);
    if (b) b.onclick = () => { TOG[k] = !TOG[k]; LS.set('toggles', TOG); applyTune(); render(); };
  });

  const gm = document.getElementById('g-menu');
  if (gm) {
    gm.classList.toggle('on', MENU === 'names');
    gm.textContent = MENU === 'names' ? 'menu com nomes' : 'menu só ícones';
    gm.onclick = () => {
      MENU = MENU === 'names' ? 'icons' : 'names';
      LS.set('menu', MENU);
      gm.classList.toggle('on', MENU === 'names');
      gm.textContent = MENU === 'names' ? 'menu com nomes' : 'menu só ícones';
      render();
    };
  }

  const btn = document.getElementById('btn-tune');
  if (btn) btn.onclick = () => document.getElementById('tune').classList.toggle('on');

  const copy = document.getElementById('t-copy');
  if (copy) copy.onclick = async () => {
    const txt = JSON.stringify({ ...TUNE, ...TOG }, null, 1);
    try { await navigator.clipboard.writeText(txt); copy.textContent = '✓ copiado'; }
    catch { copy.textContent = txt.replace(/\s+/g, ' '); }
    setTimeout(() => { copy.textContent = 'Copiar estes valores'; }, 1800);
  };

  const reset = document.getElementById('t-reset');
  if (reset) reset.onclick = () => {
    TUNE = { ...TUNE_DEF };
    TOG = { clock: true, chips: true, desc: true, rating: true,
            rows: { cont: true, fav: true, live: true, movies: true, series: true } };
    LS.set('tune3', TUNE); LS.set('toggles', TOG);
    Object.keys(TUNE).forEach(k => { const el = document.getElementById('t-' + k); if (el) el.value = TUNE[k]; });
    applyTune();
  };
}


/* ---------------- controles do player (ligados uma vez) ---------------- */
let ctrlTimer = null;

function mostraControles() {
  const v = $('#video');
  if (!$('#player').classList.contains('on')) return;
  $('#player').classList.add('ctrls');
  $('#ptop').classList.remove('hide');
  $('#pbot').classList.remove('hide');
  clearTimeout(ctrlTimer);
  ctrlTimer = setTimeout(escondeControles, 3500);
}
function escondeControles() {
  const v = $('#video');
  if (!v || v.paused) return;   // pausado: controles ficam
  $('#player').classList.remove('ctrls');
  $('#ptop').classList.add('hide');
  $('#pbot').classList.add('hide');
}
function togglePlay() {
  const v = $('#video');
  if (!v.currentSrc) return;
  if (v.paused) v.play().catch(() => {}); else v.pause();
  const ic = v.paused ? '▶' : '❚❚';
  $('#pvbig').textContent = ic;
  $('#pplay').textContent = ic;
  mostraControles();
}
function pular(seg) {
  const v = $('#video');
  if (S.aoVivo || !v.duration || !isFinite(v.duration)) return;
  v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + seg));
  mostraControles();
}

function wirePlayer() {
  const v = $('#video');
  $('#pplay').onclick = (e) => { e.stopPropagation(); togglePlay(); };
  $('#pback10').onclick = (e) => { e.stopPropagation(); pular(-10); };
  $('#pfwd10').onclick = (e) => { e.stopPropagation(); pular(10); };
  $('#pmute').onclick = (e) => {
    e.stopPropagation(); v.muted = !v.muted;
    $('#pmute').textContent = v.muted ? '🔇' : '🔊';
  };
  $('#vol').oninput = () => { v.volume = $('#vol').value / 100; v.muted = false; $('#pmute').textContent = '🔊'; };
  $('#pfull').onclick = (e) => {
    e.stopPropagation();
    const box = $('#player');
    if (document.fullscreenElement) document.exitFullscreen();
    else box.requestFullscreen && box.requestFullscreen();
  };
  $('#seek').oninput = () => {
    if (!v.duration || S.aoVivo) return;
    v.currentTime = ($('#seek').value / 1000) * v.duration;
  };
  v.addEventListener('click', () => togglePlay());
  v.addEventListener('pause', () => {
    $('#pvbig').textContent = '▶'; $('#pplay').textContent = '▶';
    mostraControles();
  });
  v.addEventListener('play', () => {
    $('#pvbig').textContent = '❚❚'; $('#pplay').textContent = '❚❚';
  });
  ['mousemove', 'mousedown', 'wheel'].forEach(ev =>
    $('#player').addEventListener(ev, mostraControles, { passive: true }));
}

wirePlayer();

wireTune();
applyTune();

/* o destaque troca sozinho — mas só com o controle parado, para não puxar o tapete */
let ultimaAcao = Date.now();
['keydown', 'click', 'mousemove'].forEach(ev =>
  document.addEventListener(ev, () => { ultimaAcao = Date.now(); }, { passive: true }));

setInterval(() => {
  const playerOn = $('#player').classList.contains('on');
  if (S.section !== 'home' || S.detail || playerOn) return;
  if (Date.now() - ultimaAcao < 20000) return;
  const n = (S.movies.length + S.series.length) || S.live.length;
  if (n < 2) return;
  S.heroIdx = (S.heroIdx + 1) % n;
  render();
  focusEl(focusables()[0]);
  ultimaAcao = Date.now();
}, 4000);

/* primeiro foco depois de desenhar */
const obs = new MutationObserver(() => { if (!S.focus || !document.contains(S.focus)) { const f = focusables(); if (f.length) focusEl(f[0]); } });
obs.observe($('#tv'), { childList: true, subtree: true });

if (CFG) start();
else {
  applyLayout(); fitTv(); openSetup();
  setLegend('Conecte um servidor para começar');
}

/* procura atualização sozinho de vez em quando (a cada 6 h) */
if (!UPD || !UPD.at || Date.now() - UPD.at > 6 * 3600 * 1000) {
  setTimeout(() => checaAtualizacao(false), 4000);
}
