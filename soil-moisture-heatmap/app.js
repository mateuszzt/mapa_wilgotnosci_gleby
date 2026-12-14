/**
 * Mapa cieplna wilgotności gleby.
 * Klasyczny skrypt w IIFE (bez type="module"), dzięki czemu działa też po
 * otwarciu index.html bezpośrednio z dysku (protokół file://).
 */
(() => {
  'use strict';

  /* ================= Konfiguracja ================= */

  const CONFIG = {
    csvUrl: 'soil_moisture.csv',
    center: [53.171925, 17.744785],
    zoom: 15,
    tickMs: 80,          // odstęp między krokami animacji
    ringCount: 18,       // liczba koncentrycznych kół tworzących "heatmapę"
    radiusMeters: 350,   // promień plamy cieplnej
    hueMax: 220,         // 0° = czerwony (sucho) … 220° = niebieski (wilgotno)
    // Podkłady Esri: bez klucza API, działają także bez nagłówka Referer (file://).
    // Serwery OSM (403) i CARTO (wymóg klucza) w tym trybie nie działają.
    baseMaps: [
      {
        name: 'Mapa uliczna (Esri)',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, Intermap, USGS, METI, NRCAN',
      },
      {
        name: 'Satelita (Esri)',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      },
      {
        name: 'Topograficzna (Esri)',
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, Intermap, USGS, METI, NRCAN',
      },
    ],
  };

  const CLASS_LABELS = ['Bardzo sucha', 'Sucha', 'Umiarkowana', 'Wilgotna', 'Bardzo wilgotna'];

  const TIME_HEADER_RE = /^(time|datetime|timestamp|date|data|czas)\b/i;

  /* ================= Stan i elementy DOM ================= */

  const $ = (selector) => document.querySelector(selector);

  const els = {
    status: $('#status'),
    emptyState: $('#empty-state'),
    fileInput: $('#file-input'),
    playBtn: $('#play-btn'),
    slider: $('#time-slider'),
    datetime: $('#datetime'),
    years: $('#year-filters'),
    depthField: $('#depth-field'),
    depth: $('#depth-select'),
    speed: $('#speed-select'),
    valueBox: $('#value-box'),
    valueNumber: $('#value-number'),
    legendGradient: $('#legend-gradient'),
    legendMin: $('#legend-min'),
    legendMax: $('#legend-max'),
    legendClasses: $('#legend-classes'),
  };

  const state = {
    columns: [],      // [{ label }]
    records: [],      // [{ label, year, ts, values: [%…] }]
    column: 0,        // wybrana kolumna (głębokość)
    year: 'all',      // 'all' lub liczba
    filtered: [],     // rekordy po filtrach
    index: 0,         // pozycja na osi czasu
    min: 0,
    max: 1,
    timerId: null,
  };

  const mapLayers = { rings: [] };

  /* ================= Formatowanie ================= */

  const numberFormat = new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const formatPercent = (value) => `${numberFormat.format(value)} %`;

  const pad = (n) => String(n).padStart(2, '0');

  /* ================= Kolory ================= */

  /** Kolor dla znormalizowanej wartości t ∈ [0, 1]: czerwony → niebieski. */
  function colorAt(t) {
    const clamped = Math.min(1, Math.max(0, t));
    return `hsl(${Math.round(clamped * CONFIG.hueMax)}, 85%, 52%)`;
  }

  /** Normalizacja do [0, 1] względem aktualnego zakresu skali. */
  function normalize(value) {
    const span = state.max - state.min;
    return span > 0 ? (value - state.min) / span : 0.5;
  }

  /** Indeks przedziału legendy (0–4) dla t. */
  const classIndex = (t) => Math.min(CLASS_LABELS.length - 1, Math.floor(t * CLASS_LABELS.length));

  /* ================= Parsowanie CSV ================= */

  /** Dzieli linię CSV z uwzględnieniem cudzysłowów. */
  function splitLine(line, delimiter) {
    const cells = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  }

  const detectDelimiter = (line) => {
    const count = (ch) => line.split(ch).length - 1;
    if (count(';') > count(',')) return ';';
    return count('\t') > count(',') ? '\t' : ',';
  };

  /** Szuka linii nagłówka (pomija ewentualne bloki metadanych przed danymi). */
  function findHeaderIndex(lines) {
    return lines.findIndex((line) => {
      const cells = line.split(/[;,\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
      return cells.length >= 2 && cells.some((c) => TIME_HEADER_RE.test(c));
    });
  }

  /** Obsługuje ISO (2017-01-01T00:00) oraz DD.MM.RRRR [GG:MM]. */
  function parseTimestamp(raw) {
    if (!raw) return null;
    const text = raw.trim();
    let y, mo, d, h = 0, mi = 0, hasTime = false;

    let m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/);
    if (m) {
      [, y, mo, d] = m;
      if (m[4] !== undefined) { h = m[4]; mi = m[5]; hasTime = true; }
    } else if ((m = text.match(/^(\d{2})[./-](\d{2})[./-](\d{4})(?:\s+(\d{2}):(\d{2}))?/))) {
      [, d, mo, y] = m;
      if (m[4] !== undefined) { h = m[4]; mi = m[5]; hasTime = true; }
    } else {
      return null;
    }

    const ts = Date.UTC(+y, +mo - 1, +d, +h, +mi);
    if (Number.isNaN(ts)) return null;

    const date = `${pad(+d)}.${pad(+mo)}.${y}`;
    return { ts, year: +y, label: hasTime ? `${date}, ${pad(+h)}:${pad(+mi)}` : date };
  }

  /** Zwraca liczbę lub null (NaN, puste pola i teksty są odrzucane). */
  function parseNumber(raw) {
    if (!raw) return null;
    const text = raw.trim().replace(',', '.');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
    const value = parseFloat(text);
    return Number.isFinite(value) ? value : null;
  }

  /** Czytelna nazwa kolumny, np. „soil_moisture_0_to_1cm (m³/m³)” → „0–1 cm”. */
  function columnLabel(name) {
    const depth = name.match(/(\d+)_to_(\d+)\s*cm/i);
    return depth ? `${depth[1]}–${depth[2]} cm` : name.replace(/\s*\(.*\)\s*$/, '');
  }

  /** Współczynnik przeliczenia surowych wartości na procenty. */
  function percentFactor(maxRaw) {
    if (maxRaw <= 1.5) return 100;          // ułamki 0–1 → %
    if (maxRaw <= 100) return 1;            // już w %
    return 100 / maxRaw;                    // inna skala → normalizacja do 0–100 %
  }

  /** Główna funkcja parsująca – zwraca { columns, records, skipped }. */
  function parseCsv(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

    const headerIdx = findHeaderIndex(lines);
    if (headerIdx < 0) throw new Error('Nie znaleziono kolumny z datą/czasem (np. „time”).');

    const delimiter = detectDelimiter(lines[headerIdx]);
    const header = splitLine(lines[headerIdx], delimiter);
    const timeIdx = header.findIndex((c) => TIME_HEADER_RE.test(c));

    const valueCols = header
      .map((name, index) => ({ name, index }))
      .filter((col) => col.index !== timeIdx && col.name);

    const rows = [];
    let skipped = 0;

    for (let n = headerIdx + 1; n < lines.length; n++) {
      if (!lines[n].trim()) continue;
      const cells = splitLine(lines[n], delimiter);
      const stamp = parseTimestamp(cells[timeIdx]);
      if (!stamp) { skipped++; continue; }
      rows.push({ stamp, raw: valueCols.map((col) => parseNumber(cells[col.index])) });
    }

    // Zostawiamy tylko kolumny, które mają jakiekolwiek poprawne wartości.
    const usable = valueCols
      .map((col, i) => ({ ...col, i }))
      .filter((col) => rows.some((row) => row.raw[col.i] !== null));

    if (!rows.length || !usable.length) {
      throw new Error('Plik nie zawiera poprawnych pomiarów wilgotności.');
    }

    let maxRaw = -Infinity;
    for (const row of rows) {
      for (const col of usable) {
        const v = row.raw[col.i];
        if (v !== null && v > maxRaw) maxRaw = v;
      }
    }
    const factor = percentFactor(maxRaw);

    const records = rows
      .map((row) => ({
        label: row.stamp.label,
        year: row.stamp.year,
        ts: row.stamp.ts,
        values: usable.map((col) => (row.raw[col.i] === null ? null : row.raw[col.i] * factor)),
      }))
      .sort((a, b) => a.ts - b.ts);

    return {
      columns: usable.map((col) => ({ label: columnLabel(col.name) })),
      records,
      skipped,
    };
  }

  /* ================= Mapa ================= */

  let map;

  /** Dodaje podkłady mapy wraz z przełącznikiem (pierwszy z listy jest domyślny). */
  function addBaseMaps() {
    const layers = {};
    CONFIG.baseMaps.forEach((base) => {
      layers[base.name] = L.tileLayer(base.url, { maxZoom: 19, attribution: base.attribution });
    });
    layers[CONFIG.baseMaps[0].name].addTo(map);
    L.control.layers(layers, null, { position: 'bottomleft' }).addTo(map);
  }

  function initMap() {
    map = L.map('map', { center: CONFIG.center, zoom: CONFIG.zoom, zoomControl: true });

    addBaseMaps();

    // Warstwa cieplna: koncentryczne koła o malejącym promieniu (gładki gradient).
    for (let i = 0; i < CONFIG.ringCount; i++) {
      const radius = CONFIG.radiusMeters * (1 - i / CONFIG.ringCount);
      mapLayers.rings.push(
        L.circle(CONFIG.center, { radius, stroke: false, fillOpacity: 0, interactive: false }).addTo(map)
      );
    }

    // Marker bez dymka.
    const icon = L.divIcon({ className: '', html: '<div class="station-marker"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
    L.marker(CONFIG.center, { icon, interactive: false, keyboard: false }).addTo(map);

    // Przelicz rozmiar mapy przy zmianie układu strony.
    new ResizeObserver(() => map.invalidateSize()).observe(document.getElementById('map'));
  }

  function paintHeat(t) {
    const color = colorAt(t);
    const opacity = 0.04 + 0.05 * t; // wyższa wilgotność → intensywniejsza plama
    mapLayers.rings.forEach((ring) => ring.setStyle({ fillColor: color, fillOpacity: opacity }));
  }

  /* ================= Legenda ================= */

  function renderLegendScale() {
    const stops = Array.from({ length: 11 }, (_, i) => `${colorAt(i / 10)} ${i * 10}%`);
    els.legendGradient.style.background = `linear-gradient(to right, ${stops.join(', ')})`;
    els.legendMin.textContent = formatPercent(state.min);
    els.legendMax.textContent = formatPercent(state.max);

    const span = state.max - state.min;
    els.legendClasses.replaceChildren(
      ...CLASS_LABELS.map((label, k) => {
        const from = state.min + (span * k) / CLASS_LABELS.length;
        const to = state.min + (span * (k + 1)) / CLASS_LABELS.length;

        const item = document.createElement('li');
        item.className = 'legend__item';
        item.innerHTML = '<span class="legend__swatch"></span><span></span><span class="legend__span"></span>';
        item.children[0].style.background = colorAt((k + 0.5) / CLASS_LABELS.length);
        item.children[1].textContent = label;
        item.children[2].textContent = `${numberFormat.format(from)}–${numberFormat.format(to)}`;
        return item;
      })
    );
  }

  function highlightLegendClass(t) {
    const current = classIndex(t);
    [...els.legendClasses.children].forEach((item, k) => {
      item.classList.toggle('is-current', k === current);
    });
  }

  /* ================= Renderowanie aktualnego pomiaru ================= */

  function renderCurrent() {
    const record = state.filtered[state.index];

    if (!record) {
      els.datetime.textContent = '—';
      els.valueNumber.textContent = '—';
      els.valueBox.style.setProperty('--value-color', 'var(--muted)');
      paintHeat(0);
      mapLayers.rings.forEach((ring) => ring.setStyle({ fillOpacity: 0 }));
      return;
    }

    const value = record.values[state.column];
    const t = normalize(value);
    const color = colorAt(t);

    els.slider.value = state.index;
    els.slider.setAttribute('aria-valuetext', `${record.label}, ${formatPercent(value)}`);
    els.datetime.textContent = record.label;
    els.valueNumber.textContent = formatPercent(value);
    els.valueBox.style.setProperty('--value-color', color);

    paintHeat(t);
    highlightLegendClass(t);
  }

  /* ================= Oś czasu i filtry ================= */

  /** Przelicza przefiltrowane dane oraz skalę min–max dla bieżącego roku/kolumny. */
  function rebuildTimeline() {
    stopPlayback();

    state.filtered = state.records.filter(
      (r) => r.values[state.column] !== null && (state.year === 'all' || r.year === state.year)
    );

    let min = Infinity;
    let max = -Infinity;
    for (const r of state.filtered) {
      const v = r.values[state.column];
      if (v < min) min = v;
      if (v > max) max = v;
    }

    const hasData = state.filtered.length > 0;
    state.min = hasData ? min : 0;
    state.max = hasData ? max : 1;
    state.index = 0;

    els.slider.max = Math.max(0, state.filtered.length - 1);
    els.slider.value = 0;
    els.slider.disabled = !hasData;
    els.playBtn.disabled = !hasData;

    if (!hasData) setStatus('Brak pomiarów dla wybranych filtrów.', true);
    else setStatus(`Pomiary: ${state.filtered.length.toLocaleString('pl-PL')} (${state.filtered[0].label} – ${state.filtered[state.filtered.length - 1].label})`);

    renderLegendScale();
    renderCurrent();
  }

  function setIndex(index) {
    const last = state.filtered.length - 1;
    state.index = Math.min(Math.max(0, index), Math.max(0, last));
    renderCurrent();
  }

  function renderYearButtons() {
    const years = [...new Set(state.records.map((r) => r.year))].sort((a, b) => a - b);
    const options = [{ key: 'all', text: 'Wszystkie' }, ...years.map((y) => ({ key: y, text: String(y) }))];

    els.years.replaceChildren(
      ...options.map(({ key, text }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.textContent = text;
        btn.dataset.year = key;
        return btn;
      })
    );
    syncYearButtons();
  }

  function syncYearButtons() {
    [...els.years.children].forEach((btn) => {
      const active = btn.dataset.year === String(state.year);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function renderDepthSelect() {
    els.depth.replaceChildren(
      ...state.columns.map((col, i) => new Option(col.label, String(i)))
    );
    els.depth.value = String(state.column);
    els.depthField.hidden = state.columns.length < 2;
  }

  /* ================= Odtwarzanie ================= */

  function setPlayingUi(isPlaying) {
    els.playBtn.classList.toggle('is-playing', isPlaying);
    els.playBtn.setAttribute('aria-label', isPlaying ? 'Zatrzymaj animację' : 'Odtwórz animację');
  }

  function stopPlayback() {
    if (state.timerId !== null) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
    setPlayingUi(false);
  }

  function tick() {
    const last = state.filtered.length - 1;
    setIndex(state.index + Number(els.speed.value));
    if (state.index >= last) stopPlayback();
  }

  function startPlayback() {
    if (!state.filtered.length) return;
    if (state.index >= state.filtered.length - 1) setIndex(0);
    setPlayingUi(true);
    state.timerId = setInterval(tick, CONFIG.tickMs);
  }

  const togglePlayback = () => (state.timerId === null ? startPlayback() : stopPlayback());

  /* ================= Wczytywanie danych ================= */

  function setStatus(message, isError = false) {
    els.status.textContent = message;
    els.status.classList.toggle('is-error', isError);
  }

  /** Przyjmuje tekst CSV, parsuje go i inicjuje cały interfejs. */
  function loadData(text) {
    try {
      const { columns, records, skipped } = parseCsv(text);
      stopPlayback();

      state.columns = columns;
      state.records = records;
      state.column = 0;
      state.year = 'all';

      renderDepthSelect();
      renderYearButtons();
      rebuildTimeline();

      if (skipped > 0) {
        setStatus(`${els.status.textContent} · pominięto błędne wiersze: ${skipped}`);
      }
    } catch (error) {
      setStatus(error.message || 'Nie udało się przetworzyć pliku.', true);
    }
    syncEmptyState();
  }

  async function autoLoad() {
    try {
      const response = await fetch(CONFIG.csvUrl, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      loadData(await response.text());
    } catch {
      // Przeglądarki blokują fetch dla file:// – to oczekiwane, nie błąd aplikacji.
      const fromDisk = location.protocol === 'file:';
      setStatus(
        fromDisk
          ? 'Aplikacja otwarta z dysku: wybierz plik przyciskiem „Wczytaj plik soil_moisture.csv”.'
          : 'Nie można automatycznie wczytać pliku. Użyj przycisku „Wczytaj plik soil_moisture.csv”.',
        !fromDisk
      );
      syncEmptyState();
    }
  }

  /** Panel zachęcający do wyboru pliku widoczny tylko, gdy nie ma danych. */
  function syncEmptyState() {
    els.emptyState.hidden = state.records.length > 0;
  }

  async function readFile(file) {
    try {
      setStatus(`Wczytywanie: ${file.name}…`);
      loadData(await file.text());
    } catch {
      setStatus('Nie udało się odczytać wybranego pliku.', true);
      syncEmptyState();
    }
  }

  async function onFileSelected(event) {
    const [file] = event.target.files;
    if (!file) return;
    await readFile(file);
    event.target.value = ''; // pozwala wybrać ten sam plik ponownie
  }

  /** Obsługa przeciągnięcia pliku CSV w dowolne miejsce strony. */
  function bindDragAndDrop() {
    const stop = (event) => event.preventDefault();

    ['dragenter', 'dragover'].forEach((type) =>
      document.addEventListener(type, (event) => {
        stop(event);
        document.body.classList.add('is-dragging');
      })
    );
    document.addEventListener('dragleave', (event) => {
      if (event.relatedTarget === null) document.body.classList.remove('is-dragging');
    });
    document.addEventListener('drop', (event) => {
      stop(event);
      document.body.classList.remove('is-dragging');
      const file = event.dataTransfer && event.dataTransfer.files[0];
      if (file) readFile(file);
    });
  }

  /* ================= Zdarzenia ================= */

  function bindEvents() {
    els.fileInput.addEventListener('change', onFileSelected);
    els.playBtn.addEventListener('click', togglePlayback);

    els.slider.addEventListener('input', () => {
      stopPlayback();
      setIndex(Number(els.slider.value));
    });

    els.years.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-year]');
      if (!btn) return;
      state.year = btn.dataset.year === 'all' ? 'all' : Number(btn.dataset.year);
      syncYearButtons();
      rebuildTimeline();
    });

    els.depth.addEventListener('change', () => {
      state.column = Number(els.depth.value);
      rebuildTimeline();
    });
  }

  /* ================= Start ================= */

  function init() {
    initMap();
    renderLegendScale();
    bindEvents();
    bindDragAndDrop();
    autoLoad();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
