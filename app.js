(function () {
  // Visitors who asked their device to reduce motion get charts drawn at once, without the growth animation.
  if (window.Chart && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    Chart.defaults.animation = false;
  }
  var DATA_URL = 'data.json';
  var TARJETAS_URL = 'tarjetas.json';
  var ICONOS_URL = 'iconos.json';
  var HISTORY_DETAIL_URL = 'data-history-detail.json';
  // Stage 11 match media: written by scripts/media_match.py and committed
  // with the site (NOT part of the nightly export, unlike the two above).
  var MEDIA_URL = 'media.json';
  // Último Partido mosaic: written by scripts/add_mosaic.py, committed with the site.
  var MOSAICO_URL = 'mosaic.json';
  var STAT_TITLES = {
    BALANCE: 'BALANCE',
    GOL: 'GOLES ANOTADOS',
    AST: 'ASISTENCIAS DE GOL',
    PA: 'PARTIDOS ASISTIDOS',
    PI: 'PARTIDOS INICIADOS'
  };
  // Shared by BALANCE mode's leaderboard columns and the Perfil page's
  // career-totals row — one definition so the two never drift apart.
  var STATS_ORDER = ['GOL', 'AST', 'PA', 'PI'];

  // Position colors shared by the PI detailed view and the Equipo tab's
  // TxJ starter pills (once that lands) — matches the real season docs'
  // own convention. White text on every position except SUP, whose
  // dark background needs the dimmer #4c818e instead.
  var POSITION_COLORS_ = {
    POR: { bg: '#f87c23', text: '#ffffff' },
    DEF: { bg: '#f9c204', text: '#ffffff' },
    MED: { bg: '#60d233', text: '#ffffff' },
    DEL: { bg: '#566bf6', text: '#ffffff' },
    SUP: { bg: '#12343d', text: '#4c818e' }
  };
  var CAPTAIN_COLOR_ = { bg: '#a3cb42', text: '#000000' };

  var state = {
    data: null,
    stat: 'BALANCE',
    era: '__all__',
    teamEra: '',             // Resultados page's season dropdown (set to the current era in populateTeamEraFilter) — independent of "era" above (Individuales)
    teamView: 'resultados',
    teamRecientes: false,     // Resultados list newest-first ("Más recientes primero" toggle; #resultados?orden=recientes)
    lideresStat: 'GOL',       // Líderes page: stat shown in both tables (#estadisticas/lideres?stat=)
    lideresRows: { torneo: null, anio: null }, // rows last built for each Líderes table
    sorts: {},                // per-table sort choice {col, dir}, by table key (see SORT_DEFAULTS_); missing = that table's default
    matchDetailLast: null,    // detail block last drawn by renderMatchDetailLeaderboard, so a header click can redraw without refetching
    teamBalanceRows: null,    // rows last drawn in the Equipo all-seasons balance table
    otrasTablas: {},          // rows last drawn in each Otras table, by table id
    perfilDetailRepaint: null, // redraws the profile's per-match grid (set when it is built)
    temporadaActual: null,    // season object last drawn by renderTemporadaSeason_, so the toggle can redraw without refetching
    teamEraHasTxJ: true,  // Equipo tab's Resultados/Alineaciones toggle (Stage 7) — independent of teamEra
    search: '',
    detail: false,           // "Mostrar detalle" toggle — off by default
    historyDetailPromise: null, // lazy-loaded + cached data-history-detail.json fetch
    charts: {},               // canvas id -> live Chart.js instance, see renderChart_
    perfilPlayerId: null,     // whichever player's profile is currently rendered — lets the stat selector re-render without playerId being passed back in
    perfilNombre: null,       // same player's Nombre — kept alongside playerId as a fallback for a stats row that hasn't been through a full historical-doc rebuild since PlayerID was added yet (see statRowForPlayer_)
    perfilStat: 'BALANCE',    // Perfil page's own BALANCE/GOL/AST/PA/PI selector — independent of "stat" above (the Individuales tab's own selector)
    perfilGrafica: 'GOL_AST', // Perfil page's own Gráficas GOL_AST/PA_PI selector — independent of perfilStat now that the charts are their own section (Stage 9)
    maxGamesSiteWide: null,   // cached N for every GOL/AST/PA/PI per-game grid — see maxGamesSiteWide_
    perfilOrigen: 'inicio',   // which section to return to on Volver — set in irAPerfil_ from whichever section-panel was active right before navigating to a profile; defaults to inicio for a direct #jugador/<id> deep link with no prior in-app navigation
    partidoOrigen: 'inicio',  // same idea as perfilOrigen, for the standalone match-sheet page (Stage 9) — set in irAPartido_
    partidoAnterior: null,    // {era, jornada} of the previous match in full chronological order, or null — set by renderPartido_, read by setupPartido_'s Anterior button
    partidoSiguiente: null,   // same, for the next match
    partidoActualEra: null,   // era/jornada of whichever match is currently rendered — set by renderPartido_, mirrors perfilPlayerId; lets a profile's own Volver rebuild a real #partido/<era>/<jornada> hash (see setupPerfil's Volver handler)
    partidoActualJornada: null
  };

  // ---------------- Color scales ----------------
  // Endpoints live as CSS variables (style.css :root) — read once here so
  // JS and CSS never drift out of sync.
  var COLORS = readCssColors_();
  function readCssColors_() {
    var s = getComputedStyle(document.documentElement);
    function v(name) { return s.getPropertyValue(name).trim(); }
    return {
      scaleBest: v('--scale-best') || '#0b5394',
      greyHeader: v('--grey-header') || '#181a1c',
      greyCell: v('--grey-cell') || '#222528',
      accentLight: v('--accent-light') || '#18a8b6',
      canchaLight: v('--cancha-light') || '#4a86c9',
      canchaDark: v('--cancha-dark') || '#0d2b4a',
      horaLight: v('--hora-light') || '#8a63b3',
      horaDark: v('--hora-dark') || '#2e1a47',
      gcColor: v('--gc-color') || '#8f2eb3',
      // Win/draw/loss — same colors as .result-chip-g/p/e etc. (see
      // style.css), read here too since the all-time balance table's
      // PG/PE/PP column scales use these as their high-value
      // endpoint via JS, not just a static CSS class.
      good: v('--good') || '#25b659',
      draw: v('--draw') || '#979797',
      bad: v('--bad') || '#ec071e'
    };
  }

  function hexToRgb_(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var num = parseInt(h, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }
  function rgbToHex_(rgb) {
    return '#' + rgb.map(function (v) {
      var n = Math.round(Math.max(0, Math.min(255, v)));
      return (n < 16 ? '0' : '') + n.toString(16);
    }).join('');
  }
  function lerpColor_(hexA, hexB, t) {
    var a = hexToRgb_(hexA), b = hexToRgb_(hexB);
    var tt = Math.max(0, Math.min(1, t));
    return rgbToHex_([a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt, a[2] + (b[2] - a[2]) * tt]);
  }
  /** Standard relative-luminance approximation (sRGB gamma-corrected) —
   * feeds contrastRatio_ below, not used as a bare >0.5 cutoff any more
   * (see pickContrastText_'s doc comment for why that was wrong). */
  function relativeLuminance_(hex) {
    var rgb = hexToRgb_(hex).map(function (c) {
      var s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  /** WCAG contrast ratio between two colors (1:1 to 21:1). */
  function contrastRatio_(hex1, hex2) {
    var l1 = relativeLuminance_(hex1);
    var l2 = relativeLuminance_(hex2);
    var lighter = Math.max(l1, l2), darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }
  /** Picks whichever of a theme's own Texto Claro/Texto Oscuro pair
   * actually contrasts BETTER against `bgHex`, by real WCAG contrast
   * ratio — not a raw "is this background's own luminance above or
   * below 0.5" cutoff, which is a materially different (and wrong)
   * question: T006's gold Principal (~#b69a64) sits at luminance ~0.34,
   * just under that 0.5 cutoff, so the naive version picked white text
   * — but white only reaches ~2.7:1 contrast against that gold, while
   * black reaches ~7.8:1. A mid-toned, fairly saturated color like this
   * can easily land on the "wrong" side of 0.5 while still contrasting
   * far better with dark text than light, which is exactly what
   * happened here. Comparing the two ACTUAL ratios instead handles this
   * (and any other theme) correctly regardless of where the
   * background's raw luminance happens to fall. Which of Claro/Oscuro
   * wins isn't fixed per theme (the first two themes have a light
   * Principal, the rest a dark one, per Daniel's own note), so this is
   * decided per background color, not per theme. Returns null for a
   * missing/blank bgHex — caller already has its own static-fallback
   * CSS var for that case. */
  function pickContrastText_(bgHex, claroHex, oscuroHex) {
    if (!bgHex) return null;
    var claro = claroHex || '#ffffff';
    var oscuro = oscuroHex || '#000000';
    return contrastRatio_(bgHex, oscuro) >= contrastRatio_(bgHex, claro) ? oscuro : claro;
  }
  /** Interpolates a color for `value` across [min,max] -> [colorMin,colorMax].
   * A degenerate range (min === max — e.g. only one row on screen)
   * returns the midpoint color rather than arbitrarily favoring either
   * end. Returns null for a non-numeric value (caller should skip the
   * inline style entirely so the cell keeps its default background). */
  function scaleColor_(value, min, max, colorMin, colorMax) {
    var n = Number(value);
    if (isNaN(n)) return null;
    if (min === max) return lerpColor_(colorMin, colorMax, 0.5);
    return lerpColor_(colorMin, colorMax, (n - min) / (max - min));
  }
  /** EF% scale: 0% = loss red, 50% = base grey, 100% = win green. */
  function efColor_(v) {
    var n = Number(v);
    if (isNaN(n)) return null;
    n = Math.max(0, Math.min(1, n));
    return n <= 0.5
      ? scaleColor_(n, 0, 0.5, COLORS.bad, COLORS.greyCell)
      : scaleColor_(n, 0.5, 1, COLORS.greyCell, COLORS.good);
  }
  /** DIF scale (goal difference): 3 anchors like GF/GC — 0 = base grey, negatives fade to the GC purple (strongest at the worst value), positives fade to the GF blue (strongest at the best value). */
  function difColor_(v, min, max) {
    var n = Number(v);
    if (isNaN(n)) return null;
    if (n < 0) return min < 0 ? lerpColor_(COLORS.greyCell, COLORS.gcColor, Math.min(1, n / min)) : COLORS.greyCell;
    if (n > 0) return max > 0 ? lerpColor_(COLORS.greyCell, COLORS.scaleBest, Math.min(1, n / max)) : COLORS.greyCell;
    return COLORS.greyCell;
  }
  function styleAttr_(hex) {
    return hex ? ' style="background:' + hex + '"' : '';
  }

  // ---------------- Charts (GF/GC, Equipo tab) ----------------
  // Both goals charts (all-seasons + per-season-by-jornada) go through
  // this one helper: destroys any previous Chart.js instance on that
  // canvas first (re-rendering the same canvas without doing so throws
  // — Chart.js doesn't allow two live instances on one <canvas>, and
  // this fires on every era-filter change), then creates the new one.
  // `state.charts` keys off the canvas id so the two charts' lifecycles
  // never interfere with each other.
  function renderChart_(canvasId, config) {
    var canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return; // fail open — a CDN hiccup shouldn't break the rest of the tab
    if (state.charts[canvasId]) state.charts[canvasId].destroy();
    state.charts[canvasId] = new Chart(canvas.getContext('2d'), config);
  }

  // Shared look for both charts — dark tooltip/legend text/grid lines to
  // match the site's own dark theme (Chart.js defaults assume a light
  // page). GF uses COLORS.scaleBest (blue) and GC uses COLORS.gcColor
  // (purple) — the exact same two colors the Balance tables already use
  // for their own GF/GC column scales, so the chart reads as the same
  // "language" rather than introducing a new color pairing.
  function chartBaseOptions_() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: '#ffffff' } },
        tooltip: { titleColor: '#ffffff', bodyColor: '#ffffff', backgroundColor: '#000000' }
      },
      scales: {
        x: { ticks: { color: '#9a9a9a' }, grid: { color: 'rgba(255,255,255,0.08)' } },
        y: { beginAtZero: true, ticks: { color: '#9a9a9a', precision: 0 }, grid: { color: 'rgba(255,255,255,0.08)' } }
      }
    };
  }

  /** Builds rank/total color-lookup closures for one rendered table's
   * worth of rows — rank 1 (best) -> scale-best, worst rank -> grey;
   * highest total (best) -> scale-best, lowest total -> grey. Recomputed
   * per render since the visible rows (and their min/max) change with
   * search/era filters. */
  function rankTotalStyles_(rows) {
    var ranks = rows.filter(function (r) { return r.rank !== undefined && r.rank !== null; })
      .map(function (r) { return r.rank; });
    var totals = rows.map(function (r) { return Number(r.total) || 0; });
    var maxRank = ranks.length ? Math.max.apply(null, ranks) : 1;
    var minTotal = totals.length ? Math.min.apply(null, totals) : 0;
    var maxTotal = totals.length ? Math.max.apply(null, totals) : 0;
    return {
      rankColor: function (rank) {
        if (rank === undefined || rank === null) return null;
        return scaleColor_(rank, 1, maxRank, COLORS.scaleBest, COLORS.greyCell);
      },
      totalColor: function (total) {
        return scaleColor_(total, minTotal, maxTotal, COLORS.greyCell, COLORS.scaleBest);
      }
    };
  }

  /** Matchday/era grid-value color — grey fixed at 0 (and at "no data
   * recorded"), light accent at the highest value present anywhere in
   * the currently rendered grid. */
  function gridValueColor_(value, maxValue) {
    if (value === null || value === undefined || value === '') return null;
    return scaleColor_(value, 0, maxValue, COLORS.greyCell, COLORS.accentLight);
  }

  /** Per-match detail cell style — stat-specific, not just a generic
   * numeric gradient:
   *   - PA: presence/absence only (an "x" mark, not a magnitude) — a
   *     fixed light-accent background + white text rather than a scale.
   *   - PI: position text (POR/DEF/MED/DEL/SUP) — fixed color per
   *     position (POSITION_COLORS_), matching the real season docs.
   *   - everything else (GOL/AST): the usual numeric grid gradient.
   * Returns { bg, text } (text may be null, meaning "leave default") or
   * null for a blank cell. */
  function matchCellStyle_(stat, value, maxValue) {
    if (value === null || value === undefined || value === '') return null;
    if (stat === 'PA') return { bg: COLORS.accentLight, text: '#ffffff' };
    if (stat === 'PI') return POSITION_COLORS_[String(value).trim().toUpperCase()] || null;
    var bg = gridValueColor_(value, maxValue);
    return bg ? { bg: bg, text: null } : null;
  }
  function matchCellStyleAttr_(style) {
    if (!style) return '';
    return ' style="background:' + style.bg + (style.text ? ';color:' + style.text : '') + '"';
  }

  /** Reverse Nombre -> PlayerID index over data.jugadores (which is
   * itself keyed by PlayerID — see dashboard_export.gs). Built once and
   * cached, since state.data never changes after the initial load.
   * Needed anywhere the caller only has a Nombre in hand — match/stat
   * detail rows (GOL/AST/PA/PI, current-match lineups) come straight
   * from the season docs, which have no PlayerID column at all, only
   * ever a Nombre. If two players share a Nombre, the FIRST one found
   * wins here — a real limitation, but only for two same-named players
   * who both have real recorded stats (this index is never consulted by
   * the Jugadores roster/profile pages, which iterate PlayerID directly
   * — see buildRoster_/renderPerfil). */
  var nombreToPlayerIdIndex_ = null;
  var nombreToPlayerIdIndexNorm_ = null;
  function nombreToPlayerId_(nombre) {
    if (!nombreToPlayerIdIndex_) {
      nombreToPlayerIdIndex_ = {};
      nombreToPlayerIdIndexNorm_ = {};
      var jugadores = (state.data && state.data.jugadores) || {};
      Object.keys(jugadores).forEach(function (playerId) {
        var n = jugadores[playerId].nombre;
        if (n === undefined) return;
        if (!(n in nombreToPlayerIdIndex_)) nombreToPlayerIdIndex_[n] = playerId;
        // Accent/case-insensitive fallback index — a caller's Nombre
        // (typed independently in a season doc's stat tab or a TxJ
        // lineup cell) doesn't always byte-match the canonical Jugadores
        // spelling (e.g. "Héctor" vs "Hector", confirmed real — see
        // normalizeNombre_'s own comment). Same first-match-wins caveat
        // as the raw index above.
        var nn = normalizeNombre_(n);
        if (!(nn in nombreToPlayerIdIndexNorm_)) nombreToPlayerIdIndexNorm_[nn] = playerId;
      });
    }
    if (nombre in nombreToPlayerIdIndex_) return nombreToPlayerIdIndex_[nombre];
    return nombreToPlayerIdIndexNorm_[normalizeNombre_(nombre)];
  }

  /** Looks up one player's Jugadores entry (playerId + activo +
   * dorsalByEra). Takes an optional `playerId` — pass it whenever the
   * caller's row already has one (every stats-block/match-detail row
   * does now, see dashboard_export.gs) for an unambiguous direct lookup;
   * only falls back to the Nombre reverse index when no playerId is
   * available. Two players sharing a Nombre (e.g. two players both
   * called "Chente") would otherwise resolve to an arbitrary one of the
   * two via the reverse index alone — passing playerId is what actually
   * avoids that. Returns null if the player isn't listed (fail open —
   * caller treats that as active, no era-specific dorsal). */
  function jugadorInfo_(nombre, playerId) {
    var jugadores = state.data && state.data.jugadores;
    if (!jugadores) return null;
    var id = playerId || nombreToPlayerId_(nombre);
    if (!id || !jugadores[id]) return null;
    var info = jugadores[id];
    return { playerId: id, nombre: info.nombre, activo: info.activo, dorsalByEra: info.dorsalByEra };
  }

  /** Daniel's per-player display-name override (Datos tab's "Nombre
   * Estadisticas" column) for exactly two places: the Individuales stat
   * tables (GOL/AST/PA/PI/BALANCE leaderboards) and the Récords section
   * — every other place a player's name shows (Plantel, Alineaciones,
   * Perfil, the Resultados/match-sheet rosters) keeps using the regular
   * Nombre, untouched. Falls back to `nombreFallback` (the row's own
   * Nombre, already in hand at every call site) whenever there's no
   * playerId, no Datos entry, or the override cell is blank for that
   * player — adding the column is opt-in per player, not an all-or-
   * nothing switch. */
  function statsDisplayNombre_(playerId, nombreFallback) {
    var datos = (state.data && state.data.datos) || {};
    var o = playerId && datos[playerId];
    return (o && o.nombreEstadisticas) ? o.nombreEstadisticas : nombreFallback;
  }

  /** Small player icon for the Individuales leaderboards and Récords —
   * images/iconos-jugadores/<playerId>.png, one icon per player (not
   * era-specific), shown at its own natural shape (no circle, no
   * background). A player with no icon file yet falls back to
   * default.png; a row with no playerId at all (a [Default]/[Autogoles]
   * utility row) gets no icon. `onerror = null` guards against a loop if
   * default.png itself is missing. */
  var ICONOS_JUGADORES_DIR_ = 'images/iconos-jugadores/';
  /** The leaderboard's single "Jugador" cell: icon, dorsal (omitted when
   * null - all-time views have no single dorsal) and name, tightly
   * grouped under one header. */
  function jugadorCeldaHtml_(playerId, dorsal, nombre) {
    return '<span class="jugador-celda">' + jugadorIconoHtml_(playerId) +
      (dorsal === null || dorsal === undefined ? '' : '<span class="dorsal-num">' + esc(dorsal) + '</span>') +
      '<span class="jugador-nombre">' + esc(nombre) + '</span></span>';
  }
  function jugadorIconoHtml_(playerId) {
    if (!playerId) return '';
    // iconos.json (built by build-iconos.ps1 at deploy time) lists the players that have an icon file,
    // so everyone else goes straight to default.png instead of a request that 404s. If the manifest is
    // missing (state.iconos null) every player is tried and onerror falls back, as before.
    var ic = state.iconos;
    var archivo = (!ic || ic.indexOf(playerId) !== -1) ? esc(playerId) : 'default';
    return '<img class="jugador-icono" src="' + ICONOS_JUGADORES_DIR_ + archivo + '.png" alt="" loading="lazy" ' +
      'onerror="this.onerror=null;this.src=\'' + ICONOS_JUGADORES_DIR_ + 'default.png\'">';
  }

  /** Dorsal/name cell background — main-color for a current roster
   * player, dark grey for a former one, per Jugadores' Activo flag.
   * Fails open to "active" (main color) when the player isn't listed.
   * `playerId` optional — see jugadorInfo_. */
  function activoBackground_(nombre, playerId) {
    var info = jugadorInfo_(nombre, playerId);
    var activo = info ? info.activo : true;
    return ' style="background:' + (activo ? 'var(--main)' : 'var(--grey-header)') + '"';
  }
  var INACTIVE_BG_ = ' style="background:var(--grey-header)"';

  /** The dorsal a player actually wore in `era` (Jugadores.dorsalByEra),
   * falling back to their canonical/current dorsal if that era isn't
   * listed for them — used only where a table shows one specific
   * season at a time (simple mode with an era selected), since that's
   * the one view where "which dorsal" is unambiguous. `p` is expected to
   * carry its own playerId now (see jugadorInfo_) — passed through so
   * two same-named players don't risk resolving to the wrong one's
   * dorsalByEra. */
  function dorsalForEra_(p, era) {
    var info = jugadorInfo_(p.nombre, p.playerId);
    if (info && info.dorsalByEra && info.dorsalByEra[era] !== undefined) return info.dorsalByEra[era];
    return p.dorsal;
  }

  /** Accent/case-insensitive name key — a TxJ lineup cell's typed text
   * ("Héctor") sometimes doesn't byte-match the canonical roster name
   * used everywhere else ("Hector", no accent), which makes the export
   * script's own name->playerId resolution (buildEraNameIndex_ in
   * dashboard_export.gs) come back null for that player even though
   * every other stat tab (PI/GOL/etc., which are dorsal-keyed, not
   * name-keyed) resolves them fine. Used as a last-resort join key
   * wherever a TxJ jugador's playerId can't be trusted to be present. */
  function normalizeNombre_(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().trim();
  }

  /** Display-only era abbreviation: "2019/20" -> "19/20", "2017/18" ->
   * "17/18" — strips the century off a two-year "NNNN/NN" era label.
   * Single-year eras ("2020", "2024") are left unchanged; so is
   * "__all__" and anything else that doesn't match the pattern. Never
   * used on the underlying era VALUE (dropdown option value, byEra/
   * dorsalByEra lookup key, historyData.equipo key, etc.) — only on
   * text actually rendered to the page — since every lookup elsewhere
   * still keys off the full era string from data.json. */
  function formatEraLabel_(era) {
    return /^\d{4}\/\d{2}$/.test(String(era)) ? String(era).slice(2) : era;
  }

  /** Formats a stat's era list as one or more contiguous ranges (e.g.
   * "10/11, 19/20 \u2013 26/27") instead of always collapsing to a single
   * first-last span - needed once a stat has a real gap in its
   * coverage (PA only exists for a handful of the 2010-2016 docs, with
   * nothing at all for 2011-2019 in between). Adjacency is checked
   * against data.seasons' own chronological order (every real era, not
   * just this stat's subset) so a genuine gap is detected correctly
   * regardless of which eras this particular stat happens to skip. A
   * single-era run renders as just that era, not "X - X". */
  /** One era-range info icon for a given stat (GOL/AST/PA/PI) - shows
   * the same range text formatEraRanges_ already computes, but as a
   * hover/tap popover instead of an always-visible subtitle, so it can
   * sit right next to every stat title site-wide (Lideres Historicos,
   * Individuales' own stat-title, the Records tab's per-stat cards,
   * and the Perfil page's own Records section) without repeating the
   * same line of text over and over. '' (nothing rendered) when the
   * stat has no eras at all - there's no range to show. See
   * setupStatRangeIcons_ for the click-to-pin-open behavior; :hover in
   * style.css handles the desktop-mouse case for free. */
  // Tooltip text per stat — fixed messages (the stats-rescue work left some
  // seasons incomplete, so a computed era range would be misleading).
  var STAT_INFO_TEXT_ = {
    GOL: 'El total no es exacto. Algunos torneos tienen datos incompletos',
    PA: 'El total no es exacto. Algunos torneos tienen datos incompletos',
    AST: 'Datos desde el torneo 2022/23',
    PI: 'Datos desde el torneo 2017/18'
  };
  function statRangeBtnHtml_(stat) {
    var block = state.data && state.data.stats && state.data.stats[stat];
    var eras = block ? block.eras : [];
    if (!eras || !eras.length) return '';
    var rangeText = STAT_INFO_TEXT_[stat] || '';
    if (!rangeText) return '';
    return '<button type="button" class="stat-range-btn" aria-label="' + esc(rangeText) + '">' + ICON_INFO_ +
      '<span class="stat-range-popover" role="tooltip">' + esc(rangeText) + '</span></button>';
  }

  /** Fills every static "<span class=\"stat-range-slot\" data-stat=
   * \"GOL\">\"</span>" placeholder in the page (the Records tab's
   * Individuales cards, the Perfil page's own Records section - both
   * hand-written in index.html rather than JS-rendered) with its real
   * icon+popover, once data.stats is available. Run once from init() -
   * these slots are static markup, never re-rendered, so there's
   * nothing to re-hydrate later. Dynamically-rendered titles (Lideres
   * Historicos' h4s, Individuales' own #stat-title) build their icon
   * inline instead, at the point they already construct their text. */
  function hydrateStatRangeIcons_() {
    document.querySelectorAll('.stat-range-slot').forEach(function (slot) {
      slot.innerHTML = statRangeBtnHtml_(slot.dataset.stat);
    });
  }

  /** One delegated click listener (same pattern as setupContentLinks_)
   * for every .stat-range-btn on the page, present or future - handles
   * the "tap to pin open on mobile" half of the hover/tap spec
   * (:hover in style.css handles desktop for free). Clicking a
   * .stat-range-btn toggles its own popover and closes any other one
   * left open; clicking anywhere else just closes whatever's open. */
  function setupStatRangeIcons_() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.stat-range-btn');
      document.querySelectorAll('.stat-range-btn.open').forEach(function (b) {
        if (b !== btn) b.classList.remove('open');
      });
      if (btn) {
        e.stopPropagation();
        btn.classList.toggle('open');
      }
    });
  }

  /** #stat-title's own content (Individuales tab) - the plain title
   * text plus its era-range icon, skipped for BALANCE (an aggregate
   * of all 4 stats, so it has no single range of its own to show).
   * Shared by both call sites below so they can't drift apart. */
  function statTitleHtml_(stat) {
    if (stat === 'BALANCE') return 'Balance General'; // no info icon (it spans all 4 stats, no single range)
    return esc(STAT_TITLES[stat] || stat) + statRangeBtnHtml_(stat);
  }

  function formatEraRanges_(eras) {
    if (!eras || !eras.length) return '';
    // erasOrder (not `seasons`) — the FULL Torneos row order including
    // doc-less eras, so a genuinely missing season (never documented,
    // no doc planned) breaks the range instead of reading as adjacent
    // to its neighbors. `seasons` stays reserved for eras with a real
    // doc (dropdown/standings use); this is order-only.
    var order = {};
    ((state.data && state.data.erasOrder) || []).forEach(function (era, i) { order[era] = i; });

    var runs = [];
    var runStart = eras[0], runEnd = eras[0];
    for (var i = 1; i < eras.length; i++) {
      var era = eras[i];
      var prevIdx = order[runEnd], curIdx = order[era];
      var contiguous = prevIdx !== undefined && curIdx !== undefined && curIdx === prevIdx + 1;
      if (contiguous) {
        runEnd = era;
      } else {
        runs.push([runStart, runEnd]);
        runStart = era;
        runEnd = era;
      }
    }
    runs.push([runStart, runEnd]);

    return runs.map(function (r) {
      return r[0] === r[1] ? formatEraLabel_(r[0]) : formatEraLabel_(r[0]) + ' \u2013 ' + formatEraLabel_(r[1]);
    }).join(', ');
  }

  // tarjetas.json is generated by build-tarjetas.ps1 (run by deploy.bat)
  // from the files in images/fotos-tarjetas/. It fails open: if it is
  // missing, profiles simply show no Tarjetas section.
  var tarjetasPromise_ = fetch(TARJETAS_URL)
    .then(function (r) { return r.ok ? r.json() : {}; })
    .catch(function () { return {}; });

  // iconos.json: players that have an icon file (build-iconos.ps1). Fails open to null.
  var iconosPromise_ = fetch(ICONOS_URL)
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });

  fetch(DATA_URL)
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (data) {
      return Promise.all([tarjetasPromise_, iconosPromise_]).then(function (r) {
        data.tarjetas = r[0];
        state.iconos = Array.isArray(r[1]) ? r[1] : null;
        return data;
      });
    })
    .then(function (data) {
      state.data = data;
      hideLoadingOverlay_();
      init(data);
    })
    .catch(function (err) {
      hideLoadingOverlay_();
      // Visitor-facing message; the technical detail stays in the console.
      var main = document.querySelector('main');
      main.innerHTML =
        '<div style="padding:2rem 1rem;text-align:center;">' +
        '<p style="margin:0 0 1rem;">No pudimos cargar los datos. Revisa tu conexión e inténtalo de nuevo.</p>' +
        '<button type="button" id="reintentar-btn" class="tab-btn" style="background:var(--black);border:2px solid var(--accent-light);">Reintentar</button>' +
        '</div>';
      var reintentar = document.getElementById('reintentar-btn');
      if (reintentar) reintentar.addEventListener('click', function () { location.reload(); });
      console.error(err);
    });

  // display:none rather than a fade — the overlay is position:fixed and
  // covers the full viewport, so leaving it merely invisible would still
  // block every click on the real page underneath it.
  function hideLoadingOverlay_() {
    var overlay = document.getElementById('loading-overlay');
    if (overlay) overlay.style.display = 'none';
  }

  /** Column-title tooltips: any <th data-tip="Full name"> (the Equipo
   * standings tables) shows its full name in one shared floating
   * element. Mouse: shown on hover. Touch: tap toggles it, tapping
   * anywhere else (or scrolling) closes it. Keyboard: shown on focus
   * (th has tabindex 0), hidden on blur/Escape. One delegated set of
   * document listeners, so it survives any table re-render. */
  function setupTablaTooltips_() {
    var tip = document.createElement('div');
    tip.id = 'th-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.appendChild(tip);
    var activo = null;

    function mostrar(th) {
      activo = th;
      tip.textContent = th.getAttribute('data-tip');
      tip.hidden = false;
      var r = th.getBoundingClientRect();
      var w = tip.offsetWidth;
      var left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
      tip.style.left = left + 'px';
      tip.style.top = (r.bottom + 6) + 'px';
    }
    function ocultar() { activo = null; tip.hidden = true; }
    function thDe(e) { return e.target.closest ? e.target.closest('th[data-tip]') : null; }

    // Hover is mouse-only (pointerType check): a touch tap also fires
    // emulated mouse events, which would show the tip on mouseover and
    // then immediately hide it again on the tap's click (toggle).
    var ultimoPuntero = 'mouse';
    // Focus-triggered display is for keyboard users only: a tap/click
    // also focuses the th (tabindex 0), which would show the tip and then
    // have the click toggle it straight back off.
    var viaTeclado = false;
    document.addEventListener('pointerdown', function (e) { ultimoPuntero = e.pointerType || 'mouse'; viaTeclado = false; }, true);
    document.addEventListener('pointerover', function (e) {
      var th = thDe(e);
      if (th && e.pointerType === 'mouse' && th !== activo) mostrar(th);
    });
    document.addEventListener('pointerout', function (e) {
      var th = thDe(e);
      if (th && e.pointerType === 'mouse' && th === activo && !th.contains(e.relatedTarget)) ocultar();
    });
    document.addEventListener('click', function (e) {
      var th = thDe(e);
      if (!th) { ocultar(); return; }
      // Touch/pen: tap toggles. Mouse: hover already showed it, a click
      // just keeps it visible.
      if (ultimoPuntero !== 'mouse' && activo === th && !tip.hidden) ocultar(); else mostrar(th);
    });
    document.addEventListener('focusin', function (e) { var th = thDe(e); if (th && viaTeclado) mostrar(th); });
    document.addEventListener('focusout', function (e) { if (thDe(e)) ocultar(); });
    document.addEventListener('keydown', function (e) { viaTeclado = true; if (e.key === 'Escape') ocultar(); });
    window.addEventListener('scroll', ocultar, true);
    window.addEventListener('resize', ocultar);
  }

  function init(data) {
    // Footer: date of the last data export, always in Mexico City time so it reads the same for every visitor.
    var actualizado = data.generatedAt ? new Date(data.generatedAt) : null;
    document.getElementById('updated-at').textContent = actualizado && !isNaN(actualizado)
      ? 'Actualizado: ' + new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'America/Mexico_City' }).format(actualizado)
      : '';

    // Kick off the field-marker image-existence probe as early as
    // possible (see precargarImagenesCancha_'s own doc comment) — it's
    // async and small (2 images × however many themes exist), so by
    // the time a user actually navigates to a match sheet the results
    // are essentially always already cached.
    precargarImagenesCancha_(data);
    setupTablaTooltips_();
    setupSections();
    setupMenuMovil_();
    setupScrollHints_();
    setupVolverArriba_();
    setupOrdenTablas_();
    // Inicio is the site's default landing view — set here (not just in
    // index.html's static markup) so it's driven by the same single
    // function every other section switch uses, rather than two places
    // that could drift apart. setupPerfil() below can still override
    // this to Perfil if the page was opened on a #jugador/<id> deep link
    // — that's the one case where landing on Inicio would be wrong.
    activateSection_('inicio');
    setupInicio_();
    fetchMosaico_();
    renderUltimoPartido_();
    renderProximoPartido_();
    renderVideosInicio_();
    renderPartidosContador_();
    setupTabs();
    setupJugadoresTabs_();
    setupHistoria_();
    setupEquipoControls(data);
    setupHistorialControls(data);
    renderLeaderboard();
    renderPlantel();
    renderPlantelEx_();
    renderRecordsLeaders_();
    setupPerfil();
    setupPartido_();
    setupSeasonNav_('team-era-filter', 'resultados-temp-anterior', 'resultados-temp-siguiente', false);
    setupSeasonNav_('era-filter', 'individuales-temp-anterior', 'individuales-temp-siguiente', true);
    setupContentLinks_();
    hydrateStatRangeIcons_();
    setupStatRangeIcons_();
  }

  // ---------------- Historia ----------------
  // Escudos/Jerseys are a fixed, hand-maintained list — not something
  // that changes often enough (or lives in the historical Sheet at all)
  // to warrant a data.json pipeline like every other section on the
  // site. Chronological order is just array order, oldest first, per
  // Daniel's own list.
  // Years only (months dropped per Daniel — the full "JUL 2010 - MAY
  // 2017" title was wrapping to two lines on the ~160px card width).
  var ESCUDOS_ = [
    { file: 'escudo-2010.png', title: '2010 - 2017' },
    { file: 'escudo-2017.png', title: '2017 - 2022' },
    { file: 'escudo-2022.png', title: '2022 - 2024' },
    { file: 'escudo-2024.png', title: '2024 - 2026' },
    { file: 'escudo-2026.png', title: '2026 -' }
  ];
  var JERSEYS_ = [
    { tipo: 'Jugador', file: 'jersey-2010.png', title: '2010 - 2011', subtitle: 'Anka' },
    { tipo: 'Jugador', file: 'jersey-2011.png', title: '2011 - 2015', subtitle: 'Atletica' },
    { tipo: 'Jugador', file: 'jersey-2015.png', title: '2015 - 2018', subtitle: 'Undo Skin' },
    { tipo: 'Jugador', file: 'jersey-2018.png', title: '2018 - 2019', subtitle: 'Running 4U' },
    { tipo: 'Jugador', file: 'jersey-2019.png', title: '2019 - 2022', subtitle: 'Running 4U' },
    { tipo: 'Jugador', file: 'jersey-2022.png', title: '2022 - 2024', subtitle: 'Running 4U' },
    { tipo: 'Jugador', file: 'jersey-2024.png', title: '2024 - 2026', subtitle: 'Running 4U' },
    { tipo: 'Jugador', file: 'jersey-2026.png', title: '2026 -', subtitle: 'Running 4U' },
    { tipo: 'Portero', file: 'jerseyp-2010.png', title: '2010 - 2011', subtitle: 'Anka' },
    { tipo: 'Portero', file: 'jerseyp-2018.png', title: '2018 - 2019', subtitle: 'Running 4U' },
    { tipo: 'Portero', file: 'jerseyp-2019.png', title: '2019 - 2022', subtitle: 'Running 4U' },
    { tipo: 'Portero', file: 'jerseyp-2022.png', title: '2022 - 2024', subtitle: 'Running 4U' },
    { tipo: 'Portero', file: 'jerseyp-2024.png', title: '2024 - 2026', subtitle: 'Running 4U' },
    { tipo: 'Portero', file: 'jerseyp-2026.png', title: '2026 -', subtitle: 'Running 4U' }
  ];
  var historiaJerseyTipo_ = 'Jugador'; // Jugador open by default

  function historiaCardHtml_(imgPath, title, subtitle) {
    return '<div class="historia-card"><img src="' + imgPath + '" alt="' + esc(title) + '" loading="lazy">' +
      '<div class="historia-card-title">' + esc(title) + '</div>' +
      (subtitle ? '<div class="historia-card-subtitle">' + esc(subtitle) + '</div>' : '') +
      '</div>';
  }

  function renderEscudos_() {
    var grid = document.getElementById('escudos-grid');
    if (!grid) return;
    grid.innerHTML = ESCUDOS_.map(function (e) {
      return historiaCardHtml_('images/escudos/' + e.file, e.title, null);
    }).join('');
  }

  function renderJerseys_() {
    var grid = document.getElementById('jerseys-grid');
    if (!grid) return;
    grid.innerHTML = JERSEYS_.filter(function (j) { return j.tipo === historiaJerseyTipo_; })
      .map(function (j) { return historiaCardHtml_('images/jerseys/' + j.file, j.title, j.subtitle); })
      .join('');
  }

  /** Jugador/Portero switch — same look-and-wiring pattern as the
   * Estadísticas stat-type buttons (.stat-btn / .stat-selector), just a
   * two-way toggle instead of five stats. */
  function setupJerseysTipoSelector_() {
    var wrap = document.getElementById('jerseys-tipo-selector');
    if (!wrap) return;
    wrap.addEventListener('click', function (e) {
      var btn = e.target.closest('.stat-btn');
      if (!btn) return;
      wrap.querySelectorAll('.stat-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      historiaJerseyTipo_ = btn.dataset.tipo;
      renderJerseys_();
      syncHash_(true);
    });
  }

  /** Historia — unlike Estadísticas' Equipo/Jugadores sub-tabs, all four
   * sections (¿Quiénes somos? / Línea de Tiempo / Escudos / Jerseys)
   * render at once as plain titled blocks (see .historia-block in
   * style.css) rather than switching between them — Daniel wants the
   * whole page scannable on load. The only real toggle left is Jerseys'
   * own Jugador/Portero selector. */
  function setupHistoria_() {
    renderEscudos_();
    renderJerseys_();
    setupJerseysTipoSelector_();
    renderHistoriaMedia_();
    linkHistoriaEventos_();
  }


  // ---------------------------------------------------------------------
  // Viajes: viajes.json {"viajes":[{id, titulo, inicio, fin, lugares:[{nombre,
  // lat, lon}], mapa?:{lat,lon,zoom}, fotos:{folder:"viajes-<anio>", photos:N,
  // version:V}}]}. Photos live in the media bucket like a match gallery
  // (<base>/viajes-2025/001.jpg, 001-t.jpg ...). The small map is MapLibre GL
  // (MapLibre GL from cdnjs, loaded the first time the page opens) with a custom
  // dark style in the site colors, drawn from OpenFreeMap's free vector tiles
  // (no key needed); it is not interactive. Pins = the lugares' coordinates and
  // the view fits them, unless the trip sets "mapa" ({lat, lon, zoom}; MapLibre
  // zoom is one level lower than a Google/OSM map's for the same view).
  var VIAJES_GL_ = 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/';
  var viajesEstado_ = { cargando: false, listo: false, viajes: [], mapas: [], base: '' };

  function cargarMapLibre_() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (!viajesEstado_.glPromise) {
      viajesEstado_.glPromise = new Promise(function (resolve, reject) {
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = VIAJES_GL_ + 'maplibre-gl.min.css';
        document.head.appendChild(css);
        var s = document.createElement('script');
        s.src = VIAJES_GL_ + 'maplibre-gl.min.js';
        s.onload = function () { resolve(window.maplibregl); };
        s.onerror = function () { reject(new Error('MapLibre no disponible')); };
        document.head.appendChild(s);
      });
    }
    return viajesEstado_.glPromise;
  }

  // Map style: site palette (land, darker water, teal roads, light labels).
  function viajesEstiloMapa_() {
    var nm = ['coalesce', ['get', 'name:es'], ['get', 'name']];
    var font = ['Noto Sans Regular'];
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: { o: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#0f3a40' } },
        { id: 'lc', type: 'fill', source: 'o', 'source-layer': 'landcover', paint: { 'fill-color': '#14484d', 'fill-opacity': 0.7 } },
        { id: 'park', type: 'fill', source: 'o', 'source-layer': 'park', paint: { 'fill-color': '#14484d', 'fill-opacity': 0.6 } },
        { id: 'water', type: 'fill', source: 'o', 'source-layer': 'water', paint: { 'fill-color': '#062225' } },
        { id: 'ww', type: 'line', source: 'o', 'source-layer': 'waterway', paint: { 'line-color': '#062225', 'line-width': 1 } },
        { id: 'roadmin', type: 'line', source: 'o', 'source-layer': 'transportation', minzoom: 10, filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'tertiary']]], paint: { 'line-color': '#1d6770', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.4, 14, 1.6] } },
        { id: 'roadmaj', type: 'line', source: 'o', 'source-layer': 'transportation', minzoom: 6, filter: ['in', ['get', 'class'], ['literal', ['secondary', 'primary', 'trunk', 'motorway']]], paint: { 'line-color': '#2d8b96', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 14, 3] } },
        { id: 'wname', type: 'symbol', source: 'o', 'source-layer': 'water_name', layout: { 'text-field': nm, 'text-font': font, 'text-size': 11, 'text-letter-spacing': 0.1 }, paint: { 'text-color': '#4aa3ad', 'text-halo-color': '#062225', 'text-halo-width': 1 } },
        { id: 'place', type: 'symbol', source: 'o', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'suburb']]], layout: { 'text-field': nm, 'text-font': font, 'text-size': ['match', ['get', 'class'], 'city', 14, 'town', 12, 11] }, paint: { 'text-color': '#a9dde2', 'text-halo-color': '#062225', 'text-halo-width': 1.5 } }
      ]
    };
  }

  /** "10 – 11 de diciembre", "30 de agosto – 2 de septiembre" (no year: the card
   * title already has it; years only appear if a trip ever crosses New Year). */
  function viajeFechasTexto_(ini, fin) {
    var A = String(ini || '').split('-').map(Number);
    var B = String(fin || ini || '').split('-').map(Number);
    if (A.length < 3 || isNaN(A[0])) return '';
    var mes = function (n) { return MESES_LARGOS_ES_[n - 1].toLowerCase(); };
    if (!fin || fin === ini) return A[2] + ' de ' + mes(A[1]);
    if (A[0] !== B[0]) return A[2] + ' de ' + mes(A[1]) + ' de ' + A[0] + ' – ' + B[2] + ' de ' + mes(B[1]) + ' de ' + B[0];
    if (A[1] === B[1]) return A[2] + ' – ' + B[2] + ' de ' + mes(B[1]);
    return A[2] + ' de ' + mes(A[1]) + ' – ' + B[2] + ' de ' + mes(B[1]);
  }

  function iniciarMapasViajes_(gl) {
    viajesEstado_.viajes.forEach(function (t, i) {
      var el = document.getElementById('viaje-mapa-' + i);
      if (!el || el.dataset.listo) return;
      var pts = (t.lugares || []).filter(function (l) { return typeof l.lat === 'number' && typeof l.lon === 'number'; });
      if (!pts.length && !t.mapa) return;
      el.dataset.listo = '1';
      var opts = { container: el, style: viajesEstiloMapa_(), interactive: false, attributionControl: false };
      if (t.mapa && typeof t.mapa.lat === 'number') {
        opts.center = [t.mapa.lon, t.mapa.lat];
        opts.zoom = t.mapa.zoom || 9;
      } else if (pts.length === 1) {
        opts.center = [pts[0].lon, pts[0].lat];
        opts.zoom = 10;
      } else {
        var b = new gl.LngLatBounds();
        pts.forEach(function (l) { b.extend([l.lon, l.lat]); });
        opts.bounds = b;
        opts.fitBoundsOptions = { padding: 22, maxZoom: 11 };
      }
      var map = new gl.Map(opts);
      // One attribution line, taken from the tile source itself (OpenFreeMap / OpenMapTiles / OpenStreetMap).
      // The credit is moved out of the map, under it, so it never covers place names.
      map.addControl(new gl.AttributionControl({ compact: false }));
      var atrib = el.querySelector('.maplibregl-ctrl-attrib'), caja = el.closest('.viaje-mapa-col').querySelector('.viaje-atribucion');
      if (atrib && caja) caja.appendChild(atrib);
      pts.forEach(function (l) {
        var pin = document.createElement('div');
        pin.className = 'viaje-pin';
        new gl.Marker({ element: pin }).setLngLat([l.lon, l.lat]).addTo(map);
      });
      viajesEstado_.mapas.push(map);
    });
  }

  /** The map; when the trip has an "enlace" (a Google Maps share link, set by hand in
   * viajes.json) a click on it opens that link in a new tab. */
  function viajeMapaHtml_(t, i) {
    var mapa = '<div class="viaje-mapa" id="viaje-mapa-' + i + '" role="img" aria-label="Mapa de ' + esc(t.titulo) + '"></div>';
    if (!/^https:\/\/(maps\.app\.goo\.gl|www\.google\.com\/maps|goo\.gl\/maps)/.test(t.enlace || '')) return mapa;
    return '<a class="viaje-mapa-link" href="' + esc(t.enlace) + '" target="_blank" rel="noopener" title="Abrir en Google Maps" aria-label="Abrir ' + esc(t.titulo) + ' en Google Maps">' + mapa + '</a>';
  }

  function renderViajes_() {
    var cont = document.getElementById('viajes-lista');
    if (!cont) return;
    if (viajesEstado_.listo) {
      viajesEstado_.mapas.forEach(function (m) { m.resize(); });
      return;
    }
    if (viajesEstado_.cargando) return;
    viajesEstado_.cargando = true;
    Promise.all([
      fetch('viajes.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
      fetchMedia_()
    ]).then(function (res) {
      viajesEstado_.cargando = false;
      var lista = ((res[0] && res[0].viajes) || []).slice();
      lista.sort(function (x, y) { return String(y.inicio).localeCompare(String(x.inicio)); }); // newest first
      viajesEstado_.viajes = lista;
      viajesEstado_.base = String((res[1] && res[1].base) || HISTORIA_MEDIA_BASE_).replace(/\/$/, '');
      if (!lista.length) {
        cont.innerHTML = '<div class="solid-box"><p class="detail-message">Pronto habrá viajes por aquí.</p></div>';
        return;
      }
      cont.innerHTML = lista.map(function (t, i) {
        var lugares = (t.lugares || []).map(function (l) { return esc(l.nombre); }).join(' &middot; ');
        var f = t.fotos || {};
        var tiles = '';
        for (var k = 1; k <= (f.photos || 0); k++) {
          tiles += '<button type="button" class="viaje-foto" data-viaje="' + i + '" data-n="' + k + '"><img src="' +
            esc(mediaFotoUrl_({ base: viajesEstado_.base }, { folder: f.folder, version: f.version }, k, true)) +
            '" alt="' + esc(t.titulo) + ' — foto ' + k + '" loading="lazy"></button>';
        }
        return '<article class="solid-box viaje-card">' +
          '<div class="viaje-mapa-col">' + viajeMapaHtml_(t, i) + '<div class="viaje-atribucion"></div></div>' +
          '<div class="viaje-info">' +
            '<h3><span class="viaje-anio">' + esc(String(t.inicio || '').slice(0, 4)) + '</span><span class="viaje-lugar">' + esc(String(t.titulo || '').replace(/\s*\d{4}\s*$/, '')) + '</span></h3>' +
            '<div class="viaje-fecha">' + partidoMetaItemHtml_('fecha', viajeFechasTexto_(t.inicio, t.fin)) + '</div>' +
            (lugares ? '<p class="viaje-lugares">' + lugares + '</p>' : '') +
            (tiles ? '<div class="viaje-fotos">' + tiles + '</div>' : '') +
          '</div></article>';
      }).join('');
      viajesEstado_.listo = true;
      if (!cont.dataset.clicks) {
        cont.dataset.clicks = '1';
        cont.addEventListener('click', function (e) {
          var b = e.target.closest && e.target.closest('.viaje-foto');
          if (!b) return;
          var t = viajesEstado_.viajes[Number(b.dataset.viaje)];
          var f = (t && t.fotos) || {};
          state.partidoMedia = { media: { base: viajesEstado_.base }, p: { folder: f.folder, photos: f.photos, videos: [], version: f.version } };
          abrirVisor_('foto', Number(b.dataset.n) - 1);
        });
      }
      cargarMapLibre_().then(iniciarMapasViajes_).catch(function (err) { console.warn(err); });
    });
  }

  // Historia photos live in the media bucket next to the match galleries:
  //  - Event photos: <base>/historia/evento-YYYY-MM-DD.jpg (3:2 crop shown in
  //    the timeline) and evento-YYYY-MM-DD-full.jpg (what the viewer opens).
  //    An event without a photo is shown as plain text.
  //  - ¿Quiénes somos? strip: historia.json {"quienes":{"folder":
  //    "historia-quienes","photos":N,"version":V}} -> <base>/historia-quienes/
  //    001.jpg, 001-t.jpg ... (same layout as a match gallery); N = 0 hides it.
  var HISTORIA_MEDIA_BASE_ = 'https://media.estuardosfc.com';
  function renderHistoriaMedia_() {
    fetchMedia_().then(function (media) {
      var base = String((media && media.base) || HISTORIA_MEDIA_BASE_).replace(/\/$/, '');
      document.querySelectorAll('.timeline li').forEach(function (li) {
        if (li.querySelector('.timeline-foto')) return;
        var texto = document.createElement('div');
        texto.className = 'timeline-texto';
        while (li.firstChild) texto.appendChild(li.firstChild);
        var iso = fechaTextoAIso_((texto.querySelector('.timeline-date') || {}).textContent);
        if (iso) {
          // The photo block exists only once its image has loaded: an event
          // without a photo is plain text (no placeholder).
          var foto = document.createElement('button');
          foto.type = 'button';
          foto.className = 'timeline-foto';
          foto.setAttribute('aria-label', 'Ampliar foto');
          foto.dataset.full = base + '/historia/evento-' + iso + '-full.jpg';
          var img = document.createElement('img');
          img.alt = '';
          img.addEventListener('load', function () { foto.classList.add('cargada'); });
          img.addEventListener('error', function () { foto.remove(); });
          img.src = base + '/historia/evento-' + iso + '.jpg';
          foto.appendChild(img);
          li.appendChild(foto);
        }
        li.appendChild(texto);
      });
      var timeline = document.querySelector('.timeline');
      if (timeline && !timeline.dataset.fotosListas) {
        timeline.dataset.fotosListas = '1';
        // Click a photo: full-screen viewer over every event photo that exists.
        timeline.addEventListener('click', function (e) {
          var t = e.target.closest && e.target.closest('.timeline-foto.cargada');
          if (!t) return;
          e.preventDefault();
          e.stopPropagation(); // don't also open the event's match sheet
          var fotos = Array.prototype.slice.call(timeline.querySelectorAll('.timeline-foto.cargada'));
          var urls = fotos.map(function (f) { return f.dataset.full; });
          state.partidoMedia = { media: { base: base }, p: { urls: urls, photos: urls.length, videos: [] } };
          abrirVisor_('foto', fotos.indexOf(t));
        }, true);
      }
      fetch('historia.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (cfg) {
        var q = cfg && cfg.quienes;
        var strip = document.getElementById('historia-strip');
        if (!q || !q.photos || !strip) return;
        var p = { folder: q.folder || 'historia-quienes', photos: q.photos, videos: [], version: q.version };
        var tiles = '';
        for (var i = 1; i <= q.photos; i++) {
          tiles += '<button type="button" class="historia-strip-tile" data-historia-foto="' + i + '"><img src="' + esc(mediaFotoUrl_({ base: base }, p, i, true)) + '" alt="Foto histórica ' + i + '" loading="lazy"></button>';
        }
        strip.innerHTML = tiles;
        strip.hidden = false;
        strip.addEventListener('click', function (e) {
          var t = e.target.closest && e.target.closest('[data-historia-foto]');
          if (!t) return;
          state.partidoMedia = { media: { base: base }, p: p };
          abrirVisor_('foto', Number(t.getAttribute('data-historia-foto')) - 1);
        });
      }).catch(function () { /* no strip */ });
    });
  }

  var MESES_NUM_ = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

  /** Converts "18 de julio de 2010" to "2010-07-18" (null if it does not parse). */
  function fechaTextoAIso_(texto) {
    var p = String(texto || '').trim().split(' ');
    if (p.length !== 5) return null;
    var mes = MESES_NUM_[p[2].toLowerCase()];
    var dia = Number(p[0]);
    if (!mes || !dia || !/^[0-9]{4}$/.test(p[4])) return null;
    return p[4] + '-' + (mes < 10 ? '0' : '') + mes + '-' + (dia < 10 ? '0' : '') + dia;
  }

  /** Eventos Importantes: link each entry to its match sheet. Each timeline
   * entry's date is matched against every era's match log (same fecha, ISO);
   * the entry becomes a link via the site-wide data-partido delegation. No
   * match for a date means the entry stays plain text. If two matches ever
   * share a date the first (chronological era order) wins; an entry can
   * override by carrying its own data-partido="era::jornada" in index.html.
   * Uses the same lazily-fetched history file as the Equipo tab, so there is
   * no extra download once it is cached. */
  function linkHistoriaEventos_() {
    var items = document.querySelectorAll('.timeline li');
    if (!items.length) return;
    fetchHistoryDetail().then(function (historyData) {
      var byEra = allEraMatches_(historyData);
      var byFecha = {};
      (state.data.seasons || []).forEach(function (s) {
        (byEra[s.era] || []).forEach(function (m) {
          if (m.fecha && !byFecha[m.fecha]) byFecha[m.fecha] = { era: s.era, jornada: m.jornada };
        });
      });
      items.forEach(function (li) {
        if (!li.dataset.partido) {
          var dateEl = li.querySelector('.timeline-date');
          var hit = byFecha[fechaTextoAIso_(dateEl && dateEl.textContent)];
          if (!hit) return;
          li.dataset.partido = hit.era + '::' + hit.jornada;
        }
        li.classList.add('timeline-link');
        li.setAttribute('role', 'link');
        li.setAttribute('tabindex', '0');
      });
    }).catch(function (err) { console.error(err); });
    // Keyboard: Enter opens the match, same as a click.
    document.querySelector('.timeline').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var li = e.target.closest && e.target.closest('li.timeline-link');
      if (!li) return;
      var parts = li.dataset.partido.split('::');
      if (parts.length === 2) irAPartido_(parts[0], parts[1]);
    });
  }

  // ---------------- Inicio (home page) ----------------
  // Reachable two ways: the home icon in the main nav (a regular
  // .main-tab-btn, wired up by setupSections() like Plantel/Estadísticas/
  // Historia) and the crest in the header. Both just call
  // activateSection_('inicio') — kept as two separate entry points since
  // Daniel wanted the header crest to remain a home shortcut too.
  function setupInicio_() {
    var badge = document.getElementById('site-badge-btn');
    if (badge) {
      badge.addEventListener('click', function () {
        activateSection_('inicio');
        syncHash_();
      });
    }
  }

  /** Finds a per-match detail column's index by its JORNADA CODE (the
   * leading token of the column header — "J20 RFU" -> "J20") within one
   * stat's detail block (data.detail.<STAT>). Used to join
   * currentSeason.matches/proximo (keyed by RES's own jornada value)
   * against data.detail's per-match GOL/AST/PI columns (keyed by
   * header text) — the two are written together by the same "Cargar
   * partido" action, so they always describe the same matches in the
   * same order, but this joins by CONTENT (the jornada code) rather
   * than assuming array position, since that's a weaker, riskier
   * coupling. Returns -1 if the stat has no detail block, or the
   * jornada genuinely isn't in it — callers treat that as "no detail
   * available for this stat/match" rather than an error. */
  function detailColumnIndex_(statBlock, jornada) {
    if (!statBlock || !statBlock.columns || !jornada) return -1;
    for (var i = 0; i < statBlock.columns.length; i++) {
      var partido = String(statBlock.columns[i].partido || '');
      if (partido.split(' ')[0] === jornada) return i;
    }
    return -1;
  }

  /** Every player with a POSITIVE byMatch value at `idx` — GOL/AST
   * scorers/assisters for one match. [Default]/[Autogoles] utility
   * rows ARE included (real goals credited to the team, per the
   * project's own GOL convention) — their bracketed name is shown with
   * the brackets stripped for a cleaner match-summary read, and flagged
   * `esUtilidad: true` (Stage 9 — Goles Adicionales) so callers can
   * route them to the special-case goals summary instead of a player
   * photo card (no Jugadores identity exists for these rows at all).
   * Carries `dorsal` straight off the same detail row (already in the
   * JSON) so callers can sort without a second lookup. */
  function detailScorersAt_(statBlock, idx) {
    if (!statBlock || idx < 0) return [];
    return statBlock.players
      .map(function (p) {
        var nombreCrudo = String(p.nombre || '').trim();
        return {
          nombre: nombreCrudo.replace(/^\[|\]$/g, ''),
          esUtilidad: /^\[.*\]$/.test(nombreCrudo),
          dorsal: p.dorsal, playerId: p.playerId, valor: p.byMatch[idx]
        };
      })
      .filter(function (p) { return Number(p.valor) > 0; });
  }

  /** Every player with ANY non-blank byMatch value at `idx` — used for
   * PI's lineup (position text, not a magnitude, so this checks
   * presence rather than a positive number). Carries `dorsal`/`playerId`
   * for the same reason as detailScorersAt_. */
  function detailPresentAt_(statBlock, idx) {
    if (!statBlock || idx < 0) return [];
    return statBlock.players
      .map(function (p) { return { nombre: p.nombre, dorsal: p.dorsal, playerId: p.playerId, valor: p.byMatch[idx] }; })
      .filter(function (p) { return p.valor !== null && p.valor !== undefined && p.valor !== ''; });
  }

  /** Numeric sort key for a dorsal value — non-numeric/blank dorsals
   * (utility rows like [Default]/[Autogoles], which have none) sort
   * last rather than breaking a numeric comparison. */
  function dorsalSortKey_(dorsal) {
    var n = Number(dorsal);
    return isNaN(n) ? Infinity : n;
  }

  /** Season code ("ATS2", "SOL18", ...) for one era — data.seasons is
   * the same {era, torneo} list the historical doc's row 2 uses (see
   * dashboard_export.gs). Used in the meta row alongside the jornada
   * code, matching Daniel's own social-graphic convention ("ATS2 /
   * J20") — the raw jornada code is kept as-is rather than expanded to
   * "JORNADA 20", since not every code cleanly expands that way (JP,
   * CF, SF, 3R, ...). */
  function torneoForEra_(era) {
    var season = (state.data.seasons || []).filter(function (s) { return s.era === era; })[0];
    return season ? season.torneo : '';
  }

  /** era -> its Temas-tab color palette (Stage 9, era-accurate
   * match-sheet theming) — via Torneos' own Tema column (each
   * data.seasons entry's own `tema` field) joined against the small
   * data.temas map dashboard_export.gs adds alongside it. Returns null
   * uniformly for an era with no Tema code set, a code with no matching
   * Temas row, OR an older cached data.json from before this feature
   * existed (no `temas`/`tema` keys at all) — every caller already
   * treats null as "use the static site palette", so there's no
   * separate case to handle for stale exports. */
  var _temaPorEraCache_ = {};
  function temaForEra_(era) {
    if (_temaPorEraCache_.hasOwnProperty(era)) return _temaPorEraCache_[era];
    var season = (state.data.seasons || []).filter(function (s) { return s.era === era; })[0];
    // Trimmed like jerseyYearPorEra_'s own join (stage4_sync.gs) does on
    // the export side — Torneos' raw Tema cell isn't guaranteed to come
    // back whitespace-free.
    var temaId = season && season.tema ? String(season.tema).trim() : '';
    var tema = (temaId && state.data.temas) ? state.data.temas[temaId] : null;
    _temaPorEraCache_[era] = tema || null;
    return _temaPorEraCache_[era];
  }

  /** era -> its raw Temas theme CODE ("T001", ...), not the color
   * object temaForEra_ returns — used by canchaSvgHtml_ (this pass) to
   * build the per-theme marker background image path
   * (images/partidos/cancha/<code>_j.png / <code>_p.png). Returns ''
   * for an era with no Tema code set, same "no theme" case temaForEra_
   * already handles for colors. */
  function temaCodigoForEra_(era) {
    var season = (state.data.seasons || []).filter(function (s) { return s.era === era; })[0];
    return season && season.tema ? String(season.tema).trim() : '';
  }

  /** Theme-code aliases used ONLY for era-accurate player photo lookup
   * (jugadorFotoHtml_), never for coloring/graphics (temaForEra_,
   * canchaSvgHtml_'s per-theme marker images stay keyed off the real,
   * un-aliased code). Daniel's call: T001/T002 (the team's first two
   * theme eras) have an identical color scheme AND very few surviving
   * photos between them, so rather than asking him to duplicate every
   * photo under two filenames, T002 resolves to T001's photo set for
   * photo purposes only — one PXXX-T001.jpg/default-T001.jpg pair
   * covers both. Add further entries here if Daniel wants to fuse any
   * other adjacent theme eras' photos later; each entry is one-way
   * (alias -> real code to use instead), so T001 itself is unaffected
   * and still needs its own photos uploaded as before. */
  var FOTO_TEMA_ALIAS_ = { T002: 'T001' };

  /** Photo-lookup theme code for `era` — temaCodigoForEra_'s result,
   * passed through FOTO_TEMA_ALIAS_ (see above). Used by
   * jugadorFotoHtml_ only; every other temaCodigoForEra_ call site
   * (coloring, cancha graphics) should keep calling temaCodigoForEra_
   * directly, not this. */
  function fotoTemaCodigo_(era) {
    var codigo = temaCodigoForEra_(era);
    return FOTO_TEMA_ALIAS_[codigo] || codigo;
  }

  // Small outline icons (trophy/calendar/clock/pin) for the meta row —
  // inline SVG rather than image assets, so no new upload is needed and
  // they inherit color via CSS (currentColor) same as any text.
  var ICON_TROFEO_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4Z"/><path d="M7 5H4a3 3 0 0 0 3 5M17 5h3a3 3 0 0 1-3 5"/></svg>';
  var ICON_CALENDARIO_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
  var ICON_RELOJ_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>';
  var ICON_PIN_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-7.5 7-12a7 7 0 1 0-14 0c0 4.5 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></svg>';
  // Stat-range info icon (Stage 9) - same stroke-icon language as the
  // 4 meta-row icons above, just a plain circled "i".
  var ICON_INFO_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 11.5h1v5h1"/></svg>';

  // Goal badge icon for Último Partido's player cards — Daniel's own
  // white soccer-ball asset (images/partidos/balon-icono.png, already
  // white with a transparent background) and a plain bold "A" for
  // assists (no icon asset needed for that one, per Daniel's own call).
  // Stage 9 (color-fix pass): rendered as a CSS mask on a plain <span>
  // rather than a raw <img> — same reasoning as the pitch outline
  // (canchaSvgHtml_/.cancha-lineas-fill): a mask lets the match-sheet
  // page recolor the icon per era (style.css), while an <img>'s own
  // pixels can't be recolored by CSS at all. Unlike the pitch outline
  // (SVG <mask>, needed there for the alignment with player markers in
  // the same viewBox), a plain CSS mask-image is enough for this
  // isolated small icon — browsers mask raster PNGs by alpha already,
  // no mask-type override needed.
  var ICON_BALON_ = '<span class="jugador-card-badge-balon" aria-label="Gol"></span>';

  /** One icon+text item of the match info bar. The icon is one of Daniel's
   * PNGs in images/partidos/ drawn as a CSS mask, so it takes the accent
   * color; the text stays white. */
  function partidoMetaItemHtml_(iconName, label) {
    return '<span class="partido-meta-item"><span class="partido-meta-icono" style="--ico:url(images/partidos/' + iconName + '-icono.png)" aria-hidden="true"></span>' + esc(label) + '</span>';
  }

  /** "5 de julio" (with " de 2026" when conAnio) -- the Resultados list's
   * own date format, shared by every match info bar. */
  /** ISO date of a player's earliest recorded game across every era:
   * attended (PA 'x'), any position (PI), or a goal/assist. Null when
   * nothing is recorded (the profile then keeps the Datos debut year). */
  function firstGameDate_(historyData, playerId) {
    var matchesByEra = allEraMatches_(historyData);
    var best = null;
    STATS_ORDER.forEach(function (stat) {
      var detail = allEraStatDetail_(historyData, stat);
      Object.keys(detail).forEach(function (era) {
        var block = detail[era];
        if (!block || !block.players || !block.columns) return;
        var row = block.players.filter(function (p) { return p.playerId === playerId && !p.isUtility; })[0];
        if (!row) return;
        (row.byMatch || []).forEach(function (v, idx) {
          var ok;
          if (stat === 'PA') ok = String(v == null ? '' : v).toLowerCase() === 'x';
          else if (stat === 'PI') ok = v !== null && v !== undefined && String(v).trim() !== '';
          else ok = Number(v) > 0;
          if (!ok) return;
          var jor = String((block.columns[idx] || {}).partido || '').split(' ')[0];
          var m = (matchesByEra[era] || []).filter(function (x) { return x.jornada === jor; })[0];
          if (m && m.fecha && (!best || m.fecha < best)) best = m.fecha;
        });
      });
    });
    return best;
  }

  /** Seasons (eras) in which a player attended at least one game: PA > 0,
   * or (for eras with no recovered PA) any PI/GOL/AST > 0. Same rule as
   * the Torneos Participados ranking. */
  function torneosParticipadosCount_(playerId) {
    var seen = {};
    STATS_ORDER.forEach(function (stat) {
      var block = state.data.stats && state.data.stats[stat];
      var p = block && block.players.filter(function (x) { return x.playerId === playerId; })[0];
      if (!p) return;
      Object.keys(p.byEra || {}).forEach(function (era) { if (Number(p.byEra[era]) > 0) seen[era] = true; });
    });
    return Object.keys(seen).length;
  }

  function formatFechaMeta_(iso, conAnio) {
    var f = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!f) return iso ? String(iso) : '\u2014';
    return Number(f[3]) + ' de ' + MESES_LARGOS_ES_[Number(f[2]) - 1].toLowerCase() + (conAnio ? ', ' + f[1] : '');
  }

  /** The icon+text info bar for a match: torneo/jornada (omitted with
   * opts.sinJornada), fecha, hora, cancha number (a dash when unknown).
   * Used by Inicio's cards, the Resultados list and the match sheet. */
  function partidoMetaHtml_(era, jornada, fecha, hora, cancha, opts) {
    opts = opts || {};
    var torneo = torneoForEra_(era);
    var items = [];
    if (!opts.sinJornada && jornada) items.push(partidoMetaItemHtml_('jornada', jornada));
    items.push(partidoMetaItemHtml_('fecha', formatFechaMeta_(fecha, !!opts.conAnio)));
    items.push(partidoMetaItemHtml_('hora', hora || '\u2014'));
    items.push(partidoMetaItemHtml_('cancha', (cancha !== null && cancha !== undefined && cancha !== '') ? String(cancha) : '\u2014'));
    return '<div class="partido-meta-row' + (opts.clase ? ' ' + opts.clase : '') + '">' + items.join('') + '</div>';
  }

  /** Small "(P 2-3)" annotation for a match decided by penales — same
   * wording wherever a marcador is shown (Resultados table, Alineaciones
   * header, Ultimo Partido). Returns '' when the match wasn't decided
   * by penales at all (m.penales is null for every match before this
   * league started using shootouts, and for a tie where none were
   * taken, e.g. a friendly). */
  function penalesAnotacionHtml_(m) {
    if (!m || !m.penales) return '';
    return ' <span class="marcador-penales" title="Definido por penales">(P ' + esc(m.penales.pf) + '-' + esc(m.penales.pc) + ')</span>';
  }

  /** Score display helper — a real number renders as usual, but an
   * unknown-score match (readMatchLog_'s "x" R-override rows,
   * dashboard_export.gs) has gf/gc as null: renders as an empty string
   * (Daniel's call — leave the score blank, not a "?" placeholder)
   * everywhere a score number is shown. */
  function marcadorNum_(v) {
    return (v === null || v === undefined) ? '' : esc(v);
  }

  /** Result-chip/bar/marcador CSS class for a match's own resultado
   * (g/p/e, ex for a shootout-won tie, unknown for a real match with no
   * surviving score record) — the same four-way mapping is repeated at
   * every place a match's outcome gets colored (Resultados table,
   * Alineaciones marcador pill), so it lives here once. */
  function resultChipClass_(m) {
    if (m.resultado === 'unknown') return 'result-chip-unknown';
    if (m.resultado === 'g') return 'result-chip-g';
    if (m.resultado === 'p') return 'result-chip-p';
    if (m.resultado === 'e') return (m.penales && m.penales.ganoEstuardos) ? 'result-chip-ex' : 'result-chip-e';
    return '';
  }

  /** Color-coded position pill (POR/DEF/MED/DEL/SUP) — reuses the exact
   * same POSITION_COLORS_ map the PI detailed leaderboard view already
   * uses, instead of introducing a second color scheme for the same
   * five position codes. */
  function posicionPillHtml_(pos) {
    var c = POSITION_COLORS_[pos];
    var style = c ? ' style="background:' + c.bg + ';color:' + c.text + '"' : '';
    return '<span class="jugador-card-pos"' + style + '>' + esc(pos) + '</span>';
  }

  /** Photo for one player card — shared by jugadorCardHtml_ (Titulares/
   * Suplentes/Asistentes) and lineupCardHtml_ (Alineaciones), the two
   * card grids on the site tied to a SPECIFIC match/era, as opposed to
   * Perfil's single dedicated <img> (always that player's one curated
   * PXXX-perfil.jpg, era-independent — see renderPerfil).
   *
   * Era-accurate photos (the feature this became): `era` picks the
   * Temas-tab theme code for that match (fotoTemaCodigo_ — built on the
   * same temaCodigoForEra_ canchaSvgHtml_'s own per-theme images key
   * off of, but passed through FOTO_TEMA_ALIAS_ first, since T002
   * resolves to T001 for photo purposes only — see FOTO_TEMA_ALIAS_'s
   * own comment; every real era has a code, per Daniel) and the photo
   * tried is images/fotos-perfiles/<playerId>-<temaCodigo>.jpg — a specific photo
   * of THIS player from THAT era, so a 2012 match sheet shows a 2012
   * photo rather than whatever their current one happens to be. Only
   * SOME players have a photo for a given era (most won't, for most of
   * the team's 17-era history) — that's expected, not an error, so a
   * missing one falls back via onerror to
   * images/fotos-perfiles/default-<temaCodigo>.jpg, an era-appropriate
   * generic placeholder Daniel supplies one of per era (distinct from
   * Perfil's per-PLAYER default behavior, which instead falls through to
   * a text placeholder tile — a grid of several cards reads better as
   * photos of one consistent size than a mix of photos and text tiles,
   * which is also why a bracketed utility name below gets this same
   * generic era photo rather than the text tile).
   *
   * A player with no Jugadores entry at all (info is null — no identity
   * to look up a photo for; covers TxJ's guest/reinforcement names like
   * "[Refuerzo]") gets the era's generic default photo if the name is a
   * real bracketed stand-in, or the plain text placeholder tile for a
   * genuinely unresolved name (a typo or data gap), where showing the
   * raw text is more useful for spotting the problem than a photo would
   * be. */
  function jugadorFotoHtml_(info, nombre, era) {
    var temaCodigo = fotoTemaCodigo_(era);
    if (!temaCodigo) {
      // Defensive only — every real era has a Temas-tab theme (Daniel
      // confirmed), so this isn't expected to run in practice. Falls
      // through to the plain text placeholder rather than constructing
      // a photo filename with no era suffix to key off of.
      return '<div class="jugador-card-placeholder">' + esc(nombre) + '</div>';
    }
    var defaultSrc = 'images/fotos-perfiles/default-' + temaCodigo + '.jpg';
    if (!info || !info.playerId) {
      if (/^\[.*\]$/.test(String(nombre).trim())) {
        return '<img src="' + esc(defaultSrc) + '" alt="' + esc(nombre) + '" loading="lazy">';
      }
      return '<div class="jugador-card-placeholder">' + esc(nombre) + '</div>';
    }
    var src = 'images/fotos-perfiles/' + info.playerId + '-' + temaCodigo + '.jpg';
    var onerrorAttr = ' onerror="this.onerror=null;this.src=\'' + defaultSrc + '\';"';
    return '<img src="' + esc(src) + '" alt="' + esc(nombre) + '" loading="lazy"' + onerrorAttr + '>';
  }

  /** One player card inside a Titulares/Suplentes/Asistentes grid —
   * photo (jugadorFotoHtml_, looked up by playerId via the shared
   * jugadorInfo_ helper, same identity lookup every other player table
   * on the site uses) + dorsal-prefixed name ("7 Daniel", lineup cards
   * only — the Goles/Asistencias text lists never get a dorsal prefix)
   * + an optional color-coded position pill (omitted entirely — no
   * empty pill — for Asistentes, the default-win case where there are
   * no starting positions to show at all). */
  /** One goal/assist badge — the ball icon (goals) or a bold "A"
   * (assists), with a count only shown once it's worth calling out
   * (>1) — same "bare name vs. name (3)" convention Último Partido's
   * old Goles/Asistencias text lists used to use, before this replaced
   * them with per-card badges. */
  function jugadorCardBadgeHtml_(tipo, count) {
    if (!count) return '';
    var contenido = tipo === 'gol' ? ICON_BALON_ : 'A';
    return '<span class="jugador-card-badge jugador-card-badge-' + tipo + '">' + contenido +
      '<span class="jugador-card-badge-count">' + count + '</span></span>';
  }

  /** One player card inside a Titulares/Suplentes/Asistentes grid —
   * photo (jugadorFotoHtml_, looked up by playerId via the shared
   * jugadorInfo_ helper, same identity lookup every other player table
   * on the site uses) + dorsal-prefixed name ("7 Daniel", lineup cards
   * only — the old Goles/Asistencias text lists never got a dorsal
   * prefix) + an optional color-coded position pill (omitted entirely —
   * no empty pill — for Asistentes, the default-win case where there
   * are no starting positions to show at all) + an optional captain
   * badge (top-right of the photo, same treatment as Alineaciones'
   * lineupCardHtml_) + optional goal/assist badges for this specific
   * match. `item` is {nombre, dorsal, posicion, playerId, capitan,
   * goles, asistencias} — capitan/goles/asistencias all optional. `era`
   * is this match's own era, passed straight through to jugadorFotoHtml_
   * for its era-accurate photo lookup. */
  function jugadorCardHtml_(item, era) {
    var info = jugadorInfo_(item.nombre, item.playerId);
    var etiqueta = (item.dorsal !== undefined && item.dorsal !== null && item.dorsal !== '') ? item.dorsal + ' ' + item.nombre : item.nombre;
    var capitanBadge = item.capitan
      ? '<span class="jugador-card-capitan" style="background:' + CAPTAIN_COLOR_.bg + ';color:' + CAPTAIN_COLOR_.text + '">C</span>'
      : '';
    var badgesHtml = jugadorCardBadgeHtml_('gol', item.goles) + jugadorCardBadgeHtml_('ast', item.asistencias);
    var linkAttrs = item.playerId ? ' href="' + esc(hrefPerfil_(item.playerId)) + '" data-jugador-id="' + esc(item.playerId) + '"' : '';
    var linkClass = item.playerId ? ' jugador-link' : '';
    var cardTag = item.playerId ? 'a' : 'div';
    return '<' + cardTag + ' class="jugador-card' + linkClass + '"' + linkAttrs + '>' +
      '<div class="jugador-card-photo-wrap">' + jugadorFotoHtml_(info, item.nombre, era) + capitanBadge +
      (item.posicion ? posicionPillHtml_(item.posicion) : '') +
      (badgesHtml ? '<div class="jugador-card-badges">' + badgesHtml + '</div>' : '') +
      '</div>' +
      '<div class="jugador-card-nombre">' + esc(etiqueta) + '</div>' +
      '</' + cardTag + '>';
  }

  /** One Titulares/Suplentes/Asistentes card grid (with its own "h4"
   * heading) — omitted entirely (returns '') if there's nothing to
   * show, rather than a heading over an empty grid (same convention as
   * plantelSectionHtml_/renderPerfil's badge section). `items` is
   * [{nombre, dorsal, posicion, playerId, capitan, goles, asistencias},
   * ...] — posicion/capitan/goles/asistencias may all be null/omitted
   * (Asistentes has none of them); playerId comes straight off the
   * match detail row (see detailScorersAt_/detailPresentAt_) so two
   * same-named players in the same lineup resolve to the right
   * photo/identity. */
  function partidoJugadoresGridHtml_(titulo, items, era) {
    if (!items.length) return '';
    return '<h4>' + esc(titulo) + '</h4><div class="partido-jugadores-grid">' +
      items.map(function (item) { return jugadorCardHtml_(item, era); }).join('') +
      '</div>';
  }

  /** Same grid as partidoJugadoresGridHtml_, minus the h4 title - used
   * for Titulares/Suplentes, which no longer get their own headings
   * (Daniel's call): the two grids sit back to back with a thin
   * divider between them instead (see the caller below). Asistentes
   * (the default-win case) keeps its heading via the original
   * function, since there's no second grid to divide it from. */
  function partidoJugadoresGridSinTituloHtml_(items, era) {
    if (!items.length) return '';
    return '<div class="partido-jugadores-grid">' +
      items.map(function (item) { return jugadorCardHtml_(item, era); }).join('') +
      '</div>';
  }

  /** The two full-width team "bands" (score + name) that make up
   * Último Partido's scoreboard — same visual idea as the Estuardos
   * social graphics' alternating color blocks. Estuardos' own band
   * always uses the team's own brand color (var(--main)) — NOT a
   * win/draw/loss result color; the score number itself already makes
   * the outcome obvious, per Daniel's own call. The rival's band uses
   * their real kit colors (rivalBg/rivalText, read straight off RES's
   * Rival cell — same convention as the Results table), falling back
   * to the plain grey card background if that rival hasn't been
   * colored yet. Score sits to the LEFT of the name in both bands
   * (grouped close together, not spread to opposite edges), per
   * Daniel's own layout call. */
  function partidoMarcadorHtml_(m) {
    var rivalStyle = rivalPillStyle_(m);
    // Penales line — only for a match this league's shootout rule
    // actually decided (m.penales). Estuardos' own PF/PC side is
    // always shown first, matching the score bands above it (Estuardos
    // band on top, rival band below).
    var penalesHtml = m.penales
      ? '<div class="partido-marcador-penales">Penales: ' + esc(m.penales.pf) + ' - ' + esc(m.penales.pc) + '</div>'
      : '';
    // "Triunfo/Derrota por default" — the same TPD/DPD lineup-formación
    // codes alineacionesHtml_ already reads, surfaced here as its own
    // label under the score (Stage 9 revision) rather than replacing
    // the field diagram, which now always shows the empty pitch for a
    // default result.
    var formacion = m.lineup && m.lineup.formacion;
    var defaultHtml = formacion === 'TPD' ? '<div class="partido-marcador-default">Triunfo por default.</div>'
      : formacion === 'DPD' ? '<div class="partido-marcador-default">Derrota por default.</div>'
      : '';
    return '<div class="partido-marcador">' +
      '<div class="partido-banda partido-banda-local">' +
        '<span class="partido-banda-score">' + marcadorNum_(m.gf) + '</span><span class="partido-banda-nombre">Estuardos FC</span>' +
      '</div>' +
      '<div class="partido-banda"' + rivalStyle + '>' +
        '<span class="partido-banda-score">' + marcadorNum_(m.gc) + '</span><span class="partido-banda-nombre">' + esc(rivalLabel_(m.rival)) + '</span>' +
      '</div>' +
    '</div>' + penalesHtml + defaultHtml;
  }

  /** Vertical starting-formation pitch (Stage 7 extension) — Último
   * Partido's right column, built straight from the match's own TxJ
   * lineup (m.lineup.jugadores, already resolved by dashboard_export.gs
   * to {slot, posicion, nombre, playerId, capitan}). Rows are ordered
   * goalkeeper at the bottom, forwards at the top (Daniel's own call —
   * the social-graphic version runs horizontal, this is that same idea
   * turned 90°). Column position within a row is derived generically
   * from the slot's own suffix (DEF I / DEF C / DEF D, MED I / MED C /
   * MED C2 / MED D) rather than hardcoding per-formación layouts, so
   * this keeps working unchanged if FORMACIONES (PartidoDialog.html)
   * ever grows a third formation using the same naming convention.
   * Dot color is a uniform team color per Daniel's own call (not
   * position-colored, unlike the pills elsewhere) — just the dorsal
   * number identifies who's who. Returns '' if there's no lineup at all
   * (a walkover, or — defensively — any match missing TxJ data), so
   * the caller can skip the whole column rather than show an empty
   * pitch. */
  // Field art is Daniel's own social-media pitch line drawing
  // (images/partidos/cancha-lineas2.png, 512x744 — a full two-goal
  // pitch, transparent background) reused here instead of a
  // hand-drawn SVG outline, so the site matches the same line style
  // as the graphics he already posts. Only the bottom (own) goal is
  // "used" visually — the row Y stops below place the goalkeeper right
  // in front of it and forwards up near the far goal, same read as
  // the horizontal graphic turned 90°.
  var CANCHA_IMG_W_ = 512;
  var CANCHA_IMG_H_ = 744;
  // Baseline row Y per role, as a fraction of the pitch height — evenly
  // spaced bands (attacking upward: DEL closest to the far goal, POR
  // closest to the near one), tuned against Daniel's own 2-3-1/3-2-1
  // reference graphics.
  var CANCHA_ROLE_Y_FRAC_ = { DEL: 0.12, MED: 0.37, DEF: 0.63, POR: 0.88 };
  // A row with all three of I/C/D (2-3-1's MED, 3-2-1's DEF) is drawn
  // staggered, not level — the C slot sits this much deeper (toward
  // POR) than its I/D row-mates, per Daniel's own reference images. A
  // 2-player row (I+D only, or the MED-only C/C2 pair in 3-2-1) always
  // stays level — this offset never applies there. Kept modest (well
  // under the gap to the next role's own band) so the staggered player
  // reads as part of its own row, not halfway into the next one.
  var CANCHA_OFFSET_C_FRAC_ = 0.05;
  var CANCHA_SLOT_SUFFIX_ORDER_ = ['I', 'C', 'C2', 'D'];
  // Half-width (in viewBox px, from the pitch's horizontal center) each
  // row's outermost player sits at, keyed by how many players are in
  // the row — NOT a fixed edge inset shared by every row size. A wider
  // row (3 players: 2-3-1's MED, 3-2-1's DEF) spans more of the pitch
  // than a narrower one (2 players: 2-3-1's DEF, 3-2-1's MED), same as
  // Daniel's own reference graphics — defenders sit closer together
  // than the wide midfielders, not lined up directly under them. A
  // single player (POR/DEL) is simply centered (spread 0).
  var CANCHA_ROW_SPREAD_ = { 1: 0, 2: 100, 3: 161 };
  var CANCHA_MARKER_SIZE_ = 68;
  // Explicit per-formation layouts: slot -> { dx: px offset from the
  // pitch's horizontal center, y: fraction of the pitch height }. Used
  // when the generic role-row logic below can't express a formation —
  // 2-2-1-1 has a lone attacking midfielder (MED C) on its own row
  // between the midfield pair and the forward, which the generic logic
  // would draw as a 3-man midfield line. Formations without an entry
  // (2-3-1, 3-2-1, anything unknown) keep using the generic logic, so
  // existing matches render exactly as before. A new formation = one
  // entry here (+ FORMACIONES in PartidoDialog/AsistentesDialog.html).
  var FORMACION_LAYOUTS_ = {
    '2-2-1-1': {
      'POR':   { dx: 0,    y: 0.88 },
      'DEF I': { dx: -100, y: 0.68 },
      'DEF D': { dx: 100,  y: 0.68 },
      'MED I': { dx: -120, y: 0.47 },
      'MED D': { dx: 120,  y: 0.47 },
      'MED C': { dx: 0,    y: 0.29 },
      'DEL':   { dx: 0,    y: 0.11 }
    }
  };
  var CANCHA_MARKER_RX_ = 18;
  // Stage 9 (color-fix pass): each call needs its own <mask> id — Último
  // Partido and Próximo Partido can both have a cancha-svg in the DOM
  // at once (Inicio), and a direct match-sheet page can be paged through
  // without a full re-render of everything else, so ids must never
  // collide or a later mask redefinition could silently blank an
  // earlier field's outline.
  var _canchaMaskSeq_ = 0;
  // Marker background IMAGES (this pass) — Daniel uploads one pair per
  // theme to images/partidos/cancha/<código>_j.png (outfield) / _p.png
  // (goalkeeper), pre-sized to whatever looks right; the SVG scales
  // each down to exactly the marker's own box via an objectBoundingBox
  // pattern (below), so no client-side resizing math is needed here.
  // Every marker of a given type shares ONE pattern per render (all
  // markers are the same CANCHA_MARKER_SIZE_ square), referenced by
  // `style="fill:url(#id)"` — inline style, not the bare `fill`
  // attribute, specifically so it outranks the themed `.cancha-jugador
  // rect { fill: ... }` CSS rule in style.css (a plain presentation
  // attribute would lose to that rule; inline style wins the cascade).
  //
  // A missing image is NOT left to fail silently inside the SVG — an
  // <image> whose href 404s inside a <pattern> paints a visible broken-
  // image glyph in every affected marker (confirmed live, not the
  // transparent no-op an <img onerror> would give), so the pattern/
  // overlay rect must only be emitted at all once the image is already
  // KNOWN to exist. precargarImagenesCancha_ (called once from init(),
  // below) probes every theme's two image paths up front via a plain
  // Image() load/error test and caches the boolean result in
  // _canchaImgExists_; canchaSvgHtml_ only includes a pattern/overlay
  // for a src whose cache entry is exactly `true`. An unresolved (still
  // loading) or missing image is therefore always treated as "no
  // image" for that render — the solid-color base rect underneath
  // (unchanged, still painted first) is what shows, exactly like
  // before this feature existed — rather than risk the broken-glyph
  // failure mode above.
  var _canchaImgExists_ = {};
  function canchaImgSrc_(codigo, tipo) {
    return 'images/partidos/cancha/' + codigo + '_' + tipo + '.png';
  }
  // A probe that resolves AFTER the view it belongs to has already
  // rendered (the likely case for Inicio's Último Partido, rendered
  // synchronously right after the probe is kicked off — see init())
  // would otherwise leave that first paint stuck on the solid-color
  // fallback until the next unrelated re-render. Debounced so up to ~16
  // near-simultaneous onloads only trigger one re-render, not 16.
  var _canchaImgRefreshTimer_ = null;
  function programarRefrescoCancha_() {
    if (_canchaImgRefreshTimer_) return;
    _canchaImgRefreshTimer_ = setTimeout(function () {
      _canchaImgRefreshTimer_ = null;
      // Inicio's cards are rendered ONCE at init() and never again on
      // tab switches (activateSection_ only toggles visibility), so they
      // must be repainted whenever a probe resolves, EVEN IF Inicio isn't
      // the visible section right now (a deep link landing elsewhere, or
      // the user clicking away before the probes finished) — otherwise
      // returning to Inicio later shows the stale pre-image render until
      // a full reload. Safe while hidden: init() renders them regardless
      // of visibility too.
      renderUltimoPartido_();
      renderProximoPartido_();
      renderVideosInicio_();
      // The match sheet, by contrast, is re-rendered from scratch on every
      // entry (see the renderPartido_ call sites), so it can't go stale
      // while hidden — and renderPartido_ has visible side effects
      // (document.title, body theme variables) that shouldn't fire for a
      // section the user isn't looking at. Only repaint it if active.
      if (document.body.dataset.section === 'partido' && state.partidoActualEra && state.partidoActualJornada) {
        renderPartido_(state.partidoActualEra, state.partidoActualJornada);
      }
    }, 150);
  }
  function precargarImagenesCancha_(data) {
    var codigos = Object.keys((data && data.temas) || {});
    codigos.forEach(function (codigo) {
      ['j', 'p'].forEach(function (tipo) {
        var src = canchaImgSrc_(codigo, tipo);
        if (_canchaImgExists_.hasOwnProperty(src)) return;
        _canchaImgExists_[src] = false;
        var img = new Image();
        img.onload = function () { _canchaImgExists_[src] = true; programarRefrescoCancha_(); };
        img.onerror = function () { _canchaImgExists_[src] = false; };
        img.src = src;
      });
    });
  }
  var _canchaPatternSeq_ = 0;
  function canchaSvgHtml_(lineup, era, dorsalPorJugador) {
    // Stage 9: always renders the bare pitch image, even with no real
    // lineup (a match-sheet tier B/C match) — only the player markers
    // are conditional on a real lineup. Callers that used to rely on
    // this returning '' entirely for "no lineup" (skipping the whole
    // column) now get an empty-but-visible pitch instead, which is the
    // desired look for those tiers (see partidoColumnasHtml_).
    var markers = '';
    var patternDefs = '';
    if (lineup && lineup.jugadores && lineup.jugadores.length) {
      var temaCodigo = temaCodigoForEra_(era);
      var patternSeq = ++_canchaPatternSeq_;
      var patternIdJ = 'cancha-marker-img-j-' + patternSeq;
      var patternIdP = 'cancha-marker-img-p-' + patternSeq;
      var srcJ = temaCodigo ? canchaImgSrc_(temaCodigo, 'j') : '';
      var srcP = temaCodigo ? canchaImgSrc_(temaCodigo, 'p') : '';
      var hasImgJ = !!srcJ && _canchaImgExists_[srcJ] === true;
      var hasImgP = !!srcP && _canchaImgExists_[srcP] === true;
      if (hasImgJ) {
        patternDefs +=
          '<pattern id="' + patternIdJ + '" patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1">' +
            '<image href="' + esc(srcJ) + '" x="0" y="0" width="1" height="1" preserveAspectRatio="xMidYMid slice"/>' +
          '</pattern>';
      }
      if (hasImgP) {
        patternDefs +=
          '<pattern id="' + patternIdP + '" patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1">' +
            '<image href="' + esc(srcP) + '" x="0" y="0" width="1" height="1" preserveAspectRatio="xMidYMid slice"/>' +
          '</pattern>';
      }
      var groups = {};
      lineup.jugadores.forEach(function (j) {
        if (!groups[j.posicion]) groups[j.posicion] = [];
        groups[j.posicion].push(j);
      });
      Object.keys(groups).forEach(function (role) {
        groups[role].sort(function (a, b) {
          var sa = String(a.slot).replace(role, '').trim();
          var sb = String(b.slot).replace(role, '').trim();
          var ia = CANCHA_SLOT_SUFFIX_ORDER_.indexOf(sa); if (ia < 0) ia = 1;
          var ib = CANCHA_SLOT_SUFFIX_ORDER_.indexOf(sb); if (ib < 0) ib = 1;
          return ia - ib;
        });
      });
      var half = CANCHA_MARKER_SIZE_ / 2;
      markers = Object.keys(groups).map(function (role) {
        var yFrac = CANCHA_ROLE_Y_FRAC_[role];
        if (yFrac === undefined) return '';
        var baseY = yFrac * CANCHA_IMG_H_;
        var row = groups[role];
        var n = row.length;
        var suffixOf = function (j) { return String(j.slot).replace(role, '').trim(); };
        var suffixes = row.map(suffixOf);
        var staggered = suffixes.indexOf('I') !== -1 && suffixes.indexOf('C') !== -1 && suffixes.indexOf('D') !== -1;
        return row.map(function (j, i) {
          var spread = CANCHA_ROW_SPREAD_[n] !== undefined ? CANCHA_ROW_SPREAD_[n] : CANCHA_ROW_SPREAD_[3];
          var x = CANCHA_IMG_W_ / 2 + (n > 1 ? (i - (n - 1) / 2) * (2 * spread / (n - 1)) : 0);
          var y = (staggered && suffixOf(j) === 'C') ? baseY + CANCHA_OFFSET_C_FRAC_ * CANCHA_IMG_H_ : baseY;
          var layoutForm = FORMACION_LAYOUTS_[lineup.formacion];
          if (layoutForm && layoutForm[j.slot]) {
            x = CANCHA_IMG_W_ / 2 + layoutForm[j.slot].dx;
            y = layoutForm[j.slot].y * CANCHA_IMG_H_;
          }
          // Prefer the real per-match dorsal from PI's own detail row
          // (dorsalPorJugador, built by partidoColumnasHtml_ from
          // presentesPI — the same reliable source the photo cards use).
          // Tried in order: playerId, then raw nombre, then an
          // accent/case-normalized nombre — TxJ's own playerId (resolved
          // server-side in dashboard_export.gs by exact name match) can
          // come back null when the cell's typed text doesn't byte-match
          // the canonical roster name (e.g. "Héctor" in TxJ vs "Hector"
          // in every dorsal-keyed stat tab) even though the player is
          // the same, real, rostered person — confirmed real case, not
          // hypothetical. Falls back to the Jugadores-tab-based
          // dorsalByEra lookup only when no PI data exists for this
          // player/match at all (e.g. a lineup drawn from TxJ alone with
          // no PI block for this era).
          var dorsal;
          if (dorsalPorJugador) {
            if (j.playerId && dorsalPorJugador[j.playerId] !== undefined && dorsalPorJugador[j.playerId] !== null && dorsalPorJugador[j.playerId] !== '') {
              dorsal = dorsalPorJugador[j.playerId];
            } else if (j.nombre && dorsalPorJugador['n:' + j.nombre] !== undefined && dorsalPorJugador['n:' + j.nombre] !== null && dorsalPorJugador['n:' + j.nombre] !== '') {
              dorsal = dorsalPorJugador['n:' + j.nombre];
            } else if (j.nombre && dorsalPorJugador['nn:' + normalizeNombre_(j.nombre)] !== undefined && dorsalPorJugador['nn:' + normalizeNombre_(j.nombre)] !== null && dorsalPorJugador['nn:' + normalizeNombre_(j.nombre)] !== '') {
              dorsal = dorsalPorJugador['nn:' + normalizeNombre_(j.nombre)];
            }
          }
          if (dorsal === undefined || dorsal === null || dorsal === '') {
            dorsal = dorsalForEra_({ nombre: j.nombre, playerId: j.playerId, dorsal: undefined }, era);
          }
          var etiqueta = (dorsal !== undefined && dorsal !== null && dorsal !== '') ? dorsal : '';
          var esPor = role === 'POR';
          var claseExtra = esPor ? ' cancha-jugador-por' : '';
          var rectAttrs = 'x="' + (x - half) + '" y="' + (y - half) + '" width="' + CANCHA_MARKER_SIZE_ + '" height="' + CANCHA_MARKER_SIZE_ + '" rx="' + CANCHA_MARKER_RX_ + '"';
          var tieneImagen = esPor ? hasImgP : hasImgJ;
          var imgRect = tieneImagen
            ? '<rect ' + rectAttrs + ' style="fill:url(#' + (esPor ? patternIdP : patternIdJ) + ')"/>'
            : '';
          return '<g class="cancha-jugador' + claseExtra + '"><rect ' + rectAttrs + '/>' + imgRect +
            '<text x="' + x + '" y="' + y + '" dy="0.36em">' + esc(etiqueta) + '</text></g>';
        }).join('');
      }).join('');
    }
    // The line art is drawn via an alpha mask of the PNG, filled with a
    // plain <rect class="cancha-lineas-fill">, rather than the PNG's own
    // (fixed, teal) pixels directly — that's what lets CSS repaint the
    // outline to each era's Acento color (style.css) without needing a
    // separate pre-colored PNG per theme. mask-type:alpha (not the SVG
    // default, luminance) keeps the recolor a clean solid fill matching
    // the PNG's original anti-aliased line shape, regardless of what
    // color the source PNG's lines happen to be drawn in.
    var maskId = 'cancha-mask-' + (++_canchaMaskSeq_);
    return '<svg class="cancha-svg" viewBox="0 0 ' + CANCHA_IMG_W_ + ' ' + CANCHA_IMG_H_ + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Formación inicial">' +
      '<defs><mask id="' + maskId + '" maskUnits="userSpaceOnUse" x="0" y="0" width="' + CANCHA_IMG_W_ + '" height="' + CANCHA_IMG_H_ + '" style="mask-type:alpha">' +
      '<image href="images/partidos/cancha-lineas2.png" x="0" y="0" width="' + CANCHA_IMG_W_ + '" height="' + CANCHA_IMG_H_ + '"/></mask>' + patternDefs + '</defs>' +
      '<rect class="cancha-lineas-fill" x="0" y="0" width="' + CANCHA_IMG_W_ + '" height="' + CANCHA_IMG_H_ + '" mask="url(#' + maskId + ')"/>' +
      markers +
      '</svg>';
  }

  /** Builds the two match-card columns (lineup/photos + field diagram)
   * shared by Último Partido and the standalone match-sheet page (Stage
   * 9) — a per-match data-availability tiering, since a match sheet can
   * reach any era, several of which never tracked PI or even PA at all:
   *   - PI present (real titulares/suplentes for this match) -> the
   *     normal Titulares/Suplentes grids, position pills, full lineup
   *     drawn on the field.
   *   - No PI but PA present -> every asistente shown as one ungrouped
   *     grid (no starters/subs split, no position pills); field shown
   *     empty (canchaSvgHtml_ degrades to a bare pitch with no
   *     markers). Covers both a real per-match "triunfo/derrota por
   *     default" (m.lineup.formacion TPD/DPD, own message like
   *     alineacionesHtml_'s) and, generically, any other PI-less match.
   *   - Neither PA nor PI present -> only the scorers (GOL) shown as
   *     photos, no position pills, field empty. Covers the 3 legacy-
   *     only eras (2017/18–2019), which never tracked PA/PI at all.
   *   - Not even GOL -> no players at all, a "(Sin datos)" placeholder
   *     (should be rare to never in practice — GOL is the one stat
   *     every tracked era has — kept as a defensive fallback).
   * `detail` is {GOL, AST, PA, PI}, whichever blocks this era actually
   * has (see buildPartidoDetalle_/allEraStatDetail_). Returns
   * {colIzquierda, colDerecha}. */
  /** "GOLES ADICIONALES" summary line (Stage 9) — the [Default]/
   * [Autogoles]-style utility rows detailScorersAt_ flags esUtilidad,
   * grouped by name and summed (a name can score more than once across
   * a match, e.g. two separate default-win goals), rendered as one
   * .partido-dato block styled exactly like the Fecha/Hora/Cancha card
   * (same title/value classes, so it also inherits that card's era-
   * theming rule for free) — "Default (3), Autogoles (1)". Returns ''
   * when there are no special-case goals this match, so callers can
   * append it unconditionally with no extra branching. */
  function golesAdicionalesHtml_(items) {
    if (!items.length) return '';
    var counts = {}, orden = [];
    items.forEach(function (p) {
      if (!counts.hasOwnProperty(p.nombre)) { counts[p.nombre] = 0; orden.push(p.nombre); }
      counts[p.nombre] += Number(p.valor) || 0;
    });
    var resumen = orden.map(function (nombre) { return nombre + ' (' + counts[nombre] + ')'; }).join(', ');
    return '<div class="partido-dato partido-goles-adicionales">' +
      '<span class="partido-dato-titulo">Goles Adicionales</span>' +
      '<span class="partido-dato-valor">' + esc(resumen) + '</span></div>';
  }

  /** Small section title above a group of player photos (VII Inicial /
   * Suplentes / Asistentes) — same classes as the Goles Adicionales
   * title, so it gets the same look and era theming. */
  function partidoSubtituloHtml_(texto) {
    return '<span class="partido-dato-titulo partido-subtitulo">' + esc(texto) + '</span>';
  }

  function partidoColumnasHtml_(m, era, detail) {
    var goleadoresTotales = detailScorersAt_(detail.GOL, detailColumnIndex_(detail.GOL, m.jornada));
    // Real players only get a photo card; utility rows ([Default]/
    // [Autogoles]) are pulled out here and summarized separately below
    // (see golesAdicionalesHtml_) instead of rendering as a placeholder
    // photo tile or being silently dropped from Tier A/B, where nothing
    // used to surface them at all.
    var goleadores = goleadoresTotales.filter(function (p) { return !p.esUtilidad; });
    var golesAdicionales = goleadoresTotales.filter(function (p) { return p.esUtilidad; });
    var asistencias = detailScorersAt_(detail.AST, detailColumnIndex_(detail.AST, m.jornada));
    var presentesPI = detailPresentAt_(detail.PI, detailColumnIndex_(detail.PI, m.jornada));
    var presentesPA = detailPresentAt_(detail.PA, detailColumnIndex_(detail.PA, m.jornada));

    // Goal/assist counts and captaincy, keyed by playerId (falling back
    // to nombre for a row with no Jugadores match — [Default]/
    // [Autogoles] utility rows, or a bracketed guest name). Captaincy
    // comes from this match's own TxJ lineup (m.lineup) since PI's
    // detail rows have no concept of it.
    function statKey_(p) { return p.playerId || p.nombre; }
    var golesPorJugador = {};
    goleadores.forEach(function (p) { golesPorJugador[statKey_(p)] = Number(p.valor) || 0; });
    var asistPorJugador = {};
    asistencias.forEach(function (p) { asistPorJugador[statKey_(p)] = Number(p.valor) || 0; });
    var capitanesPorJugador = {};
    (m.lineup && m.lineup.jugadores || []).forEach(function (j) {
      if (j.capitan) capitanesPorJugador[j.playerId || j.nombre] = true;
    });
    // Real per-match dorsal, keyed the same way as golesPorJugador/
    // capitanesPorJugador — from PI's own detail row (presentesPI),
    // which is the same source the photo cards' own dorsal already
    // comes from (conStats_ below). Passed into canchaSvgHtml_ so the
    // field markers use this directly instead of re-deriving a dorsal
    // via Jugadores' dorsalByEra (see canchaSvgHtml_'s own comment for
    // why that path can silently come back blank). Keyed three ways —
    // playerId, raw nombre ('n:' prefix), and normalized nombre ('nn:'
    // prefix) — since canchaSvgHtml_'s TxJ-sourced jugadores can carry a
    // null playerId or a differently-accented nombre than PI's own rows
    // (see canchaSvgHtml_'s lookup comment for the confirmed real case).
    var dorsalPorJugador = {};
    presentesPI.forEach(function (p) {
      if (p.playerId) dorsalPorJugador[p.playerId] = p.dorsal;
      if (p.nombre) {
        dorsalPorJugador['n:' + p.nombre] = p.dorsal;
        dorsalPorJugador['nn:' + normalizeNombre_(p.nombre)] = p.dorsal;
      }
    });

    function conStats_(p, posicion) {
      var key = statKey_(p);
      return {
        nombre: p.nombre, dorsal: p.dorsal, posicion: posicion, playerId: p.playerId,
        capitan: !!capitanesPorJugador[key], goles: golesPorJugador[key], asistencias: asistPorJugador[key]
      };
    }

    var titulares = presentesPI.filter(function (p) {
      return POSICION_ORDER_.indexOf(String(p.valor).trim().toUpperCase()) !== -1;
    }).sort(function (a, b) {
      var pa = POSICION_ORDER_.indexOf(String(a.valor).trim().toUpperCase());
      var pb = POSICION_ORDER_.indexOf(String(b.valor).trim().toUpperCase());
      if (pa !== pb) return pa - pb;
      return dorsalSortKey_(a.dorsal) - dorsalSortKey_(b.dorsal);
    });
    var suplentes = presentesPI.filter(function (p) {
      return String(p.valor).trim().toUpperCase() === 'SUP';
    }).sort(function (a, b) { return dorsalSortKey_(a.dorsal) - dorsalSortKey_(b.dorsal); });

    var colIzquierda, colDerecha;
    if (titulares.length || suplentes.length) {
      // Tier A — full lineup.
      var titularesHtml = partidoJugadoresGridSinTituloHtml_(titulares.map(function (p) { return conStats_(p, String(p.valor).trim().toUpperCase()); }), era);
      var suplentesHtml = partidoJugadoresGridSinTituloHtml_(suplentes.map(function (p) { return conStats_(p, 'SUP'); }), era);
      colIzquierda = (titularesHtml ? partidoSubtituloHtml_('VII Inicial') + titularesHtml : '') +
        (titularesHtml && suplentesHtml ? '<hr class="jugadores-divider">' : '') +
        (suplentesHtml ? partidoSubtituloHtml_('Suplentes') + suplentesHtml : '');
      colDerecha = canchaSvgHtml_(m.lineup, era, dorsalPorJugador);
    } else if (presentesPA.length) {
      // Tier B — no PI for this match: every asistente in one
      // ungrouped grid, no heading, no position pills, field always
      // shown empty — a per-match default result (TPD/DPD) gets its
      // own "Triunfo/Derrota por default" label under the score
      // instead (see partidoMarcadorHtml_), rather than replacing the
      // field diagram.
      var asistentes = presentesPA.slice().sort(function (a, b) { return dorsalSortKey_(a.dorsal) - dorsalSortKey_(b.dorsal); });
      colIzquierda = partidoSubtituloHtml_('Asistentes') +
        partidoJugadoresGridSinTituloHtml_(asistentes.map(function (p) { return conStats_(p, null); }), era);
      colDerecha = canchaSvgHtml_(null, era);
    } else if (goleadores.length) {
      // Tier C — no PA or PI tracked at all for this era/match: only
      // the scorers, as photos, no heading, no position pills, field
      // empty.
      colIzquierda = partidoSubtituloHtml_('Asistentes') +
        partidoJugadoresGridSinTituloHtml_(goleadores.map(function (p) { return conStats_(p, null); }), era);
      colDerecha = canchaSvgHtml_(null, era);
    } else {
      // Tier D — not even GOL data for this match.
      colIzquierda = '<p class="detail-message">(Sin datos)</p>';
      colDerecha = '';
    }
    // Goles Adicionales — appended after whichever tier built the photo
    // grid above (or Tier D's "Sin datos" message), so it always lands
    // below the last row of player photos regardless of which tier fired.
    colIzquierda += golesAdicionalesHtml_(golesAdicionales);
    return { colIzquierda: colIzquierda, colDerecha: colDerecha };
  }

  /** Último Partido — the last (chronologically) match in
   * currentSeason.matches, which is now guaranteed PLAYED-only (see
   * readMatchLog_'s GF-based split, dashboard_export.gs) — no separate
   * "is this really played" check needed here. Individual stats are
   * pulled from data.detail via detailColumnIndex_'s jornada join; any
   * stat that doesn't resolve (e.g. AST detail missing) is just
   * silently omitted from the card rather than blocking the rest of
   * it. Below the scoreboard, the card splits into two halves — left
   * the lineup/photos, right the field diagram — built by the shared
   * partidoColumnasHtml_ (Stage 9), which also backs the standalone
   * match-sheet page and handles the data-availability tiering (full
   * lineup / PA-only / GOL-only / no data at all) generically for any
   * era, not just the current season. */
  function renderUltimoPartido_() {
    var data = state.data;
    var card = document.getElementById('ultimo-partido-card');
    if (!card || !data || !data.currentSeason) return;

    // Same era theme the standalone match-sheet page applies to
    // <body> (Stage 9) — scoped here to this one card instead, since
    // Inicio has other unthemed content around it. Set unconditionally
    // (before the "no matches yet" placeholder returns) so the current
    // season's theme is in effect either way; aplicarTemaPartido_
    // itself already no-ops cleanly for an era with no theme. The
    // score band, player photos, and field diagram all read these same
    // --tema-* vars via style.css's shared #ultimo-partido-card rules —
    // see that stylesheet's own comment for the full scope decision.
    aplicarTemaPartido_(card, data.currentSeason.era);

    var matches = data.currentSeason.matches || [];
    if (!matches.length) {
      card.innerHTML = '<h3 class="partido-titulo">Último Partido</h3><p class="placeholder-text">Aún no se ha jugado ningún partido esta temporada.</p>';
      return;
    }
    var m = matches[matches.length - 1];
    var detail = data.detail || {};

    var columnas = partidoColumnasHtml_(m, data.currentSeason.era, detail);
    var colIzquierdaHtml = columnas.colIzquierda;
    var colDerechaHtml = columnas.colDerecha;

    // Marcador + Penales line now live INSIDE the left column, next to
    // the lineup grids, instead of spanning the full card width above
    // both columns (Daniel's call - the colored bands only ever had
    // content sized to the left column's width anyway, so a full-width
    // band just left a lot of empty space to its right - above the
    // cancha graphic - that this way gets reclaimed: the cancha column
    // now starts at the same top as the marcador instead of below it. */
    var html = '<h3 class="partido-titulo">Último Partido</h3>' +
      partidoMetaHtml_(data.currentSeason.era, m.jornada, m.fecha, m.hora, m.cancha) +
      '<div class="partido-columnas">' +
        '<div class="partido-col">' + partidoMarcadorHtml_(m) + colIzquierdaHtml + '</div>' +
        '<div class="partido-col partido-col-cancha">' + colDerechaHtml + '</div>' +
      '</div>' +
      '<a href="' + esc(hrefPartido_(data.currentSeason.era, m.jornada)) + '" data-partido="' + esc(data.currentSeason.era) + '::' + esc(m.jornada) + '" class="partido-ver-todos" id="ultimo-partido-ver-todos">Ver ficha completa del partido →</a>';
    card.innerHTML = html;
    insertMosaico_(card, data.currentSeason.era, m);
    // The link is a plain data-partido anchor: the site-wide delegated
    // handler opens the match sheet (and sets Volver to come back here).
  }

  /** Jumps to Resultados with that one season selected, on its
   * Resultados view -- shared by Ultimo Partido's "Ver todos los
   * resultados" link and every clickable season label (team balance
   * table, a player's own Perfil stats table). Same "drive it directly"
   * pattern as irAPerfil_/irAPartido_ above; activateSection_ renders
   * the page from state.teamEra/teamView. */
  function irATemporada_(era) {
    var select = document.getElementById('team-era-filter');
    if (select) select.value = era;
    state.teamEra = era;
    state.teamView = 'resultados';
    activateSection_('resultados');
    syncHash_();
  }

  /** Próximo Partido — reads straight off data.currentSeason.proximo
   * (dashboard_export.gs's readMatchLog_: the first RES row with a real
   * Fecha but still-blank GF). null is the normal, expected state until
   * Daniel starts pre-filling a scheduled match ahead of time — shows a
   * placeholder, not an error. No score/individual stats here (the
   * match hasn't happened yet), so this gets the plain centered
   * "ESTUARDOS FC / VS / RIVAL" treatment instead of Último's colored
   * scoreboard bands. */
  /** Home-page "PARTIDOS" counter: total games played in team history
   * (every era, unknown-score games included, upcoming game excluded),
   * one black rounded square per digit. Computed client-side from the
   * same per-era match logs as Otras; hidden until the history loads. */
  function renderPartidosContador_() {
    var el = document.getElementById('partidos-contador');
    if (!el) return;
    fetchHistoryDetail().then(function (historyData) {
      var byEra = allEraMatches_(historyData);
      var total = 0;
      Object.keys(byEra).forEach(function (era) { total += byEra[era].length; });
      if (!total) return;
      var digits = String(total).split('').map(function (d) {
        return '<span class="partidos-digito">' + esc(d) + '</span>';
      }).join('');
      el.innerHTML = '<div class="partidos-digitos" aria-label="' + total + ' partidos">' + digits + '</div>' +
        '<div class="partidos-etiqueta">PARTIDOS</div>' +
        '<div class="partidos-desde">Desde 18/JUL/2010</div>';
      el.hidden = false;
    }).catch(function () { /* counter simply stays hidden */ });
  }

  // ---------------- Inicio: Videos ----------------
  // Latest uploads of the YouTube channel (data.json "videos", written by
  // the nightly export). The first one is shown large, the rest as a list;
  // clicking any of them opens the same full-screen viewer as the match
  // sheet. The block stays hidden when the export has no videos.
  function renderVideosInicio_() {
    var card = document.getElementById('videos-card');
    var list = state.data && state.data.videos;
    if (!card) return;
    if (!list || !list.length) { card.hidden = true; return; }
    var fmt = new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'America/Mexico_City' });
    function fecha(v) { var d = new Date(v.published); return isNaN(d) ? '' : fmt.format(d); }
    function nombre(v) { return String(v.title || '').replace(/^ATS\d+\s+/, ''); }
    function thumb(v) { return 'https://i.ytimg.com/vi/' + encodeURIComponent(v.id) + '/hqdefault.jpg'; }
    var f = list[0];
    card.innerHTML = '<h3 class="partido-titulo">Videos</h3>' +
      '<button type="button" class="vid-feat" data-video-idx="0" aria-label="Reproducir: ' + esc(nombre(f)) + '">' +
        '<img src="' + esc(thumb(f)) + '" alt="" loading="lazy"><span class="vid-play"><span></span></span></button>' +
      '<div class="vid-info"><div class="vid-titulo">' + esc(nombre(f)) + '</div><div class="vid-fecha">' + esc(fecha(f)) + '</div></div>' +
      list.slice(1).map(function (v, i) {
        return '<button type="button" class="vid-row" data-video-idx="' + (i + 1) + '" aria-label="Reproducir: ' + esc(nombre(v)) + '">' +
          '<span class="vid-row-thumb"><img src="' + esc(thumb(v)) + '" alt="" loading="lazy"></span>' +
          '<span><span class="vid-row-t">' + esc(nombre(v)) + '</span><span class="vid-row-d">' + esc(fecha(v)) + '</span></span></button>';
      }).join('') +
      '<a class="vid-canal" href="https://www.youtube.com/@estuardosfc" target="_blank" rel="noopener noreferrer">Ver canal en YouTube &rarr;</a>';
    card.hidden = false;
    if (!card.dataset.bound) {
      card.dataset.bound = '1';
      card.addEventListener('click', function (e) {
        var b = e.target.closest('[data-video-idx]');
        var videos = state.data && state.data.videos;
        if (!b || !videos) return;
        state.partidoMedia = { media: {}, p: { photos: 0, videos: videos } };
        abrirVisor_('video', Number(b.dataset.videoIdx));
      });
    }
  }

  function renderProximoPartido_() {
    var data = state.data;
    var card = document.getElementById('proximo-partido-card');
    if (!card || !data || !data.currentSeason) return;

    var p = data.currentSeason.proximo;
    if (!p) {
      card.innerHTML = '<h3 class="partido-titulo">Próximo Partido</h3><p class="placeholder-text">Aún no hay información sobre el próximo partido.</p>';
      return;
    }
    // No colored kit-color pill on the rival name here (Daniel's call) --
    // that treatment stays where it's a real result cue (marcador bands,
    // Resultados table); here it's just plain text like Estuardos FC's
    // own name above it.
    card.innerHTML = '<h3 class="partido-titulo">Próximo Partido</h3>' +
      partidoMetaHtml_(data.currentSeason.era, p.jornada, p.fecha, p.hora, p.cancha) +
      '<div class="partido-vs">' +
        '<span class="partido-vs-equipo">Estuardos FC</span>' +
        '<span class="partido-vs-sep">vs</span>' +
        '<span class="partido-vs-equipo">' + esc(rivalLabel_(p.rival)) + '</span>' +
      '</div>';
  }

  // ---------------- Plantel ----------------
  // Section order + labels for grouping the roster by main position
  // (Datos tab's "Posicion" column) — same POR/DEF/MED/DEL codes as the
  // PI stat, not a new vocabulary. A player with no Posicion entered
  // yet (or a value that doesn't match one of these four) falls into a
  // trailing "Otros" section instead of silently vanishing from Plantel.
  var POSICION_ORDER_ = ['POR', 'DEF', 'MED', 'DEL'];
  var POSICION_LABELS_ = { POR: 'Porteros', DEF: 'Defensas', MED: 'Medios', DEL: 'Delanteros' };

  /** Every era in data.seasons, most recent first — used to look up a
   * former player's last-known dorsal (see mostRecentDorsal_) since they
   * have no entry for currentEra by definition. */
  function erasNewestFirst_() {
    return (state.data.seasons || []).map(function (s) { return s.era; }).slice().reverse();
  }

  /** A former player's dorsal for display purposes: their most recent
   * era with a real dorsalByEra entry, walking backward from the
   * present. Returns undefined if the player has no era data at all
   * (the pre-2017 departures Daniel flagged — no season doc, no
   * Jugadores era column, nothing to fall back to) — callers already
   * treat an undefined/blank dorsal as "omit it", same as any other
   * missing field on this site. */
  function mostRecentDorsal_(info, erasNewestFirst) {
    if (!info.dorsalByEra) return undefined;
    for (var i = 0; i < erasNewestFirst.length; i++) {
      var v = info.dorsalByEra[erasNewestFirst[i]];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }

  /** A former player's DISPLAY dorsal, used only for the Miembros
   * Previos grid and a former player's own profile page — never for a
   * current/active player, who always uses dorsalByEra[currentEra]
   * instead (see buildRoster_/renderPerfil). Most former players left
   * before Jugadores' per-era dorsal columns existed, so
   * dorsalByEra is usually empty for them; Datos!Dorsal is Daniel's own
   * hand-filled fallback for exactly that gap, and takes priority over
   * mostRecentDorsal_ since it's the number he intends to show even
   * when a stray real dorsalByEra record also exists. Falls back to
   * mostRecentDorsal_ only while Datos!Dorsal hasn't been filled in yet
   * for someone, and finally to undefined (omitted, same as any other
   * missing field here) if neither source has anything. Keyed by
   * playerId (datos is playerId-keyed, see dashboard_export.gs). */
  function formerPlayerDorsal_(playerId, info) {
    var datos = state.data.datos || {};
    var datosDorsal = datos[playerId] && datos[playerId].dorsal;
    if (datosDorsal !== undefined && datosDorsal !== null && datosDorsal !== '') return datosDorsal;
    return mostRecentDorsal_(info, erasNewestFirst_());
  }

  /** Roster list for one Jugadores sub-tab — `activoWanted` true for
   * Plantel Actual, false for Miembros Previos. A current player must
   * have a real dorsal for currentEra (same rule as before — someone
   * added to Jugadores but not yet placed on this era's roster doesn't
   * show up yet); a former player has no such requirement, since a
   * dorsal isn't what makes them "former" — the Activo checkbox alone
   * does, and some former players (pre-2017 departures) have no dorsal
   * on record for any era at all.
   *
   * Iterates jugadores' own PlayerID keys (not Nombre) — this is what
   * actually fixes two players sharing a Nombre (e.g. two former
   * players both called "Diego") from colliding into one roster card;
   * see the schema comment in dashboard_export.gs for the full story. */
  function buildRoster_(activoWanted) {
    var data = state.data;
    var jugadores = data.jugadores || {};
    var datos = data.datos || {};
    var currentEra = data.currentEra;
    return Object.keys(jugadores).map(function (playerId) {
      var info = jugadores[playerId];
      var dorsal = activoWanted
        ? (info.dorsalByEra && info.dorsalByEra[currentEra])
        : formerPlayerDorsal_(playerId, info);
      var posicion = (datos[playerId] && datos[playerId].posicion) || '';
      return { nombre: info.nombre, playerId: playerId, activo: info.activo, dorsal: dorsal, posicion: posicion };
    }).filter(function (p) {
      if (activoWanted) return p.activo && p.dorsal !== undefined && p.dorsal !== null && p.dorsal !== '';
      return !p.activo;
    });
  }

  /** Shared renderer for both Jugadores sub-tabs — grouped into position
   * sections, each sorted by dorsal ascending within itself. Current and
   * former members share ONE photo folder (images/fotos-plantel/, flat,
   * PXXX.jpg) — Daniel dropped the old ex/ subfolder split, since the
   * Activo flag in Jugadores already decides which sub-tab a player is
   * on and a second, folder-based source of truth could drift. */
  var PLANTEL_IMG_DIR_ = 'images/fotos-plantel/';
  function renderRosterGrid_(gridId, activoWanted) {
    var grid = document.getElementById(gridId);
    if (!state.data || !grid) return;
    var roster = buildRoster_(activoWanted);

    var groups = {};
    POSICION_ORDER_.forEach(function (pos) { groups[pos] = []; });
    var otros = [];
    roster.forEach(function (p) {
      (groups[p.posicion] || otros).push(p);
    });

    var html = POSICION_ORDER_.map(function (pos) {
      return plantelSectionHtml_(POSICION_LABELS_[pos], groups[pos]);
    }).join('');
    if (otros.length) html += plantelSectionHtml_('Otros', otros);

    grid.innerHTML = html;
    var emptyMsg = document.getElementById('plantel-ex-message');
    if (emptyMsg) emptyMsg.hidden = activoWanted || roster.length > 0;
  }

  function renderPlantel() {
    renderRosterGrid_('plantel-grid', true);
  }
  function renderPlantelEx_() {
    renderRosterGrid_('plantel-grid-ex', false);
  }

  /** One position section: heading + its own 4-per-row card grid.
   * Returns '' for an empty group so, e.g., a squad with no Porteros
   * entered yet doesn't leave a heading floating over nothing. */
  function plantelSectionHtml_(titulo, players) {
    if (!players.length) return '';
    var cards = players.slice().sort(function (a, b) {
      return (Number(a.dorsal) || 0) - (Number(b.dorsal) || 0);
    }).map(function (p) {
      var img = PLANTEL_IMG_DIR_ + p.playerId + '.jpg';
      // A real <button>, not a clickable <div> — free keyboard focus/
      // activation (Tab + Enter/Space) and correct screen-reader role,
      // rather than needing a hand-rolled tabindex + keydown handler.
      // The photo file itself might not be uploaded yet — most
      // relevant to Miembros Previos while Daniel is still filling in
      // that photo set — so a failed image load (onerror) swaps to a
      // plain name placeholder instead of a broken-image icon. This
      // never blocks the rest of the grid from rendering either way; a
      // missing file is just a failed network request for that one
      // <img>, not a script error.
      return '<a class="plantel-card" href="' + esc(hrefPerfil_(p.playerId)) + '" data-player-id="' + esc(p.playerId) + '" aria-label="Ver perfil de ' + esc(p.nombre) + '">' +
        '<img src="' + img + '" alt="" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false;">' +
        '<div class="plantel-card-placeholder" hidden>' + esc(p.nombre) + '</div>' +
        '</a>';
    }).join('');
    return '<section class="plantel-section"><h3>' + esc(titulo) + '</h3>' +
      '<div class="plantel-cards-grid">' + cards + '</div></section>';
  }

  // ---------------- Sections (Estadísticas / Plantel / Perfil) ----------------
  // Top-level nav, one level above the Equipo/Jugadores sub-tabs. The
  // sub-tab buttons also carry the shared ".tab-btn" pill styling, so
  // this scopes its own button/click handling to ".main-tab-btn" only —
  // sharing ".tab-btn" for CSS but never for the two nav levels' click
  // wiring, which stay fully independent of each other.
  //
  // "perfil" (a player profile page) is a section-panel too, but has no
  // matching .main-tab-btn — it's only ever reached via a Plantel card
  // or a shared #jugador/<id> link, never the nav bar. Routing it
  // through this same activateSection_ still works correctly: the "no
  // button has data-section === 'perfil'" case just means every nav
  // button ends up inactive, which is exactly the right look for a page
  // that isn't one of the nav's own destinations. ("inicio" used to be
  // in the same boat, reachable only via the header crest — it now also
  // has a real nav button, the home icon, so it no longer falls into
  // this case.)
  // <title> per section — was stuck on "Estuardos FC — Estadísticas"
  // everywhere. "perfil" is deliberately NOT listed here: renderPerfil
  // always runs immediately before activateSection_('perfil') (both the
  // Plantel-card click handler and routeFromHash_ call it in that
  // order), setting the real "Estuardos FC — <Nombre>" title itself —
  // giving 'perfil' a generic entry here would just clobber that right
  // after it's set.
  var SECTION_TITLES_ = {
    inicio: 'Estuardos FC',
    resultados: 'Estuardos FC — Resultados',
    estadisticas: 'Estuardos FC — Estadísticas',
    jugadores: 'Estuardos FC — Jugadores',
    historia: 'Estuardos FC — Historia',
    viajes: 'Estuardos FC — Viajes'
  };

  var MENU_LABELS_ = {
    inicio: 'Inicio', resultados: 'Resultados', estadisticas: 'Estadísticas', jugadores: 'Jugadores',
    historia: 'Historia', viajes: 'Viajes', perfil: 'Jugadores', partido: 'Resultados'
  };

  function activateSection_(name) {
    // Every call here is a real "go to this section" action (nav click,
    // Plantel card -> Perfil, Volver, a #jugador/<id> deep link) — a
    // single-page app never gets the free scroll-to-top a real page
    // navigation would. Without this, clicking a card near the bottom
    // of a scrolled Plantel page (e.g. Delanteros) opened that player's
    // profile already scrolled halfway down, since the browser just
    // keeps whatever scroll position it already had.
    window.scrollTo(0, 0);
    // Read by style.css to hide the footer's own social-links row
    // specifically on Inicio, which has its own inline social block
    // now (Stage 9) - see body[data-section="inicio"] there.
    document.body.dataset.section = name;
    if (name !== 'resultados' && name !== 'partido') aplicarTemaPartido_(document.body, null);
    document.querySelectorAll('.main-tab-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.section === name);
    });
    // Phone menu button shows where you are (a profile counts as Jugadores, a match sheet as Resultados).
    var menuActual = document.getElementById('menu-actual');
    if (menuActual) menuActual.textContent = MENU_LABELS_[name] || 'Menú';
    document.querySelectorAll('.section-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'section-' + name);
    });
    if (SECTION_TITLES_[name]) document.title = SECTION_TITLES_[name];
    var isEstadisticas = name === 'estadisticas';
    // The Equipo/Individuales/Récords sub-nav only makes sense inside
    // Estadísticas; the Plantel Actual/Miembros Previos sub-nav only
    // makes sense inside Jugadores.
    document.getElementById('estadisticas-subnav').hidden = !isEstadisticas;
    document.getElementById('jugadores-subnav').hidden = name !== 'jugadores';
    // Same "wide" resync reasoning as setupTabs() below — leaving
    // Estadísticas while Individuales' detail view is on must not keep
    // <main> stretched on Jugadores/Perfil (or vice versa, coming back).
    var historialActive = document.querySelector('#estadisticas-subnav .tab-btn[data-tab="historial"]').classList.contains('active');
    // Inicio's two side-by-side match cards (Stage 9) waste a lot of
    // horizontal space under the default 900px <main> - give this
    // section the same wider container the historial detail view and
    // the leaderboard tables use, rather than a bespoke max-width rule
    // just for this section.
    document.querySelector('main').classList.toggle('wide', name === 'inicio' || name === 'partido' || (isEstadisticas && historialActive && state.detail));
    if (isEstadisticas) syncStickyOffsets_();
    // Resultados renders from state.teamEra/teamView each time it is
    // shown (after its panel is visible, so the goals chart can size
    // itself); older seasons come from the cached history fetch.
    if (name === 'resultados') renderResultados();
    // Viajes builds its cards (and map libraries) once its panel is visible.
    if (name === 'viajes') renderViajes_();
  }

  function setupSections() {
    document.querySelectorAll('.main-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        if (isModifiedClick_(e)) return; // real link: the browser opens the new tab/window itself
        e.preventDefault();
        // Same instant-render + shareable-hash pattern as the Jugadores
        // cards below: set the hash so every main section has its own
        // dedicated, shareable/deep-linkable URL (#inicio, #estadisticas,
        // #jugadores, #historia), but still call activateSection_ directly
        // rather than waiting for the resulting hashchange event, so the
        // click feels instant. This also naturally overwrites/clears any
        // stale #jugador/<id> hash left over from a profile page.
        // Jugadores always opens on Plantel Actual from the nav bar,
        // regardless of whichever sub-tab was showing last time — unlike
        // Estadísticas' sub-tab, which is left as-is (and unlike "Volver"
        // from a former member's profile, which should land back on
        // Miembros Previos — see setupPerfil).
        if (btn.dataset.section === 'jugadores') activateJugadoresTab_('actual');
        activateSection_(btn.dataset.section);
        syncHash_();
      });
    });
  }

  /** Phones: the "Menú" button opens/closes the section list (see .menu-toggle / .nav-links in
   * style.css). Closes on picking a section, tapping outside, Escape, or any hash change. On desktop the
   * button is hidden and the links are always visible, so this does nothing there. */
  function setupMenuMovil_() {
    var nav = document.getElementById('main-nav');
    var btn = document.getElementById('menu-toggle');
    if (!nav || !btn) return;
    function set(open) {
      nav.classList.toggle('abierto', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    btn.addEventListener('click', function () { set(!nav.classList.contains('abierto')); });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('.nav-links a')) set(false);
    });
    document.addEventListener('click', function (e) {
      if (!nav.contains(e.target)) set(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') set(false);
    });
    window.addEventListener('hashchange', function () { set(false); });
  }

  /** Phones: tables wider than the screen scroll sideways, but nothing says so. Adds a small
   * "Desliza..." caption under each of these tables while there is more to the right, and hides it
   * once scrolled to the end. The caption is only displayed on phones (see .scroll-hint in style.css). */
  /** Footer "Volver arriba": scrolls to the top (smoothly, unless the visitor asked for reduced motion) and puts keyboard focus back at the top of the page. */
  function setupVolverArriba_() {
    var btn = document.getElementById('volver-arriba');
    if (!btn) return;
    var copy = document.getElementById('footer-copy');
    if (copy) copy.textContent = '\u00a9 2010\u2013' + new Date().getFullYear() + ' Estuardos FC';
    btn.addEventListener('click', function () {
      var reducir = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reducir ? 'auto' : 'smooth' });
      var primero = document.querySelector('.site-badge-btn') || document.querySelector('.main-nav a, .main-nav button');
      if (primero) primero.focus({ preventScroll: true });
    });
  }

  function setupScrollHints_() {
    ['team-balance-wrap', 'otras-rivales-wrap', 'otras-horarios-wrap'].forEach(function (id) {
      var wrap = document.getElementById(id);
      if (!wrap || !wrap.parentNode) return;
      var hint = document.createElement('p');
      hint.className = 'scroll-hint';
      hint.hidden = true;
      hint.textContent = 'Desliza para ver m\u00e1s columnas \u203a';
      wrap.parentNode.insertBefore(hint, wrap.nextSibling);
      function update() {
        hint.hidden = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft <= 2;
      }
      wrap.addEventListener('scroll', update, { passive: true });
      if (window.ResizeObserver) {
        var ro = new ResizeObserver(update);
        ro.observe(wrap);
        // the table inside is re-rendered when the season changes; watch it too
        [].forEach.call(wrap.children, function (c) { ro.observe(c); });
      }
      window.addEventListener('resize', update);
      update();
    });
  }

  // ---------------- Perfil (player profile page) ----------------
  var MESES_ = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // "2 de octubre" — same format as the match dates, no year (see
  // buildDatosJson_'s own comment on why the sheet's placeholder year
  // never reaches here).
  function formatCumpleanos_(c) {
    return c.dia + ' de ' + MESES_[c.mes - 1];
  }

  /** Click delegation on the grid (not a listener per card) — survives
   * renderPlantel() re-rendering the grid's innerHTML, and only needs
   * wiring up once. Sets a shareable #jugador/<id> hash AND renders
   * immediately, rather than waiting for the resulting hashchange event
   * — instant on click, with the hash update mainly there for deep
   * links / refresh, not as the trigger. */
  /** Click delegation for one Jugadores grid (Plantel Actual or Miembros
   * Previos — both share the same .plantel-card markup and profile-open
   * behavior, they only differ in which roster/photo folder rendered
   * them). Survives renderRosterGrid_ re-rendering the grid's innerHTML,
   * and only needs wiring up once per grid. */
  function wirePlantelGridClicks_(gridId) {
    var grid = document.getElementById(gridId);
    if (!grid) return;
    grid.addEventListener('click', function (e) {
      var card = e.target.closest('.plantel-card');
      if (!card || !card.dataset.playerId) return;
      if (isModifiedClick_(e)) return; // real link: the browser opens the new tab/window itself
      e.preventDefault();
      irAPerfil_(card.dataset.playerId);
    });
  }

  // Shared by every way of reaching a profile page — Plantel cards
  // above, and every other player mention site-wide via
  // setupContentLinks_ below (Último Partido/Alineaciones cards,
  // Líderes Históricos, Récords entries, Individuales/BALANCE table
  // rows). Same three steps every one of those used to repeat inline:
  // set the shareable hash, render immediately (instant on click,
  // rather than waiting for the resulting hashchange), then activate
  // the section.
  function irAPerfil_(playerId) {
    // Remember which section to return to on Volver. Only overwrite it
    // when leaving a real section (never when already on "perfil") —
    // that way clicking from one player's profile to another (e.g. a
    // teammate mentioned in a lineup card) keeps pointing Volver back
    // at the original section, not at the profile page itself.
    var activePanel = document.querySelector('.section-panel.active');
    var activeName = activePanel && activePanel.id.replace(/^section-/, '');
    if (activeName && activeName !== 'perfil') state.perfilOrigen = activeName;
    location.hash = 'jugador/' + encodeURIComponent(playerId);
    renderPerfil(playerId);
    activateSection_('perfil');
  }

  // ONE global delegated listener for every clickable content mention
  // site-wide -- a player (data-jugador-id: Plantel-adjacent mentions
  // everywhere, Récords entries, leaderboard rows), a match
  // (data-partido="<era>::<jornada>": Resultados rows, Récords match
  // mentions), or a season label (data-era-link: team balance table,
  // a Perfil stats table). Handles all three instead of three separate
  // document listeners specifically so a NESTED case -- a Récords
  // highlight entry's data-partido match-mention span sits INSIDE its
  // own data-jugador-id row (renderRecordCard_) -- can never double-
  // fire. A single closest() across all three selectors always returns
  // the nearest/innermost matching ancestor to the actual click target,
  // so clicking the inner match-mention text resolves to the partido
  // link (not the outer player row) and exactly one navigation happens
  // per click. Every data attribute here is only ever put on an element
  // with real, resolved data (a real playerId/era+jornada/era) — this
  // can never route to something that doesn't exist.
  // URL builders for every clickable content mention. The same hashes the
  // app already uses (buildHash_/routeFromHash_), so a link opened in a new
  // tab lands on exactly the same view.
  /** Season labels like 2026/27 go into addresses with their slash visible (the router already reads both forms). */
  function encEra_(era) { return encodeURIComponent(era).replace(/%2F/gi, '/'); }
  function hrefPerfil_(id) { return '#jugador/' + encodeURIComponent(id); }
  function hrefPartido_(era, jornada) { return '#partido/' + encEra_(era) + '/' + encodeURIComponent(jornada); }
  function hrefEra_(era) { return '#resultados?era=' + encEra_(era); }
  // Ctrl/Cmd/Shift-click or middle-click: the user wants a new tab/window,
  // not the in-page navigation. Real <a href> elements get that from the
  // browser natively; every handler just steps aside for these clicks.
  function isModifiedClick_(e) { return e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1; }
  function abrirEnPestanaNueva_(href) {
    try { window.open(new URL(href, location.href).href, '_blank', 'noopener'); } catch (err) { /* popup blocked: nothing to do */ }
  }
  var CONTENT_LINK_SEL_ = '[data-jugador-id], [data-partido], [data-era-link]';
  function contentLinkHref_(el) {
    if (el.dataset.partido) {
      var parts = el.dataset.partido.split('::');
      return parts.length === 2 ? hrefPartido_(parts[0], parts[1]) : null;
    }
    if (el.dataset.eraLink) return hrefEra_(el.dataset.eraLink);
    if (el.dataset.jugadorId) return hrefPerfil_(el.dataset.jugadorId);
    return null;
  }

  function setupContentLinks_() {
    document.addEventListener('click', function (e) {
      var el = e.target.closest(CONTENT_LINK_SEL_);
      if (!el) return;
      var href = contentLinkHref_(el);
      if (!href) return;
      if (isModifiedClick_(e)) {
        // Real links: the browser handles it. Non-link elements (table
        // rows, some entries): emulate "open in new tab".
        if (el.tagName !== 'A') { e.preventDefault(); abrirEnPestanaNueva_(href); }
        return;
      }
      if (el.tagName === 'A') e.preventDefault(); // we navigate in-page below, no double hashchange
      if (el.dataset.partido) {
        var parts = el.dataset.partido.split('::');
        if (parts.length === 2) irAPartido_(parts[0], parts[1]);
        return;
      }
      if (el.dataset.eraLink) {
        irATemporada_(el.dataset.eraLink);
        return;
      }
      if (el.dataset.jugadorId) irAPerfil_(el.dataset.jugadorId);
    });
    // Middle-click on non-link elements (real links already open a tab natively).
    document.addEventListener('auxclick', function (e) {
      if (e.button !== 1) return;
      var el = e.target.closest(CONTENT_LINK_SEL_);
      if (!el || el.tagName === 'A') return;
      var href = contentLinkHref_(el);
      if (!href) return;
      e.preventDefault();
      abrirEnPestanaNueva_(href);
    });
  }

  /** Standalone match-sheet page (Stage 9) — reuses Último Partido's
   * exact card design (partidoMarcadorHtml_/
   * partidoColumnasHtml_) for ANY played match, reached via a
   * Resultados table row, a Records match-mention (main tab or a
   * player's own profile), or a direct shareable
   * #partido/<era>/<jornada> URL. era+jornada together are this
   * match's unique key (see allMatchesFlat_) — a match with no data at
   * all is never linked to this page in the first place, since every
   * matches[] array this site exposes is already played-only
   * (readMatchLog_'s GF-based split), so there's no separate "unplayed
   * match" case to guard against here. */
  /** Era-accurate match-sheet theming (Stage 9) — sets this era's own
   * Temas palette (temaForEra_) as CSS custom properties directly on
   * the match-sheet's own container. style.css's scoped rules
   * (#partido-content ...) read these for the score band, both cards,
   * the pitch diagram and the title accent; nothing outside this one
   * container is touched, so Inicio's Último/Próximo Partido cards
   * (the same shared .partido-card/.cancha-jugador classes) keep the
   * static site palette unchanged regardless of era. Text color per
   * themed background is picked for contrast from that theme's OWN
   * Texto Claro/Texto Oscuro pair (pickContrastText_) since which one
   * reads correctly depends on how light or dark that particular
   * theme's own color happens to be, not a fixed choice per theme. An
   * era with no theme (or an older cached export with no theme data at
   * all) simply has every one of these custom properties removed, so
   * every var(--tema-x, <static fallback>) in the CSS resolves to that
   * static fallback exactly as before this feature existed. */
  var TEMA_VARS_ = [
    '--tema-principal', '--tema-secundario', '--tema-acento', '--tema-acento-oscuro',
    '--tema-dorsales', '--tema-portero', '--tema-portero-sec', '--tema-portero-dor',
    '--tema-fondo', '--tema-divider', '--tema-fondo-img', '--tema-texto-principal', '--tema-texto-fondo', '--tema-texto-acento', '--tema-texto-secundario'
  ];
  function aplicarTemaPartido_(el, era) {
    var tema = temaForEra_(era);
    if (!tema) {
      TEMA_VARS_.forEach(function (v) { el.style.removeProperty(v); });
      return;
    }
    el.style.setProperty('--tema-principal', tema.principal || '');
    el.style.setProperty('--tema-secundario', tema.secundario || '');
    el.style.setProperty('--tema-acento', tema.acento || '');
    // Field-diagram marker colors (this pass) — direct, not contrast-
    // derived: outfield marker background/border/number text come
    // straight off Temas' own Principal/Secundario/Dorsales columns,
    // and the goalkeeper marker off Portero/Portero Sec/Portero Dor —
    // Daniel's explicit per-column mapping, not computed.
    el.style.setProperty('--tema-dorsales', tema.dorsales || '');
    el.style.setProperty('--tema-portero-sec', tema.porteroSec || '');
    el.style.setProperty('--tema-portero-dor', tema.porteroDor || '');
    // Card border (Stage 9 color-fix pass): Daniel's ask was a muted,
    // darker version of Acento rather than the raw, bright one — same
    // spirit as Inicio's own unthemed card border (--main, a subdued
    // color rather than the bright --accent-light), "blend into the
    // page instead of standing out" per that rule's own original
    // comment. Computed here (mixed 35% toward black) rather than
    // asking Daniel to add a 10th Temas column for it — one real color
    // per theme is enough raw material to derive this from.
    el.style.setProperty('--tema-acento-oscuro', tema.acento ? lerpColor_(tema.acento, '#000000', 0.35) : '');
    el.style.setProperty('--tema-portero', tema.portero || '');
    el.style.setProperty('--tema-fondo', tema.fondo || '');
    // Divider line color (starters/subs hr): slightly darker than the
    // solid box it sits on (the theme's Fondo); a near-black box gets a
    // slightly lighter line instead, since darker is invisible there.
    if (tema.fondo) {
      var dividerHex = relativeLuminance_(tema.fondo) < 0.01
        ? lerpColor_(tema.fondo, '#ffffff', 0.22)
        : lerpColor_(tema.fondo, '#000000', 0.55);
      el.style.setProperty('--tema-divider', dividerHex);
    } else {
      el.style.removeProperty('--tema-divider');
    }
    // Per-theme page background image: images/fondos/<themeCode>.jpg
    // (see style.css's body[data-section="partido"] rule — a missing
    // file simply falls through to the default pattern).
    var fondoCodigo = temaCodigoForEra_(era);
    if (fondoCodigo) el.style.setProperty('--tema-fondo-img', 'url("images/fondos/' + fondoCodigo + '.png"), url("images/fondos/' + fondoCodigo + '.jpg")');
    else el.style.removeProperty('--tema-fondo-img');
    // Contrast pick against Acento specifically — the goal/assist
    // badges (Stage 9 color-fix pass) moved from Principal to Acento
    // (border-color did too, below), since a theme with a white/near-
    // white Principal made both invisible against a light Fondo card.
    el.style.setProperty('--tema-texto-principal', pickContrastText_(tema.principal, tema.textoClaro, tema.textoOscuro) || '');
    el.style.setProperty('--tema-texto-fondo', pickContrastText_(tema.fondo, tema.textoClaro, tema.textoOscuro) || '');
    el.style.setProperty('--tema-texto-acento', pickContrastText_(tema.acento, tema.textoClaro, tema.textoOscuro) || '');
    el.style.setProperty('--tema-texto-secundario', pickContrastText_(tema.secundario, tema.textoClaro, tema.textoOscuro) || '');
  }

  // ---------------- Último Partido mosaic (Inicio) ----------------
  // A hand-picked photo mosaic across the top of the Último Partido card.
  // Photos live in the bucket's fixed folder <base>/<folder>/01.jpg..05.jpg
  // (scripts/add_mosaic.py resizes and uploads them and writes mosaic.json,
  // which also says WHICH match they belong to). The browser can't list a
  // bucket, so mosaic.json's `photos` count decides the layout:
  //   5+ photos -> big photo (01) + 4 irregular pieces (02/03 top, 04/05 bottom)
  //   2-4       -> two halves split by the same diagonal (01 and 02)
  //   1         -> that photo across the whole banner
  //   0         -> nothing at all (the card looks exactly as before)
  // The mosaic only shows while its match is the one this card displays, so
  // a new match never gets the previous match's photos. Any image that fails
  // to load removes the whole banner (no broken-image icons).
  // Shape coordinates are % of the banner (x, y). KEEP IN SYNC with
  // scripts/add_mosaic.py (it crops each photo to its piece's bounding box).
  var MOSAICO_FORMAS_ = {
    cinco: {
      piezas: [
        [[0, 0], [51, 0], [49, 100], [0, 100]],
        [[51, 0], [77, 0], [74.75, 56.19], [50, 50.05]],
        [[77, 0], [100, 0], [100, 54], [75.23, 44.29]],
        [[50, 50.05], [74.75, 56.19], [73, 100], [49, 100]],
        [[75.23, 44.29], [100, 54], [100, 100], [73, 100]]
      ],
      lineas: [[51, 0, 49, 100], [77, 0, 73, 100], [50, 50.05, 74.75, 56.19], [75.23, 44.29, 100, 54]]
    },
    dos: {
      piezas: [
        [[0, 0], [51, 0], [49, 100], [0, 100]],
        [[51, 0], [100, 0], [100, 100], [49, 100]]
      ],
      lineas: [[51, 0, 49, 100]]
    },
    uno: { piezas: [[[0, 0], [100, 0], [100, 100], [0, 100]]], lineas: [] }
  };

  function fetchMosaico_() {
    if (!state.mosaicoPromise) {
      state.mosaicoPromise = fetch(MOSAICO_URL, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function (err) {
        console.warn('mosaic.json no disponible', err);
        return { photos: 0 };
      }).then(function (mz) {
        state.mosaico = mz;
        return mz;
      });
    }
    return state.mosaicoPromise;
  }

  function mosaicoHtml_(mz) {
    var n = Math.min(5, Math.max(0, parseInt(mz.photos, 10) || 0));
    if (!n || !mz.base || !mz.folder) return '';
    var forma = MOSAICO_FORMAS_[n >= 5 ? 'cinco' : n >= 2 ? 'dos' : 'uno'];
    var r = function (v) { return Math.round(v * 100) / 100; };
    var html = '<div class="mosaico" role="img" aria-label="Fotos del partido">';
    forma.piezas.forEach(function (poly, i) {
      var xs = poly.map(function (p) { return p[0]; });
      var ys = poly.map(function (p) { return p[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
      var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var src = mz.base + '/' + mz.folder + '/' + ('0' + (i + 1)).slice(-2) + '.jpg' + (mz.version ? '?v=' + encodeURIComponent(mz.version) : '');
      html += '<div class="mosaico-pieza" style="clip-path:polygon(' +
        poly.map(function (p) { return r(p[0]) + '% ' + r(p[1]) + '%'; }).join(',') + ')">' +
        '<img src="' + esc(src) + '" alt="" decoding="async"' + (i === 0 ? ' fetchpriority="high"' : '') +
        ' style="left:' + r(x0) + '%;top:' + r(y0) + '%;width:' + r(x1 - x0) + '%;height:' + r(y1 - y0) + '%"></div>';
    });
    if (forma.lineas.length) {
      html += '<svg class="mosaico-lineas" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
        forma.lineas.map(function (l) { return '<line x1="' + l[0] + '" y1="' + l[1] + '" x2="' + l[2] + '" y2="' + l[3] + '"/>'; }).join('') +
        '</svg>';
    }
    return html + '</div>';
  }

  /** Puts the mosaic at the top of the Último Partido card when it belongs
   * to the match the card shows (same era + jornada + date). Safe to call on
   * every re-render of the card: it never adds a second banner. */
  function insertMosaico_(card, era, m) {
    var put = function (mz) {
      if (!card.isConnected || card.querySelector('.mosaico')) return;
      if (!mz || mz.era !== era || mz.jornada !== m.jornada || !mz.date || mz.date !== m.fecha) return;
      var html = mosaicoHtml_(mz);
      if (!html) return;
      card.insertAdjacentHTML('afterbegin', html);
      var box = card.querySelector('.mosaico');
      Array.prototype.forEach.call(box.querySelectorAll('img'), function (img) {
        img.addEventListener('error', function () { if (box.parentNode) box.parentNode.removeChild(box); }, { once: true });
      });
    };
    if (state.mosaico) put(state.mosaico); else fetchMosaico_().then(put);
  }

  // ---------------- Match media (Stage 11) ----------------
  // media.json lists, per match, its photo folder in the R2 bucket
  // (<base>/<folder>/NNN.jpg = Facebook-quality full size, NNN-t.jpg =
  // 600px thumbnail, numbered in the order they were taken) and its
  // YouTube videos. The match sheet's right column shows a compact
  // preview (3x3 mosaic + one card per video); clicking anything opens a
  // full-screen viewer (#media-visor). A missing/failed media.json just
  // means "no media" everywhere -- the match sheet itself still renders.
  var MEDIA_MOSAICO_ = 7; // photo 1 (large) + 2 rows of 3; the 7th tile carries the "+N"

  function fetchMedia_() {
    if (!state.mediaPromise) {
      state.mediaPromise = fetch(MEDIA_URL).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function (err) {
        console.warn('media.json no disponible', err);
        return { matches: [] };
      });
    }
    return state.mediaPromise;
  }

  // era + jornada + fecha: a jornada code can repeat inside one era
  // (two "JP" games in 2023/24), so the date disambiguates.
  function mediaForMatch_(media, era, m) {
    var lista = (media && media.matches) || [];
    for (var i = 0; i < lista.length; i++) {
      var p = lista[i];
      if (p.era === era && p.jornada === m.jornada && (!p.date || !m.fecha || p.date === m.fecha)) return p;
    }
    return null;
  }

  // i is 1-based (files are 001.jpg, 002.jpg, ...).
  function mediaFotoUrl_(media, p, i, thumb) {
    if (p.urls) return p.urls[i - 1]; // explicit list (Historia event photos)
    var n = ('00' + i).slice(-3);
    // p.version changes whenever a match's gallery is replaced (scripts/add_match_media.py),
    // so browsers and Cloudflare's cache fetch the new photos instead of old cached ones.
    return String(media.base || '').replace(/\/$/, '') + '/' + encodeURIComponent(p.folder) + '/' + n + (thumb ? '-t' : '') + '.jpg' +
      (p.version ? '?v=' + encodeURIComponent(p.version) : '');
  }

  // "1:05:12" / "19:40" from seconds (YouTube's own duration format).
  function mediaDuracion_(seg) {
    seg = Math.round(Number(seg) || 0);
    if (!seg) return '';
    var h = Math.floor(seg / 3600), m = Math.floor(seg % 3600 / 60), sg = seg % 60;
    var dd = function (n) { return (n < 10 ? '0' : '') + n; };
    return h ? h + ':' + dd(m) + ':' + dd(sg) : m + ':' + dd(sg);
  }

  // Videos first, then photos (Daniel's call). Videos: every video the
  // match has, in media.json's order, each with its own label (halves,
  // "Parte N", goal clips... -- whatever that match actually has).
  // Photos: a 3x3 mosaic; when there are more than 9, the 9th tile shows
  // "+N" and clicking it EXPANDS the grid in place to every thumbnail
  // (the extra tiles are display:none until then, so their lazy-loaded
  // thumbnails aren't even downloaded unless someone expands).
  function partidoMediaColHtml_(media, p) {
    var vids = (p && p.videos) || [];
    var videosHtml;
    if (vids.length) {
      videosHtml = '<div class="media-videos">' + vids.map(function (v, k) {
        var dur = mediaDuracion_(v.duration);
        return '<button type="button" class="media-video' + (k === 0 ? ' media-video-grande' : '') + '" data-media-video="' + k + '">' +
          '<span class="media-video-img"><img src="https://i.ytimg.com/vi/' + encodeURIComponent(v.id) + '/' + (k === 0 ? 'hqdefault' : 'mqdefault') + '.jpg" alt="" loading="lazy" decoding="async"><span class="media-play" aria-hidden="true"></span>' +
            (dur ? '<span class="media-video-dur">' + dur + '</span>' : '') + '</span>' +
          '<span class="media-video-titulo">' + esc(v.title || ('Video ' + (k + 1))) + '</span>' +
        '</button>';
      }).join('') + '</div>';
    } else {
      videosHtml = '<p class="partido-media-vacio">No hay videos disponibles para este partido</p>';
    }
    var nFotos = (p && p.photos) || 0;
    var fotosHtml;
    if (nFotos) {
      var tiles = '';
      for (var i = 1; i <= nFotos; i++) {
        var esMas = (i === MEDIA_MOSAICO_ && nFotos > MEDIA_MOSAICO_);
        tiles += '<button type="button" class="media-tile' + (i === 1 ? ' media-tile-grande' : '') + (i > MEDIA_MOSAICO_ ? ' media-tile-extra' : '') + '" data-media-foto="' + i + '"' +
            (esMas ? ' data-media-expandir="1"' : '') + ' aria-label="' + (esMas ? 'Mostrar las ' + nFotos + ' fotos' : 'Ver foto ' + i + ' de ' + nFotos) + '">' +
          '<img src="' + esc(mediaFotoUrl_(media, p, i, i !== 1)) + '" alt="" loading="lazy" decoding="async">' +
          (esMas ? '<span class="media-tile-mas">+' + (nFotos - MEDIA_MOSAICO_ + 1) + '</span>' : '') +
        '</button>';
      }
      fotosHtml = '<div class="media-mosaico">' + tiles + '</div>' +
        (nFotos > MEDIA_MOSAICO_ ? '<button type="button" class="media-ver-menos" data-media-contraer="1">Mostrar menos</button>' : '');
    } else {
      fotosHtml = '<p class="partido-media-vacio">No hay fotos disponibles para este partido</p>';
    }
    return '<div class="partido-datos-card partido-media-col">' +
      '<div class="partido-card partido-media-bloque"><h3 class="media-titulo">Videos' + (vids.length ? '<span class="media-cuenta">' + vids.length + '</span>' : '') + '</h3>' + videosHtml + '</div>' +
      '<div class="partido-card partido-media-bloque media-fotos"><h3 class="media-titulo">Fotos' + (nFotos ? '<span class="media-cuenta">' + nFotos + '</span>' : '') + '</h3>' + fotosHtml + '</div>' +
    '</div>';
  }

  // Full-screen viewer: one shared overlay appended to <body> once (from
  // setupPartido_). state.visor is null while closed; while open, the
  // match sheet's own Left/Right "previous/next match" keys are ignored
  // (see setupPartido_'s keydown guard) so the arrows move through the
  // photos/videos instead.
  function setupMediaVisor_() {
    var visor = document.createElement('div');
    visor.id = 'media-visor';
    visor.className = 'media-visor';
    visor.hidden = true;
    visor.setAttribute('role', 'dialog');
    visor.setAttribute('aria-modal', 'true');
    visor.setAttribute('aria-label', 'Visor de fotos y videos');
    visor.innerHTML =
      '<div class="media-visor-barra">' +
        '<span class="media-visor-contador"></span>' +
        '<span class="media-visor-espacio"></span>' +
        '<a class="media-visor-yt" target="_blank" rel="noopener" hidden>Ver en YouTube</a>' +
        '<button type="button" class="media-visor-cerrar" aria-label="Cerrar">&times;</button>' +
      '</div>' +
      '<button type="button" class="media-visor-nav media-visor-prev" aria-label="Anterior">&#8249;</button>' +
      '<div class="media-visor-escenario"></div>' +
      '<button type="button" class="media-visor-nav media-visor-sig" aria-label="Siguiente">&#8250;</button>';
    document.body.appendChild(visor);
    visor.querySelector('.media-visor-cerrar').addEventListener('click', cerrarVisor_);
    visor.querySelector('.media-visor-prev').addEventListener('click', function () { moverVisor_(-1); });
    visor.querySelector('.media-visor-sig').addEventListener('click', function () { moverVisor_(1); });
    // Clicking the dark backdrop closes it (clicks on the photo/video itself don't).
    visor.addEventListener('click', function (e) {
      if (e.target === visor || e.target.classList.contains('media-visor-escenario')) cerrarVisor_();
    });
    // Phone swipe left/right.
    var x0 = null;
    visor.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    visor.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) moverVisor_(dx < 0 ? 1 : -1);
    });
    document.addEventListener('keydown', function (e) {
      if (!state.visor) return;
      if (e.key === 'Escape') { e.preventDefault(); cerrarVisor_(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); moverVisor_(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); moverVisor_(1); }
    });
    // One delegated listener for every preview tile/card on the match sheet.
    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-media-foto],[data-media-video],[data-media-contraer]');
      if (!t || !state.partidoMedia) return;
      e.preventDefault();
      var bloque = t.closest('.media-fotos');
      // "+N" tile: expand the grid in place (only while still collapsed;
      // once expanded it's a normal photo tile that opens the viewer).
      if (bloque && t.hasAttribute('data-media-expandir') && !bloque.classList.contains('media-expandido')) {
        bloque.classList.add('media-expandido');
        return;
      }
      if (t.hasAttribute('data-media-contraer')) {
        if (bloque) {
          bloque.classList.remove('media-expandido');
          if (bloque.getBoundingClientRect().top < 0) bloque.scrollIntoView({ block: 'start' });
        }
        return;
      }
      if (t.hasAttribute('data-media-foto')) abrirVisor_('foto', Number(t.getAttribute('data-media-foto')) - 1);
      else abrirVisor_('video', Number(t.getAttribute('data-media-video')));
    });
  }

  function abrirVisor_(tipo, idx) {
    var pm = state.partidoMedia;
    if (!pm) return;
    var total = tipo === 'foto' ? (pm.p.photos || 0) : (pm.p.videos || []).length;
    if (!total) return;
    state.visor = { tipo: tipo, idx: Math.max(0, Math.min(idx, total - 1)), total: total };
    var visor = document.getElementById('media-visor');
    visor.hidden = false;
    document.body.classList.add('visor-abierto');
    pintarVisor_();
    visor.querySelector('.media-visor-cerrar').focus();
  }

  function moverVisor_(d) {
    var v = state.visor;
    if (!v || v.total < 2) return;
    v.idx = (v.idx + d + v.total) % v.total;
    pintarVisor_();
  }

  function pintarVisor_() {
    var v = state.visor, pm = state.partidoMedia;
    var visor = document.getElementById('media-visor');
    if (!v || !pm || !visor) return;
    var escenario = visor.querySelector('.media-visor-escenario');
    var yt = visor.querySelector('.media-visor-yt');
    visor.querySelector('.media-visor-contador').textContent = (v.idx + 1) + ' / ' + v.total;
    visor.classList.toggle('media-visor-unico', v.total < 2);
    if (v.tipo === 'foto') {
      escenario.innerHTML = '<img class="media-visor-foto" src="' + esc(mediaFotoUrl_(pm.media, pm.p, v.idx + 1, false)) + '" alt="Foto ' + (v.idx + 1) + ' de ' + v.total + '">';
      yt.hidden = true;
      // Preload the neighbours so the arrows feel instant.
      [(v.idx + 1) % v.total, (v.idx - 1 + v.total) % v.total].forEach(function (k) {
        var img = new Image();
        img.src = mediaFotoUrl_(pm.media, pm.p, k + 1, false);
      });
    } else {
      var vid = pm.p.videos[v.idx];
      escenario.innerHTML = '<div class="media-visor-video"><iframe src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(vid.id) + '?autoplay=1&amp;rel=0" title="' + esc(vid.title || 'Video') + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>' +
        '<p class="media-visor-titulo">' + esc(vid.title || '') + '</p>';
      yt.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(vid.id);
      yt.hidden = false;
    }
  }

  function cerrarVisor_() {
    var visor = document.getElementById('media-visor');
    if (!visor || !state.visor) return;
    state.visor = null;
    visor.hidden = true;
    document.body.classList.remove('visor-abierto');
    visor.querySelector('.media-visor-escenario').innerHTML = ''; // also stops a playing video
  }

  function renderPartido_(era, jornada) {
    var content = document.getElementById('partido-content');
    var anterior = document.getElementById('partido-anterior');
    var siguiente = document.getElementById('partido-siguiente');
    if (!content) return;
    // Set on <body>, not #section-partido or #partido-content — CSS
    // custom properties only cascade DOWN the DOM tree, and Daniel's
    // explicit ask ("EVERY PART OF THE BACKGROUND... EVERYTHING BELOW
    // THE BLACK NAV BAR") means the themed background has to reach
    // edge-to-edge, not just #section-partido's own box, which sits
    // inset inside <main>'s centered max-width column and never spans
    // the full viewport width. body[data-section="partido"] (that
    // attribute is set by activateSection_ on every navigation) is the
    // one full-bleed element both the background rule and this
    // property-source can share — see style.css.
    aplicarTemaPartido_(document.body, era);
    cerrarVisor_();
    state.partidoMedia = null;
    content.innerHTML = '<p class="detail-message">Cargando…</p>';
    if (anterior) anterior.disabled = true;
    if (siguiente) siguiente.disabled = true;
    state.partidoAnterior = null;
    state.partidoSiguiente = null;
    state.partidoActualEra = era;
    state.partidoActualJornada = jornada;

    Promise.all([fetchHistoryDetail(), fetchMedia_()])
      .then(function (res) {
        var historyData = res[0], media = res[1];
        var matchesByEra = allEraMatches_(historyData);
        var matches = matchesByEra[era] || [];
        var m = matches.filter(function (mm) { return mm.jornada === jornada; })[0];
        if (!m) {
          content.innerHTML = '<p class="detail-message">Partido no encontrado.</p>';
          document.title = 'Estuardos FC \u2014 Partido no encontrado';
          return;
        }
        document.title = 'Estuardos FC — ' + formatEraLabel_(era) + ' ' + jornada + ' vs ' + rivalLabel_(m.rival);

        var detail = buildPartidoDetalle_(era, historyData);
        var columnas = partidoColumnasHtml_(m, era, detail);

        // Home-page-style two-column layout (Stage 9 revision, flipped
        // from Inicio's own left/right order per Daniel's call): a
        // compact game-data card on the left (torneo/jornada as its
        // own header, Fecha/Hora/Cancha as titled stats -- a dash for
        // any of the three that's genuinely missing from RES), and the
        // score/lineup card on the right. No separate page title -- the
        // score bands right there already say the matchup.
        var torneo = torneoForEra_(era);
        // Season/matchday is now a page-level title above both cards
        // (Daniel's call - bigger font than the old in-card header),
        // not part of the game-data card itself. No "/" separator --
        // torneo keeps the header's own accent color, jornada renders
        // in plain white via its own span (Daniel's call).
        var encabezadoHtml = '<h2 class="partido-encabezado">' + (torneo ? esc(torneo) + ' ' : '') + esc(formatEraLabel_(era)) + ' ' +
          '<span class="partido-encabezado-jornada">' + esc(m.jornada) + '</span></h2>' +
          partidoMetaHtml_(era, m.jornada, m.fecha, m.hora, m.cancha, { sinJornada: true, conAnio: true, clase: 'partido-meta-hoja' });
        // Fecha/Hora/Cancha stacked one per row (plenty of vertical room
        // in this narrower card, no need to bunch them side by side), the
        // date spelled out in full ("Agosto 23, 2026") and the time given
        // a real AM/PM suffix -- both distinct from formatFechaCorta_/raw
        // m.hora, which stay as-is everywhere else (Resultados table etc.)
        // that still wants the compact form.
        // Right column: match media (Stage 11) -- compact preview; the
        // full-screen viewer opens from it (see setupMediaVisor_).
        var pMedia = mediaForMatch_(media, era, m);
        state.partidoMedia = pMedia ? { media: media, p: pMedia } : null;
        var datosHtml = partidoMediaColHtml_(media, pMedia);
        // Marcador lives INSIDE the left column next to the lineup grid,
        // same as Ultimo Partido's own renderUltimoPartido_ -- so the
        // colored bands only span the lineup-photos column's width, not
        // the full card, and the cancha graphic on the right starts at
        // the same top instead of being pushed down below a full-width
        // band.
        var marcadorCardHtml = '<div class="partido-card partido-marcador-card">' +
          '<div class="partido-columnas">' +
            '<div class="partido-col">' + partidoMarcadorHtml_(m) + columnas.colIzquierda + '</div>' +
            '<div class="partido-col partido-col-cancha">' + columnas.colDerecha + '</div>' +
          '</div>' +
        '</div>';
        // Same left/right split as Inicio (score+lineup wide on the
        // left, compact game-data card narrow on the right, per
        // Daniel's call) -- marcadorCardHtml first, datosHtml second.
        content.innerHTML = encabezadoHtml + '<div class="partido-grid">' + marcadorCardHtml + datosHtml + '</div>';

        // Prev/Next flow freely across season boundaries — one flat
        // chronological list across every era (allMatchesFlat_), not
        // scoped to this one era, per Daniel's own call.
        var flat = allMatchesFlat_(historyData);
        var idx = -1;
        for (var i = 0; i < flat.length; i++) {
          if (flat[i].era === era && flat[i].jornada === jornada) { idx = i; break; }
        }
        state.partidoAnterior = idx > 0 ? flat[idx - 1] : null;
        state.partidoSiguiente = (idx !== -1 && idx < flat.length - 1) ? flat[idx + 1] : null;
        if (anterior) anterior.disabled = !state.partidoAnterior;
        if (siguiente) siguiente.disabled = !state.partidoSiguiente;
      })
      .catch(function (err) {
        content.innerHTML = '<p class="detail-message">No se pudo cargar el detalle histórico.</p>';
        console.error(err);
      });
  }

  // Shared by every way of reaching the match-sheet page — Resultados
  // table rows, Records match-mentions (main tab and per-profile), and
  // Prev/Next on the page itself. Same three-step pattern as
  // irAPerfil_: remember the origin section (skipped when already on
  // "partido", so Prev/Next and a jugador-link round trip from the
  // sheet don't lose the ORIGINAL origin), set the shareable hash,
  // render + activate immediately rather than waiting on hashchange.
  function irAPartido_(era, jornada) {
    var activePanel = document.querySelector('.section-panel.active');
    var activeName = activePanel && activePanel.id.replace(/^section-/, '');
    if (activeName && activeName !== 'partido') state.partidoOrigen = activeName;
    location.hash = 'partido/' + encEra_(era) + '/' + encodeURIComponent(jornada);
    renderPartido_(era, jornada);
    activateSection_('partido');
  }

  /** Season stepping buttons (previous/next) next to a season <select> --
   * the Resultados page and Individuales, same look as the match sheet's
   * prev/next. The selects list newest first, so "anterior" (older) moves
   * DOWN the list. In Individuales the first option is "Todas las
   * temporadas" (index 0): stepping is disabled there, and the newest
   * season (index 1) can't go "siguiente". Stepping just sets the select
   * and fires its own 'change' handler, so every existing code path runs. */
  var _seasonNavs_ = [];
  function updateSeasonNavs_() {
    _seasonNavs_.forEach(function (n) {
      var sel = document.getElementById(n.select), prev = document.getElementById(n.prev), next = document.getElementById(n.next);
      if (!sel || !prev || !next) return;
      var i = sel.selectedIndex, last = sel.options.length - 1;
      var todas = n.hasAll && sel.value === '__all__';
      var first = n.hasAll ? 1 : 0;
      prev.disabled = todas || i >= last || i < 0;
      next.disabled = todas || i <= first;
    });
  }
  // Left/Right arrow keys step through seasons on Resultados and on
  // Individuales, same guards as the match sheet's own arrow keys (no
  // modifiers, ignored while typing in a field). One document-level
  // listener, registered once; it just clicks the visible page's own
  // prev/next button, so the disabled states (ends, "Todas") apply.
  document.addEventListener('keydown', function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    var tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea' || (document.activeElement && document.activeElement.isContentEditable)) return;
    var sec = document.body.dataset.section, ids = null;
    if (sec === 'resultados') ids = ['resultados-temp-anterior', 'resultados-temp-siguiente'];
    else if (sec === 'estadisticas') {
      var hist = document.querySelector('#estadisticas-subnav .tab-btn[data-tab="historial"]');
      if (hist && hist.classList.contains('active')) ids = ['individuales-temp-anterior', 'individuales-temp-siguiente'];
    }
    if (!ids) return;
    var btn = document.getElementById(e.key === 'ArrowLeft' ? ids[0] : ids[1]);
    if (!btn) return;
    e.preventDefault();
    if (!btn.disabled) btn.click();
  });

  function setupSeasonNav_(selectId, prevId, nextId, hasAll) {
    var sel = document.getElementById(selectId), prev = document.getElementById(prevId), next = document.getElementById(nextId);
    if (!sel || !prev || !next) return;
    function step(delta) {
      var i = sel.selectedIndex + delta;
      if (i < (hasAll ? 1 : 0) || i > sel.options.length - 1) return;
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      updateSeasonNavs_();
    }
    prev.addEventListener('click', function () { step(1); });
    next.addEventListener('click', function () { step(-1); });
    sel.addEventListener('change', updateSeasonNavs_);
    _seasonNavs_.push({ select: selectId, prev: prevId, next: nextId, hasAll: hasAll });
    updateSeasonNavs_();
  }

  function setupPartido_() {
    setupMediaVisor_();
    var volver = document.getElementById('partido-volver');
    if (volver) {
      volver.addEventListener('click', function () {
        var destino = state.partidoOrigen || 'inicio';
        // "perfil" isn't a valid bare hash (a real profile hash needs
        // the playerId, #jugador/<id>) -- rebuild it directly from the
        // still-current perfilPlayerId rather than setting an invalid
        // "#perfil" hash, which routeFromHash_ can't resolve and used
        // to bounce back to Jugadores instead (the reported bug).
        // Deliberately NOT going through irAPerfil_ here -- that would
        // stomp state.perfilOrigen with "partido" (still the active
        // section at this exact moment), losing the profile's own
        // original Volver destination.
        if (destino === 'perfil' && state.perfilPlayerId) {
          location.hash = 'jugador/' + encodeURIComponent(state.perfilPlayerId);
          renderPerfil(state.perfilPlayerId);
          activateSection_('perfil');
          return;
        }
        activateSection_(destino);
        syncHash_();
      });
    }
    var anterior = document.getElementById('partido-anterior');
    if (anterior) {
      anterior.addEventListener('click', function () {
        if (state.partidoAnterior) irAPartido_(state.partidoAnterior.era, state.partidoAnterior.jornada);
      });
    }
    var siguiente = document.getElementById('partido-siguiente');
    if (siguiente) {
      siguiente.addEventListener('click', function () {
        if (state.partidoSiguiente) irAPartido_(state.partidoSiguiente.era, state.partidoSiguiente.jornada);
      });
    }
    // Left/Right arrow keys drive the same Anterior/Siguiente navigation
    // as the on-screen buttons — a single document-level listener
    // (setupPartido_ only runs once, at init, so this never double-
    // registers), scoped to only fire while the match-sheet section is
    // actually the active one (body[data-section="partido"], set by
    // activateSection_ on every nav — see the Stage 9 theming code's own
    // use of this same attribute). Ignored while focus is in a form
    // field (input/select/textarea) or a contentEditable element, so
    // typing elsewhere on the page (e.g. a future search box) is never
    // hijacked by this.
    document.addEventListener('keydown', function (e) {
      if (document.body.dataset.section !== 'partido') return;
      if (state.visor) return; // the media viewer owns the arrow keys while open
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' || (document.activeElement && document.activeElement.isContentEditable)) return;
      if (e.key === 'ArrowLeft') {
        if (state.partidoAnterior) { e.preventDefault(); irAPartido_(state.partidoAnterior.era, state.partidoAnterior.jornada); }
      } else if (e.key === 'ArrowRight') {
        if (state.partidoSiguiente) { e.preventDefault(); irAPartido_(state.partidoSiguiente.era, state.partidoSiguiente.jornada); }
      }
    });
  }

  function setupPerfil() {
    setupPerfilStatSelector_();
    setupLideresSelectors_();
    setupPerfilGraficaSelector_();
    wirePlantelGridClicks_('plantel-grid');
    wirePlantelGridClicks_('plantel-grid-ex');
    var volver = document.getElementById('perfil-volver');
    if (volver) {
      volver.addEventListener('click', function () {
        // Returns to whichever section the user actually arrived from
        // (see perfilOrigen, set in irAPerfil_) rather than always
        // Jugadores — profiles are now reachable from many places
        // (Inicio, Individuales, Récords, Alineaciones...). Deliberately
        // does NOT reset which Jugadores sub-tab is active (unlike the
        // nav-bar click, see setupSections) — someone who opened a
        // former member's profile from Miembros Previos should land
        // back on Miembros Previos, not get bounced to Plantel Actual.
        var destino = state.perfilOrigen || 'inicio';
        // Same fix, mirrored: "partido" isn't a valid bare hash either
        // (needs era+jornada) -- rebuild it from partidoActualEra/
        // Jornada rather than setting an invalid "#partido" hash.
        // Deliberately NOT going through irAPartido_ (would stomp
        // partidoOrigen with "perfil", still active at this moment).
        if (destino === 'partido' && state.partidoActualEra && state.partidoActualJornada) {
          location.hash = 'partido/' + encEra_(state.partidoActualEra) + '/' + encodeURIComponent(state.partidoActualJornada);
          renderPartido_(state.partidoActualEra, state.partidoActualJornada);
          activateSection_('partido');
          return;
        }
        activateSection_(destino);
        syncHash_();
      });
    }
    window.addEventListener('hashchange', routeFromHash_);
    if (location.hash) routeFromHash_();
  }

  // ---------------- URLs (hash routing) ----------------
  // Every page, sub-tab and page-changing control has its own shareable,
  // refresh-safe URL. GitHub Pages has no server-side routing, so these
  // are hash URLs (the existing #jugador/<id> and #partido/<era>/<jornada>
  // links keep working unchanged):
  //   #inicio                      #historia[?tipo=Portero]
  //   #jugadores/actual | previos
  //   #resultados[?era=<era>&vista=alineaciones]   (era omitted = current season)
  //   #estadisticas/equipo
  //   #estadisticas/individuales[?stat=GOL&era=<era>&detalle=1&q=<texto>]
  //   #estadisticas/lideres[?stat=AST]
  //   #estadisticas/records        #estadisticas/otras
  //   #jugador/<id>[?stat=GOL&grafica=PA_PI]
  //   #partido/<era>/<jornada>
  // Query values appear only when they differ from the default, so the
  // default view of each page has the shortest URL. The URL is produced
  // by buildHash_() from the live UI state (single source of truth) and
  // read back by routeFromHash_().

  var SECTION_HASHES_ = ['inicio', 'resultados', 'estadisticas', 'jugadores', 'historia', 'viajes'];
  // URL slug <-> internal tab id (Estadísticas)
  var ESTAD_SLUG_TO_TAB_ = { equipo: 'temporada', individuales: 'historial', records: 'records', lideres: 'lideres', otras: 'otras' };
  var ESTAD_TAB_TO_SLUG_ = { temporada: 'equipo', historial: 'individuales', records: 'records', lideres: 'lideres', otras: 'otras' };

  function activeSubTab_(navSel, attr) {
    var b = document.querySelector(navSel + ' .tab-btn.active');
    return b ? b.dataset[attr] : null;
  }

  /** The season Resultados opens on by default: the current one. */
  function currentEraValue_() {
    var d = state.data;
    return (d && d.currentSeason && d.currentSeason.era) || '';
  }

  /** Builds the canonical hash (no leading '#') for what's on screen now. */
  function buildHash_() {
    var section = document.body.dataset.section || 'inicio';
    var params = [];
    function add(k, v) { params.push(k + '=' + encodeURIComponent(v).replace(/%2F/gi, '/')); }
    var path;
    if (section === 'perfil') {
      if (!state.perfilPlayerId) return state.perfilNoEncontrado ? 'jugador/' + encodeURIComponent(state.perfilNoEncontrado) : 'jugadores/actual';
      path = 'jugador/' + encodeURIComponent(state.perfilPlayerId);
      if (state.perfilStat !== 'BALANCE') add('stat', state.perfilStat);
      if (state.perfilGrafica !== 'GOL_AST') add('grafica', state.perfilGrafica);
    } else if (section === 'partido') {
      if (!state.partidoActualEra) return 'inicio';
      path = 'partido/' + encEra_(state.partidoActualEra) + '/' + encodeURIComponent(state.partidoActualJornada);
    } else if (section === 'jugadores') {
      path = 'jugadores/' + (activeSubTab_('#jugadores-subnav', 'jtab') || 'actual');
    } else if (section === 'resultados') {
      path = 'resultados';
      if (state.teamEra !== currentEraValue_()) add('era', state.teamEra);
      if (state.teamView !== 'resultados') add('vista', state.teamView);
      if (state.teamRecientes) add('orden', 'recientes');
    } else if (section === 'estadisticas') {
      var tab = activeSubTab_('#estadisticas-subnav', 'tab') || 'temporada';
      path = 'estadisticas/' + (ESTAD_TAB_TO_SLUG_[tab] || 'equipo');
      if (tab === 'historial') {
        if (state.stat !== 'BALANCE') add('stat', state.stat);
        if (state.era !== '__all__') add('era', state.era);
        if (state.detail) add('detalle', '1');
        if (state.search) add('q', state.search);
      } else if (tab === 'lideres') {
        if (state.lideresStat !== 'GOL') add('stat', state.lideresStat);
      }
    } else if (section === 'historia') {
      path = 'historia';
      if (historiaJerseyTipo_ !== 'Jugador') add('tipo', historiaJerseyTipo_);
    } else {
      path = section;
    }
    return path + (params.length ? '?' + params.join('&') : '');
  }

  /** Reflects the current UI state in the URL. pushState for navigation
   * (back goes to the previous page/tab), replaceState for filter-style
   * controls (back doesn't have to unwind every dropdown change).
   * Neither fires hashchange, so nothing re-renders. */
  /** Estadísticas and Jugadores have sub-tabs: the browser tab / history title names the open one. (Other pages keep their own titles.) */
  var TITULOS_SUBTABS_ = {
    estadisticas: { temporada: 'Equipo', historial: 'Individuales', lideres: 'Líderes', records: 'Récords', otras: 'Otras' },
    jugadores: { actual: 'Plantel Actual', previos: 'Miembros Previos' }
  };
  function actualizarTituloSubtab_() {
    var section = document.body.dataset.section;
    var nombre = section === 'estadisticas'
      ? TITULOS_SUBTABS_.estadisticas[activeSubTab_('#estadisticas-subnav', 'tab')]
      : section === 'jugadores' ? TITULOS_SUBTABS_.jugadores[activeSubTab_('#jugadores-subnav', 'jtab')] : null;
    if (nombre && SECTION_TITLES_[section]) document.title = SECTION_TITLES_[section].replace(/ — (.*)$/, ' — $1: ') + nombre;
  }

  function syncHash_(replace) {
    actualizarTituloSubtab_();
    var h = '#' + buildHash_();
    if (h === location.hash) return;
    try {
      history[replace ? 'replaceState' : 'pushState'](null, '', h);
    } catch (e) {
      location.hash = h; // fall back (e.g. sandboxed iframe) — hashchange re-applies the same state, harmless
    }
  }

  function parseHash_() {
    var raw = location.hash.replace(/^#/, '');
    var q = raw.indexOf('?');
    var path = q === -1 ? raw : raw.slice(0, q);
    var params = {};
    if (q !== -1) {
      raw.slice(q + 1).split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        var k = i === -1 ? kv : kv.slice(0, i);
        var v = i === -1 ? '' : kv.slice(i + 1);
        try { params[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { params[k] = v; }
      });
    }
    var segs = path.split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
    return { segs: segs, params: params };
  }

  function setSelectValue_(sel, value) {
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === value) { sel.value = value; return true; }
    }
    return false;
  }

  /** #jugador/<id> with an id that does not exist: show a short message instead of silently
   * keeping (or swapping in) another player's profile. The address is left as typed. */
  function mostrarPerfilNoEncontrado_(playerId) {
    state.perfilPlayerId = null;
    state.perfilNombre = null;
    state.perfilNoEncontrado = playerId;
    document.getElementById('section-perfil').classList.add('no-encontrado');
    document.getElementById('perfil-no-encontrado').hidden = false;
    activateSection_('perfil');
    document.title = 'Estuardos FC \u2014 Jugador no encontrado';
  }

  /** Reads the hash and puts the whole UI into that state. Used on first
   * load (deep links / refresh) and on hashchange (back/forward, edited
   * URL). Everything it sets is idempotent, and it ends by canonicalizing
   * the URL (replace) so e.g. a bare #estadisticas becomes
   * #estadisticas/equipo. */
  function routeFromHash_() {
    var r = parseHash_();
    var seg0 = r.segs[0], p = r.params, data = state.data;
    if (!data) return;

    if (seg0 === 'partido' && r.segs.length >= 3) {
      // The jornada is always the last segment; the era is everything before it, so a hand-typed
      // #partido/2026/27/J21 (unescaped slash in the season) resolves like #partido/2026%2F27/J21.
      renderPartido_(r.segs.slice(1, -1).join('/'), r.segs[r.segs.length - 1]);
      activateSection_('partido');
    } else if (seg0 === 'jugador' && r.segs[1] && !(data.jugadores || {})[r.segs[1]]) {
      mostrarPerfilNoEncontrado_(r.segs[1]);
    } else if (seg0 === 'jugador' && r.segs[1]) {
      renderPerfil(r.segs[1]);
      activateSection_('perfil');
      var nombre = state.perfilNombre;
      if (nombre && /^(GOL|AST|PA|PI)$/.test(p.stat || '')) {
        state.perfilStat = p.stat;
        document.querySelectorAll('#perfil-stat-selector .stat-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.stat === p.stat); });
        renderPerfilStatsView_(state.perfilPlayerId, nombre);
      }
      if (nombre && /^(GOL_AST|PA_PI)$/.test(p.grafica || '')) {
        state.perfilGrafica = p.grafica;
        document.querySelectorAll('#perfil-grafica-selector .stat-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.grafica === p.grafica); });
        renderPerfilGrafica_(state.perfilPlayerId, nombre);
      }
    } else if (seg0 === 'resultados' || (seg0 === 'estadisticas' && (!r.segs[1] || r.segs[1] === 'equipo') && p.era && p.era !== '__all__')) {
      // (The second form is the old #estadisticas/equipo?era=... link.)
      var resSel = document.getElementById('team-era-filter');
      var resEra = p.era && setSelectValue_(resSel, p.era) ? p.era : currentEraValue_();
      resSel.value = resEra;
      state.teamEra = resEra;
      state.teamView = p.vista === 'alineaciones' ? 'alineaciones' : 'resultados';
      state.teamRecientes = p.orden === 'recientes';
      activateSection_('resultados');
    } else if (seg0 === 'jugadores') {
      activateSection_('jugadores');
      activateJugadoresTab_(r.segs[1] === 'previos' ? 'previos' : 'actual');
    } else if (seg0 === 'viajes') {
      activateSection_('viajes');
    } else if (seg0 === 'historia') {
      activateSection_('historia');
      var tipo = p.tipo === 'Portero' ? 'Portero' : 'Jugador';
      if (tipo !== historiaJerseyTipo_) {
        historiaJerseyTipo_ = tipo;
        document.querySelectorAll('#jerseys-tipo-selector .stat-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.tipo === tipo); });
        renderJerseys_();
      }
    } else if (seg0 === 'estadisticas') {
      activateSection_('estadisticas');
      // Bare #estadisticas (older links, or any code path that sets just
      // the section) keeps whichever sub-tab is already showing.
      var tab = ESTAD_SLUG_TO_TAB_[r.segs[1]] || activeSubTab_('#estadisticas-subnav', 'tab') || 'temporada';
      if (tab === 'temporada') {
        activateEstadisticasTab_(tab);
        renderEquipo();
      } else if (tab === 'historial') {
        var eraSel = document.getElementById('era-filter');
        var hEra = p.era && setSelectValue_(eraSel, p.era) ? p.era : '__all__';
        eraSel.value = hEra;
        state.era = hEra;
        updateStatButtonAvailability_(data);
        var stat = /^(GOL|AST|PA|PI)$/.test(p.stat || '') ? p.stat : 'BALANCE';
        state.stat = stat;
        document.querySelectorAll('#stat-selector .stat-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.stat === stat); });
        document.getElementById('stat-title').innerHTML = statTitleHtml_(stat);
        state.detail = p.detalle === '1';
        document.getElementById('detail-toggle').checked = state.detail;
        updateDetailToggleAvailability_();
        var search = document.getElementById('player-search');
        search.value = p.q || '';
        state.search = (p.q || '').trim().toLowerCase();
        activateEstadisticasTab_(tab);
        renderLeaderboard();
      } else {
        if (tab === 'lideres') {
          var lStat = /^(GOL|AST|PA|PI)$/.test(p.stat || '') ? p.stat : 'GOL';
          if (lStat !== state.lideresStat) { state.lideresStat = lStat; renderLideresBoxes_(); }
        }
        activateEstadisticasTab_(tab);
      }
    } else if (seg0 === 'inicio' || SECTION_HASHES_.indexOf(seg0) !== -1) {
      activateSection_('inicio');
    } else if (document.getElementById('section-perfil').classList.contains('active')) {
      activateSection_('jugadores');
    } else if (document.getElementById('section-partido').classList.contains('active')) {
      activateSection_(state.partidoOrigen || 'inicio');
    } else {
      return; // unknown/empty hash — leave the page as it is
    }
    syncHash_(true);
  }

  /** Looks a player up by playerId (data.jugadores/datos/logros are all
   * keyed by playerId — a direct lookup, no scan needed) and fills in
   * every part of the profile: photo, name, current dorsal, birthday,
   * debut, badges (Logros), and all-time GOL/AST/PA/PI totals (read
   * straight off the same data.stats.<STAT>.players[].total every
   * leaderboard already uses — a player's career total IS their
   * all-time total, no separate aggregation needed; those blocks are
   * still Nombre-keyed at the source, see nombreToPlayerId_'s comment). */
  function renderPerfil(playerId) {
    var data = state.data;
    if (!data) return;
    // Direct lookup now that jugadores is keyed by PlayerID — no more
    // scanning for a matching playerId. This is also what actually
    // fixes two players sharing a Nombre (e.g. two former players both
    // called "Diego") from clobbering each other's profile: each
    // playerId always resolves to its own distinct entry, regardless of
    // what Nombre either of them displays.
    var jugadores = data.jugadores || {};
    var info = jugadores[playerId];
    if (!info) return;
    var nombre = info.nombre;

    var datos = (data.datos && data.datos[playerId]) || {};
    var badges = (data.logros && data.logros[playerId]) || [];
    // A current player's dorsal is currentEra's own — a former member
    // has no entry there by definition, so this falls back to the same
    // Datos!Dorsal-first lookup the Miembros Previos grid uses. Some
    // former players still have nothing recorded anywhere (pre-2017
    // departures with no Datos!Dorsal entered yet either) —
    // formerPlayerDorsal_ returns undefined for them and the field
    // below is simply left blank.
    var dorsal = info.activo
      ? (info.dorsalByEra && info.dorsalByEra[data.currentEra])
      : formerPlayerDorsal_(playerId, info);

    // images/fotos-perfiles — a dedicated, era-accurate photo set (see
    // the era-accurate match-sheet photos feature below for the
    // PXXX-TYYY.jpg/default-TYYY.jpg files that feature uses from this
    // same directory). Perfil specifically uses each player's own
    // PXXX-perfil.jpg — a single, Daniel-curated "best current likeness"
    // photo per player, independent of any era — rather than resolving
    // an era-accurate one, since there's no one "current match" context
    // on this page to pick an era from. A plain headshot set, distinct
    // from Plantel's (images/fotos-plantel/), which has dorsal/name
    // baked into the graphic itself — this page renders that text
    // itself instead.
    document.title = 'Estuardos FC — ' + nombre;
    // Reset both the photo and its placeholder to their default visible/
    // hidden state before setting the new src — otherwise switching from
    // a player whose photo failed to load straight to one whose photo
    // loads fine would leave the PREVIOUS placeholder still showing
    // (its hidden flag only ever gets flipped back by onerror, which
    // won't fire again for an already-broken src that isn't changing).
    document.getElementById('perfil-foto').hidden = false;
    document.getElementById('perfil-foto-placeholder').hidden = true;
    document.getElementById('perfil-foto-placeholder').textContent = nombre;
    document.getElementById('perfil-foto').src = 'images/fotos-perfiles/' + playerId + '-perfil.jpg';
    document.getElementById('perfil-foto').alt = nombre;
    document.getElementById('perfil-dorsal').textContent =
      (dorsal !== undefined && dorsal !== null && dorsal !== '') ? dorsal : '';
    document.getElementById('perfil-nombre').textContent = nombre;
    // Full name — omitted entirely (not just left blank) when it hasn't
    // been entered, same "incomplete data" case Daniel called out for
    // most former players.
    document.getElementById('perfil-nombre-completo').hidden = !datos.nombreCompleto;
    document.getElementById('perfil-nombre-completo').textContent = datos.nombreCompleto || '';
    // Label text ("Debut", "Cumpleaños") lives in the HTML itself — only
    // the value span is touched here. Debut still hides its whole row
    // when missing (nothing meaningful to show in its place). Cumpleaños
    // instead always shows the row with a dash standing in for a missing
    // date — per Daniel's own call, since most former players are
    // missing this specific field and a fully-hidden row read as more
    // "broken" than informative there.
    document.getElementById('perfil-debut-row').hidden = !datos.debut;
    document.getElementById('perfil-debut').textContent = datos.debut || '';
    // Upgrade the debut year to the exact date of the first recorded game
    // once the full match history is in (falls back to the year as-is).
    state.perfilDebutReq = playerId;
    fetchHistoryDetail().then(function (historyData) {
      if (state.perfilDebutReq !== playerId) return;
      var iso = firstGameDate_(historyData, playerId);
      if (!iso) return;
      document.getElementById('perfil-debut-row').hidden = false;
      document.getElementById('perfil-debut').textContent = formatFechaMeta_(iso, true).replace(/, (\d{4})$/, ' de $1');
    }).catch(function () { /* keep the year */ });
    var nTorneos = torneosParticipadosCount_(playerId);
    document.getElementById('perfil-torneos-row').hidden = !nTorneos;
    document.getElementById('perfil-torneos').textContent = nTorneos || '';
    document.getElementById('perfil-cumple-row').hidden = false;
    document.getElementById('perfil-cumple').textContent = datos.cumpleanos ? formatCumpleanos_(datos.cumpleanos) : '–';

    // Social links — one icon per site, shown only when that player has
    // a real handle entered in Datos (see socialHandle_ in
    // dashboard_export.gs); no account, no icon. Same icon assets and
    // URL domains as the footer's own team-account links.
    var socialLinks = [];
    if (datos.instagram) socialLinks.push({ href: 'https://www.instagram.com/' + encodeURIComponent(datos.instagram), icon: 'instagram.png', label: 'Instagram' });
    if (datos.twitter) socialLinks.push({ href: 'https://x.com/' + encodeURIComponent(datos.twitter), icon: 'twitter.png', label: 'Twitter' });
    document.getElementById('perfil-social').innerHTML = socialLinks.map(function (s) {
      return '<a href="' + esc(s.href) + '" target="_blank" rel="noopener noreferrer"><img src="images/social/' + s.icon + '" alt="' + esc(s.label) + '"></a>';
    }).join('');

    // Nivel ascending, then Temporada ascending — Daniel's own Logros
    // column (e.g. every Nivel-1 "Miembro Fundador" before any Nivel-2
    // "Campeón Recopa", oldest season first within the same Nivel). A
    // badge with no Nivel entered yet (null) sorts to the very end
    // rather than being guessed into a position.
    var badgesSorted = badges.slice().sort(function (a, b) {
      var na = (a.nivel === null || a.nivel === undefined) ? Infinity : a.nivel;
      var nb = (b.nivel === null || b.nivel === undefined) ? Infinity : b.nivel;
      if (na !== nb) return na - nb;
      return String(a.temporada || '').localeCompare(String(b.temporada || ''));
    });

    // No badges at all (common for former members, especially anyone
    // from before Logros started being tracked) — leave the section
    // empty rather than a "Sin insignias todavía." placeholder box, per
    // Daniel's own call. .insignias-grid has no margin/padding of its
    // own when empty, so this collapses cleanly with no leftover gap.
    var insigniasWrap = document.getElementById('perfil-insignias');
    if (!badgesSorted.length) {
      insigniasWrap.innerHTML = '';
    } else {
      insigniasWrap.innerHTML = badgesSorted.map(function (b) {
        var icon = b.imagen
          ? '<img src="images/insignias/' + esc(b.imagen) + '" alt="' + esc(b.insignia) + '" loading="lazy">'
          : '<div class="insignia-placeholder">' + esc(b.insignia) + '</div>';
        return '<div class="insignia-card">' + icon +
          '<div class="insignia-label">' + esc(b.insignia) + '</div>' +
          '<div class="insignia-temporada">' + esc(b.temporada ? ((torneoForEra_(b.temporada) ? torneoForEra_(b.temporada) + ' ' : '') + formatEraLabel_(b.temporada)) : '') + '</div></div>';
      }).join('');
    }

    // Tarjetas — collectible-card images, one per year a player had a
    // card designed (not necessarily every year they played — Daniel
    // only designs these when he gets to it). images/fotos-tarjetas,
    // PXXX-YYYY.jpg (a YEAR, not a theme code, since a player who
    // joined mid-era can have a card for just the one calendar year
    // they were actually around for — that's the whole reason this
    // uses Año instead of reusing temaCodigoForEra_ like the
    // era-accurate match-sheet photos feature does). Driven by
    // tarjetas.json (data.tarjetas), generated at deploy time from the
    // files actually present in images/fotos-tarjetas/, so there's no
    // "guess and check" probing here and nothing to maintain in the
    // Sheet. A player with no files there (common — most players won't have designed cards yet) gets the
    // whole section hidden, heading included, rather than an empty
    // "Tarjetas" label with nothing under it.
    var tarjetaAnios = ((data.tarjetas && data.tarjetas[playerId]) || []).slice().sort(function (a, b) { return a - b; });
    var tarjetasHeading = document.getElementById('perfil-tarjetas-heading');
    var tarjetasWrap = document.getElementById('perfil-tarjetas');
    if (!tarjetaAnios.length) {
      tarjetasHeading.hidden = true;
      tarjetasWrap.innerHTML = '';
    } else {
      tarjetasHeading.hidden = false;
      // A repeated year = a 2nd (3rd...) card the same calendar year: the
      // first keeps PXXX-YYYY.jpg, the next ones are PXXX-YYYY-2.jpg,
      // -3.jpg, ... (the manifest keeps repeats, one entry per file).
      // Displayed by year, then by suffix.
      var anioVisto = {};
      tarjetasWrap.innerHTML = tarjetaAnios.map(function (anio) {
        anioVisto[anio] = (anioVisto[anio] || 0) + 1;
        var src = 'images/fotos-tarjetas/' + playerId + '-' + anio + (anioVisto[anio] > 1 ? '-' + anioVisto[anio] : '') + '.jpg';
        return '<div class="tarjeta-card">' +
          '<img src="' + esc(src) + '" alt="' + esc(nombre) + ' ' + anio + '" loading="lazy" ' +
          'onerror="this.closest(\'.tarjeta-card\').hidden=true;">' +
          '<div class="tarjeta-anio">' + anio + '</div></div>';
      }).join('');
    }

    // Every fresh profile load resets back to BALANCE — switching
    // players while a GOL chart is showing would otherwise carry that
    // selection over to someone whose GOL history looks completely
    // different, with no visual cue anything changed underneath them.
    state.perfilPlayerId = playerId;
    state.perfilNoEncontrado = null;
    document.getElementById('section-perfil').classList.remove('no-encontrado');
    document.getElementById('perfil-no-encontrado').hidden = true;
    state.perfilNombre = nombre;
    state.perfilStat = 'BALANCE';
    state.perfilGrafica = 'GOL_AST';
    delete state.sorts.perfilStats; // a new profile starts from the default order of its tables
    delete state.sorts.perfilDetail;
    state.perfilDetailRepaint = null;
    resetPerfilStatSelector_();
    resetPerfilGraficaSelector_();
    renderPerfilStatsView_(playerId, nombre);
    renderPerfilGrafica_(playerId, nombre);
    renderPerfilRecords_(playerId, nombre);
  }

  /** This player's own best single-season total for one stat (GOL/AST/
   * PA/PI), plus every era tied at that max - same shape/tie-sorting
   * as mostStatInSeasonRecord_ (team-wide leaders) but scoped to one
   * player's own row via statRowForPlayer_ (the playerId-first, Nombre-
   * fallback lookup already used everywhere else on this page, so two
   * players sharing a Nombre never cross-attribute records either).
   * hasData is false only when this player's row has no byEra entries
   * AT ALL for this stat (the stat was never tracked for them, e.g. an
   * AST record for someone who only ever played pre-2022/23) - a real
   * 0 total is still hasData: true, so it renders as "0" and never
   * "Sin datos" (Daniel's call). */
  function playerSeasonRecord_(stat, playerId, nombre) {
    var block = state.data.stats && state.data.stats[stat];
    var row = statRowForPlayer_(block, playerId, nombre);
    if (!row || !row.byEra || !Object.keys(row.byEra).length) return { hasData: false };
    var max = 0, best = [];
    Object.keys(row.byEra).forEach(function (era) {
      var n = Number(row.byEra[era]);
      if (isNaN(n)) return;
      if (n > max) { max = n; best = []; }
      if (n === max) best.push({ era: era });
    });
    return { hasData: true, max: max, entries: sortRecordEntriesRecentFirst_(best) };
  }

  /** This player's own best single-MATCH value for one stat (GOL/AST
   * only - PA/PI have no meaningful "in one match" magnitude, see the
   * caller). Same join logic as mostStatInMatchRecord_ (column ->
   * jornada -> that era's own RES match, for the rival/fecha label),
   * scoped to this one player's row per era via statRowForPlayer_. Same
   * hasData convention as playerSeasonRecord_ above - gated on the
   * SEASON block's byEra (not the match-level detail directly), since
   * an era with no season total for this player has nothing to look up
   * a match-level detail row against either. A player who does have
   * hasData but never once posted a nonzero match value (max stays 0,
   * entries stays empty) simply renders the bare "0" with no match
   * list under it - see renderPerfilRecordCard_. */
  function playerMatchRecord_(historyData, stat, playerId, nombre) {
    var seasonRow = statRowForPlayer_(state.data.stats && state.data.stats[stat], playerId, nombre);
    if (!seasonRow || !seasonRow.byEra || !Object.keys(seasonRow.byEra).length) return { hasData: false };
    var detailByEra = allEraStatDetail_(historyData, stat);
    var matchesByEra = allEraMatches_(historyData);
    var max = 0, best = []; // [{era, columnIdx}]
    Object.keys(detailByEra).forEach(function (era) {
      var block = detailByEra[era];
      var row = statRowForPlayer_(block, playerId, nombre);
      if (!row) return;
      (row.byMatch || []).forEach(function (v, idx) {
        var n = Number(v);
        if (!n || isNaN(n)) return;
        if (n > max) { max = n; best = []; }
        if (n === max) best.push({ era: era, columnIdx: idx });
      });
    });
    var entries = best.map(function (b) {
      var column = detailByEra[b.era].columns[b.columnIdx];
      var jornada = String(column.partido || '').split(' ')[0];
      var matches = matchesByEra[b.era] || [];
      var match = matches.filter(function (m) { return m.jornada === jornada; })[0];
      var label = match ? ('vs ' + rivalLabel_(match.rival) + ' (' + formatFechaCorta_(match.fecha) + ')') : column.partido;
      return { era: b.era, jornada: match ? jornada : null, matchLabel: label, _fecha: match && match.fecha };
    });
    return { hasData: true, max: max, entries: sortRecordEntriesRecentFirst_(entries) };
  }

  /** Fills one Perfil record card. Unlike the Récords tab's shared
   * renderRecordCard_ (which treats a falsy max as "no data" - fine
   * there, a team-wide record is never legitimately 0), this checks
   * record.hasData explicitly so a real 0 total still prints "0"
   * instead of being swallowed into "Sin datos" - the whole point of
   * this section (Daniel's call, see the Stage 9 chat). No name in
   * each tied entry (same style as the Récords tab's team-level cards,
   * which also have no name to show) - it's already this player's own
   * page. entries can be empty even with hasData: true (see
   * playerMatchRecord_) - the bare value then renders alone. */
  function renderPerfilRecordCard_(elId, record, entryHtml, teamMax, actual) {
    var el = document.getElementById(elId);
    if (!el) return;
    if (!record.hasData) {
      el.innerHTML = '<p class="detail-message">Sin datos.</p>';
      return;
    }
    // "Récord del equipo": this player's best equals the all-time best of
    // anyone (teamMax, same functions the Récords tab uses). Shared
    // records (ties) count for every holder; a 0 never qualifies.
    var esHistorico = teamMax != null && Number(record.max) > 0 && Number(record.max) === Number(teamMax);
    var tagHistorico = esHistorico ? ' <span class="record-historico">Récord del equipo</span>' : '';
    el.innerHTML = '<div class="record-highlight-value">' + esc(record.max) + tagHistorico + '</div>' +
      (record.entries && record.entries.length
        ? record.entries.map(function (e) { return '<div class="record-highlight-entry">' + entryHtml(e) + '</div>'; }).join('')
        : '') +
      (record.more ? '<div class="record-highlight-entry record-highlight-more">+' + esc(record.more) + ' más</div>' : '') +
      (actual !== null && actual !== undefined ? '<div class="racha-actual">Racha actual: <strong>' + esc(actual) + '</strong></div>' : '');
  }

  /** Renders the whole per-player Récords section (see renderPerfil).
   * Season-level cards (GOL/AST/PA/PI en una temporada) need only
   * data.stats, already loaded - rendered synchronously so they're on
   * screen immediately, same as the rest of the profile. The two
   * match-level cards (Goles/Asistencias en un Partido) need the
   * lazily-fetched historical match detail (same fetchHistoryDetail
   * cache the Récords tab and BALANCE view use) - shown as "Cargando…"
   * until that resolves. The state.perfilPlayerId guard on the fetch
   * callback matters here: a quick Volver or a second profile click
   * while this is still in flight must not paint a stale player's
   * match records onto whichever profile is showing by the time it
   * resolves. */
  var PERFIL_RACHA_STATS_ = ['GOL', 'AST', 'PA', 'PI'];
  var PERFIL_RACHA_IDS_ = ['perfil-racha-gol', 'perfil-racha-ast', 'perfil-racha-pa', 'perfil-racha-pi'];
  function renderPerfilRecords_(playerId, nombre) {
    renderPerfilRecordCard_('perfil-record-goles-temporada', playerSeasonRecord_('GOL', playerId, nombre), function (e) {
      return esc(formatEraLabel_(e.era));
    }, mostStatInSeasonRecord_('GOL').max);
    renderPerfilRecordCard_('perfil-record-asistencias-temporada', playerSeasonRecord_('AST', playerId, nombre), function (e) {
      return esc(formatEraLabel_(e.era));
    }, mostStatInSeasonRecord_('AST').max);
    renderPerfilRecordCard_('perfil-record-pa-temporada', playerSeasonRecord_('PA', playerId, nombre), function (e) {
      return esc(formatEraLabel_(e.era));
    });
    renderPerfilRecordCard_('perfil-record-pi-temporada', playerSeasonRecord_('PI', playerId, nombre), function (e) {
      return esc(formatEraLabel_(e.era));
    });

    PERFIL_RACHA_IDS_.concat(['perfil-record-goles-partido', 'perfil-record-asistencias-partido']).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.innerHTML = '<p class="detail-message">Cargando…</p>';
    });
    fetchHistoryDetail()
      .then(function (historyData) {
        if (state.perfilPlayerId !== playerId) return;
        renderPerfilRecordCard_('perfil-record-goles-partido', playerMatchRecord_(historyData, 'GOL', playerId, nombre), function (e) {
          return partidoLinkSpanHtml_(e, esc(formatEraLabel_(e.era)) + ' ' + esc(e.matchLabel));
        }, mostStatInMatchRecord_(historyData, 'GOL').max);
        renderPerfilRecordCard_('perfil-record-asistencias-partido', playerMatchRecord_(historyData, 'AST', playerId, nombre), function (e) {
          return partidoLinkSpanHtml_(e, esc(formatEraLabel_(e.era)) + ' ' + esc(e.matchLabel));
        }, mostStatInMatchRecord_(historyData, 'AST').max);
        PERFIL_RACHA_STATS_.forEach(function (stat, i) {
          // "Racha actual" only for players currently on the roster.
          var info = jugadorInfo_(nombre, playerId);
          var actual = (info && info.activo) ? currentStreakLength_(historyData, stat, playerId) : null;
          renderPerfilRecordCard_(PERFIL_RACHA_IDS_[i], playerStreakRecord_(historyData, stat, playerId), streakRangeLinkHtml_, individualStreaksRecord_(historyData, stat).max, actual);
        });
      })
      .catch(function (err) {
        if (state.perfilPlayerId !== playerId) return;
        console.error(err);
        PERFIL_RACHA_IDS_.concat(['perfil-record-goles-partido', 'perfil-record-asistencias-partido']).forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.innerHTML = '<p class="detail-message">No se pudo cargar el detalle histórico.</p>';
        });
      });
  }

  /** Finds one player's own row inside a stats block (data.stats.<STAT>),
   * preferring a playerId match (unambiguous even if two players share a
   * Nombre). Nombre matching is ONLY a fallback for a stat tab that
   * hasn't had a full rebuild (crearEstructura) since PlayerID was added
   * to it — detected by checking whether ANY row in the block carries a
   * playerId at all, not just whether THIS player's row does. A block
   * that IS playerId-aware but has no row for this specific playerId
   * means exactly what it looks like: this player has no real recorded
   * data for this stat (e.g. buildStatsJson_ omits players with an
   * entirely empty byEra) — falling back to Nombre there was the actual
   * bug (two players sharing a Nombre, e.g. two "Chente"s, silently
   * showed one player's real stats on the other's profile whenever the
   * other genuinely had none). */
  function statRowForPlayer_(block, playerId, nombre) {
    if (!block) return null;
    if (playerId) {
      var byId = block.players.filter(function (p) { return p.playerId === playerId; })[0];
      if (byId) return byId;
      var blockHasAnyPlayerId = block.players.some(function (p) { return !!p.playerId; });
      if (blockHasAnyPlayerId) return null;
    }
    var byNombre = block.players.filter(function (p) { return p.nombre === nombre; })[0];
    if (byNombre) return byNombre;
    var nn = normalizeNombre_(nombre);
    return block.players.filter(function (p) { return normalizeNombre_(p.nombre) === nn; })[0] || null;
  }

  /** BALANCE shows the existing table; GOL/AST/PA/PI each show that
   * one stat's own per-game grid instead (Stage 9 — see
   * renderPerfilStatDetailTable_) — same selector look, same .stat-btn
   * markup as the Estadísticas > Individuales tab, just scoped to its
   * own #perfil-stat-selector (see setupPerfilStatSelector_). The
   * GOL&AST/PA&PI charts that used to live behind this same selector
   * are now their own always-available Gráficas section below (see
   * renderPerfilGrafica_/setupPerfilGraficaSelector_) — a chart and a
   * table aren't mutually exclusive views of "the same tab" any more,
   * so they no longer share one piece of state. */
  // Legend for the PI grid's color codes (position per match).
  var POS_LEGEND_LABELS_ = [['POR', 'Portero'], ['DEF', 'Defensa'], ['MED', 'Medio'], ['DEL', 'Delantero'], ['SUP', 'Suplente']];
  function renderPerfilPosLegend_(show) {
    var el = document.getElementById('perfil-pos-legend');
    if (!el) return;
    el.hidden = !show;
    if (!show) return;
    el.innerHTML = POS_LEGEND_LABELS_.map(function (p) {
      var c = POSITION_COLORS_[p[0]];
      return '<span class="pos-legend-item"><span class="pos-legend-swatch" style="background:' + c.bg + '"></span>' +
        esc(p[1]) + '</span>';
    }).join('');
  }

  function renderPerfilStatsView_(playerId, nombre) {
    var isBalance = state.perfilStat === 'BALANCE';
    var titleEl = document.getElementById('perfil-stat-title');
    if (titleEl) titleEl.innerHTML = statTitleHtml_(state.perfilStat);
    document.getElementById('perfil-stats-wrap').hidden = !isBalance;
    document.getElementById('perfil-stat-detail-wrap').hidden = true; // renderPerfilStatDetailTable_ un-hides it once its (possibly async) data is ready
    document.getElementById('perfil-stat-detail-message').hidden = true;
    renderPerfilPosLegend_(state.perfilStat === 'PI');
    if (isBalance) {
      renderPerfilStatsTable_(playerId, nombre);
    } else {
      renderPerfilStatDetailTable_(playerId, nombre, state.perfilStat);
    }
  }

  function setupPerfilStatSelector_() {
    var wrap = document.getElementById('perfil-stat-selector');
    if (!wrap) return;
    wrap.addEventListener('click', function (e) {
      var btn = e.target.closest('.stat-btn');
      if (!btn) return;
      wrap.querySelectorAll('.stat-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.perfilStat = btn.dataset.stat;
      if (state.perfilNombre) renderPerfilStatsView_(state.perfilPlayerId, state.perfilNombre);
      syncHash_(true);
    });
  }

  function resetPerfilStatSelector_() {
    var wrap = document.getElementById('perfil-stat-selector');
    if (!wrap) return;
    wrap.querySelectorAll('.stat-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.stat === 'BALANCE');
    });
  }

  /** Gráficas section (Stage 9) — GOL&AST / PA&PI, the same two-line
   * charts BALANCE's old sibling tabs used to show, just decoupled from
   * the Estadísticas selector above (see renderPerfilStatsView_'s own
   * comment) into their own two-way toggle. */
  function renderPerfilGrafica_(playerId, nombre) {
    document.getElementById('perfil-stat-chart-wrap').hidden = true; // renderPerfilStatChart_ un-hides it if there's data to show
    document.getElementById('perfil-stat-message').hidden = true;
    // "GOL_AST" / "PA_PI" -> ['GOL','AST'] / ['PA','PI'] — the two pairs
    // are shown together (one line each) since they're related numbers
    // a player/coach would naturally want to compare, rather than as
    // four separate single-line charts.
    renderPerfilStatChart_(playerId, nombre, state.perfilGrafica.split('_'));
  }

  function setupPerfilGraficaSelector_() {
    var wrap = document.getElementById('perfil-grafica-selector');
    if (!wrap) return;
    wrap.addEventListener('click', function (e) {
      var btn = e.target.closest('.stat-btn');
      if (!btn) return;
      wrap.querySelectorAll('.stat-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.perfilGrafica = btn.dataset.grafica;
      if (state.perfilNombre) renderPerfilGrafica_(state.perfilPlayerId, state.perfilNombre);
      syncHash_(true);
    });
  }

  function resetPerfilGraficaSelector_() {
    var wrap = document.getElementById('perfil-grafica-selector');
    if (!wrap) return;
    wrap.querySelectorAll('.stat-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.grafica === 'GOL_AST');
    });
  }

  /** Career stats table — same visual language as the BALANCE tab (one
   * blue scale per stat column, grey-to-scale-best) but rows are this
   * ONE player's seasons instead of the roster's players, plus a TOTAL
   * row at the bottom with no scale (same convention as the all-time
   * team balance table). Row order follows data.seasons (oldest first,
   * the site-wide convention), filtered down to only the eras this
   * player actually has a record in — same "blank means not rostered
   * that era" rule used everywhere else, not the union of every era
   * that exists. */
  function renderPerfilStatsTable_(playerId, nombre) {
    var data = state.data;
    var byEra = {};
    STATS_ORDER.forEach(function (stat) {
      var block = data.stats && data.stats[stat];
      var row = statRowForPlayer_(block, playerId, nombre);
      if (!row || !row.byEra) return;
      Object.keys(row.byEra).forEach(function (era) {
        if (row.byEra[era] === null || row.byEra[era] === undefined) return;
        if (!byEra[era]) byEra[era] = {};
        byEra[era][stat] = row.byEra[era];
      });
    });

    // Reverse chronological — most recent season first, same convention
    // as the all-seasons team stats table (#team-balance-table).
    var eras = (data.seasons || []).map(function (s) { return s.era; }).filter(function (era) { return byEra[era]; }).reverse();
    var tbody = document.querySelector('#perfil-stats-table tbody');
    if (!eras.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="color:#7fa3a8;">Sin datos.</td></tr>';
      return;
    }

    var ranges = {};
    STATS_ORDER.forEach(function (stat) {
      var vals = eras.map(function (era) { return Number(byEra[era][stat]) || 0; });
      ranges[stat] = { min: Math.min.apply(null, vals), max: Math.max.apply(null, vals) };
    });

    // Seasons a stat was never tracked in (e.g. AST before 2022/23) get the striped "no data" cell, so they read differently from a real 0 or a blank on the roster.
    var cubierto = {};
    STATS_ORDER.forEach(function (stat) {
      cubierto[stat] = {};
      ((data.stats && data.stats[stat] && data.stats[stat].eras) || []).forEach(function (e) { cubierto[stat][e] = true; });
    });

    refrescarCabeceraOrden_('perfil-stats-table', 'perfilStats');
    var erasOrden = ((data.seasons) || []).map(function (x) { return x.era; });
    var erasOrdenadas = ordenarFilas_(eras, ordenActual_('perfilStats'), function (era, col) {
      if (col === 'temp') return erasOrden.indexOf(era);
      var v = byEra[era][col];
      return v === null || v === undefined ? null : Number(v);
    });
    var rowsHtml = erasOrdenadas.map(function (era) {
      var cells = STATS_ORDER.map(function (stat) {
        var v = byEra[era][stat];
        if ((v === null || v === undefined) && !cubierto[stat][era]) return '<td class="sin-cobertura" title="Sin datos de esta estadística en esta temporada" aria-label="Sin datos"></td>';
        var color = (v === null || v === undefined) ? null : scaleColor_(v, ranges[stat].min, ranges[stat].max, COLORS.greyCell, COLORS.scaleBest);
        return '<td class="val-strong"' + styleAttr_(color) + '>' + (v === null || v === undefined ? '' : esc(v)) + '</td>';
      }).join('');
      return '<tr><td class="val-strong"><a class="era-link" href="' + esc(hrefEra_(era)) + '" data-era-link="' + esc(era) + '">' + esc(formatEraLabel_(era)) + '</a></td>' + cells + '</tr>';
    }).join('');

    var totalCells = STATS_ORDER.map(function (stat) {
      var block = data.stats && data.stats[stat];
      var row = statRowForPlayer_(block, playerId, nombre);
      var total = row ? row.total : null;
      return '<td class="val-strong">' + (total === null || total === undefined ? '' : esc(total)) + '</td>';
    }).join('');

    tbody.innerHTML = rowsHtml + '<tr class="total-row"><td class="val-strong">TOTAL</td>' + totalCells + '</tr>';
  }

  /** "N" for every GOL/AST/PA/PI per-game grid on a Perfil page (Stage
   * 9) — the real game count of the single biggest season EVER PLAYED,
   * site-wide (Daniel's own call: one fixed N everywhere, rather than
   * letting each profile's own N vary by whichever seasons that one
   * player happened to play in — this way "column 12" always means "the
   * 12th game of whichever season that row is," consistently across
   * every player's table). Uses allEraMatches_ (the real RES-based
   * match count) rather than any one stat's own column count, so it's
   * correct even for a stat whose tab doesn't exist in every era (AST,
   * pre-2022/23) — a season's real game count doesn't depend on which
   * stats happened to be tracked that year. Computed once and cached on
   * state — historyData never changes after its first fetch. */
  function maxGamesSiteWide_(historyData) {
    if (state.maxGamesSiteWide !== null) return state.maxGamesSiteWide;
    var byEra = allEraMatches_(historyData);
    var max = 0;
    Object.keys(byEra).forEach(function (era) {
      var n = (byEra[era] || []).length;
      if (n > max) max = n;
    });
    state.maxGamesSiteWide = max;
    return max;
  }

  /** GOL/AST/PA/PI per-game grid (Stage 9) — one row per season this
   * player has a real record for THIS stat (statRowForPlayer_'s own
   * byEra, same participation test as the BALANCE table above),
   * most-recent-first (same convention), one column per game (1...N,
   * see maxGamesSiteWide_) plus a TOTAL column, plus a bottom TOTAL row
   * — same "add both" convention as the BALANCE table's own TOTAL row,
   * except a per-game-COLUMN sum across different seasons would be
   * comparing unrelated matches (column 12 is a different real game in
   * every season), so the bottom row only fills in the one number that
   * genuinely sums across seasons — the career TOTAL — and leaves every
   * game column blank there (still gets the .total-row grey-header
   * background, just no misleading number in it).
   *
   * A season with fewer real games than N gets its trailing columns
   * styled as "off the table" (.off-game-cell, style.css — a shade
   * darker than the header grey) rather than left blank-but-
   * indistinguishable from a real blank/0 game value.
   *
   * Needs the same lazily-fetched data-history-detail.json every older
   * era's match-level detail already comes from elsewhere on the site
   * (renderLeaderboard, Récords) — the current season's own detail
   * comes straight from data.json's own "detail" key instead (data.detail
   * .era === era), no fetch needed for that one row, same branching
   * renderLeaderboard already uses. */
  function renderPerfilStatDetailTable_(playerId, nombre, stat) {
    var data = state.data;
    var msg = document.getElementById('perfil-stat-detail-message');
    var wrap = document.getElementById('perfil-stat-detail-wrap');
    var block = data.stats && data.stats[stat];
    var row = statRowForPlayer_(block, playerId, nombre);
    var eras = (data.seasons || []).map(function (s) { return s.era; })
      .filter(function (era) { return row && row.byEra && row.byEra[era] !== undefined && row.byEra[era] !== null; })
      .reverse();

    if (!eras.length) {
      wrap.hidden = true;
      msg.textContent = 'Sin datos.';
      msg.hidden = false;
      return;
    }

    wrap.hidden = true;
    msg.textContent = 'Cargando...';
    msg.hidden = false;

    var requestedPlayerId = playerId, requestedStat = stat;
    fetchHistoryDetail()
      .then(function (historyData) {
        // Bail if the user switched player/tab while this was in flight
        // — a fresh call already handled (or is handling) the current
        // view; same guard convention as renderLeaderboard's own fetch.
        if (state.perfilPlayerId !== requestedPlayerId || state.perfilStat !== requestedStat) return;

        var n = maxGamesSiteWide_(historyData);
        var cols = [];
        for (var i = 1; i <= n; i++) cols.push(i);

        // This player's own per-era detail row + real game count, one
        // lookup per era — the current era reads data.detail (already
        // on hand, no fetch needed for it), every older one reads the
        // freshly-fetched historyData, same source split renderLeaderboard
        // already uses for a single era.
        var eraInfo = eras.map(function (era) {
          var detailBlock = (data.detail && data.detail.era === era && data.detail[stat])
            ? data.detail[stat]
            : (historyData.eras && historyData.eras[era] && historyData.eras[era][stat]);
          var playerRow = detailBlock ? statRowForPlayer_(detailBlock, playerId, nombre) : null;
          return {
            era: era,
            byMatch: (playerRow && playerRow.byMatch) || [],
            realCols: detailBlock ? (detailBlock.columns || []).length : 0
          };
        });

        // One shared color scale across every REAL cell in this table —
        // this player's own games only, across every season shown —
        // same matchCellStyle_/gridValueColor_ every other per-match
        // grid on the site already uses, just scoped to one player
        // instead of one era's whole roster.
        var maxVal = 0;
        eraInfo.forEach(function (e) {
          e.byMatch.slice(0, e.realCols).forEach(function (v) {
            var num = Number(v);
            if (v !== null && v !== undefined && v !== '' && !isNaN(num) && num > maxVal) maxVal = num;
          });
        });

        // TOTAL column scale — this player's own season totals for THIS
        // stat, min/max, same grey-to-scaleBest gradient the main
        // Estadísticas tables' own TOT column uses (rankTotalStyles_'s
        // totalColor), not a flat grey tint.
        var totals = eraInfo.map(function (e) { return Number(row.byEra[e.era]) || 0; });
        var minTotal = totals.length ? Math.min.apply(null, totals) : 0;
        var maxTotal = totals.length ? Math.max.apply(null, totals) : 0;

        // TOTAL is the table's 2nd column (right after Temporada), same
        // position as every other stat table on the site — no bottom
        // TOTAL row (redundant: a per-game-COLUMN sum across seasons
        // would mix unrelated matches, and the one number that DOES sum
        // cleanly, the career total, already has its own home on the
        // BALANCE tab).
        // Only Temporada and TOTAL sort: matchday numbers mean nothing across seasons.
        function pintar() {
        var ordenDetalle = ordenActual_('perfilDetail');
        var headHtml = '<tr>' + thOrdenableHtml_('perfilDetail', 'temp', 'Temporada', ordenDetalle) + thOrdenableHtml_('perfilDetail', 'total', 'TOTAL', ordenDetalle) +
          cols.map(function (i) { return '<th>' + i + '</th>'; }).join('') + '</tr>';
        var erasOrden = (data.seasons || []).map(function (x) { return x.era; });
        var eraInfoOrdenada = ordenarFilas_(eraInfo, ordenDetalle, function (e, col) {
          return col === 'temp' ? erasOrden.indexOf(e.era) : (Number(row.byEra[e.era]) || 0);
        });

        var bodyHtml = eraInfoOrdenada.map(function (e) {
          var offSpan = Math.max(0, cols.length - e.realCols);
          var gameCells = cols.map(function (i) {
            var idx = i - 1;
            if (idx >= e.realCols) return idx === e.realCols ? '<td class="off-game-cell" colspan="' + offSpan + '"></td>' : '';
            var v = e.byMatch[idx];
            var cellStyle = matchCellStyleAttr_(matchCellStyle_(stat, v, maxVal));
            // PI is a position code, not a magnitude — the color alone
            // (POSITION_COLORS_, via matchCellStyle_) already says which
            // position, so the text is dropped here to let the column
            // shrink to the same narrow width as every other stat's.
            var cellText = (v === null || v === undefined || v === '' || stat === 'PI') ? '' : esc(v);
            return '<td' + cellStyle + '>' + cellText + '</td>';
          }).join('');
          var total = row.byEra[e.era];
          var totalColor = scaleColor_(total, minTotal, maxTotal, COLORS.greyCell, COLORS.scaleBest);
          return '<tr><td class="val-strong"><a class="era-link" href="' + esc(hrefEra_(e.era)) + '" data-era-link="' + esc(e.era) + '">' + esc(formatEraLabel_(e.era)) + '</a></td>' +
            '<td class="val-strong"' + styleAttr_(totalColor) + '>' + (total === null || total === undefined ? '' : esc(total)) + '</td>' +
            gameCells + '</tr>';
        }).join('');

        document.querySelector('#perfil-stat-detail-table thead').innerHTML = headHtml;
        document.querySelector('#perfil-stat-detail-table tbody').innerHTML = bodyHtml;
        }
        state.perfilDetailRepaint = pintar;
        pintar();
        msg.hidden = true;
        wrap.hidden = false;
      })
      .catch(function (err) {
        if (state.perfilPlayerId !== requestedPlayerId || state.perfilStat !== requestedStat) return;
        msg.textContent = 'No se pudo cargar el detalle histórico.';
        msg.hidden = false;
        console.error(err);
      });
  }

  // Same blue/purple pairing GF/GC already use everywhere else on the
  // site — first stat in the pair gets blue, second gets purple, so the
  // "two related lines together" visual language stays consistent site-
  // wide rather than inventing a new color pairing just for this chart.
  var PERFIL_CHART_COLORS_ = [COLORS.scaleBest, COLORS.gcColor];

  /** Line chart of this player's own value across seasons, one line per
   * stat in `stats` (1 or 2 codes, e.g. ['GOL','AST']) — chronological
   * oldest -> newest (data.seasons' own order, NOT reversed like the
   * table above, since a trend line reads left-to-right). The x-axis is
   * the UNION of eras either stat has real data for, so e.g. GOL's full
   * history still shows even though AST only starts at 2022/23 — a stat
   * with no value for a given era is plotted as null (a real gap in
   * that line, not a false 0), same "blank means not rostered that era"
   * rule as the table. A pair with NO data at all for either stat gets
   * a message instead of an empty chart, same pattern as the Equipo
   * tab's season-goals chart. */
  function renderPerfilStatChart_(playerId, nombre, stats) {
    var data = state.data;
    var byEraPerStat = stats.map(function (stat) {
      var block = data.stats && data.stats[stat];
      var row = statRowForPlayer_(block, playerId, nombre);
      return (row && row.byEra) || {};
    });

    var eras = (data.seasons || []).map(function (s) { return s.era; })
      .filter(function (era) {
        return byEraPerStat.some(function (byEra) { return byEra[era] !== null && byEra[era] !== undefined; });
      });

    if (!eras.length) {
      var msg = document.getElementById('perfil-stat-message');
      msg.textContent = 'Sin datos.';
      msg.hidden = false;
      return;
    }

    document.getElementById('perfil-stat-chart-wrap').hidden = false;
    renderChart_('perfil-stat-chart', {
      type: 'line',
      data: {
        labels: eras.map(function (era) { return formatEraLabel_(era); }),
        datasets: stats.map(function (stat, i) {
          var byEra = byEraPerStat[i];
          var color = PERFIL_CHART_COLORS_[i] || COLORS.scaleBest;
          return {
            label: stat,
            data: eras.map(function (era) { return byEra[era] === null || byEra[era] === undefined ? null : Number(byEra[era]) || 0; }),
            borderColor: color,
            backgroundColor: color,
            tension: 0.2
          };
        })
      },
      options: chartBaseOptions_()
    });
  }

  // ---------------- Tabs ----------------
  /** Switches the Estadísticas sub-nav to `tab` ('temporada'/'historial'/
   * 'records') — pulled out of setupTabs()'s click handler so anything
   * else that needs to land on a specific sub-tab programmatically (see
   * the Inicio card's "Ver todos los resultados" link) can call this
   * directly instead of having to simulate a click on the right button. */
  function activateEstadisticasTab_(tab) {
    document.querySelectorAll('#estadisticas-subnav .tab-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
    document.getElementById('tab-' + tab).classList.add('active');
    // The "wide" layout (setWideLayout, called from renderLeaderboard)
    // lives on <main> — shared by both tab panels, since a panel can
    // never render wider than its own parent — rather than scoped to
    // #tab-historial specifically. It's only ever meant for the
    // Jugadores detail view, so switching tabs must explicitly
    // resync it: otherwise leaving "Mostrar detalle" enabled on
    // Jugadores keeps <main> stretched to 1400px even after
    // switching to Equipo, stretching its tables/gaps too. Same
    // boolean renderLeaderboard() itself uses for setWideLayout.
    document.querySelector('main').classList.toggle('wide', tab === 'historial' && state.detail);
    // The leaderboard's very first render happens in init(), before
    // the user has clicked any tab — if "Jugadores" isn't the
    // default active tab, that render happens while it's still
    // display: none, so syncStickyOffsets_'s width measurement
    // returns 0 (see its own visibility guard) and never gets a
    // real value. Re-measuring now that this tab is actually
    // visible catches that case, and is a harmless no-op otherwise
    // (re-measuring an already-correct value doesn't change it).
    syncStickyOffsets_();

    // Récords' two highlight cards need the full historical detail
    // (data-history-detail.json) — lazily fetched (and cached) the
    // same way as the Equipo tab's all-time balance / Individuales'
    // "Mostrar detalle" older-era view. Líderes Históricos above it
    // doesn't need this fetch at all (already rendered once at
    // init(), see renderRecordsLeaders_) so it shows instantly even
    // while this one's still loading.
    if (tab === 'records') renderRecordsHighlights_();
    if (tab === 'lideres') renderLideres_();
    if (tab === 'otras') renderOtras_();
  }

  function setupTabs() {
    document.querySelectorAll('#estadisticas-subnav .tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) { if (isModifiedClick_(e)) return; e.preventDefault(); activateEstadisticasTab_(btn.dataset.tab); syncHash_(); });
    });
  }

  /** Jugadores' own Plantel Actual/Miembros Previos switch — same
   * look-and-wiring pattern as activateEstadisticasTab_, just a two-way
   * toggle over #jugadores-subnav/#jtab-actual/#jtab-previos instead of
   * three Estadísticas sub-tabs. Both grids are already rendered by
   * init() (renderPlantel/renderPlantelEx_ read straight from data.json,
   * no lazy historical fetch needed like Récords), so this only ever
   * toggles visibility — never triggers a render. */
  function activateJugadoresTab_(tab) {
    document.querySelectorAll('#jugadores-subnav .tab-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.jtab === tab);
    });
    document.querySelectorAll('#section-jugadores .tab-panel').forEach(function (p) { p.classList.remove('active'); });
    document.getElementById('jtab-' + tab).classList.add('active');
  }

  function setupJugadoresTabs_() {
    document.querySelectorAll('#jugadores-subnav .tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) { if (isModifiedClick_(e)) return; e.preventDefault(); activateJugadoresTab_(btn.dataset.jtab); syncHash_(); });
    });
  }

  // ---------------- Equipo ----------------
  function setupEquipoControls(data) {
    document.getElementById('team-era-filter').addEventListener('change', function (e) {
      state.teamEra = e.target.value;
      renderResultados();
      syncHash_(true);
    });
    setupTemporadaViewToggle_();
    populateTeamEraFilter(data);
    renderEquipo();
  }

  /** Resultados/Alineaciones toggle (Stage 7) — both wraps are already
   * populated by renderTemporadaSeason_ every time a season renders, so
   * switching the toggle is pure visibility (no re-fetch, no re-render)
   * via applyTemporadaView_. Same .stat-selector/.stat-btn pattern as
   * the Historial tab's stat selector, for a consistent toggle look
   * across the site rather than a second control style. */
  function setupTemporadaViewToggle_() {
    document.querySelectorAll('#temporada-view-selector .stat-btn[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.teamView = btn.dataset.view;
        applyTemporadaView_();
        syncHash_(true);
      });
    });
    // "Más recientes primero": redraws the cached season in reverse order (Resultados view only).
    var ordenBtn = document.getElementById('orden-recientes-btn');
    if (ordenBtn) ordenBtn.addEventListener('click', function () {
      state.teamRecientes = !state.teamRecientes;
      if (state.temporadaActual) renderTemporadaSeason_(state.temporadaActual);
      syncHash_(true);
    });
  }

  function applyTemporadaView_() {
    // The 3 legacy eras (2017/18-2019) have no TxJ tab at all, per
    // data.seasons' hasTxJ flag (Torneos' own TxJ column) — force back
    // to Resultados and disable the Alineaciones button rather than
    // showing an empty/misleading view for those seasons.
    if (!state.teamEraHasTxJ && state.teamView === 'alineaciones') state.teamView = 'resultados';
    document.querySelectorAll('#temporada-view-selector .stat-btn[data-view]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === state.teamView);
      if (btn.dataset.view === 'alineaciones') btn.disabled = !state.teamEraHasTxJ;
    });
    var ordenBtn = document.getElementById('orden-recientes-btn');
    if (ordenBtn) {
      ordenBtn.hidden = false; // the Fecha order applies to both Resultados and Alineaciones
      // The arrow points the way the list is sorted: up = oldest first, down = newest first.
      var etiquetaOrden = 'Ordenar por fecha: ' + (state.teamRecientes ? 'más recientes primero' : 'más antiguos primero');
      ordenBtn.dataset.dir = state.teamRecientes ? 'desc' : 'asc';
      ordenBtn.setAttribute('aria-label', etiquetaOrden);
      ordenBtn.title = etiquetaOrden;
    }
    document.getElementById('matches-wrap').hidden = state.teamView !== 'resultados';
    document.getElementById('alineaciones-wrap').hidden = state.teamView !== 'alineaciones';
  }

  /** Season dropdown source: every era in data.seasons (all 17, oldest
   * first, reversed here to newest-first) — every era now has a real
   * season doc and RES-derived standings, including the 3 originally-
   * undocumented ones (2017/18, 2018, 2019), so there's no reason to
   * scope this to a narrower stat's era list any more (it used to
   * reuse PA's list, back when those 3 eras had no RES data at all). */
  function populateTeamEraFilter(data) {
    var select = document.getElementById('team-era-filter');
    var eras = (data.seasons || []).map(function (s) { return s.era; }).slice().reverse();
    select.innerHTML = eras.map(function (era) { return '<option value="' + esc(era) + '">' + esc(formatEraLabel_(era)) + '</option>'; }).join('');
    // Resultados opens on the current season.
    select.value = currentEraValue_() || (eras[0] || '');
    state.teamEra = select.value;
  }

  // Equipo (all-time balance) helpers.
  function showTeamBalance_() {
    document.getElementById('team-message').hidden = true;
    document.getElementById('team-balance-wrap').hidden = false;
    document.getElementById('team-goals-title').hidden = false;
    document.getElementById('team-goals-chart-wrap').hidden = false;
  }
  function showTeamMessage_(text) {
    var msg = document.getElementById('team-message');
    msg.textContent = text;
    msg.hidden = false;
    document.getElementById('team-balance-wrap').hidden = true;
    document.getElementById('team-goals-title').hidden = true;
    document.getElementById('team-goals-chart-wrap').hidden = true;
  }
  // Resultados helpers.
  function showResultadosDetail_() {
    document.getElementById('resultados-message').hidden = true;
    document.getElementById('team-season-detail').hidden = false;
  }
  function showResultadosMessage_(text) {
    var msg = document.getElementById('resultados-message');
    msg.textContent = text;
    msg.hidden = false;
    document.getElementById('team-season-detail').hidden = true;
  }

  /** Equipo tab: the all-time balance table (one row per season) and the
   * goals-per-season chart. */
  function renderEquipo() {
    var data = state.data;
    if (!data) return;
    renderTeamBalanceTable_(data);
  }

  /** Resultados page: the selected season's results/lineups and goals
   * chart, sourced from data.json directly if it's the current era, or
   * lazily fetched (and cached) from data-history-detail.json's
   * "equipo" section otherwise. */
  function renderResultados() {
    var data = state.data;
    if (!data) return;
    // Era-accurate theme for the whole page (same --tema-* vars the match
    // sheet puts on <body>); activateSection_ clears them again when
    // leaving for any section that isn't themed.
    aplicarTemaPartido_(document.body, state.teamEra);
    updateSeasonNavs_();

    if (data.currentSeason && state.teamEra === data.currentSeason.era) {
      showResultadosDetail_();
      renderTemporadaSeason_(data.currentSeason);
      return;
    }

    showResultadosMessage_('Cargando temporada...');
    var requestedEra = state.teamEra;
    fetchHistoryDetail()
      .then(function (historyData) {
        if (state.teamEra !== requestedEra) return; // stale — a newer request already handled it
        var season = historyData && historyData.equipo && historyData.equipo[requestedEra];
        if (!season) {
          showResultadosMessage_('Detalle no disponible para esta temporada.');
          return;
        }
        showResultadosDetail_();
        renderTemporadaSeason_({ era: requestedEra, matches: season.matches, standings: season.standings });
      })
      .catch(function (err) {
        if (state.teamEra !== requestedEra) return;
        showResultadosMessage_('No se pudo cargar el detalle histórico.');
        console.error(err);
      });
  }

  /** All-time balance — one row per season (newest first), one column
   * per standings value, each with its own blue scale (same convention
   * as the player BALANCE tab). The current season's standings come
   * straight from data.json; every other era (all 16 of them, including
   * the 3 originally-undocumented ones) needs the same lazily-fetched
   * data-history-detail.json as everything else historical — but this
   * is the DEFAULT Equipo view, so that fetch effectively happens as
   * soon as the tab is first shown, not on some deferred user action.
   * buildTeamBalanceRows_ itself drops any era with no standings, so
   * the era list here can just be every season, not a pre-filtered
   * subset. */
  function renderTeamBalanceTable_(data) {
    var eras = (data.seasons || []).map(function (s) { return s.era; }).slice().reverse();
    showTeamMessage_('Cargando balance histórico...');

    fetchHistoryDetail()
      .then(function (historyData) {
        renderTeamBalanceRows_(buildTeamBalanceRows_(data, eras, historyData));
      })
      .catch(function (err) {
        // Degrade gracefully — the current season's own standings are
        // already in hand even if the historical file fails to load.
        var rows = buildTeamBalanceRows_(data, eras, null);
        if (rows.length) { renderTeamBalanceRows_(rows); return; }
        showTeamMessage_('No se pudo cargar el balance histórico.');
        console.error(err);
      });
  }

  function buildTeamBalanceRows_(data, eras, historyData) {
    return eras.map(function (era) {
      var standings = (data.currentSeason && era === data.currentSeason.era)
        ? data.currentSeason.standings
        : (historyData && historyData.equipo && historyData.equipo[era] && historyData.equipo[era].standings);
      return { era: era, standings: standings };
    }).filter(function (r) { return r.standings; });
  }

  function renderTeamBalanceRows_(rows, soloTabla) {
    state.teamBalanceRows = rows;
    showTeamBalance_();
    refrescarCabeceraOrden_('team-balance-table', 'equipo');
    var tbody = document.querySelector('#team-balance-table tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="10" style="color:#7fa3a8;">Sin datos.</td></tr>';
      return;
    }

    var STAT_KEYS = ['pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'ef'];
    // Per-column scale endpoints — not the uniform grey -> blue gradient
    // every other table on the site uses. PJ and RD have no entry (no
    // scale at all, just plain counts). DIF is a 3-step scale handled by
    // difColor_ (purple for negatives, grey at 0, blue for positives);
    // its entry below only marks that the column is colored.
    var SCALE_ENDPOINTS = {
      pg: { low: COLORS.greyCell, high: COLORS.good },
      pe: { low: COLORS.greyCell, high: COLORS.draw },
      pp: { low: COLORS.greyCell, high: COLORS.bad },
      gf: { low: COLORS.greyCell, high: COLORS.scaleBest },
      gc: { low: COLORS.greyCell, high: COLORS.gcColor },
      dif: { low: COLORS.gcColor, high: COLORS.scaleBest },
      ef: { low: COLORS.greyCell, high: COLORS.good }
    };

    var ranges = {};
    STAT_KEYS.forEach(function (k) {
      if (!SCALE_ENDPOINTS[k]) return; // pj/rd — no scale, nothing to range
      if (k === 'ef') { ranges[k] = { min: 0, max: 1 }; return; } // EF%: fixed 0%-100%
      var vals = rows.map(function (r) { return Number(r.standings[k]) || 0; });
      ranges[k] = { min: Math.min.apply(null, vals), max: Math.max.apply(null, vals) };
    });

    // `rows` arrives newest-first (the default). The table shows a sorted copy; the TOTAL row and the chart use all of `rows`.
    var erasOrden = ((state.data && state.data.seasons) || []).map(function (x) { return x.era; });
    var filasOrdenadas = ordenarFilas_(rows, ordenActual_('equipo'), function (r, col) {
      if (col === 'temp') return erasOrden.indexOf(r.era);
      var v = standingsStat_(r.standings, col);
      return v === null || v === undefined ? null : Number(v);
    });
    tbody.innerHTML = filasOrdenadas.map(function (r) {
      var cells = STAT_KEYS.map(function (k) {
        var v = standingsStat_(r.standings, k);
        var endpoints = SCALE_ENDPOINTS[k];
        var color = (v === null || v === undefined || !endpoints) ? null : (k === 'ef' ? efColor_(v) : k === 'dif' ? difColor_(v, ranges[k].min, ranges[k].max) : scaleColor_(v, ranges[k].min, ranges[k].max, endpoints.low, endpoints.high));
        return '<td class="val-strong"' + styleAttr_(color) + '>' + (v === null || v === undefined ? '' : esc(k === 'ef' ? formatEf_(v) : v)) + '</td>';
      }).join('');
      return '<tr><td class="val-strong"><a class="era-link" href="' + esc(hrefEra_(r.era)) + '" data-era-link="' + esc(r.era) + '">' + esc(formatEraLabel_(r.era)) + '</a></td>' + cells + '</tr>';
    }).join('');

    // TOTAL row — plain sums across every season shown, no color scale
    // (matches PJ's own always-plain treatment above).
    var totals = {};
    ['pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'pts'].forEach(function (k) {
      totals[k] = rows.reduce(function (sum, r) { return sum + (Number(r.standings[k]) || 0); }, 0);
    });
    var totalCells = STAT_KEYS.map(function (k) {
      return '<td class="val-strong">' + esc(k === 'ef' ? formatEf_(efectividad_(totals)) : totals[k]) + '</td>';
    }).join('');
    tbody.innerHTML += '<tr class="total-row"><td class="val-strong">TOTAL</td>' + totalCells + '</tr>';

    if (!soloTabla) renderTeamGoalsChart_(rows);
  }

  /** GF/GC per season — a line chart, same visual language as the
   * per-season by-jornada chart below. `rows` arrives newest-first (same
   * order as the table above); reversed here so the chart reads
   * oldest -> newest, left to right, like any normal timeline. */
  function renderTeamGoalsChart_(rows) {
    var chronological = rows.slice().reverse();
    var options = chartBaseOptions_();
    renderChart_('team-goals-chart', {
      type: 'line',
      data: {
        labels: chronological.map(function (r) { return formatEraLabel_(r.era); }),
        datasets: [
          { label: 'GF', data: chronological.map(function (r) { return Number(r.standings.gf) || 0; }), borderColor: COLORS.scaleBest, backgroundColor: COLORS.scaleBest, tension: 0.2 },
          { label: 'GC', data: chronological.map(function (r) { return Number(r.standings.gc) || 0; }), borderColor: COLORS.gcColor, backgroundColor: COLORS.gcColor, tension: 0.2 }
        ]
      },
      options: options
    });
  }

  /** Renders one season's standings + results — used for both the
   * current season (data straight from data.json) and any older season
   * (lazily fetched from data-history-detail.json's "equipo" section). */
  function renderTemporadaSeason_(season) {
    if (!season) return;

    state.temporadaActual = season;
    var list = document.getElementById('matches-wrap');
    var matches = season.matches || []; // chronological order: J1 first
    var ordenados = state.teamRecientes ? matches.slice().reverse() : matches; // Resultados and Alineaciones both follow the toggle
    if (!matches.length) {
      list.innerHTML = '<p class="detail-message">Sin partidos jugados todavía.</p>';
    } else {
      // One item per match (always one per line), grouped under a month
      // heading so each item can carry a plain "24 de mayo" date.
      var mesActual = '';
      list.innerHTML = ordenados.map(function (m) {
        var f = String(m.fecha || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        var mesKey = f ? f[1] + '-' + f[2] : '';
        var header = '';
        if (mesKey !== mesActual) {
          mesActual = mesKey;
          header = f ? '<div class="resultados-mes">' + esc(MESES_LARGOS_ES_[Number(f[2]) - 1]) + ' ' + f[1] + '</div>' : '';
        }
        var meta = partidoMetaHtml_(season.era, m.jornada, m.fecha, m.hora, m.cancha, { sinJornada: true, clase: 'resultado-meta' });
        var pen = m.penales ? '<span class="resultado-pen" title="Definido por penales">(P ' + esc(m.penales.pf) + '-' + esc(m.penales.pc) + ')</span>' : '';
        var score = (m.gf === null || m.gf === undefined) ? '' : marcadorNum_(m.gf) + ' - ' + marcadorNum_(m.gc);
        return header +
          '<a class="resultado-item" href="' + esc(hrefPartido_(season.era, m.jornada)) + '" data-partido="' + esc(season.era) + '::' + esc(m.jornada) + '">' +
          '<span class="resultado-linea ' + resultChipClass_(m) + '"></span>' +
          '<span class="resultado-jor">' + esc(m.jornada) + '</span>' +
          '<span class="resultado-marc"><span class="resultado-score">' + score + '</span>' + pen + '</span>' +
          '<span class="resultado-info"><span class="resultado-rival"' + rivalPillStyle_(m) + '>' + esc(rivalLabel_(m.rival)) + '</span>' +
          '' + meta + '</span></a>';
      }).join('');
    }

    var seasonMeta = ((state.data && state.data.seasons) || []).filter(function (s) { return s.era === season.era; })[0];
    state.teamEraHasTxJ = seasonMeta ? !!seasonMeta.hasTxJ : true;
    document.getElementById('alineaciones-wrap').innerHTML = alineacionesHtml_(ordenados, season.era);
    applyTemporadaView_();

    renderSeasonGoalsChart_(matches);
  }

  /** Alineaciones (Stage 7) — one block per played match, each with its
   * own header (jornada/rival/formación) and a partido-jugadores-grid
   * of lineup cards, or a "Sin datos" placeholder for a match with no
   * TxJ row recorded at all (a "TPD" formación, or an era with no TxJ
   * tab — m.lineup is null either way, dashboard_export.gs's
   * readSeasonJson_). Matches with a lineup but an empty jugadores
   * array (shouldn't happen given how readTxJLineups_ builds it, but
   * treated the same as "no lineup" defensively either way) also fall
   * through to the placeholder. */
  function alineacionesHtml_(matches, era) {
    if (!matches.length) return '<p class="detail-message">Sin partidos jugados todavía.</p>';
    return matches.map(function (m) {
      var lineup = m.lineup;
      var jugadores = lineup && lineup.jugadores || [];
      var formacion = lineup && lineup.formacion;
      var formacionHtml = (formacion && formacion !== 'TPD' && formacion !== 'DPD')
        ? '<span class="alineacion-formacion">' + esc(formacion) + '</span>' : '';
      // Marcador pill — same result color scheme (good/draw/bad) as the
      // Resultados table's result-chip, between the jornada and rival,
      // e.g. "J8 2-3 CHOMPIRAS 2-3-1".
      var resClass = resultChipClass_(m);
      var marcadorHtml = '<span class="alineacion-marcador ' + resClass + '">' + marcadorNum_(m.gf) + '-' + marcadorNum_(m.gc) + '</span>' + penalesAnotacionHtml_(m);
      var header = '<div class="alineacion-match-header">' +
        '<span class="jornada-cell">' + esc(m.jornada) + '</span>' +
        marcadorHtml +
        '<span>' + esc(rivalLabel_(m.rival)) + '</span>' + formacionHtml +
        '</div>';
      // Triunfo/Derrota por default (TPD/DPD, Daniel's own Formación
      // codes for a match won/lost without a real lineup) get their own
      // message instead of the generic "Sin datos." placeholder used
      // for a genuinely-unrecorded lineup.
      var placeholder = formacion === 'TPD' ? 'Triunfo por default.'
        : formacion === 'DPD' ? 'Derrota por default.'
        : 'Sin datos.';
      var body = jugadores.length
        ? '<div class="partido-jugadores-grid">' + jugadores.map(function (j) { return lineupCardHtml_(j, era); }).join('') + '</div>'
        : '<p class="detail-message">' + placeholder + '</p>';
      return '<div class="alineacion-match">' + header + body + '</div>';
    }).join('');
  }

  /** One Alineaciones lineup card — deliberately its own function
   * rather than reusing jugadorCardHtml_ (Último Partido's card), since
   * this one needs a captain badge Último Partido has no concept of;
   * keeping them separate avoids threading an unused `capitan` param
   * through the shared helper's other callers. Same photo/placeholder
   * fallback and posicionPillHtml_ position pill as jugadorCardHtml_,
   * for a consistent look between the two. */
  function lineupCardHtml_(j, era) {
    var info = jugadorInfo_(j.nombre, j.playerId);
    var capitanBadge = j.capitan
      ? '<span class="jugador-card-capitan" style="background:' + CAPTAIN_COLOR_.bg + ';color:' + CAPTAIN_COLOR_.text + '">C</span>'
      : '';
    var linkAttrs = j.playerId ? ' href="' + esc(hrefPerfil_(j.playerId)) + '" data-jugador-id="' + esc(j.playerId) + '"' : '';
    var linkClass = j.playerId ? ' jugador-link' : '';
    var cardTag = j.playerId ? 'a' : 'div';
    return '<' + cardTag + ' class="jugador-card' + linkClass + '"' + linkAttrs + '>' +
      '<div class="jugador-card-photo-wrap">' + jugadorFotoHtml_(info, j.nombre, era) + capitanBadge +
      posicionPillHtml_(j.posicion) +
      '</div>' +
      '<div class="jugador-card-nombre">' + esc(j.nombre) + '</div>' +
      '</' + cardTag + '>';
  }

  /** GF/GC per jornada, one season — a line chart (unlike the all-seasons
   * bar chart above), since jornadas within a single season DO form a
   * real continuous trend. `matches` already arrives chronological
   * (J1 first, see readMatchLog_ in dashboard_export.gs), so no
   * reordering needed here. An empty season (no matches played yet)
   * still renders — an empty chart, same "nothing to show yet" look as
   * the empty-state row already in the Resultados table above it. */
  function renderSeasonGoalsChart_(matches) {
    // No matches played yet this season — the Resultados table above
    // already shows its own "Sin partidos jugados todavía" row; an
    // empty chart underneath it would just be dead space, so hide the
    // whole chart (title included) instead of rendering one.
    document.getElementById('season-goals-title').hidden = !matches.length;
    document.getElementById('season-goals-chart-wrap').hidden = !matches.length;
    if (!matches.length) return;

    // Unknown-score matches (m.resultado === 'unknown') have no real
    // GF/GC to plot — excluded from this chart entirely (both label and
    // point) rather than plotting a misleading 0, same "not counted"
    // treatment as computeStandingsFromMatches_ on the backend.
    var conocidos = matches.filter(function (m) { return m.resultado !== 'unknown'; });
    if (!conocidos.length) {
      document.getElementById('season-goals-title').hidden = true;
      document.getElementById('season-goals-chart-wrap').hidden = true;
      return;
    }

    var options = chartBaseOptions_();
    renderChart_('season-goals-chart', {
      type: 'line',
      data: {
        labels: conocidos.map(function (m) { return m.jornada; }),
        datasets: [
          { label: 'GF', data: conocidos.map(function (m) { return Number(m.gf) || 0; }), borderColor: COLORS.scaleBest, backgroundColor: COLORS.scaleBest, tension: 0.2 },
          { label: 'GC', data: conocidos.map(function (m) { return Number(m.gc) || 0; }), borderColor: COLORS.gcColor, backgroundColor: COLORS.gcColor, tension: 0.2 }
        ]
      },
      options: options
    });
  }

  /** Parses a Hora display value ("10:30") into minutes-since-midnight
   * for the Results table's purple gradient. Returns null (no color)
   * for anything that doesn't match the expected "H:MM" shape. */
  function parseHoraMinutes_(hora) {
    var m = String(hora || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  var MESES_ES_ = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  /** Reformats data.json's ISO "yyyy-MM-dd" Fecha into the shorter
   * "DD/Mmm/YY" the Results table shows (e.g. "2026-07-04" -> "04/Jul/26"),
   * so the column doesn't need to be as wide. Falls back to the raw
   * value unchanged if it isn't in the expected shape. */
  function formatFechaCorta_(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return iso;
    var mes = MESES_ES_[Number(m[2]) - 1];
    if (!mes) return iso;
    return m[3] + '/' + mes + '/' + m[1].slice(2);
  }

  var MESES_LARGOS_ES_ = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

  /** Match-sheet-only long date format ("2026-08-23" -> "Agosto 23, 2026"),
   * distinct from formatFechaCorta_ above (Resultados table etc. keep the
   * compact form). Falls back to the raw value unchanged if it isn't in
   * the expected shape. */
  function formatFechaLarga_(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return iso;
    var mes = MESES_LARGOS_ES_[Number(m[2]) - 1];
    if (!mes) return iso;
    return mes + ' ' + Number(m[3]) + ', ' + m[1];
  }

  /** Appends an AM/PM suffix to a raw "H:MM" hora value for the match-
   * sheet's Hora field. The sheet's own displayed hora has no meridiem
   * marker at all (see readMatchLog_'s getDisplayValue() comment in
   * dashboard_export.gs), and Cargar Partido's own guardrail keeps every
   * match between 8:00 and 14:00 -- so an hour of 1 or 2 (whether the raw
   * text is a bare "1:00"/"2:00" or an unmarked 24-hour "13:00"/"14:00")
   * can only ever mean 1 PM / 2 PM here; there is no legitimate 1 AM or
   * 2 AM game. Falls back to the raw value unchanged if it isn't in the
   * expected shape. */
  function formatHoraAmPm_(hora) {
    var m = String(hora || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) return hora;
    var h = Number(m[1]);
    var min = m[2];
    var suffix;
    if (h === 0) { h = 12; suffix = 'AM'; }
    else if (h === 12) { suffix = 'PM'; }
    else if (h > 12) { h -= 12; suffix = 'PM'; }
    else if (h <= 2) { suffix = 'PM'; }
    else { suffix = 'AM'; }
    return h + ':' + min + ' ' + suffix;
  }

  // ---------------- Sortable table headers (shared by every stats table) ----------------
  // Every sortable header shows an arrow beside its name once it is the active sort (up = ascending, down =
  // descending), like the "Fecha" control in Resultados. Each table keeps its own choice in state.sorts[key];
  // a table without a choice uses its default (the order it always had). TOTAL rows are never sorted.
  var SORT_DEFAULTS_ = {
    balance: { col: 'JUGADOR', dir: 'asc' },   // Individuales BALANCE: current players first, then A-Z
    simple: { col: 'TOT', dir: 'desc' },       // Individuales GOL/AST/PA/PI
    eras: { col: 'TOT', dir: 'desc' },         // Individuales detail, all seasons (one column per season)
    match: { col: 'TOT', dir: 'desc' },        // Individuales detail, one season (one column per match)
    equipo: { col: 'temp', dir: 'desc' },      // Equipo all-seasons balance: newest season first
    rivales: { col: 'pj', dir: 'desc' },
    horarios: { col: 'hora', dir: 'asc' },
    perfilStats: { col: 'temp', dir: 'desc' }, // profile career table: newest season first
    perfilDetail: { col: 'temp', dir: 'desc' }
  };
  var SORT_ARROW_SVG_ = '<svg class="sort-arrow" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 20V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /** Names and clock times start A-Z / earliest first; everything else starts high-to-low (newest season first). */
  function dirInicialOrden_(col) { return (col === 'JUGADOR' || col === 'rival' || col === 'hora') ? 'asc' : 'desc'; }

  /** The sort in effect for a table: its saved choice, or the default if none / if that column no longer exists. */
  function ordenActual_(key, colsValidas) {
    var s = state.sorts[key] || SORT_DEFAULTS_[key];
    if (colsValidas && colsValidas.indexOf(s.col) === -1) s = SORT_DEFAULTS_[key];
    return s;
  }

  /** Attributes + arrow for a header cell; `labelHtml` is already-escaped HTML. */
  function thOrdenableHtml_(key, col, labelHtml, orden, extraAttrs, clase) {
    var activa = orden.col === col;
    var dir = activa ? orden.dir : dirInicialOrden_(col);
    return '<th class="sortable' + (clase ? ' ' + clase : '') + '" data-sort-table="' + key + '" data-sort="' + esc(col) + '" data-dir="' + dir + '" tabindex="0" aria-sort="' +
      (activa ? (dir === 'asc' ? 'ascending' : 'descending') : 'none') + '"' + (extraAttrs || '') + '><span class="sort-label">' + labelHtml + SORT_ARROW_SVG_ + '</span></th>';
  }

  /** Makes the header cells of a table that is written statically in index.html sortable (once, at startup). */
  function decorarCabeceraOrdenable_(tableId, key, cols) {
    [].forEach.call(document.querySelectorAll('#' + tableId + ' thead th'), function (th, i) {
      if (!cols[i]) return;
      th.classList.add('sortable');
      if (i === cols.length - 1) th.classList.add('sort-edge'); // last column: room for its arrow on phones (see style.css)
      th.dataset.sortTable = key;
      th.dataset.sort = cols[i];
      th.tabIndex = 0;
      th.innerHTML = '<span class="sort-label">' + th.innerHTML + SORT_ARROW_SVG_ + '</span>';
    });
    refrescarCabeceraOrden_(tableId, key);
  }

  /** Updates which header is marked active (and which way) after the table is drawn. */
  function refrescarCabeceraOrden_(tableId, key) {
    var orden = ordenActual_(key);
    [].forEach.call(document.querySelectorAll('#' + tableId + ' thead th.sortable[data-sort-table="' + key + '"]'), function (th) {
      var activa = th.dataset.sort === orden.col;
      var dir = activa ? orden.dir : dirInicialOrden_(th.dataset.sort);
      th.dataset.dir = dir;
      th.setAttribute('aria-sort', activa ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
    });
  }

  /** Returns a sorted COPY of `rows` (the table's default order is the tie-breaker, so ties never reshuffle).
   * valueOf(row, col) gives a number or a string; null/undefined/'' (no data) always sorts last, in either direction. */
  function ordenarFilas_(rows, orden, valueOf) {
    var vacio = function (v) { return v === null || v === undefined || v === '' || (typeof v === 'number' && isNaN(v)); };
    return rows.map(function (r, i) { return { r: r, i: i, v: valueOf(r, orden.col) }; })
      .sort(function (a, b) {
        var va = a.v, vb = b.v;
        if (vacio(va) !== vacio(vb)) return vacio(va) ? 1 : -1;
        var c = 0;
        if (!vacio(va)) {
          c = (typeof va === 'string' || typeof vb === 'string')
            ? String(va).localeCompare(String(vb), 'es', { sensitivity: 'base' })
            : va - vb;
        }
        if (c !== 0) return orden.dir === 'asc' ? c : -c;
        return a.i - b.i;
      })
      .map(function (x) { return x.r; });
  }

  /** Redraws the table a header belongs to (no refetching: everything needed is already in memory). */
  function repintarOrden_(key) {
    if (key === 'balance' || key === 'simple' || key === 'eras') renderLeaderboard();
    else if (key === 'match') { if (state.matchDetailLast) renderMatchDetailLeaderboard(state.matchDetailLast); }
    else if (key === 'equipo') { if (state.teamBalanceRows) renderTeamBalanceRows_(state.teamBalanceRows, true); }
    else if (key === 'rivales' || key === 'horarios') {
      var t = state.otrasTablas[key === 'rivales' ? 'otras-rivales-table' : 'otras-horarios-table'];
      if (t) renderOtrasTable_(t.tableId, t.rows, t.withTotal);
    }
    else if (key === 'perfilStats') renderPerfilStatsTable_(state.perfilPlayerId, state.perfilNombre);
    else if (key === 'perfilDetail') { if (state.perfilDetailRepaint) state.perfilDetailRepaint(); }
  }

  /** One delegated listener for every sortable header on the site (click, Enter, Space). */
  function setupOrdenTablas_() {
    decorarCabeceraOrdenable_('team-balance-table', 'equipo', ['temp', 'pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'ef']);
    decorarCabeceraOrdenable_('otras-rivales-table', 'rivales', ['rival', 'pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'ef']);
    decorarCabeceraOrdenable_('otras-horarios-table', 'horarios', ['hora', 'pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'ef']);
    decorarCabeceraOrdenable_('perfil-stats-table', 'perfilStats', ['temp'].concat(STATS_ORDER));
    function manejar(e) {
      var th = e.target.closest('th.sortable[data-sort-table]');
      if (!th) return;
      var key = th.dataset.sortTable, col = th.dataset.sort;
      var activa = th.getAttribute('aria-sort') !== 'none';
      state.sorts[key] = { col: col, dir: activa ? (th.dataset.dir === 'asc' ? 'desc' : 'asc') : dirInicialOrden_(col) };
      repintarOrden_(key);
      if (e.type === 'keydown') { // the header row may have been rebuilt: put keyboard focus back on the same column
        var nuevo = document.querySelector('th.sortable[data-sort-table="' + key + '"][data-sort="' + col + '"]');
        if (nuevo) nuevo.focus();
      }
    }
    document.addEventListener('click', manejar);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (!e.target.closest || !e.target.closest('th.sortable[data-sort-table]')) return;
      e.preventDefault();
      manejar(e);
    });
  }

  // ---------------- Historial (leaderboards) ----------------
  // Scoped to #stat-selector specifically (not a bare global ".stat-btn"
  // query) — that class is shared with two OTHER, unrelated selectors
  // (Historia's Jerseys Jugador/Portero toggle, and Perfil's own stat
  // selector below), which would otherwise also get wired to this exact
  // handler and have their clicks silently corrupt state.stat/#stat-title
  // for a page/section they don't even belong to.
  function setupHistorialControls(data) {
    document.querySelectorAll('#stat-selector .stat-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        // A stat with no data for the currently-selected era is disabled
        // (see updateStatButtonAvailability_) and a native disabled button
        // never dispatches click — so reaching this handler already implies
        // the stat is valid for state.era. No era-related bookkeeping needed.
        document.querySelectorAll('#stat-selector .stat-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.stat = btn.dataset.stat;
        delete state.sorts.match; // match columns differ per stat
        document.getElementById('stat-title').innerHTML = statTitleHtml_(state.stat);
        updateDetailToggleAvailability_();
        renderLeaderboard();
        syncHash_(true);
      });
    });

    document.getElementById('player-search').addEventListener('input', function (e) {
      state.search = e.target.value.trim().toLowerCase();
      renderLeaderboard();
      syncHash_(true);
    });

    document.getElementById('era-filter').addEventListener('change', function (e) {
      state.era = e.target.value;
      delete state.sorts.match; // match columns differ per season
      updateStatButtonAvailability_(data);
      renderLeaderboard();
      syncHash_(true);
    });

    document.getElementById('detail-toggle').addEventListener('change', function (e) {
      state.detail = e.target.checked;
      renderLeaderboard();
      syncHash_(true);
    });

    document.getElementById('stat-title').innerHTML = statTitleHtml_(state.stat);
    updateDetailToggleAvailability_();
    populateEraFilter(data);
    updateStatButtonAvailability_(data);
  }

  /** BALANCE has no meaningful "detailed" view (it's already a 4-column
   * summary) — the checkbox is disabled and forced off while BALANCE is
   * the active stat, and re-enabled when switching to any real stat. */
  function updateDetailToggleAvailability_() {
    var checkbox = document.getElementById('detail-toggle');
    var isBalance = state.stat === 'BALANCE';
    checkbox.disabled = isBalance;
    if (isBalance && state.detail) {
      state.detail = false;
      checkbox.checked = false;
    }
  }

  // Era options are stat-independent: always GOL's full era list (it's the
  // only stat with data back through the 3 legacy eras, so it's the most
  // complete range any other stat could ever need). This dropdown used to
  // be rebuilt from the active stat's own (narrower) era list every time
  // the stat tab changed, silently snapping era back to "Todas" whenever
  // the previously-selected era wasn't valid for the new stat — confusing,
  // since the era value changed without the user touching that control.
  // Now era is a stable, persistent selection; a stat tab with no data for
  // it is disabled instead (see updateStatButtonAvailability_), so this
  // only needs to run once, at setup.
  function populateEraFilter(data) {
    var select = document.getElementById('era-filter');
    var statBlock = data.stats.GOL;
    // eras arrives oldest-first (matches the historical doc's own column
    // order); the dropdown shows most-recent-first, "Todas" pinned on top.
    var eras = (statBlock ? statBlock.eras : []).slice().reverse();
    select.innerHTML = '<option value="__all__">Todas las temporadas</option>' +
      eras.map(function (era) { return '<option value="' + esc(era) + '">' + esc(formatEraLabel_(era)) + '</option>'; }).join('');
    select.value = '__all__';
    state.era = select.value;
  }

  /** Disables (and visually greys out) any #stat-selector button whose stat
   * has no recorded data for state.era, so the user can see at a glance
   * which stats are unavailable for the selected season instead of
   * clicking into one and getting a confusing empty/"Sin resultados" table.
   * BALANCE is exempt — it's a multi-column summary that always makes
   * sense (a stat that predates the selected era just shows a blank cell
   * for that column), never a dead end. "Todas las temporadas" enables
   * every stat, since each one has data for *some* era within "Todas". */
  function updateStatButtonAvailability_(data) {
    document.querySelectorAll('#stat-selector .stat-btn').forEach(function (btn) {
      var stat = btn.dataset.stat;
      if (stat === 'BALANCE' || state.era === '__all__') {
        btn.disabled = false;
        return;
      }
      var statBlock = data.stats[stat];
      var hasEra = !!statBlock && statBlock.eras.indexOf(state.era) >= 0;
      btn.disabled = !hasEra;
    });
  }

  function matchesSearch_(nombre) {
    if (!state.search) return true;
    return String(nombre).toLowerCase().indexOf(state.search) >= 0;
  }

  /** Assigns "competition" rank (ties share a rank; the rank after a
   * tie skips ahead by the tie's size — 1,2,2,4) to every item in
   * `rows`, which must already be sorted by value descending. Mutates
   * each row with a `.rank` property. Always called on the FULL,
   * unfiltered row set — the search box only hides rows afterward, it
   * never renumbers what's left. */
  function assignRanks_(rows, valueFn) {
    var prevVal = null, prevRank = 0;
    rows.forEach(function (row, i) {
      var v = Number(valueFn(row)) || 0;
      if (prevVal === null || v !== prevVal) {
        row.rank = i + 1;
        prevRank = row.rank;
        prevVal = v;
      } else {
        row.rank = prevRank;
      }
    });
  }

  function rankPillHtml(rank) {
    return String(rank);
  }

  function setTableHead(html) { document.querySelector('#leaderboard-table thead').innerHTML = html; }
  function setTableBody(html) {
    document.querySelector('#leaderboard-table tbody').innerHTML = html;
    syncStickyOffsets_();
  }

  /** The frozen leading columns' "left" offsets (--sticky-left-2/-3,
   * read by style.css) are measured from the ACTUAL rendered width of
   * the header row's cells, not assumed from a CSS width declaration.
   * These tables use table-layout: auto (so the Jugador name column
   * can stay content-flexible instead of a fixed width), and auto
   * layout only ever treats a cell's declared "width" as a hint, not a
   * guarantee — the real rendered width of the rank/dorsal columns can
   * differ slightly by device/font. A hardcoded rem-based offset left
   * a visible gap between dorsal and Jugador on one phone despite
   * looking correct on desktop; measuring what actually rendered is
   * correct everywhere, not just wherever it was last tuned. Called
   * after every table body render (from setTableBody, above), so it's
   * always in sync with whatever just got drawn — including the
   * BALANCE-mode column shift (rank column absent, so column 1 is
   * dorsal instead of rank; the formula is identical either way, it's
   * just "the width of whatever column 1 actually is").
   *
   * GUARDED against measuring while hidden: the table's very first
   * render happens in init(), before the user has clicked any tab —
   * if the Jugadores tab isn't the default active one, that render
   * happens while #leaderboard-table sits inside a display: none
   * panel, and getBoundingClientRect() on anything inside a hidden
   * subtree always returns 0. Writing that 0 as a real offset made the
   * Jugador column stick at the same left: 0 as the dorsal column,
   * completely covering it — worse than the gap this was meant to
   * fix. table.offsetParent is null whenever an ancestor is
   * display: none, so this bails out and leaves the CSS's rem
   * fallback in place instead; setupTabs()'s click handler re-calls
   * this once the tab is actually visible, so a real measurement
   * always follows shortly after. */
  function syncStickyOffsets_() {
    var table = document.getElementById('leaderboard-table');
    if (!table || !table.offsetParent) return;
    var headRow = table.querySelector('thead tr');
    if (!headRow || headRow.children.length < 2) return;
    var width1 = headRow.children[0].getBoundingClientRect().width;
    if (!width1) return;
    table.style.setProperty('--sticky-left-2', width1 + 'px');
    if (!table.classList.contains('balance-mode') && headRow.children.length >= 3) {
      var width2 = headRow.children[1].getBoundingClientRect().width;
      table.style.setProperty('--sticky-left-3', (width1 + width2) + 'px');
    }
  }
  // Same underlying reason as the tab-switch re-sync above: a rendered
  // width can go stale any time the viewport reflows the table without
  // re-rendering it — e.g. rotating a phone, or resizing a desktop
  // window — so re-measure on resize too. Cheap (a couple of
  // getBoundingClientRect reads) and a safe no-op while the leaderboard
  // tab is hidden, per this function's own visibility guard.
  window.addEventListener('resize', function () { syncStickyOffsets_(); });

  function setWideLayout(wide) {
    document.getElementById('leaderboard-wrap').classList.toggle('compact', !wide);
    // Only touch <main>'s wide class while Estadisticas is actually the
    // active section. renderLeaderboard() also runs once at init(),
    // before the user has ever navigated to Estadisticas -- unguarded,
    // that unconditional toggle stomped on whatever section (Inicio,
    // by default) activateSection_ had just correctly set <main> to,
    // leaving the home page narrow until the next section switch
    // resynced it. activateSection_/activateEstadisticasTab_ already
    // recompute the right value themselves on every real section/tab
    // switch, so this guard only ever blocks the init-time stomp.
    if (document.body.dataset.section === 'estadisticas') {
      document.querySelector('main').classList.toggle('wide', wide);
    }
  }

  function showLeaderboardTable() {
    document.getElementById('detail-message').hidden = true;
    document.getElementById('leaderboard-wrap').hidden = false;
  }

  function showDetailMessage(text) {
    var msg = document.getElementById('detail-message');
    msg.textContent = text;
    msg.hidden = false;
    document.getElementById('leaderboard-wrap').hidden = true;
  }

  /** Main dispatcher — picks one of three render modes based on the
   * "Mostrar detalle" toggle and which era is selected:
   *   - toggle off              -> simple TOT/single-era table (unchanged)
   *   - toggle on, "Todas"      -> one column per era (already in data.json)
   *   - toggle on, current era  -> per-match columns (already in data.json's "detail")
   *   - toggle on, older era    -> per-match columns, lazy-fetched from
   *                                data-history-detail.json (cached after first load)
   */
  function renderLeaderboard() {
    var data = state.data;
    if (!data) return;
    updateSeasonNavs_();

    document.getElementById('leaderboard-table').classList.toggle('balance-mode', state.stat === 'BALANCE');
    // Every non-BALANCE view is "# | Jugador | TOT | ..." with icon, dorsal
    // (season views only) and name merged into the one Jugador cell. The
    // class name is historical (it started as the all-time, dorsal-less
    // layout); see style.css (.sin-dorsal).
    document.getElementById('leaderboard-table').classList.toggle('sin-dorsal', state.stat !== 'BALANCE');

    if (state.stat === 'BALANCE') {
      showLeaderboardTable();
      setWideLayout(false);
      renderBalanceLeaderboard(data);
      return;
    }

    var statBlock = data.stats[state.stat];

    if (!statBlock || !statBlock.players.length) {
      showLeaderboardTable();
      setWideLayout(false);
      setTableHead('<tr><th>#</th><th>Jugador</th><th>TOT</th></tr>');
      setTableBody('<tr><td colspan="100" style="color:#7fa3a8;">Sin datos.</td></tr>');
      return;
    }

    if (!state.detail) {
      showLeaderboardTable();
      setWideLayout(false);
      renderSimpleLeaderboard(statBlock);
      return;
    }

    setWideLayout(true);

    if (state.era === '__all__') {
      showLeaderboardTable();
      renderEraWideLeaderboard(statBlock);
      return;
    }

    if (data.detail && state.era === data.detail.era && data.detail[state.stat]) {
      showLeaderboardTable();
      renderMatchDetailLeaderboard(data.detail[state.stat]);
      return;
    }

    // Older season — lazy fetch data-history-detail.json (once, cached).
    showDetailMessage('Cargando detalle...');
    var requestedEra = state.era, requestedStat = state.stat;
    fetchHistoryDetail()
      .then(function (historyData) {
        // If the user changed era/stat/toggle while this was in flight,
        // a fresh renderLeaderboard() already handled it — don't stomp it.
        if (!state.detail || state.era !== requestedEra || state.stat !== requestedStat) return;
        var eraData = historyData && historyData.eras && historyData.eras[requestedEra];
        var statDetail = eraData ? eraData[requestedStat] : undefined;
        if (!statDetail || !statDetail.columns || !statDetail.columns.length) {
          showDetailMessage('Detalle no disponible para esta temporada.');
          return;
        }
        showLeaderboardTable();
        renderMatchDetailLeaderboard(statDetail);
      })
      .catch(function (err) {
        if (!state.detail || state.era !== requestedEra || state.stat !== requestedStat) return;
        showDetailMessage('No se pudo cargar el detalle histórico.');
        console.error(err);
      });
  }

  function fetchHistoryDetail() {
    if (!state.historyDetailPromise) {
      state.historyDetailPromise = fetch(HISTORY_DETAIL_URL).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    return state.historyDetailPromise;
  }

  // ---------------- Otras (Estadísticas) ----------------
  // Miscellaneous extra team stats. Both tables are computed client-side
  // straight from every era's match log (same source as the Récords
  // streaks): current season from data.json, every older era from the
  // lazily-fetched data-history-detail.json. Standings math mirrors
  // computeStandingsFromMatches_ in dashboard_export.gs: PJ counts every
  // played match (unknown-score included), RD counts unknown-score ones,
  // which add nothing to PG/PE/PP/GF/GC/DIF/PTS.

  function emptyStandings_() {
    return { pj: 0, pg: 0, pe: 0, pp: 0, rd: 0, gf: 0, gc: 0, dif: 0, pts: 0 };
  }

  /** Efectividad: points / (games with a known result * 3), 0..1 (null
   * when there are no such games). Unknown-score games (RD) carry no
   * points, so they're excluded from the games played, like the other
   * ceilings here. */
  function efectividad_(st) {
    var games = (Number(st.pj) || 0) - (Number(st.rd) || 0);
    return games > 0 ? (Number(st.pts) || 0) / (games * 3) : null;
  }
  function formatEf_(v) {
    return (v === null || v === undefined) ? '' : (v * 100).toFixed(1) + '%';
  }
  /** Cell value for a standings column: 'ef' is derived, the rest are raw. */
  function standingsStat_(st, k) {
    return k === 'ef' ? efectividad_(st) : st[k];
  }

  function addMatchToStandings_(s, m) {
    s.pj++;
    if (m.resultado === 'unknown') { s.rd++; return; }
    if (m.resultado === 'g') s.pg++;
    else if (m.resultado === 'e') s.pe++;
    else if (m.resultado === 'p') s.pp++;
    s.gf += Number(m.gf) || 0;
    s.gc += Number(m.gc) || 0;
    s.dif = s.gf - s.gc;
    s.pts += Number(m.puntos) || 0;
  }

  /** Normalizes a raw hora ("8:00", "13:00", bare "1:00") to minutes
   * since midnight for ordering. Same rule as formatHoraAmPm_: games are
   * only ever played 8:00-14:00, so an hour of 1-2 means PM. */
  function horaOrdenMinutos_(hora) {
    var mins = parseHoraMinutes_(hora);
    if (mins === null) return null;
    if (mins < 3 * 60) mins += 12 * 60;
    return mins;
  }

  /** Top-N rivals by PJ (ties: more PTS, then name). Rivals grouped by
   * accent/case-insensitive name; the most frequent spelling is shown.
   * Blank rivals are skipped. */
  function buildRivalesRows_(byEra, limit) {
    var groups = {};
    Object.keys(byEra).forEach(function (era) {
      (byEra[era] || []).forEach(function (m) {
        if (!m.rival) return;
        var key = normalizeNombre_(m.rival);
        var g = groups[key] || (groups[key] = { labels: {}, standings: emptyStandings_() });
        g.labels[m.rival] = (g.labels[m.rival] || 0) + 1;
        addMatchToStandings_(g.standings, m);
      });
    });
    var rows = Object.keys(groups).map(function (k) {
      var g = groups[k];
      var label = Object.keys(g.labels).sort(function (a, b) { return g.labels[b] - g.labels[a] || a.localeCompare(b); })[0];
      return { label: label, standings: g.standings };
    });
    rows.sort(function (a, b) {
      return b.standings.pj - a.standings.pj || b.standings.pts - a.standings.pts || a.label.localeCompare(b.label);
    });
    return rows.slice(0, limit);
  }

  /** One row per distinct game time, earliest -> latest. Matches with no
   * parseable hora are left out. */
  function buildHorariosRows_(byEra) {
    var groups = {};
    Object.keys(byEra).forEach(function (era) {
      (byEra[era] || []).forEach(function (m) {
        var mins = horaOrdenMinutos_(m.hora);
        if (mins === null) return;
        var g = groups[mins] || (groups[mins] = { mins: mins, label: formatHoraAmPm_(m.hora), standings: emptyStandings_() });
        addMatchToStandings_(g.standings, m);
      });
    });
    return Object.keys(groups).map(function (k) { return groups[k]; })
      .sort(function (a, b) { return a.mins - b.mins; });
  }

  var OTRAS_STAT_KEYS_ = ['pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'ef'];

  /** Fills one of the Otras tables. Same per-column color scales and
   * plain PJ/RD as the all-seasons balance table. */
  function renderOtrasTable_(tableId, rows, withTotal) {
    state.otrasTablas[tableId] = { tableId: tableId, rows: rows, withTotal: withTotal };
    var ordenKey = tableId === 'otras-rivales-table' ? 'rivales' : 'horarios';
    refrescarCabeceraOrden_(tableId, ordenKey);
    var tbody = document.querySelector('#' + tableId + ' tbody');
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="10" style="color:#7fa3a8;">Sin datos.</td></tr>';
      return;
    }
    var SCALE = {
      pg: { low: COLORS.greyCell, high: COLORS.good },
      pe: { low: COLORS.greyCell, high: COLORS.draw },
      pp: { low: COLORS.greyCell, high: COLORS.bad },
      gf: { low: COLORS.greyCell, high: COLORS.scaleBest },
      gc: { low: COLORS.greyCell, high: COLORS.gcColor },
      dif: { low: COLORS.gcColor, high: COLORS.scaleBest },
      ef: { low: COLORS.greyCell, high: COLORS.good }
    };
    var ranges = {};
    OTRAS_STAT_KEYS_.forEach(function (k) {
      if (!SCALE[k]) return;
      if (k === 'ef') { ranges[k] = { min: 0, max: 1 }; return; } // EF%: fixed 0%-100%
      var vals = rows.map(function (r) { return Number(r.standings[k]) || 0; });
      ranges[k] = { min: Math.min.apply(null, vals), max: Math.max.apply(null, vals) };
    });
    // `rows` is in the table's default order; the table shows a sorted copy (the TOTAL row stays last).
    var filasOrdenadas = ordenarFilas_(rows, ordenActual_(ordenKey), function (r, col) {
      if (col === 'rival') return r.label;
      if (col === 'hora') return r.mins;
      var v = standingsStat_(r.standings, col);
      return v === null || v === undefined ? null : Number(v);
    });
    var html = filasOrdenadas.map(function (r) {
      var cells = OTRAS_STAT_KEYS_.map(function (k) {
        var v = standingsStat_(r.standings, k);
        var color = (SCALE[k] && v !== null) ? (k === 'ef' ? efColor_(v) : k === 'dif' ? difColor_(v, ranges[k].min, ranges[k].max) : scaleColor_(v, ranges[k].min, ranges[k].max, SCALE[k].low, SCALE[k].high)) : null;
        return '<td class="val-strong"' + styleAttr_(color) + '>' + esc(k === 'ef' ? formatEf_(v) : v) + '</td>';
      }).join('');
      return '<tr><td class="val-strong">' + esc(r.label) + '</td>' + cells + '</tr>';
    }).join('');
    if (withTotal) {
      var totals = {};
      ['pj', 'pg', 'pe', 'pp', 'rd', 'gf', 'gc', 'dif', 'pts'].forEach(function (k) {
        totals[k] = rows.reduce(function (sum, r) { return sum + (Number(r.standings[k]) || 0); }, 0);
      });
      var totalCells = OTRAS_STAT_KEYS_.map(function (k) {
        return '<td class="val-strong">' + esc(k === 'ef' ? formatEf_(efectividad_(totals)) : totals[k]) + '</td>';
      }).join('');
      html += '<tr class="total-row"><td class="val-strong">TOTAL</td>' + totalCells + '</tr>';
    }
    tbody.innerHTML = html;
  }

  /** Horizontal bar chart: games (PJ) per game time, earliest at the
   * top. Each bar ends with its own "PJ · %" label (drawn by a small
   * inline plugin — no extra Chart.js plugin dependency), so even the
   * very short bars stay readable. Value axis and gridlines are hidden
   * since the labels carry the numbers; the wrapper's height grows with
   * the number of rows so every time keeps a comfortable row height. */
  function renderHorariosChart_(rows) {
    var total = rows.reduce(function (sum, r) { return sum + r.standings.pj; }, 0) || 1;
    var wrap = document.getElementById('otras-horarios-chart-wrap');
    if (wrap) wrap.style.height = (rows.length * 40 + 40) + 'px';
    var options = chartBaseOptions_();
    options.indexAxis = 'y';
    options.interaction = { mode: 'nearest', intersect: true };
    options.layout = { padding: { right: 90 } };
    options.plugins.legend = { display: false };
    options.plugins.tooltip.callbacks = {
      label: function (ctx) {
        var pj = ctx.parsed.x;
        return pj + ' partidos (' + (pj * 100 / total).toFixed(1) + '%)';
      }
    };
    options.scales = {
      x: { display: false, beginAtZero: true, grid: { display: false } },
      y: { ticks: { color: '#ffffff', autoSkip: false, font: { weight: '700', size: 13 } }, grid: { display: false } }
    };
    var endLabels = {
      id: 'horariosEndLabels',
      afterDatasetsDraw: function (chart) {
        var ctx = chart.ctx;
        var meta = chart.getDatasetMeta(0);
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 12px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        meta.data.forEach(function (bar, i) {
          var pj = rows[i].standings.pj;
          ctx.fillText(pj + ' (' + (pj * 100 / total).toFixed(1) + '%)', bar.x + 6, bar.y);
        });
        ctx.restore();
      }
    };
    renderChart_('otras-horarios-chart', {
      type: 'bar',
      data: {
        labels: rows.map(function (r) { return r.label; }),
        datasets: [{ label: 'PJ', data: rows.map(function (r) { return r.standings.pj; }), backgroundColor: COLORS.scaleBest, barPercentage: 0.8, categoryPercentage: 0.75 }]
      },
      options: options,
      plugins: [endLabels]
    });
  }

  function renderOtras_() {
    var msg = document.getElementById('otras-message');
    var content = document.getElementById('otras-content');
    if (!state.data || !msg || !content) return;
    msg.textContent = 'Cargando...';
    msg.hidden = false;
    content.hidden = true;
    fetchHistoryDetail()
      .then(function (historyData) { showOtras_(allEraMatches_(historyData), historyData); })
      .catch(function (err) {
        // Degrade to what's already in hand (current season only).
        var cur = state.data.currentSeason;
        if (cur && cur.matches && cur.matches.length) {
          var only = {}; only[cur.era] = cur.matches;
          showOtras_(only, null);
          return;
        }
        msg.textContent = 'No se pudo cargar el detalle histórico.';
        console.error(err);
      });
  }

  /** Top 10 per position (POR/DEF/MED/DEL) in games started, all-time:
   * counts, per player, every PI cell equal to that position code across
   * every era that has PI detail (SUP and blanks never count). Same row
   * markup and standard-competition ranking as Líderes Históricos. */
  function renderLideresPosiciones_(historyData) {
    var wrap = document.getElementById('otras-titulares');
    var title = document.getElementById('lideres-posicion-title');
    if (!wrap) return;
    if (title) title.innerHTML = 'Partidos Iniciados por Posición' + statRangeBtnHtml_('PI');
    var POS = [['POR', 'Portero'], ['DEF', 'Defensa'], ['MED', 'Medio'], ['DEL', 'Delantero']];
    var counts = {};
    POS.forEach(function (p) { counts[p[0]] = {}; });
    var nombres = {};
    var detailByEra = allEraStatDetail_(historyData, 'PI');
    Object.keys(detailByEra).forEach(function (era) {
      var block = detailByEra[era];
      if (!block || !block.players) return;
      block.players.forEach(function (pl) {
        if (pl.isUtility || !pl.playerId) return;
        nombres[pl.playerId] = pl.nombre;
        (pl.byMatch || []).forEach(function (v) {
          var code = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
          if (counts[code]) counts[code][pl.playerId] = (counts[code][pl.playerId] || 0) + 1;
        });
      });
    });
    wrap.innerHTML = POS.map(function (p) {
      var c = POSITION_COLORS_[p[0]];
      var list = Object.keys(counts[p[0]]).map(function (pid) {
        return { playerId: pid, nombre: nombres[pid], total: counts[p[0]][pid] };
      }).sort(function (a, b) {
        return b.total - a.total || String(a.nombre).localeCompare(String(b.nombre));
      }).slice(0, 10);
      var lastTotal = null, lastRank = 0;
      var rowsHtml = list.length
        ? list.map(function (r, i) {
            var rank = (lastTotal !== null && r.total === lastTotal) ? lastRank : i + 1;
            lastTotal = r.total; lastRank = rank;
            return '<a class="record-leader-row jugador-link" href="' + esc(hrefPerfil_(r.playerId)) + '" data-jugador-id="' + esc(r.playerId) + '">' +
              '<span class="record-leader-rank">' + rank + '</span>' +
              '<span class="record-leader-nombre">' + jugadorIconoHtml_(r.playerId) + esc(statsDisplayNombre_(r.playerId, r.nombre)) + '</span>' +
              '<span class="record-leader-total">' + esc(r.total) + '</span></a>';
          }).join('')
        : '<p class="detail-message">Sin datos.</p>';
      return '<div class="record-leader-col"><h4><span class="pos-legend-swatch" style="background:' + c.bg + '"></span>' + esc(p[1]) + '</h4>' + rowsHtml + '</div>';
    }).join('');
  }

  /** Goles Anotados: how many games the team scored (GF) and conceded
   * (GC) exactly N goals, N = 0..max, as paired horizontal bars (green =
   * scored, red = conceded). Unknown-score games and games decided by
   * default are ignored. */
  function renderGolesChart_(byEra, historyData) {
    var defaults = defaultJornadasByEra_(historyData);
    var gf = [], gc = [], games = 0;
    Object.keys(byEra).forEach(function (era) {
      (byEra[era] || []).forEach(function (m) {
        if (m.resultado !== 'g' && m.resultado !== 'p' && m.resultado !== 'e') return;
        if (m.gf === null || m.gf === undefined || m.gc === null || m.gc === undefined) return;
        if (defaults[era] && defaults[era][m.jornada]) return;
        var a = Number(m.gf), b = Number(m.gc);
        if (isNaN(a) || isNaN(b)) return;
        games++;
        gf[a] = (gf[a] || 0) + 1;
        gc[b] = (gc[b] || 0) + 1;
      });
    });
    var max = Math.max(gf.length, gc.length) - 1;
    var wrap = document.getElementById('otras-goles-chart-wrap');
    if (max < 0) { if (wrap) wrap.style.height = '60px'; return; }
    var labels = [], dataGf = [], dataGc = [];
    for (var n = 0; n <= max; n++) {
      labels.push(String(n));
      dataGf.push(gf[n] || 0);
      dataGc.push(gc[n] || 0);
    }
    if (wrap) wrap.style.height = (labels.length * 58 + 70) + 'px';
    var options = chartBaseOptions_();
    options.indexAxis = 'y';
    options.interaction = { mode: 'nearest', intersect: true };
    options.layout = { padding: { right: 90 } };
    options.plugins.legend = { labels: { color: '#ffffff' } };
    options.plugins.tooltip.callbacks = {
      label: function (ctx) {
        var v = ctx.parsed.x;
        return ctx.dataset.label + ': ' + v + ' partidos (' + (games ? (v * 100 / games).toFixed(1) : '0.0') + '%)';
      }
    };
    options.scales = {
      x: { display: false, beginAtZero: true, grid: { display: false } },
      y: { ticks: { color: '#ffffff', autoSkip: false, font: { weight: '700', size: 13 } }, grid: { display: false } }
    };
    var endLabels = {
      id: 'golesEndLabels',
      afterDatasetsDraw: function (chart) {
        var ctx = chart.ctx;
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 12px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        chart.data.datasets.forEach(function (ds, di) {
          chart.getDatasetMeta(di).data.forEach(function (bar, i) {
            var v = ds.data[i];
            ctx.fillText(v + ' (' + (games ? (v * 100 / games).toFixed(1) : '0.0') + '%)', bar.x + 6, bar.y);
          });
        });
        ctx.restore();
      }
    };
    renderChart_('otras-goles-chart', {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          { label: 'Goles a favor', data: dataGf, backgroundColor: COLORS.good, barPercentage: 0.95, categoryPercentage: 0.7 },
          { label: 'Goles en contra', data: dataGc, backgroundColor: COLORS.bad, barPercentage: 0.95, categoryPercentage: 0.7 }
        ]
      },
      options: options,
      plugins: [endLabels]
    });
  }

  function showOtras_(byEra, historyData) {
    var msg = document.getElementById('otras-message');
    var content = document.getElementById('otras-content');
    msg.hidden = true;
    content.hidden = false; // visible before charting so Chart.js can measure the canvas
    renderOtrasTable_('otras-rivales-table', buildRivalesRows_(byEra, 10), false);
    renderGolesChart_(byEra, historyData);
    var horarios = buildHorariosRows_(byEra);
    renderOtrasTable_('otras-horarios-table', horarios, true);
    renderHorariosChart_(horarios);
  }


  // ---------------- Líderes ----------------

  /** Leader names for one stat: every tied leader side by side (icon +
   * name linking to the profile); the shared total is shown once, in its
   * own column. */
  function liderNombresHtml_(leaders) {
    return '<div class="lider-nombres">' + leaders.map(function (l) {
      return '<a class="lider-row jugador-link" href="' + esc(hrefPerfil_(l.playerId)) + '" data-jugador-id="' + esc(l.playerId) + '">' +
        '<span class="lider-nombre">' + jugadorIconoHtml_(l.playerId) + esc(l.nombre) + '</span></a>';
    }).join('') + '</div>';
  }

  /** Max-total player(s) of one map {playerId: total}; ties all kept
   * (ordered by name), nothing for a max of 0. */
  function topLeaders_(totals, nombres) {
    var max = 0;
    Object.keys(totals).forEach(function (pid) { if (totals[pid] > max) max = totals[pid]; });
    if (!max) return [];
    return Object.keys(totals).filter(function (pid) { return totals[pid] === max; })
      .map(function (pid) { return { playerId: pid, nombre: nombres[pid], total: max }; })
      .sort(function (a, b) { return String(a.nombre).localeCompare(String(b.nombre)); });
  }

  /** One Líderes box's body: stat selector, stat title (with its era-range
   * icon) and a Total/Líder table of the selected stat. Periods where that
   * stat has no leader (AST before 2022/23, for example) are left out. */
  function renderLideresBox_(key, labelHeader) {
    var rows = state.lideresRows[key];
    var host = document.getElementById('lideres-' + key + '-body');
    if (!rows || !host) return;
    var stat = state.lideresStat;
    var selector = '<div class="stat-selector lideres-stat-selector">' + STATS_ORDER.map(function (st) {
      return '<button type="button" class="stat-btn' + (st === stat ? ' active' : '') + '" data-stat="' + st + '">' + st + '</button>';
    }).join('') + '</div>';
    var body = rows.filter(function (r) { return r.leaders[stat] && r.leaders[stat].length; }).map(function (r) {
      var leaders = r.leaders[stat];
      return '<tr><td class="val-strong lider-periodo">' + r.labelHtml + '</td>' +
        '<td class="lider-celda-total"><span class="lider-total">' + esc(leaders[0].total) + '</span></td>' +
        '<td class="lider-celda">' + liderNombresHtml_(leaders) + '</td></tr>';
    }).join('');
    host.innerHTML = selector +
      '<h4 class="lideres-stat-title">' + esc(STAT_TITLES[stat] || stat) + statRangeBtnHtml_(stat) + '</h4>' +
      '<div class="table-wrap lideres-wrap"><table class="lideres-table">' +
      '<thead><tr><th>' + labelHeader + '</th><th>Total</th><th>Líder</th></tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderLideresBoxes_() {
    renderLideresBox_('torneo', 'Torneo');
    renderLideresBox_('anio', 'Año');
  }

  function setupLideresSelectors_() {
    var tab = document.getElementById('tab-lideres');
    if (!tab) return;
    tab.addEventListener('click', function (e) {
      var btn = e.target.closest('.lideres-stat-selector .stat-btn');
      if (!btn) return;
      state.lideresStat = btn.dataset.stat;
      renderLideresBoxes_();
      syncHash_(true);
    });
  }

  /** Por torneo: straight from data.stats[stat].players[].byEra — no fetch. */
  function renderLideresTorneo_() {
    var data = state.data;
    var nombres = {};
    var rows = (data.seasons || []).slice().reverse().map(function (s) {
      var leaders = {};
      STATS_ORDER.forEach(function (stat) {
        var block = data.stats && data.stats[stat];
        var totals = {};
        if (block && (block.eras || []).indexOf(s.era) !== -1) {
          block.players.forEach(function (p) {
            var v = Number(p.byEra && p.byEra[s.era]);
            if (p.playerId && v > 0) { totals[p.playerId] = v; nombres[p.playerId] = p.nombre; }
          });
        }
        leaders[stat] = topLeaders_(totals, nombres);
      });
      return {
        labelHtml: esc(formatEraLabel_(s.era)) +
          (data.currentSeason && s.era === data.currentSeason.era ? '<span class="lider-encurso">En curso</span>' : ''),
        leaders: leaders
      };
    });
    state.lideresRows.torneo = rows;
    renderLideresBox_('torneo', 'Torneo');
  }

  /** Por año: every match counts toward the calendar year of its own
   * date (a 2022/23 season splits across 2022 and 2023). Totals are
   * rebuilt from the per-match detail: GOL/AST sum the numbers, PA counts
   * attended games, PI counts starts (POR/DEF/MED/DEL). */
  function renderLideresAnio_(historyData) {
    var matchesByEra = allEraMatches_(historyData);
    var years = {};     // year -> stat -> playerId -> total
    var nombres = {};
    STATS_ORDER.forEach(function (stat) {
      var detail = allEraStatDetail_(historyData, stat);
      Object.keys(detail).forEach(function (era) {
        var block = detail[era];
        if (!block || !block.players) return;
        var fechaByIdx = (block.columns || []).map(function (c) {
          var jor = String(c.partido || '').split(' ')[0];
          var m = (matchesByEra[era] || []).filter(function (x) { return x.jornada === jor; })[0];
          return m && m.fecha ? String(m.fecha).slice(0, 4) : null;
        });
        block.players.forEach(function (p) {
          if (p.isUtility || !p.playerId) return;
          (p.byMatch || []).forEach(function (v, idx) {
            var year = fechaByIdx[idx];
            if (!year || v === null || v === undefined || v === '') return;
            var add = 0;
            if (stat === 'GOL' || stat === 'AST') add = Number(v) || 0;
            else if (stat === 'PA') add = 1;
            else add = ({ POR: 1, DEF: 1, MED: 1, DEL: 1 })[String(v).trim().toUpperCase()] || 0;
            if (!add) return;
            nombres[p.playerId] = p.nombre;
            var y = years[year] = years[year] || {};
            var t = y[stat] = y[stat] || {};
            t[p.playerId] = (t[p.playerId] || 0) + add;
          });
        });
      });
    });
    var currentYear = String(new Date().getFullYear());
    var rows = Object.keys(years).sort().reverse().map(function (year) {
      var leaders = {};
      STATS_ORDER.forEach(function (stat) { leaders[stat] = topLeaders_(years[year][stat] || {}, nombres); });
      return { labelHtml: esc(year) + (year === currentYear ? '<span class="lider-encurso">En curso</span>' : ''), leaders: leaders };
    });
    state.lideresRows.anio = rows;
    renderLideresBox_('anio', 'Año');
  }

  /** Torneos Participados: top 10 by number of seasons (eras) a player
   * attended at least one game. PA > 0 counts; an era with no PA data
   * for the player's row still counts when any other stat (PI, GOL, AST)
   * shows he played, so eras whose PA was never recovered aren't lost. */
  function torneosParticipadosColHtml_() {
    var data = state.data;
    if (!data) return '';
    var eras = {}, nombres = {};
    STATS_ORDER.forEach(function (stat) {
      var block = data.stats && data.stats[stat];
      if (!block) return;
      block.players.forEach(function (p) {
        if (!p.playerId) return;
        nombres[p.playerId] = nombres[p.playerId] || p.nombre;
        Object.keys(p.byEra || {}).forEach(function (era) {
          if (Number(p.byEra[era]) > 0) {
            eras[p.playerId] = eras[p.playerId] || {};
            eras[p.playerId][era] = true;
          }
        });
      });
    });
    var list = Object.keys(eras).map(function (pid) {
      return { playerId: pid, nombre: nombres[pid], total: Object.keys(eras[pid]).length };
    }).sort(function (a, b) {
      return b.total - a.total || String(a.nombre).localeCompare(String(b.nombre));
    }).slice(0, 10);
    var lastTotal = null, lastRank = 0;
    var rowsHtml = list.map(function (p, i) {
      var rank = (lastTotal !== null && p.total === lastTotal) ? lastRank : i + 1;
      lastTotal = p.total; lastRank = rank;
      return '<a class="record-leader-row jugador-link" href="' + esc(hrefPerfil_(p.playerId)) + '" data-jugador-id="' + esc(p.playerId) + '">' +
        '<span class="record-leader-rank">' + rank + '</span>' +
        '<span class="record-leader-nombre">' + jugadorIconoHtml_(p.playerId) + esc(statsDisplayNombre_(p.playerId, p.nombre)) + '</span>' +
        '<span class="record-leader-total">' + esc(p.total) + '</span></a>';
    }).join('');
    return '<div class="record-leader-col"><h4>Torneos Participados</h4>' + (rowsHtml || '<p class="detail-message">Sin datos.</p>') + '</div>';
  }

  function renderLideres_() {
    if (!state.data) return;
    var msg = document.getElementById('lideres-message');
    var anio = document.getElementById('lideres-anio-box');
    var pos = document.getElementById('lideres-posicion-box');
    renderLideresTorneo_();
    msg.textContent = 'Cargando...';
    msg.hidden = false;
    function show_(historyData) {
      msg.hidden = true;
      anio.hidden = false;
      pos.hidden = false;
      renderLideresAnio_(historyData);
      renderLideresPosiciones_(historyData);
    }
    fetchHistoryDetail()
      .then(show_)
      .catch(function (err) {
        // Degrade to the current season's own detail.
        show_(null);
        console.error(err);
      });
  }

  // ---------------- Récords ----------------

  /** Líderes Históricos — top 10 per stat, all-time. No fetch needed:
   * data.stats[stat].players already arrives sorted by all-time total
   * (dorsal-ascending tiebreak) straight from the Apps Script export
   * (writeStatTab_ physically re-sorts the historical doc's own tabs on
   * every write) — this just takes the first 10 rows as-is. Dorsal isn't
   * shown here (Daniel: unnecessary, can even be misleading — a
   * player's dorsal has changed across eras, so printing whichever one
   * happens to be "current" next to an ALL-TIME total reads oddly). */
  function renderRecordsLeaders_() {
    var data = state.data;
    var wrap = document.getElementById('records-leaders');
    if (!data || !wrap) return;
    wrap.innerHTML = STATS_ORDER.map(function (stat) {
      var block = data.stats && data.stats[stat];
      var top = block ? block.players.slice(0, 10) : [];
      // Standard competition ranking (same convention as the Sheets
      // RANK.EQ this data is sorted by) — a tie shares one rank number
      // instead of counting sequentially, e.g. two players tied for
      // 4th both show "4", and whoever's next shows "6", not "5".
      var lastTotal = null, lastRank = 0;
      var rowsHtml = top.length
        ? top.map(function (p, i) {
            var rank = (lastTotal !== null && p.total === lastTotal) ? lastRank : i + 1;
            lastTotal = p.total;
            lastRank = rank;
            var linkAttrs = p.playerId ? ' href="' + esc(hrefPerfil_(p.playerId)) + '" data-jugador-id="' + esc(p.playerId) + '"' : '';
            var linkClass = p.playerId ? ' jugador-link' : '';
            var rowTag = p.playerId ? 'a' : 'div';
            return '<' + rowTag + ' class="record-leader-row' + linkClass + '"' + linkAttrs + '><span class="record-leader-rank">' + rank + '</span>' +
              '<span class="record-leader-nombre">' + jugadorIconoHtml_(p.playerId) + esc(statsDisplayNombre_(p.playerId, p.nombre)) + '</span>' +
              '<span class="record-leader-total">' + esc(p.total) + '</span></' + rowTag + '>';
          }).join('')
        : '<p class="detail-message">Sin datos.</p>';
      // Era-range info icon (Stage 9) - replaces the old always-
      // visible subtitle line with the same hover/tap icon every
      // other stat title on the site now uses, instead of repeating
      // the range as plain text in every one of these 4 cards.
      return '<div class="record-leader-col"><h4>' + esc(STAT_TITLES[stat] || stat) + statRangeBtnHtml_(stat) + '</h4>' + rowsHtml + '</div>';
    }).join('') + torneosParticipadosColHtml_();
  }

  /** Every era's own match log (RES), keyed by era — current season's
   * straight from data.json, every older era's from the lazily-fetched
   * historyData.equipo (no entry at all for the 3 legacy-only eras,
   * which never had a season doc / RES tab to begin with). Shared by
   * every match-level record below (team goals, both streaks) and the
   * Equipo tab's own all-time balance table. */
  function allEraMatches_(historyData) {
    var data = state.data;
    var byEra = {};
    (data.seasons || []).forEach(function (s) {
      var era = s.era;
      if (data.currentSeason && era === data.currentSeason.era) {
        byEra[era] = data.currentSeason.matches || [];
      } else {
        var e = historyData && historyData.equipo && historyData.equipo[era];
        byEra[era] = (e && e.matches) || [];
      }
    });
    return byEra;
  }

  /** Every era's own per-match detail block for one stat (columns +
   * per-player byMatch) — GOL or AST, keyed by era. Current season's
   * from data.detail[stat], every older era's from the lazily-fetched
   * historyData.eras[era][stat] (GOL only for the 3 legacy-only eras —
   * AST simply has no entry there, same as everywhere else in this
   * project AST predates 2022/23). */
  function allEraStatDetail_(historyData, stat) {
    var data = state.data;
    var byEra = {};
    (data.seasons || []).forEach(function (s) {
      var era = s.era;
      if (data.currentSeason && era === data.currentSeason.era && data.detail && data.detail[stat]) {
        byEra[era] = data.detail[stat];
        return;
      }
      var e = historyData && historyData.eras && historyData.eras[era] && historyData.eras[era][stat];
      if (e) byEra[era] = e;
    });
    return byEra;
  }

  /** All 4 stat blocks (GOL/AST/PA/PI) for one era, whichever the era
   * actually has (see allEraStatDetail_) — shape matches data.detail,
   * consumed by partidoColumnasHtml_ for any era, not just the current
   * one (Stage 9's standalone match-sheet page). */
  function buildPartidoDetalle_(era, historyData) {
    var detail = {};
    ['GOL', 'AST', 'PA', 'PI'].forEach(function (stat) {
      var byEra = allEraStatDetail_(historyData, stat);
      if (byEra[era]) detail[stat] = byEra[era];
    });
    return detail;
  }

  /** Every played match across every era, in one flat, full
   * chronological order (data.seasons is oldest-first) — lets Prev/
   * Next on the match-sheet page (Stage 9) flow freely across a season
   * boundary rather than stopping at the edges, per Daniel's own call.
   * Each entry is just {era, jornada} — enough to re-look-up the real
   * match via allEraMatches_ when needed. */
  function allMatchesFlat_(historyData) {
    var data = state.data;
    var matchesByEra = allEraMatches_(historyData);
    var flat = [];
    (data.seasons || []).forEach(function (s) {
      (matchesByEra[s.era] || []).forEach(function (m) { flat.push({ era: s.era, jornada: m.jornada }); });
    });
    return flat;
  }

  /** Sorts a record card's tied entries most-recent-first. Every entry
   * carries its own `era`, matched against data.seasons' own chronological
   * (oldest-first) order to rank eras; entries whose real-world date is
   * known (a specific match, carried as a private `_fecha` field, e.g.
   * "2024-06-16") break same-era ties by that date too. Without this,
   * entries just came out in whatever order the underlying era/match
   * iteration happened to produce — not a consistent or readable order
   * (Daniel: e.g. the "most goals in a match" ties showed up visibly
   * scrambled). Applied to every record card that can have ties. */
  function sortRecordEntriesRecentFirst_(entries) {
    var seasons = (state.data && state.data.seasons) || [];
    var eraIdx = {};
    seasons.forEach(function (s, i) { eraIdx[s.era] = i; });
    return entries.slice().sort(function (a, b) {
      var ea = a.era in eraIdx ? eraIdx[a.era] : -1;
      var eb = b.era in eraIdx ? eraIdx[b.era] : -1;
      if (ea !== eb) return eb - ea; // higher index = more recent era = first
      if (a._fecha && b._fecha) return a._fecha < b._fecha ? 1 : (a._fecha > b._fecha ? -1 : 0);
      return 0;
    });
  }

  /** Highest single-match value for one player stat (GOL or AST) across
   * every era, every real player ([Default]/[Autogoles] utility rows
   * excluded — a team-credit goal isn't a player's own record). Every
   * tie at the max gets its own entry. Match context (rival/fecha) comes
   * from a jornada-prefix join against that era's own RES matches
   * (allEraMatches_, same join convention detailColumnIndex_ already
   * uses elsewhere) — falls back to the raw "J1 MAP"-style column text
   * when there's no matches list to join against at all (GOL's 3
   * legacy-only eras, which have match detail but never had a RES tab). */
  function mostStatInMatchRecord_(historyData, stat) {
    var detailByEra = allEraStatDetail_(historyData, stat);
    var matchesByEra = allEraMatches_(historyData);
    var best = []; // [{nombre, era, valor, columnIdx}]
    var max = 0;

    Object.keys(detailByEra).forEach(function (era) {
      var block = detailByEra[era];
      if (!block || !block.columns || !block.players) return;
      block.players.forEach(function (p) {
        if (p.isUtility) return;
        (p.byMatch || []).forEach(function (v, idx) {
          var n = Number(v);
          if (!n || isNaN(n)) return;
          if (n > max) { max = n; best = []; }
          if (n === max) best.push({ nombre: p.nombre, playerId: p.playerId, era: era, valor: n, columnIdx: idx });
        });
      });
    });

    return {
      max: max,
      entries: sortRecordEntriesRecentFirst_(best.map(function (b) {
        var column = detailByEra[b.era].columns[b.columnIdx];
        var jornada = String(column.partido || '').split(' ')[0];
        var matches = matchesByEra[b.era] || [];
        var match = matches.filter(function (m) { return m.jornada === jornada; })[0];
        var label = match ? ('vs ' + rivalLabel_(match.rival) + ' (' + formatFechaCorta_(match.fecha) + ')') : column.partido;
        return { nombre: b.nombre, playerId: b.playerId, era: b.era, valor: b.valor, matchLabel: label, jornada: match ? jornada : null, _fecha: match && match.fecha };
      }))
    };
  }

  /** Highest SEASON total for one player stat (GOL or AST) — this one
   * needs no historical-detail fetch at all, data.stats[stat].players[]
   * .byEra already holds every era's totals straight from the main
   * data.json. Computed alongside the fetch-dependent records anyway
   * (see renderRecordsHighlights_) purely so the whole Récords section
   * pops in together instead of some cards appearing before others. */
  function mostStatInSeasonRecord_(stat) {
    var data = state.data;
    var block = data.stats && data.stats[stat];
    var best = []; // [{nombre, era, valor}]
    var max = 0;
    if (block) {
      block.players.forEach(function (p) {
        Object.keys(p.byEra || {}).forEach(function (era) {
          var n = Number(p.byEra[era]);
          if (!n || isNaN(n)) return;
          if (n > max) { max = n; best = []; }
          if (n === max) best.push({ nombre: p.nombre, playerId: p.playerId, era: era, valor: n });
        });
      });
    }
    return { max: max, entries: sortRecordEntriesRecentFirst_(best.map(function (b) { return { nombre: b.nombre, playerId: b.playerId, era: b.era }; })) };
  }

  /** Highest single-match team GF across every era — same join as
   * mostStatInMatchRecord_ but reading straight off each match's own gf
   * field (allEraMatches_), no per-player detail involved. */
  function mostTeamGoalsInMatchRecord_(historyData) {
    var matchesByEra = allEraMatches_(historyData);
    var best = []; // [{era, match}]
    var max = 0;
    Object.keys(matchesByEra).forEach(function (era) {
      matchesByEra[era].forEach(function (m) {
        var n = Number(m.gf);
        if (!n || isNaN(n)) return;
        if (n > max) { max = n; best = []; }
        if (n === max) best.push({ era: era, match: m });
      });
    });
    return {
      max: max,
      entries: sortRecordEntriesRecentFirst_(best.map(function (b) {
        return { era: b.era, jornada: b.match.jornada, matchLabel: 'vs ' + rivalLabel_(b.match.rival) + ' (' + formatFechaCorta_(b.match.fecha) + ')', _fecha: b.match.fecha };
      }))
    };
  }

  /** Highest SEASON team GF total — reuses buildTeamBalanceRows_ (the
   * exact same all-time-balance computation the Equipo tab's own "Todas
   * las temporadas" table already does), rather than re-deriving
   * standings a second way. Era list is every season in data.seasons —
   * buildTeamBalanceRows_ drops any era with no standings on its own. */
  function mostTeamGoalsInSeasonRecord_(historyData) {
    var data = state.data;
    var eras = (data.seasons || []).map(function (s) { return s.era; }).slice().reverse();
    var rows = buildTeamBalanceRows_(data, eras, historyData);
    var best = []; // [era, ...]
    var max = 0;
    rows.forEach(function (r) {
      var n = Number(r.standings.gf);
      if (!n || isNaN(n)) return;
      if (n > max) { max = n; best = []; }
      if (n === max) best.push(r.era);
    });
    return { max: max, entries: sortRecordEntriesRecentFirst_(best.map(function (era) { return { era: era }; })) };
  }

  /** Longest run of consecutive matches satisfying `matchOk` (a function
   * of the resultado letter) across the FULL chronological match history
   * — every era in data.seasons order, each era's own matches already
   * jornada-ordered (the 3 legacy-only eras contribute nothing,
   * allEraMatches_ never has a real entry for them). Every streak tied
   * at the max length gets its own entry, not just the first/most recent
   * one found. Shared by the win-streak and unbeaten-streak records
   * below — rival names deliberately left out of the range label
   * (Daniel: showing just the two EDGE matches' rivals doesn't convey
   * anything about the whole streak and just clutters the read), so it's
   * only ever era + jornada. */
  function longestStreakRecord_(historyData, matchOk, opts) {
    var data = state.data;
    var matchesByEra = allEraMatches_(historyData);
    // Optional: games decided by default are ignored (neither extend nor
    // break the streak) — used by the scoring streak, since default-
    // awarded goals aren't real goals.
    var defaults = (opts && opts.skipDefaults) ? defaultJornadasByEra_(historyData) : null;
    var all = [];
    (data.seasons || []).forEach(function (s) {
      (matchesByEra[s.era] || []).forEach(function (m) { all.push({ era: s.era, match: m }); });
    });

    var streaks = [];
    var current = null;
    all.forEach(function (entry) {
      if (defaults && defaults[entry.era] && defaults[entry.era][entry.match.jornada]) return;
      // Unknown-score matches (resultado === 'unknown', see the
      // unknown-score-matches feature) are treated as a loss ('p') for
      // streak purposes specifically — Daniel's explicit call: with no
      // real score on record, there's no way to confirm the streak
      // actually held through that game, and a streak record should
      // only ever claim what's genuinely verified. So it breaks BOTH
      // the win streak (never an actual recorded win) and the unbeaten
      // streak (can't be confirmed as not-a-loss either) — never
      // extends either one, and can never become a streak's own
      // start/end edge.
      var r = entry.match.resultado === 'unknown' ? 'p' : entry.match.resultado;
      if (matchOk(r, entry.match, entry.match.resultado === 'unknown')) {
        if (!current) current = { length: 0, start: entry };
        current.length++;
        current.end = entry;
      } else if (current) {
        streaks.push(current);
        current = null;
      }
    });
    if (current) { current.active = true; streaks.push(current); } // still running through the latest game

    var max = streaks.reduce(function (m, s) { return Math.max(m, s.length); }, 0);
    var top = streaks.filter(function (s) { return s.length === max; });

    return {
      max: max,
      // Sorted (and tie-broken) by the streak's own END, not its start —
      // that's the more recent of the two edges, and the one that
      // actually determines how far back the streak reaches from today.
      entries: sortRecordEntriesRecentFirst_(top.map(function (s) {
        return {
          length: s.length,
          era: s.end.era,
          _fecha: s.end.match.fecha,
          start: { era: s.start.era, jornada: s.start.match.jornada },
          end: { era: s.end.era, jornada: s.end.match.jornada },
          single: s.start === s.end,
          active: !!s.active
        };
      }))
    };
  }

  function longestWinStreakRecord_(historyData) {
    return longestStreakRecord_(historyData, function (r) { return r === 'g'; });
  }
  function longestUnbeatenStreakRecord_(historyData) {
    return longestStreakRecord_(historyData, function (r) { return r !== 'p'; });
  }
  /** Consecutive games scoring at least one goal — default-decided
   * games are ignored, an unknown-score game breaks the streak. */
  function longestScoringStreakRecord_(historyData) {
    return longestStreakRecord_(historyData, function (r, m, unknown) {
      return !unknown && Number(m.gf) > 0;
    }, { skipDefaults: true });
  }

  /** era -> { jornada: true } for every game decided by default. The
   * lineup formation (TPD/DPD) is authoritative when the era tracks
   * lineups; older eras fall back to the GOL tab's [Default] row. */
  function defaultJornadasByEra_(historyData) {
    var matchesByEra = allEraMatches_(historyData);
    var golByEra = allEraStatDetail_(historyData, 'GOL');
    var out = {};
    Object.keys(matchesByEra).forEach(function (era) {
      var set = {};
      var block = golByEra[era];
      var defaultRow = block && block.players
        ? block.players.filter(function (p) { return p.isUtility && String(p.nombre).toLowerCase() === '[default]'; })[0]
        : null;
      (matchesByEra[era] || []).forEach(function (m) {
        var f = m.lineup && m.lineup.formacion;
        if (f) {
          if (f === 'TPD' || f === 'DPD') set[m.jornada] = true;
        } else if (defaultRow) {
          var idx = detailColumnIndex_(block, m.jornada);
          if (idx >= 0 && Number(defaultRow.byMatch[idx]) > 0) set[m.jornada] = true;
        }
      });
      out[era] = set;
    });
    return out;
  }

  var STARTER_POS_ = { POR: true, DEF: true, MED: true, DEL: true };
  var STREAK_TESTS_ = {
    GOL: function (v) { return Number(v) > 0; },
    AST: function (v) { return Number(v) > 0; },
    PA: function (v) { return String(v == null ? '' : v).toLowerCase() === 'x'; },
    PI: function (v) { return !!STARTER_POS_[String(v == null ? '' : v).toUpperCase()]; }
  };

  /** Longest run of consecutive games in which one player met a stat's
   * condition (GOL/AST > 0, PA attended, PI started), across every era,
   * every tie at the max kept. Rules (Daniel's):
   *  - Games decided by default are ignored for GOL/AST/PI (neither
   *    extend nor break). For attendance (PA) they count like any game:
   *    attended extends the streak, missing it breaks it.
   *  - Unknown-score games break GOL/AST streaks; PA/PI use the data as is.
   *  - An era/game with no data for the stat (e.g. AST before 2022/23,
   *    PI before 2017/18) breaks every streak — a gap is never bridged.
   *  - A streak still open after the latest game is flagged active. */
  function computeIndividualStreaks_(historyData, stat) {
    var data = state.data;
    var test = STREAK_TESTS_[stat];
    var matchesByEra = allEraMatches_(historyData);
    var blocks = allEraStatDetail_(historyData, stat);
    var defaults = defaultJornadasByEra_(historyData);

    var games = [];
    (data.seasons || []).forEach(function (s) {
      var matches = matchesByEra[s.era] || [];
      if (!matches.length) { games.push({ gap: true }); return; }
      var block = blocks[s.era];
      matches.forEach(function (m) {
        games.push({
          era: s.era,
          match: m,
          idx: block ? detailColumnIndex_(block, m.jornada) : -1,
          isDefault: !!(defaults[s.era] && defaults[s.era][m.jornada]),
          unknown: m.resultado !== 'g' && m.resultado !== 'p' && m.resultado !== 'e'
        });
      });
    });

    var rowsByEra = {};
    var nombres = {};
    Object.keys(blocks).forEach(function (era) {
      var map = {};
      (blocks[era].players || []).forEach(function (p) {
        if (p.isUtility || !p.playerId) return;
        map[p.playerId] = p.byMatch || [];
        nombres[p.playerId] = p.nombre;
      });
      rowsByEra[era] = map;
    });

    var streaks = [];
    Object.keys(nombres).forEach(function (pid) {
      var cur = null;
      function close() { if (cur) { streaks.push(cur); cur = null; } }
      games.forEach(function (g) {
        if (g.gap) { close(); return; }
        if (g.isDefault && stat !== 'PA') return; // ignored (neither extends nor breaks); attendance is judged normally below
        if (g.idx < 0) { close(); return; }
        if (g.unknown && (stat === 'GOL' || stat === 'AST')) { close(); return; }
        var row = rowsByEra[g.era] && rowsByEra[g.era][pid];
        if (row && test(row[g.idx])) {
          if (!cur) cur = { pid: pid, length: 0, start: g };
          cur.length++;
          cur.end = g;
        } else {
          close();
        }
      });
      if (cur) { cur.active = true; streaks.push(cur); }
    });

    return {
      nombres: nombres,
      streaks: streaks.map(function (s) {
        return {
          playerId: s.pid,
          nombre: nombres[s.pid],
          length: s.length,
          era: s.end.era,
          _fecha: s.end.match.fecha,
          start: { era: s.start.era, jornada: s.start.match.jornada },
          end: { era: s.end.era, jornada: s.end.match.jornada },
          single: s.start === s.end,
          active: !!s.active
        };
      })
    };
  }

  // Computed once per stat (the history data never changes in a session).
  var _individualStreaksCache_ = {};
  function individualStreaksAll_(historyData, stat) {
    if (!_individualStreaksCache_[stat]) _individualStreaksCache_[stat] = computeIndividualStreaks_(historyData, stat);
    return _individualStreaksCache_[stat];
  }

  /** Récords tab: the longest streak(s) of any player, every tie kept. */
  function individualStreaksRecord_(historyData, stat) {
    var all = individualStreaksAll_(historyData, stat).streaks;
    var max = all.reduce(function (m, s) { return Math.max(m, s.length); }, 0);
    return {
      max: max,
      entries: sortRecordEntriesRecentFirst_(all.filter(function (s) { return s.length === max; }))
    };
  }

  /** Player profile: this player's own longest streak for a stat. Ties
   * (very common) are capped: the 3 most recent are listed and the rest
   * collapse into a "+N más" line (record.more). hasData is false when
   * the stat has no data at all for this player (e.g. AST before
   * 2022/23). */
  var PERFIL_RACHA_MAX_ENTRIES_ = 3;
  function playerStreakRecord_(historyData, stat, playerId) {
    var block = individualStreaksAll_(historyData, stat);
    if (!playerId || !block.nombres[playerId]) return { hasData: false };
    var mine = block.streaks.filter(function (s) { return s.playerId === playerId; });
    var max = mine.reduce(function (m, s) { return Math.max(m, s.length); }, 0);
    var top = sortRecordEntriesRecentFirst_(mine.filter(function (s) { return s.length === max; }));
    return {
      hasData: true,
      max: max,
      entries: top.slice(0, PERFIL_RACHA_MAX_ENTRIES_),
      more: Math.max(0, top.length - PERFIL_RACHA_MAX_ENTRIES_)
    };
  }

  /** Length of the player's streak that is still running through the
   * latest game (0 when the last game broke it or he has none). */
  function currentStreakLength_(historyData, stat, playerId) {
    var mine = individualStreaksAll_(historyData, stat).streaks.filter(function (s) {
      return s.playerId === playerId && s.active;
    });
    return mine.reduce(function (m, s) { return Math.max(m, s.length); }, 0);
  }

  /** Wraps a game-level record entry's label in a clickable span that
   * routes to that match's own sheet (Stage 9) — only when the entry
   * actually resolved to a real match (e.get.jornada, set by
   * mostStatInMatchRecord_/mostTeamGoalsInMatchRecord_/
   * playerMatchRecord_ only when their RES join succeeded); falls back
   * to the plain, unlinked label otherwise (e.g. the rare column whose
   * jornada code doesn't match any RES row — see the Mane/RC2 bug). */
  function partidoLinkSpanHtml_(e, label) {
    if (!e.jornada) return label;
    return '<a class="partido-link" href="' + esc(hrefPartido_(e.era, e.jornada)) + '" data-partido="' + esc(e.era) + '::' + esc(e.jornada) + '">' + label + '</a>';
  }

  /** Same idea for a streak record's range label (longestStreakRecord_)
   * — the start and end match each get their OWN clickable span (per
   * Daniel's own call), rather than the whole range being one link. */
  function streakRangeLinkHtml_(e) {
    var startLabel = esc(formatEraLabel_(e.start.era) + ' ' + e.start.jornada);
    var startLink = '<a class="partido-link" href="' + esc(hrefPartido_(e.start.era, e.start.jornada)) + '" data-partido="' + esc(e.start.era) + '::' + esc(e.start.jornada) + '">' + startLabel + '</a>';
    if (e.single) return startLink + activaHtml_(e);
    var endLabel = esc(formatEraLabel_(e.end.era) + ' ' + e.end.jornada);
    var endLink = '<a class="partido-link" href="' + esc(hrefPartido_(e.end.era, e.end.jornada)) + '" data-partido="' + esc(e.end.era) + '::' + esc(e.end.jornada) + '">' + endLabel + '</a>';
    return startLink + ' → ' + endLink + activaHtml_(e);
  }
  function activaHtml_(e) { return e.active ? ' <span class="streak-activa">Activa</span>' : ''; }

  /** All 8 highlight cards — the team/season records and both streaks
   * need the full historical detail (data-history-detail.json), lazily
   * fetched (and cached) the same way the Equipo tab's all-time balance
   * / Individuales' older-era detail view already do; the two season-
   * total player records don't strictly need it (see
   * mostStatInSeasonRecord_) but are computed here too anyway so the
   * whole section renders together rather than in two visible waves.
   * Líderes Históricos above all this doesn't depend on any of it (see
   * renderRecordsLeaders_, called once at init()), so it's already on
   * screen while this is still loading. */
  function renderRecordsHighlights_() {
    var msg = document.getElementById('records-message');
    var grid = document.getElementById('records-highlights');
    if (!msg || !grid) return;
    msg.textContent = 'Cargando récords...';
    msg.hidden = false;
    grid.hidden = true;

    fetchHistoryDetail()
      .then(function (historyData) {
        renderRecordCard_('record-goles-partido', mostStatInMatchRecord_(historyData, 'GOL'), function (e) {
          return jugadorIconoHtml_(e.playerId) + '<span class="record-highlight-text">' + esc(statsDisplayNombre_(e.playerId, e.nombre)) + '<span class="record-highlight-meta">' + partidoLinkSpanHtml_(e, esc(formatEraLabel_(e.era)) + ' ' + esc(e.matchLabel)) + '</span></span>';
        });
        renderRecordCard_('record-goles-temporada', mostStatInSeasonRecord_('GOL'), function (e) {
          return jugadorIconoHtml_(e.playerId) + '<span class="record-highlight-text">' + esc(statsDisplayNombre_(e.playerId, e.nombre)) + '<span class="record-highlight-meta">' + esc(formatEraLabel_(e.era)) + '</span></span>';
        });
        renderRecordCard_('record-asistencias-partido', mostStatInMatchRecord_(historyData, 'AST'), function (e) {
          return jugadorIconoHtml_(e.playerId) + '<span class="record-highlight-text">' + esc(statsDisplayNombre_(e.playerId, e.nombre)) + '<span class="record-highlight-meta">' + partidoLinkSpanHtml_(e, esc(formatEraLabel_(e.era)) + ' ' + esc(e.matchLabel)) + '</span></span>';
        });
        renderRecordCard_('record-asistencias-temporada', mostStatInSeasonRecord_('AST'), function (e) {
          return jugadorIconoHtml_(e.playerId) + '<span class="record-highlight-text">' + esc(statsDisplayNombre_(e.playerId, e.nombre)) + '<span class="record-highlight-meta">' + esc(formatEraLabel_(e.era)) + '</span></span>';
        });
        renderRecordCard_('record-goles-partido-equipo', mostTeamGoalsInMatchRecord_(historyData), function (e) {
          return partidoLinkSpanHtml_(e, esc(formatEraLabel_(e.era)) + ' ' + esc(e.matchLabel));
        });
        renderRecordCard_('record-goles-temporada-equipo', mostTeamGoalsInSeasonRecord_(historyData), function (e) {
          return esc(formatEraLabel_(e.era));
        });
        function rachaJugadorHtml_(e) {
          return jugadorIconoHtml_(e.playerId) + '<span class="record-highlight-text">' + esc(statsDisplayNombre_(e.playerId, e.nombre)) + '<span class="record-highlight-meta">' + streakRangeLinkHtml_(e) + '</span></span>';
        }
        renderRecordCard_('racha-gol', individualStreaksRecord_(historyData, 'GOL'), rachaJugadorHtml_);
        renderRecordCard_('racha-ast', individualStreaksRecord_(historyData, 'AST'), rachaJugadorHtml_);
        renderRecordCard_('racha-pa', individualStreaksRecord_(historyData, 'PA'), rachaJugadorHtml_);
        renderRecordCard_('racha-pi', individualStreaksRecord_(historyData, 'PI'), rachaJugadorHtml_);
        renderRecordCard_('racha-equipo-ganados', longestWinStreakRecord_(historyData), streakRangeLinkHtml_);
        renderRecordCard_('racha-equipo-invictos', longestUnbeatenStreakRecord_(historyData), streakRangeLinkHtml_);
        renderRecordCard_('racha-equipo-anotando', longestScoringStreakRecord_(historyData), streakRangeLinkHtml_);
        var rachasBox = document.getElementById('rachas-box');
        if (rachasBox) rachasBox.hidden = false;

        msg.hidden = true;
        grid.hidden = false;
      })
      .catch(function (err) {
        msg.textContent = 'No se pudo cargar el detalle histórico.';
        console.error(err);
      });
  }

  /** Shared renderer for one record card's content: the big headline
   * number, then one .record-highlight-entry per tied record-holder (via
   * `entryHtml`) — no separate "goles en un partido"-style label under
   * the number, since the card's own <h5> title already says exactly
   * that (Daniel: redundant). */
  function renderRecordCard_(elId, record, entryHtml) {
    var el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = record.max
      ? '<div class="record-highlight-value">' + esc(record.max) + '</div>' +
        record.entries.map(function (e) {
          // playerId is only ever present on a per-player record entry
          // (mostStatInMatchRecord_/mostStatInSeasonRecord_) — a
          // team-level one (most goals in a match/season, the streak
          // records) never has one, so those stay plain, unclickable
          // entries.
          var linkAttrs = e.playerId ? ' data-jugador-id="' + esc(e.playerId) + '"' : '';
          var cls = 'record-highlight-entry' + (e.playerId ? ' jugador-link record-highlight-con-icono' : '');
          return '<div class="' + cls + '"' + linkAttrs + '>' + entryHtml(e) + '</div>';
        }).join('')
      : '<p class="detail-message">Sin datos.</p>';
  }

  /** BALANCE — a fifth, always-simple view: every player's total across
   * all 4 real stats in one row. No "#" rank column (there's no single
   * value to rank by here) — ordered by dorsal ascending instead.
   * Respects the era dropdown like every other stat (per-era dorsal +
   * per-era values), but never the detail toggle (disabled whenever
   * BALANCE is active — see updateDetailToggleAvailability_). */
  function renderBalanceLeaderboard(data) {
    // Every header is a sort button. The arrow next to the active one points the way it is sorted (up = ascending,
    // down = descending), like the "Fecha" control in Resultados; the others show a faint preview arrow on hover.
    var sortActual = ordenActual_('balance');
    setTableHead('<tr>' + ['JUGADOR'].concat(STATS_ORDER).map(function (col) {
      return thOrdenableHtml_('balance', col, col === 'JUGADOR' ? 'Jugador' : col, sortActual, ' title="Ordenar por ' + (col === 'JUGADOR' ? 'jugador' : col) + '"');
    }).join('') + '</tr>');

    // Union of every player appearing in ANY of the 4 stat blocks — GOL
    // alone isn't guaranteed exhaustive (e.g. a player who only ever
    // appears in PA/PI edge cases), so this doesn't assume one master list.
    // Grouped by playerId, NOT Nombre — two players sharing a Nombre
    // (e.g. two former players both called "Diego") would otherwise get
    // their GOL/AST/PA/PI rows silently merged into one fabricated
    // combined row here. Falls back to a Nombre-based key only for a
    // stat block that hasn't had a full historical-doc rebuild since
    // PlayerID was added yet (see dashboard_export.gs) — same
    // transitional-only caveat as statRowForPlayer_.
    var byPlayer = {};
    STATS_ORDER.forEach(function (stat) {
      var block = data.stats[stat];
      if (!block) return;
      block.players.forEach(function (p) {
        var key = p.playerId || ('nombre:' + p.nombre);
        if (!byPlayer[key]) byPlayer[key] = { playerId: p.playerId, nombre: p.nombre, dorsal: p.dorsal, values: {} };
        var entry = byPlayer[key];
        entry.values[stat] = state.era === '__all__' ? p.total : (p.byEra ? p.byEra[state.era] : undefined);
        if (!entry.dorsal) entry.dorsal = p.dorsal;
      });
    });

    var allRows = Object.keys(byPlayer).map(function (key) { return byPlayer[key]; });
    // Current players first, then name ascending (accent/case-insensitive).
    // No dorsal column here — a dorsal changes across seasons.
    allRows.forEach(function (r) {
      var info = jugadorInfo_(r.nombre, r.playerId);
      r.activo = info ? !!info.activo : true;
      r.sortName = statsDisplayNombre_(r.playerId, r.nombre);
    });
    allRows.sort(function (a, b) {
      if (a.activo !== b.activo) return a.activo ? -1 : 1;
      return String(a.sortName).localeCompare(String(b.sortName), 'es', { sensitivity: 'base' });
    });

    // Re-sort for the chosen column. Jugador desc: Z-A inside the same groups (current players still first).
    // A stat column: by that value in the chosen direction, ties keep the default order above (stable by index).
    var ordenAsc = sortActual.dir === 'asc';
    if (sortActual.col === 'JUGADOR') {
      if (!ordenAsc) {
        allRows.sort(function (a, b) {
          if (a.activo !== b.activo) return a.activo ? -1 : 1;
          return String(b.sortName).localeCompare(String(a.sortName), 'es', { sensitivity: 'base' });
        });
      }
    } else {
      allRows = ordenarFilas_(allRows, sortActual, function (r, col) { return r.values[col] === undefined || r.values[col] === null ? null : Number(r.values[col]); });
    }

    var rows = allRows.filter(function (r) {
      if (!matchesSearch_(statsDisplayNombre_(r.playerId, r.nombre))) return false;
      // "Todas" -> anyone who ever has a real all-time record (as with
      // every other stat table). A specific season -> only players with
      // a defined value in at least one of the 4 stats that era, same
      // "byEra[era] !== undefined" participation test the single-stat
      // views already use — otherwise every player who's ever existed
      // shows up in every season's table, blank cells and all.
      if (state.era === '__all__') return true;
      return STATS_ORDER.some(function (stat) { return r.values[stat] !== undefined && r.values[stat] !== null; });
    });
    if (!rows.length) {
      setTableBody('<tr><td colspan="5" style="color:#7fa3a8;">Sin resultados.</td></tr>');
      return;
    }

    // Each stat column gets its own blue scale (grey at that column's
    // lowest visible value, scale-best at its highest) — independent
    // per column, same convention as the TOT column everywhere else.
    var columnRanges = {};
    STATS_ORDER.forEach(function (stat) {
      var vals = rows.map(function (r) { return Number(r.values[stat]) || 0; });
      columnRanges[stat] = { min: vals.length ? Math.min.apply(null, vals) : 0, max: vals.length ? Math.max.apply(null, vals) : 0 };
    });

    setTableBody(rows.map(function (r) {
      var idBg = activoBackground_(r.nombre, r.playerId);
      var statCells = STATS_ORDER.map(function (stat) {
        var v = r.values[stat];
        var range = columnRanges[stat];
        var color = (v === null || v === undefined) ? null : scaleColor_(v, range.min, range.max, COLORS.greyCell, COLORS.scaleBest);
        return '<td class="val-strong"' + styleAttr_(color) + '>' + (v === null || v === undefined ? '' : esc(v)) + '</td>';
      }).join('');
      var trAttrs = r.playerId ? ' data-jugador-id="' + esc(r.playerId) + '" class="jugador-link"' : '';
      return '<tr' + trAttrs + '><td' + idBg + '>' + jugadorIconoHtml_(r.playerId) + esc(statsDisplayNombre_(r.playerId, r.nombre)) + '</td>' + statCells + '</tr>';
    }).join(''));
  }

  /** Total descending, then name ascending (accent/case-insensitive) — the
   * order of every all-time stat table. Sorts `rows` in place. */
  function sortByTotalThenName_(rows, getTotal) {
    rows.forEach(function (r) {
      var p = r.p;
      r._sortName = statsDisplayNombre_(p.playerId, p.nombre);
    });
    rows.sort(function (a, b) {
      var diff = (Number(getTotal(b)) || 0) - (Number(getTotal(a)) || 0);
      if (diff !== 0) return diff;
      return String(a._sortName).localeCompare(String(b._sortName), 'es', { sensitivity: 'base' });
    });
  }

  /** Simple mode (toggle off) — TOT, or one specific era's total. */
  function renderSimpleLeaderboard(statBlock) {
    var valueHeader = 'TOT';
    var todas = state.era === '__all__';
    var ordenSimple = ordenActual_('simple');
    setTableHead('<tr><th>#</th>' + thOrdenableHtml_('simple', 'JUGADOR', 'Jugador', ordenSimple) + thOrdenableHtml_('simple', 'TOT', esc(valueHeader), ordenSimple, '', 'sort-edge') + '</tr>');

    var allRows;
    if (todas) {
      allRows = statBlock.players.map(function (p) { return { p: p, val: p.total }; });
      sortByTotalThenName_(allRows, function (r) { return r.val; });
    } else {
      allRows = statBlock.players
        .filter(function (p) { return p.byEra && p.byEra[state.era] !== undefined; })
        .map(function (p) { return { p: p, val: p.byEra[state.era] }; });
      allRows.sort(function (a, b) {
        var diff = (Number(b.val) || 0) - (Number(a.val) || 0);
        if (diff !== 0) return diff;
        return (Number(a.p.dorsal) || 0) - (Number(b.p.dorsal) || 0);
      });
    }
    // Rank on the full list first, then filter — ties share a rank and
    // the search box never renumbers what's left visible.
    assignRanks_(allRows, function (r) { return r.val; });
    var rows = allRows.filter(function (r) { return matchesSearch_(statsDisplayNombre_(r.p.playerId, r.p.nombre)); });

    if (!rows.length) {
      setTableBody('<tr><td colspan="4" style="color:#7fa3a8;">Sin resultados.</td></tr>');
      return;
    }

    var scales = rankTotalStyles_(rows.map(function (r) { return { rank: r.rank, total: r.val }; }));
    // Rank numbers stay as computed from the totals; only the order of the rows changes.
    rows = ordenarFilas_(rows, ordenSimple, function (r, col) { return col === 'JUGADOR' ? statsDisplayNombre_(r.p.playerId, r.p.nombre) : Number(r.val); });

    setTableBody(rows.map(function (r) {
      // One specific season selected -> the dorsal that player actually
      // wore THAT season (Jugadores.dorsalByEra), not their current one.
      var dorsal = state.era === '__all__' ? r.p.dorsal : dorsalForEra_(r.p, state.era);
      var idBg = activoBackground_(r.p.nombre, r.p.playerId);
      var trAttrs = r.p.playerId ? ' data-jugador-id="' + esc(r.p.playerId) + '" class="jugador-link"' : '';
      return '<tr' + trAttrs + '><td class="rank-cell"' + styleAttr_(scales.rankColor(r.rank)) + '>' + rankPillHtml(r.rank) +
        '</td><td' + idBg + '>' + jugadorCeldaHtml_(r.p.playerId, todas ? null : dorsal, statsDisplayNombre_(r.p.playerId, r.p.nombre)) + '</td><td class="val-strong"' +
        styleAttr_(scales.totalColor(r.val)) + '>' + esc(r.val) + '</td></tr>';
    }).join(''));
  }

  /** Detailed mode, "Todas las temporadas" — one column per era, same
   * totals already in data.json (stats[stat].players[].byEra), no
   * extra fetch needed. Player order is already the source doc's own
   * sorted (total desc, dorsal-tiebreak) physical row order. */
  function renderEraWideLeaderboard(statBlock) {
    var eras = statBlock.eras; // oldest-first, matches the historical doc's own layout — real keys, never abbreviated
    var ordenEras = ordenActual_('eras', ['JUGADOR', 'TOT'].concat(eras.map(function (e) { return 'e:' + e; })));
    setTableHead('<tr><th>#</th>' + thOrdenableHtml_('eras', 'JUGADOR', 'Jugador', ordenEras) + thOrdenableHtml_('eras', 'TOT', 'TOT', ordenEras) +
      eras.map(function (era) { return thOrdenableHtml_('eras', 'e:' + era, esc(formatEraLabel_(era)), ordenEras); }).join('') + '</tr>');

    // statBlock.players is already sorted total desc, dorsal-tiebreak —
    // rank the full list before the search box filters it down.
    var allRows = statBlock.players.map(function (p) { return { p: p }; });
    sortByTotalThenName_(allRows, function (r) { return r.p.total; });
    assignRanks_(allRows, function (r) { return r.p.total; });
    var rows = allRows.filter(function (r) { return matchesSearch_(statsDisplayNombre_(r.p.playerId, r.p.nombre)); });
    if (!rows.length) {
      setTableBody('<tr><td colspan="100" style="color:#7fa3a8;">Sin resultados.</td></tr>');
      return;
    }

    var scales = rankTotalStyles_(rows.map(function (r) { return { rank: r.rank, total: r.p.total }; }));
    rows = ordenarFilas_(rows, ordenEras, function (r, col) {
      if (col === 'JUGADOR') return statsDisplayNombre_(r.p.playerId, r.p.nombre);
      if (col === 'TOT') return Number(r.p.total);
      var v = r.p.byEra && r.p.byEra[col.slice(2)];
      return v === undefined || v === null ? null : Number(v); // not on that season's roster: always last
    });

    var maxEraVal = 0;
    rows.forEach(function (r) {
      eras.forEach(function (era) {
        var v = r.p.byEra && r.p.byEra[era];
        if (v !== undefined && Number(v) > maxEraVal) maxEraVal = Number(v);
      });
    });

    setTableBody(rows.map(function (r) {
      var p = r.p;
      var idBg = activoBackground_(p.nombre, p.playerId);
      var eraCells = eras.map(function (era) {
        var v = p.byEra && p.byEra[era];
        var color = v === undefined ? null : gridValueColor_(v, maxEraVal);
        return '<td' + styleAttr_(color) + '>' + (v === undefined ? '' : esc(v)) + '</td>';
      }).join('');
      var trAttrs = p.playerId ? ' data-jugador-id="' + esc(p.playerId) + '" class="jugador-link"' : '';
      return '<tr' + trAttrs + '><td class="rank-cell"' + styleAttr_(scales.rankColor(r.rank)) + '>' + rankPillHtml(r.rank) +
        '</td><td' + idBg + '>' + jugadorIconoHtml_(p.playerId) + esc(statsDisplayNombre_(p.playerId, p.nombre)) + '</td><td class="val-strong"' +
        styleAttr_(scales.totalColor(p.total)) + '>' + esc(p.total) + '</td>' + eraCells + '</tr>';
    }).join(''));
  }

  /** Detailed mode, one specific era — per-match columns (either from
   * data.json's "detail" for the current season, or a lazily-fetched
   * data-history-detail.json entry for an older one). Includes a
   * result-colored bar row under the match headers, and
   * [Default]/[Autogoles] utility rows (GOL only) styled distinctly
   * and left out of the rank count. */
  function renderMatchDetailLeaderboard(detail) {
    state.matchDetailLast = detail;
    var columns = detail.columns || [];
    // PI cells are position codes (POR/DEF/...), which have no meaningful order: its match columns are not sortable.
    var matchSortable = state.stat !== 'PI';
    var ordenMatch = ordenActual_('match', ['JUGADOR', 'TOT'].concat(matchSortable ? columns.map(function (c, i) { return 'm:' + i; }) : []));
    var fixedHeadHtml = ['<th>#</th>', thOrdenableHtml_('match', 'JUGADOR', 'Jugador', ordenMatch), thOrdenableHtml_('match', 'TOT', 'TOT', ordenMatch)];
    var matchHeadHtml = columns.map(function (c, i) {
      return matchSortable ? thOrdenableHtml_('match', 'm:' + i, jornadaHeaderHtml(c.partido), ordenMatch, '', 'sort-narrow') : '<th>' + jornadaHeaderHtml(c.partido) + '</th>';
    });
    var barCellsHtml = ['<td class="result-bar result-bar-lead"></td>', '<td class="result-bar result-bar-lead"></td>', '<td class="result-bar result-bar-lead"></td>'].concat(
      columns.map(function (c) {
        var cls = c.resultado === 'g' ? 'result-bar-g' : c.resultado === 'p' ? 'result-bar-p' : c.resultado === 'e' ? (c.pkWin ? 'result-bar-ex' : 'result-bar-e') : '';
        return '<td class="result-bar' + (cls ? ' ' + cls : '') + '"></td>';
      })
    );
    setTableHead(
      '<tr>' + fixedHeadHtml.concat(matchHeadHtml).join('') + '</tr>' +
      '<tr>' + barCellsHtml.join('') + '</tr>'
    );

    // Rank on the FULL player list (ties share a rank, utility rows are
    // excluded from ranking entirely) before the search box filters it.
    var allRows = (detail.players || []).map(function (p) { return { p: p, rank: null }; });
    assignRanks_(
      allRows.filter(function (r) { return !r.p.isUtility; }),
      function (r) { return r.p.total; }
    );
    var rankedPlayers = allRows.filter(function (r) { return matchesSearch_(statsDisplayNombre_(r.p.playerId, r.p.nombre)); });
    if (!rankedPlayers.length) {
      setTableBody('<tr><td colspan="100" style="color:#7fa3a8;">Sin resultados.</td></tr>');
      return;
    }
    // Sort the real players; the [Default]/[Autogoles] utility rows stay pinned at the bottom.
    var jugadoresOrdenados = ordenarFilas_(rankedPlayers.filter(function (r) { return !r.p.isUtility; }), ordenMatch, function (r, col) {
      if (col === 'JUGADOR') return statsDisplayNombre_(r.p.playerId, r.p.nombre);
      if (col === 'TOT') return Number(r.p.total);
      var v = (r.p.byMatch || [])[Number(col.slice(2))];
      if (v === null || v === undefined || v === '') return null;
      return v === 'x' ? 1 : Number(v); // PA marks attendance with "x"
    });
    rankedPlayers = jugadoresOrdenados.concat(rankedPlayers.filter(function (r) { return r.p.isUtility; }));

    var scales = rankTotalStyles_(
      rankedPlayers.filter(function (r) { return r.rank !== null; })
        .map(function (r) { return { rank: r.rank, total: r.p.total }; })
    );

    var maxMatchVal = 0;
    rankedPlayers.forEach(function (r) {
      (r.p.byMatch || []).forEach(function (v) {
        if (v !== null && v !== undefined && Number(v) > maxMatchVal) maxMatchVal = Number(v);
      });
    });

    setTableBody(rankedPlayers.map(function (r) {
      var p = r.p;
      var rankCell = r.rank ? rankPillHtml(r.rank) : '';
      var rankStyle = r.rank ? styleAttr_(scales.rankColor(r.rank)) : '';
      var totalStyle = p.isUtility ? '' : styleAttr_(scales.totalColor(p.total));
      // [Default]/[Autogoles] aren't real players (no Jugadores entry to
      // fail open to "active" from) — treat them as inactive-colored.
      var idBg = p.isUtility ? INACTIVE_BG_ : activoBackground_(p.nombre, p.playerId);
      var matchCells = (p.byMatch || []).map(function (v) {
        var cellStyle = matchCellStyle_(state.stat, v, maxMatchVal);
        return '<td' + matchCellStyleAttr_(cellStyle) + '>' + (v === null || v === undefined ? '' : esc(v)) + '</td>';
      }).join('');
      var rowClasses = [];
      if (p.isUtility) rowClasses.push('utility-row');
      if (p.playerId) rowClasses.push('jugador-link');
      var trAttrs = (rowClasses.length ? ' class="' + rowClasses.join(' ') + '"' : '') + (p.playerId ? ' data-jugador-id="' + esc(p.playerId) + '"' : '');
      return '<tr' + trAttrs + '><td class="rank-cell"' + rankStyle + '>' + rankCell +
        '</td><td' + idBg + '>' + jugadorCeldaHtml_(p.playerId, p.dorsal, statsDisplayNombre_(p.playerId, p.nombre)) + '</td><td class="val-strong"' + totalStyle + '>' +
        esc(p.total) + '</td>' + matchCells + '</tr>';
    }).join(''));
  }

  /** Splits a match header like "J1 RFU" into two lines (jornada code /
   * rival abbreviation) so the column doesn't have to be wide enough
   * for both on one line — the single biggest driver of how wide a
   * detailed table ends up. */
  function jornadaHeaderHtml(partido) {
    var parts = String(partido || '').trim().split(/\s+/);
    if (parts.length < 2) return esc(partido);
    return esc(parts[0]) + '<br>' + esc(parts.slice(1).join(' '));
  }

  /** Rival name with a graceful fallback for older, incomplete match
   * records (some pre-2017 docs never recorded the rival's name) — a
   * blank rival renders as "[N/D]" instead of an empty cell/label. */
  function rivalLabel_(rival) {
    return rival ? rival : '[N/D]';
  }

  /** Rival badge/pill background+text color. A named rival with real
   * kit colors set on RES's own Rival cell (m.rivalBg/m.rivalText) uses
   * those, same as ever. A rival with no name at all ("[N/D]") never
   * had real cell formatting to read in the first place (readMatchLog_
   * deliberately skips reading it for a blank Rival cell) — rather than
   * falling through to the plain default table-cell background,
   * hard-code the same --grey-header/#ffffff pair Daniel already uses as
   * the "no real kit color known" default on plenty of real, named rivals
   * (e.g. Real Madrid, Leones Negros) — it's always the same value, so
   * there's nothing to read per match. */
  function rivalPillStyle_(m) {
    if (m.rivalBg) return ' style="background:' + esc(m.rivalBg) + ';color:' + esc(m.rivalText || '#ffffff') + '"';
    if (!m.rival) return ' style="background:' + esc(COLORS.greyHeader || '#181a1c') + ';color:#ffffff"';
    return '';
  }

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
