# nHentai+

A self-hosted, enhanced local web client and reader for nHentai built with **Node.js**, **Express**, **SQLite (`node:sqlite`)**, **Sharp**, and **Vanilla ES Modules + Tailwind CSS**.

Designed to add features not available on the original website—including **Pixiv-style creator following with background polling**, **organized local favorites with two-way account sync**, **SauceNAO reverse image search**, **on-the-fly WebP resolution scaling**, **fast parallel `.cbz` downloading**, and a **mobile-friendly LAN Wi-Fi CBZ Library & Reader**.

---

## Features

### 1. Browse, Search & URL Directory Routing
- **Clean Dark UI:** Black, crimson (`#ed2553`), and white theme with uncluttered dropdown controls (`Explore`, `Filter`, `View`).
- **Search Autocomplete & Syntax Helpers:** Instant tag suggestions powered by local SQLite `tag_cache` and `/api/v2/tags/search`, plus clickable search syntax helpers (`tag:`, `artist:`, `parody:`, `character:`, `group:`, `language:`, `category:`, `pages:`, `favorites:`, `uploaded:`, `title:"`, `jtitle:"`).
- **Direct Gallery Code Jump:** Entering a 4–7 digit code in the search bar opens `/g/{id}` directly.
- **Browser History Integration:** Clean directory-style URLs (`/g/{id}`, `/following`, `/favorites`, `/?q=...`) using the History API (`pushState` / `popstate`), so the browser **Back** button returns to your previous view instead of leaving the app.
- **Flexible Pagination:** Switch between **Infinite Scroll** (with page dividers) and **Manual Pagination**, plus **Jump to Page**.

### 2. Reader & On-the-Fly Image Resizer
- **Dual Reader Modes:** Switch between **Long Strip (Vertical Scroll)** and **Single Page** (click left/right side of image or use `←` / `→` arrow keys, with automatic next-page preloading).
- **Dynamic Resolution Control (`sharp`):** Scale images on-the-fly to `25%`, `50%`, or `75%` WebP (quality 88), `Sample`, or `100% Original`, with persistent `localStorage` preferences and click-to-upgrade any page to 100% Original.
- **Media Proxy with CDN Fallback:** Proxies images through `/api/proxy` with proper `Referer`/`User-Agent` headers and automatic fallback rotation across `i1`–`i4` / `t1`–`t3` CDN nodes.
- **Interactive Tags:** Click any tag inside a gallery to search it immediately, or click **`+`** next to an `artist` / `group` tag to follow them.

### 3. Fast Parallel `.CBZ` Downloader
- Downloads all pages concurrently (4 parallel workers) spread across `i1`–`i4.nhentai.net` with automatic retries.
- Packages pages into an uncompressed (`STORE` level 0) `.cbz` archive using atomic `.tmp` writes.
- Automatically organizes saved comics on disk by artist/group folder:
  ```text
  Download/
  └── <artist_or_group>/
      └── [<gallery_id>] <title>.cbz
  ```

### 4. Local & LAN Wi-Fi CBZ Library (`/cbz.html`)
- Accessible from desktop and mobile devices on the same Wi-Fi/LAN network.
- **Zero-Extraction Streaming:** Reads cover thumbnails and comic pages directly from inside `.cbz`/`.zip` files via a built-in Central Directory ZIP parser.
- **Save to Phone / Save All to Phone:** Download individual `.cbz` files or bundle an entire artist/collection into a single organized `.zip` archive (`STORE` mode) for quick transfer to mobile readers.
- **Offline Local File Reader:** Includes a pure-JS client-side `.cbz`/`.zip` opener (`File.slice()` + `DecompressionStream`) to read `.cbz` files directly from phone or PC storage without an active server connection.

### 5. Pixiv-Style Creator Following & Auto-Polling
- Follow `artist` or `group` tags and view a 5-cover preview strip per creator.
- Background auto-polling checks for new releases every `POLL_INTERVAL_MINUTES` (default: 15 minutes) and shows an unread badge counter in the navbar.

### 6. Two-Way Favorites Sync & Local Organization
- **Organized Local Favorites (SQLite):** Categorize saved galleries with custom **Collections**, **Personal Notes**, instant keyword search, and dropdown facet filters (Artist, Parody, Collection, Sort).
- **Two-Way Account Sync:** Favoriting or unfavoriting in nHentai+ automatically mirrors to your nHentai account (toggleable in `View` settings).
- **⚡ Sync Latest:** Fast incremental sync pulls newly added favorites from your nHentai account in 1–2 API requests.
- **Background Full Account Importer:** Imports all account favorite pages in the background while preserving exact account ordering via descending anchor timestamps. Automatically pauses for `retry-after + 30s` on HTTP `429` rate limits and resumes from the exact interrupted page via SQLite checkpoints.

### 7. Reverse Image Search (SauceNAO)
- Search by **file upload**, **drag & drop**, **clipboard paste (`Ctrl+V`)**, or **image URL**.
- Displays similarity score, creator, index source, direct **`Open #ID`** button (when matched to nHentai), and **`Search Title on nHentai`** fallback button.

---

## Requirements

- **Node.js v22.13+ or v24+** *(required for built-in `node:sqlite`, `fetch`, `FormData`, and `Readable.fromWeb`)*
- **nHentai Account API Key** *(required for API v2 access and account favorite sync)*
- **SauceNAO API Key** *(optional, required only for Reverse Image Search)*

---

## Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/nHentaiPlus.git
   cd nHentaiPlus
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your API keys:
   ```bash
   cp .env.example .env
   ```
   ```env
   PORT=8001
   NHENTAI_API_KEY=your_nhentai_api_key_here
   SAUCENAO_API_KEY=your_saucenao_api_key_here
   USER_AGENT=nHentaiPlus/1.0
   POLL_INTERVAL_MINUTES=15
   LOG_PROXY=false
   ```

   - **Where to get `NHENTAI_API_KEY`:** Log in to nHentai, go to **User Settings $\rightarrow$ API Keys** (`/user/settings#profile,apikeys`), and generate a new key.
   - **Where to get `SAUCENAO_API_KEY`:** Log in to [SauceNAO](https://saucenao.com/user.php?page=search-api) and copy your API key.

4. **Start the server:**
   ```bash
   node server.js
   ```
   *(Or `npm start` if `"start": "node server.js"` is added under `"scripts"` in `package.json`.)*

5. **Open in browser:**
   - Desktop: `http://localhost:8001`
   - CBZ Library: `http://localhost:8001/cbz.html`
   - On startup, the terminal automatically prints all active LAN/Wi-Fi URLs so you can connect from your phone without running `ipconfig`.

---

## Mobile Wi-Fi Access (Windows Firewall)

The server binds to `0.0.0.0`, making it accessible across your local Wi-Fi network. If your phone cannot reach `http://<your-pc-ip>:8001/cbz.html`, allow inbound TCP traffic on port `8001` in **PowerShell (Run as Administrator)**:

```powershell
New-NetFirewallRule -DisplayName "nHentaiPlus 8001" -Direction Inbound -LocalPort 8001 -Protocol TCP -Action Allow
```

---

## Environment Variables Reference

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8001` | HTTP port the Express server listens on |
| `NHENTAI_API_KEY` | *(empty)* | Official nHentai API v2 key (`Authorization: Key ...`) |
| `SAUCENAO_API_KEY` | *(empty)* | SauceNAO API key for Reverse Image Search |
| `USER_AGENT` | `nHentaiPlus/1.0` | Descriptive `User-Agent` header sent to nHentai API v2 |
| `POLL_INTERVAL_MINUTES` | `15` | Interval (in minutes) for background followed-creator update checks |
| `LOG_PROXY` | `false` | Set `true` to log every `/api/proxy` media request in the terminal |

---

## Project Structure

```text
nHentaiPlus/
├── .env.example              # Environment variable template
├── .gitignore                # Excludes .env, node_modules, SQLite DBs, and Download/
├── package.json
├── server.js                 # Express app, HTTP logger, startup LAN banner, SPA fallback, polling
├── src/
│   ├── config.js             # Env config & terminal ANSI color definitions
│   ├── logger.js             # Color-coded CMD logger
│   ├── db.js                 # SQLite schema (followed_artists, favorites, tag_cache, gallery_cache, app_meta)
│   ├── services/
│   │   ├── nhentai.js        # API v2 client, /api/v2/cdn manager, normalization, SQLite caching
│   │   ├── saucenao.js       # SauceNAO file/URL reverse image search client
│   │   └── downloader.js     # 4-worker CDN parallel downloader & .cbz packager
│   └── routes/
│       ├── proxy.js          # Media proxy, CDN node fallback, sharp WebP scaling
│       ├── galleries.js      # Browse, search, tag suggest, random, detail, related, CBZ download
│       ├── following.js      # Creator following CRUD, seen state, manual/auto update checks
│       ├── favorites.js      # Local favorites, facet filters, 2-way sync, background importer
│       ├── reverse.js        # Reverse image search upload/URL endpoint
│       └── library.js        # Local CBZ scanner, ZIP entry reader, LAN IP list, Save All bundler
└── public/
    ├── index.html            # Main web client shell
    ├── cbz.html              # Self-contained Desktop/Mobile CBZ Library & Offline Reader
    └── js/
        ├── state.js          # App state, localStorage settings, URL helpers, tag badge styling
        ├── api.js            # Frontend API fetch wrapper
        ├── main.js           # History API router, navbar dropdowns, search autocomplete
        └── views/
            ├── galleries.js  # Gallery grid, infinite scroll, manual pagination, jump page
            ├── reader.js     # Gallery metadata, tag actions, Long Strip / Single Page reader
            ├── following.js  # Pixiv-style creator cards with 5-cover previews
            ├── favorites.js  # Organized Local & nHentai Account tabs, import progress UI
            └── reverse.js    # Reverse image search modal (upload, drag-drop, Ctrl+V, URL)
```

---

## Key Backend Endpoints

| Method & Endpoint | Description |
| :--- | :--- |
| `GET /api/galleries` | Browse, search (`q`, `lang`, `sort`, `tag_id`, `page`) |
| `GET /api/galleries/tags/suggest` | Tag autocomplete combining SQLite `tag_cache` and `/api/v2/tags/search` |
| `GET /api/galleries/:id` | Gallery details, pages, tags, and follow/favorite status |
| `POST /api/galleries/:id/download-cbz` | Parallel-download pages and save `.cbz` into `Download/<artist>/` |
| `GET /api/proxy` | Proxy media with optional `?scale=25\|50\|75` WebP resizing |
| `GET /api/following` | List followed creators and unread counts |
| `GET /api/favorites` | Filter local organized favorites + return artist/parody/collection facets |
| `POST /api/favorites/sync-latest` | Fast incremental pull of latest favorites from nHentai account |
| `POST /api/favorites/import-account` | Start background full-account favorites import with 429 auto-resume |
| `POST /api/reverse-search` | Reverse image search via SauceNAO (`multipart/form-data` or `image_url`) |
| `GET /api/library/list` | List downloaded `.cbz` files and LAN Wi-Fi URLs |
| `GET /api/library/page` | Stream a single image directly from inside a `.cbz` archive |
| `GET /api/library/download-all` | Bundle all (or one artist's) `.cbz` files into a single `.zip` |

---

## Notes & Troubleshooting

- **`429 Rate Limit` during full favorites import:** nHentai's API enforces strict per-minute limits on `/api/v2/favorites`. The background importer handles this automatically by pausing for `retry-after + 30s` and resuming at the exact same page.
- **`sharp` fails to install or load:** The server automatically falls back to serving `Sample` or `100% Original` images without crashing.
- **Privacy & Git Safety:** `.env`, `local_nh.db*`, `node_modules/`, and `Download/` are excluded in `.gitignore`. Never commit your `.env` file or personal SQLite database to a public repository.

---

## Disclaimer

This project is a personal client/tool built for educational and self-hosted archival purposes. Users are responsible for complying with the terms of service and rate limits of the third-party APIs used.