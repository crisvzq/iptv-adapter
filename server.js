/**
 * ═══════════════════════════════════════════════════════════
 *  IPTV ADAPTER — Belion TV
 *  stream-vault (Streamix) → M3U / Xtream Codes API
 *
 *  Fuentes:
 *   · Live TV   → stream-vault /api/v1/tv/all
 *   · VOD/Series → TMDB popular/trending + stream-vault /api/v1/embed-serve
 *
 *  Rutas:
 *   GET /playlist.m3u                                   M3U completo
 *   GET /get.php?username=&password=&type=m3u_plus      Xtream M3U
 *   GET /player_api.php?username=&password=&action=     Xtream REST API
 *   GET /live/u/p/:id.m3u8                              proxy live
 *   GET /movie/u/p/:id.m3u8                             proxy película
 *   GET /series/u/p/:id/:s/:e.m3u8                      proxy episodio
 *   GET /health                                          estado
 * ═══════════════════════════════════════════════════════════
 */

require('dotenv').config();
const express   = require('express');
const axios     = require('axios');
const NodeCache = require('node-cache');

const app   = express();
const cache = new NodeCache({ stdTTL: 300 });
app.use(express.json());

// ─── CONFIG ─────────────────────────────────────────────────
const SV_BASE     = process.env.SV_BASE     || 'https://stream-vault-two-phi.vercel.app';
const TMDB_KEY    = process.env.TMDB_KEY    || '';          // API key gratuita de themoviedb.org
const SERVER_HOST = process.env.SERVER_HOST || 'localhost';
const PORT        = parseInt(process.env.PORT || '8080');
const XC_USER     = process.env.XC_USER     || 'admin';
const XC_PASS     = process.env.XC_PASS     || 'admin';
const TMDB_LANG   = process.env.TMDB_LANG   || 'es-AR';     // idioma de metadatos
const VOD_PAGES   = parseInt(process.env.VOD_PAGES || '3'); // páginas TMDB a cargar (20 items/pág)
// ────────────────────────────────────────────────────────────

const base = () => `http://${SERVER_HOST}:${PORT}`;

// ════════════════════════════════════════════════════════════
//  HELPERS
// ════════════════════════════════════════════════════════════

const http = axios.create({ timeout: 12000 });

/** Fetch con caché genérico */
async function cached(key, ttl, fn) {
  if (cache.has(key)) return cache.get(key);
  const val = await fn();
  cache.set(key, val, ttl);
  return val;
}

// ── Live TV ──────────────────────────────────────────────────
async function getLiveChannels() {
  return cached('live', 300, async () => {
    const { data } = await http.get(`${SV_BASE}/api/v1/tv/all?limit=2000`);
    return data.results || [];
  });
}

// ── TMDB helpers ─────────────────────────────────────────────
const TMDB = 'https://api.themoviedb.org/3';

async function tmdbGet(path, params = {}) {
  if (!TMDB_KEY) return null;
  const { data } = await http.get(`${TMDB}${path}`, {
    params: { api_key: TMDB_KEY, language: TMDB_LANG, ...params }
  });
  return data;
}

/** Trae N páginas de películas populares de TMDB */
async function getMovies() {
  return cached('movies', 600, async () => {
    if (!TMDB_KEY) return [];
    const pages = await Promise.all(
      Array.from({ length: VOD_PAGES }, (_, i) =>
        tmdbGet('/movie/popular', { page: i + 1 })
      )
    );
    return pages.flatMap(p => p?.results || []).map(m => ({
      id: m.id,
      title: m.title,
      year: (m.release_date || '').slice(0, 4),
      poster: m.poster_path ? `https://image.tmdb.org/t/p/w300${m.poster_path}` : '',
      backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w780${m.backdrop_path}` : '',
      description: m.overview,
      rating: String(m.vote_average?.toFixed(1) || ''),
      genre_ids: m.genre_ids || []
    }));
  });
}

/** Trae N páginas de series populares de TMDB */
async function getSeries() {
  return cached('series', 600, async () => {
    if (!TMDB_KEY) return [];
    const pages = await Promise.all(
      Array.from({ length: VOD_PAGES }, (_, i) =>
        tmdbGet('/tv/popular', { page: i + 1 })
      )
    );
    return pages.flatMap(p => p?.results || []).map(s => ({
      id: s.id,
      title: s.name,
      year: (s.first_air_date || '').slice(0, 4),
      poster: s.poster_path ? `https://image.tmdb.org/t/p/w300${s.poster_path}` : '',
      backdrop: s.backdrop_path ? `https://image.tmdb.org/t/p/w780${s.backdrop_path}` : '',
      description: s.overview,
      rating: String(s.vote_average?.toFixed(1) || ''),
      genre_ids: s.genre_ids || []
    }));
  });
}

/** Info detallada de una serie (temporadas + episodios) desde TMDB */
async function getSeriesDetail(seriesId) {
  return cached(`series:${seriesId}`, 1800, async () => {
    if (!TMDB_KEY) return null;
    const show = await tmdbGet(`/tv/${seriesId}`);
    if (!show) return null;
    // Traer episodios de todas las temporadas en paralelo
    const seasons = await Promise.all(
      (show.seasons || [])
        .filter(s => s.season_number > 0)
        .map(s => tmdbGet(`/tv/${seriesId}/season/${s.season_number}`))
    );
    return { show, seasons: seasons.filter(Boolean) };
  });
}

/** Resuelve URL de stream real via embed-serve */
async function resolveStream(type, id, season, episode) {
  const key = `stream:${type}:${id}:${season || ''}:${episode || ''}`;
  return cached(key, 600, async () => {
    let url = `${SV_BASE}/api/v1/embed-serve?type=${type}&id=${id}`;
    if (season)  url += `&season=${season}`;
    if (episode) url += `&episode=${episode}`;
    const { data } = await http.get(url);
    if (!data.success) return null;
    const sources = data.data?.sources || [];
    const hls = sources.find(s => s.playbackType === 'hls' || s.url?.includes('.m3u8'));
    const mp4 = sources.find(s => s.playbackType === 'mp4' || s.url?.includes('.mp4'));
    return (hls || mp4 || sources[0])?.url || null;
  });
}

/** Agrupa canales por país */
function groupByCountry(channels) {
  return channels.reduce((acc, ch) => {
    const k = ch.country || 'Otros';
    (acc[k] = acc[k] || []).push(ch);
    return acc;
  }, {});
}

// ════════════════════════════════════════════════════════════
//  AUTH MIDDLEWARE
// ════════════════════════════════════════════════════════════
function checkAuth(username, password) {
  return username === XC_USER && password === XC_PASS;
}

// ════════════════════════════════════════════════════════════
//  RUTA 1 — M3U COMPLETO  /playlist.m3u
// ════════════════════════════════════════════════════════════
app.get('/playlist.m3u', async (req, res) => {
  try {
    const [channels, movies, series] = await Promise.all([
      getLiveChannels(), getMovies(), getSeries()
    ]);
    const groups = groupByCountry(channels);
    let m3u = `#EXTM3U x-tvg-url="${base()}/epg.xml"\n\n`;

    // Live TV
    for (const [country, chs] of Object.entries(groups)) {
      for (const ch of chs) {
        m3u += `#EXTINF:-1 tvg-id="${ch.slug}" tvg-name="${ch.name}" tvg-logo="${ch.logo||''}" group-title="📺 ${country}",${ch.name}\n`;
        m3u += `${ch.url}\n\n`;
      }
    }

    // Películas
    for (const m of movies) {
      m3u += `#EXTINF:-1 tvg-id="movie-${m.id}" tvg-name="${m.title}" tvg-logo="${m.poster}" group-title="🎬 Películas",${m.title} (${m.year})\n`;
      m3u += `${base()}/movie/${XC_USER}/${XC_PASS}/${m.id}.m3u8\n\n`;
    }

    // Series
    for (const s of series) {
      m3u += `#EXTINF:-1 tvg-id="series-${s.id}" tvg-name="${s.title}" tvg-logo="${s.poster}" group-title="📺 Series",${s.title} (${s.year})\n`;
      m3u += `${base()}/series/${XC_USER}/${XC_PASS}/${s.id}/1/1.m3u8\n\n`;
    }

    res.setHeader('Content-Type', 'application/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="belion-tv.m3u"');
    res.send(m3u);
  } catch (err) {
    console.error('[playlist.m3u]', err.message);
    res.status(500).send('Error generando playlist');
  }
});

// ════════════════════════════════════════════════════════════
//  RUTA 2 — XTREAM M3U  /get.php
// ════════════════════════════════════════════════════════════
app.get('/get.php', async (req, res) => {
  const { username, password } = req.query;
  if (!checkAuth(username, password))
    return res.status(403).json({ user_info: { auth: 0 } });

  try {
    const channels = await getLiveChannels();
    const groups   = groupByCountry(channels);
    let m3u = `#EXTM3U url-tvg="${base()}/epg.xml"\n\n`;
    let id  = 1;

    for (const [country, chs] of Object.entries(groups)) {
      for (const ch of chs) {
        m3u += `#EXTINF:-1 tvg-id="${ch.slug}" tvg-name="${ch.name}" tvg-logo="${ch.logo||''}" group-title="${country}",${ch.name}\n`;
        m3u += `${base()}/live/${username}/${password}/${id}.m3u8\n\n`;
        id++;
      }
    }

    res.setHeader('Content-Type', 'application/x-mpegurl; charset=utf-8');
    res.send(m3u);
  } catch (err) {
    res.status(500).send('Error');
  }
});

// ════════════════════════════════════════════════════════════
//  RUTA 3 — XTREAM CODES API  /player_api.php
// ════════════════════════════════════════════════════════════
app.get('/player_api.php', async (req, res) => {
  const { username, password, action, vod_id, series_id, season, episode } = req.query;

  if (!checkAuth(username, password))
    return res.json({ user_info: { auth: 0 }, server_info: {} });

  const serverInfo = {
    url: SERVER_HOST, port: String(PORT),
    https_port: '443', server_protocol: 'http', rtmp_port: '1935',
    timezone: 'America/Argentina/Buenos_Aires',
    timestamp_now: Math.floor(Date.now() / 1000),
    time_now: new Date().toLocaleString('sv-SE').replace('T', ' ')
  };

  const userInfo = {
    username, password, auth: 1, status: 'Active',
    message: 'Belion TV · IPTV Adapter',
    exp_date: '1893456000', is_trial: '0',
    active_cons: '1', created_at: '1609459200',
    max_connections: '1',
    allowed_output_formats: ['m3u8', 'ts']
  };

  if (!action) return res.json({ user_info: userInfo, server_info: serverInfo });

  try {
    // ── LIVE ────────────────────────────────────────────────
    if (action === 'get_live_categories') {
      const chs = await getLiveChannels();
      const countries = [...new Set(chs.map(c => c.country || 'Otros'))];
      return res.json(countries.map((name, i) => ({
        category_id: String(i + 1), category_name: `📺 ${name}`, parent_id: 0
      })));
    }

    if (action === 'get_live_streams') {
      const chs = await getLiveChannels();
      const countries = [...new Set(chs.map(c => c.country || 'Otros'))];
      return res.json(chs.map((ch, i) => ({
        num: i + 1, name: ch.name, stream_type: 'live',
        stream_id: i + 1, stream_icon: ch.logo || '',
        epg_channel_id: ch.slug, added: '1609459200',
        category_id: String(countries.indexOf(ch.country || 'Otros') + 1),
        tv_archive: 0, tv_archive_duration: 0,
        direct_source: ch.url
      })));
    }

    // ── PELÍCULAS ───────────────────────────────────────────
    if (action === 'get_vod_categories') {
      return res.json([
        { category_id: '1', category_name: '🎬 Populares', parent_id: 0 },
        { category_id: '2', category_name: '🔥 Tendencias', parent_id: 0 }
      ]);
    }

    if (action === 'get_vod_streams') {
      const movies = await getMovies();
      return res.json(movies.map((m, i) => ({
        num: i + 1, name: m.title,
        stream_type: 'movie', stream_id: m.id,
        stream_icon: m.poster, added: '1609459200',
        category_id: '1', container_extension: 'm3u8',
        rating: m.rating, direct_source: ''
      })));
    }

    if (action === 'get_vod_info') {
      const movies = await getMovies();
      const movie  = movies.find(m => String(m.id) === String(vod_id));
      if (!movie) return res.json({});
      const streamUrl = await resolveStream('movie', vod_id).catch(() => null);
      return res.json({
        info: {
          movie_image: movie.poster, name: movie.title,
          description: movie.description, releasedate: movie.year,
          rating: movie.rating, backdrop_path: movie.backdrop
        },
        movie_data: {
          id: movie.id, container_extension: 'm3u8',
          direct_source: streamUrl || `${base()}/movie/${username}/${password}/${movie.id}.m3u8`
        }
      });
    }

    // ── SERIES ──────────────────────────────────────────────
    if (action === 'get_series_categories') {
      return res.json([
        { category_id: '1', category_name: '📺 Series', parent_id: 0 },
        { category_id: '2', category_name: '⛩️ Anime', parent_id: 0 }
      ]);
    }

    if (action === 'get_series') {
      const series = await getSeries();
      return res.json(series.map((s, i) => ({
        series_id: s.id, num: i + 1,
        name: s.title, cover: s.poster,
        plot: s.description, releaseDate: s.year,
        rating: s.rating, last_modified: '1609459200',
        rating_5based: '0', backdrop_path: [],
        youtube_trailer: '', episode_run_time: '0',
        category_id: '1'
      })));
    }

    if (action === 'get_series_info') {
      const detail = await getSeriesDetail(series_id);
      if (!detail) return res.json({});
      const { show, seasons } = detail;

      const episodes = {};
      for (const season of seasons) {
        const sNum = season.season_number;
        episodes[sNum] = (season.episodes || []).map(ep => ({
          id: `${series_id}-${sNum}-${ep.episode_number}`,
          episode_num: ep.episode_number,
          title: ep.name,
          container_extension: 'm3u8',
          info: {
            movie_image: ep.still_path ? `https://image.tmdb.org/t/p/w300${ep.still_path}` : '',
            plot: ep.overview || '', duration: String(ep.runtime || 0),
            releasedate: ep.air_date || ''
          },
          direct_source: `${base()}/series/${username}/${password}/${series_id}/${sNum}/${ep.episode_number}.m3u8`
        }));
      }

      return res.json({
        info: {
          name: show.name, cover: show.poster_path ? `https://image.tmdb.org/t/p/w300${show.poster_path}` : '',
          plot: show.overview, cast: (show.credits?.cast || []).slice(0, 5).map(c => c.name).join(', '),
          genre: (show.genres || []).map(g => g.name).join(', '),
          releaseDate: show.first_air_date?.slice(0, 4) || '',
          rating: String(show.vote_average?.toFixed(1) || ''),
          backdrop_path: show.backdrop_path ? [`https://image.tmdb.org/t/p/w780${show.backdrop_path}`] : [],
          episode_run_time: String(show.episode_run_time?.[0] || '0')
        },
        episodes
      });
    }

    return res.json([]);

  } catch (err) {
    console.error(`[player_api:${action}]`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════
//  PROXIES DE STREAM
// ════════════════════════════════════════════════════════════

// Live → redirige directo al m3u8 del canal
app.get('/live/:u/:p/:stream', async (req, res) => {
  if (!checkAuth(req.params.u, req.params.p)) return res.status(403).send('Forbidden');
  const id = parseInt(req.params.stream) - 1;
  try {
    const chs = await getLiveChannels();
    if (id < 0 || id >= chs.length) return res.status(404).send('No encontrado');
    res.redirect(302, chs[id].url);
  } catch (err) { res.status(500).send(err.message); }
});

// Película → llama a embed-serve y redirige al HLS real
app.get('/movie/:u/:p/:stream', async (req, res) => {
  if (!checkAuth(req.params.u, req.params.p)) return res.status(403).send('Forbidden');
  const movieId = req.params.stream.replace(/\.[^.]+$/, '');
  try {
    const url = await resolveStream('movie', movieId);
    if (!url) return res.status(404).send('Stream no encontrado');
    res.redirect(302, url);
  } catch (err) { res.status(500).send(err.message); }
});

// Episodio → llama a embed-serve con season/episode
app.get('/series/:u/:p/:id/:season/:episode', async (req, res) => {
  if (!checkAuth(req.params.u, req.params.p)) return res.status(403).send('Forbidden');
  const ep = req.params.episode.replace(/\.[^.]+$/, '');
  try {
    const url = await resolveStream('tv', req.params.id, req.params.season, ep);
    if (!url) return res.status(404).send('Stream no encontrado');
    res.redirect(302, url);
  } catch (err) { res.status(500).send(err.message); }
});

// ════════════════════════════════════════════════════════════
//  EPG vacío + Health
// ════════════════════════════════════════════════════════════
app.get('/epg.xml', (_, res) => {
  res.setHeader('Content-Type', 'text/xml');
  res.send('<?xml version="1.0" encoding="UTF-8"?><tv></tv>');
});

app.get('/health', (_, res) => {
  res.json({
    status: 'ok', uptime: process.uptime().toFixed(0) + 's',
    tmdb: TMDB_KEY ? 'configurado ✅' : 'sin configurar ⚠️  (solo live TV)',
    cache_keys: cache.keys().length,
    time: new Date().toISOString()
  });
});

// Keep-alive para Render free tier
if (process.env.NODE_ENV === 'production') {
  const SELF = `https://${process.env.RENDER_EXTERNAL_HOSTNAME}/health`;
  setInterval(() => {
    http.get(SELF).catch(() => {});
  }, 10 * 60 * 1000); // ping cada 10 minutos
}
// ════════════════════════════════════════════════════════════
//  START
// ════════════════════════════════════════════════════════════
app.listen(PORT, () => {
  const b = base();
  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║          IPTV ADAPTER — Belion TV  🚀                    ║');
  console.log('╠══════════════════════════════════════════════════════════╣');
  console.log(`║  📋 M3U Directo   → ${b}/playlist.m3u`);
  console.log(`║  📡 Xtream M3U    → ${b}/get.php?username=${XC_USER}&password=${XC_PASS}&type=m3u_plus`);
  console.log(`║  🔌 Xtream API    → ${b}/player_api.php?username=${XC_USER}&password=${XC_PASS}`);
  console.log(`║  📺 Live proxy    → ${b}/live/${XC_USER}/${XC_PASS}/{id}.m3u8`);
  console.log(`║  🎬 Película      → ${b}/movie/${XC_USER}/${XC_PASS}/{tmdb_id}.m3u8`);
  console.log(`║  🎭 Serie         → ${b}/series/${XC_USER}/${XC_PASS}/{tmdb_id}/{s}/{e}.m3u8`);
  console.log(`║  ❤️  Health        → ${b}/health`);
  console.log('╠══════════════════════════════════════════════════════════╣');
  if (!TMDB_KEY) {
    console.log('║  ⚠️  TMDB_KEY no configurado — VOD/Series deshabilitados  ║');
    console.log('║     Obtené tu key gratis en: themoviedb.org/settings/api  ║');
  } else {
    console.log(`║  ✅ TMDB configurado · idioma: ${TMDB_LANG} · ${VOD_PAGES * 20} películas aprox ║`);
  }
  console.log('╚══════════════════════════════════════════════════════════╝\n');
});
