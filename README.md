# IPTV Adapter — Belion TV

Adapta la API de Streamix (stream-vault) en endpoints IPTV estándar.

## Cómo conectar en TiviMate / IPTV Smarters

**Método Xtream Codes (recomendado):**
- Servidor: `http://TU-IP:8080`
- Usuario: `admin` (o el que configuraste)
- Contraseña: la del `.env`

**Método M3U:**
- URL: `http://TU-IP:8080/playlist.m3u`

---

## Setup en VPS

```bash
npm install
cp .env.example .env
nano .env   # completar TMDB_KEY, SERVER_HOST, XC_PASS
npm start
```

**Con PM2 (producción):**
```bash
npm install -g pm2
pm2 start server.js --name iptv-adapter
pm2 save && pm2 startup
```

---

## Obtener TMDB API Key (gratis)

1. Crear cuenta en https://www.themoviedb.org
2. Ir a Configuración → API → Solicitar API Key (tipo: Developer)
3. Copiar la key al `.env` como `TMDB_KEY`

Sin TMDB_KEY el servidor funciona solo con Live TV.

---

## Rutas disponibles

| Ruta | Descripción |
|------|-------------|
| `/playlist.m3u` | M3U completo (live + VOD) |
| `/get.php?username=&password=&type=m3u_plus` | Xtream Codes M3U |
| `/player_api.php?username=&password=` | Xtream Codes REST API |
| `/live/u/p/{id}.m3u8` | Proxy stream live |
| `/movie/u/p/{tmdb_id}.m3u8` | Proxy película → embed-serve |
| `/series/u/p/{tmdb_id}/{s}/{e}.m3u8` | Proxy episodio → embed-serve |
| `/health` | Estado del servidor |
