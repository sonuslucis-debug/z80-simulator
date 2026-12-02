/* ==========================================================================
   SONUS LUCIS · Z80 SIMULATOR
   Application controller: assembles the source, drives the CPU, and keeps
   the memory field, chip, editor, listings and console in sync.
   ========================================================================== */
(function () {
  'use strict';

  const Core = window.Z80Core;
  const Assembler = window.Assembler;
  const Disasm = window.Z80Disasm;
  const Samples = window.Z80Samples;
  const Dialects = window.Z80Dialects;
  if (!Core || !Assembler || !Disasm || !Samples) {
    document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">' +
      'Simulator scripts failed to load. Check that the js/ folder sits beside index.html.</p>';
    return;
  }

  const { Z80 } = Core;
  const $ = (id) => document.getElementById(id);
  const h2 = (v) => '$' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');
  const h4 = (v) => '$' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');

  /* Number display: decimal stays fixed-width so columns do not shuffle. */
  function fmtByte(v) {
    const n = v & 0xFF;
    return state.numBase === 'dec'
      ? String(n).padStart(3, '0')
      : '$' + n.toString(16).toUpperCase().padStart(2, '0');
  }

  function fmtAddr(v) {
    const n = v & 0xFFFF;
    return state.numBase === 'dec'
      ? String(n).padStart(5, '0')
      : '$' + n.toString(16).toUpperCase().padStart(4, '0');
  }

  /* Disassembly text keeps its $hex operands; translate them for the
     decimal view. Two-digit values become 3 digits, words become 5. */
  function fmtDisasmText(text) {
    if (state.numBase !== 'dec') return text;
    return String(text).replace(/\$([0-9A-F]{1,4})\b/gi, (m, hex) => {
      const v = parseInt(hex, 16);
      return String(v).padStart(hex.length <= 2 ? 3 : 5, '0');
    });
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const EDITOR_LINE_H = 20;
  const EDITOR_PAD_TOP = 8;
  const escapeHtml = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  /* ---- DOM ------------------------------------------------------------- */
  const sourceEl = $('source');
  const gutterInner = $('gutterInner');
  const editorLine = $('editorLine');
  const dialectSelect = $('dialectSelect');
  const dialectNote = $('dialectNote');
  const stackEl = $('stack');
  const stackMeta = $('stackMeta');
  const flagFDec = $('flagFDec');
  const flagFHex = $('flagFHex');
  const listingEl = $('listing');
  const disasmListEl = $('disasmList');
  const consoleEl = $('console');
  const runBtn = $('runBtn');
  const stepLineBtn = $('stepLineBtn');
  const stepInsnBtn = $('stepInsnBtn');
  const slowBtn = $('slowBtn');
  const resetBtn = $('resetBtn');
  const speedSlider = $('speedSlider');
  const speedLabel = $('speedLabel');
  const romSlider = $('romSlider');
  const romLock = $('romLock');
  const memCanvas = $('memCanvas');
  const memCtx = memCanvas.getContext('2d');
  const memScreen = $('memScreen');
  const memPeek = $('memPeek');
  const memPc = $('memPc');
  const memBoundary = $('memBoundary');
  const romLabel = $('romLabel');
  const ramLabel = $('ramLabel');
  const memLens = $('memLens');
  const hexDialog = $('hexDialog');
  const hexShell = $('hexShell');
  const hexScroll = $('hexScroll');
  const hexInner = $('hexInner');
  const hexStatus = $('hexStatus');
  const hexLegend = $('hexLegend');
  const hexGoto = $('hexGoto');
  const hexColBytes = $('hexColBytes');
  const themeBtn = $('themeBtn');
  const baseBtn = $('baseBtn');
  const exampleSelect = $('exampleSelect');
  const fileInput = $('fileInput');
  const asmErrorsEl = $('asmErrors');
  const statusLine = $('statusLine');
  const statusDot = $('statusDot');
  const statusDevice = $('statusDevice');
  const codeMeta = $('codeMeta');
  const asmStatus = $('asmStatus');
  const busType = $('busType');
  const disasmMeta = $('disasmMeta');

  /* ---- state ----------------------------------------------------------- */
  const state = {
    mem: new Uint8Array(0x10000),
    cpu: null,
    asm: null,
    initialImage: null,
    entry: 0,
    romKB: 8,
    romSize: 8 * 1024,
    romLocked: true,
    theme: 'light',
    dialect: 'standard',
    detectedDialect: null,
    numBase: 'hex',
    fileName: null,
    filePath: null,
    running: false,
    slow: false,
    speed: 100,
    dirty: true,
    activeTab: 'source',
    breakpoints: new Set(),
    errorLines: new Set(),
    lineAtAddr: new Int16Array(0x10000).fill(-1),
    addrToLine: new Map(),
    bpAddrs: new Set(),
    currentLine: -1,
    currentListingRow: null,
    currentDisasmRow: null,
    currentDisasmAddr: -1,
    listingRows: null,
    disasmRows: null,
    disasm: null,
    gutterEls: [],
    consoleLines: [],
    ignoreBpAt: -1,
    palette: null,
    img: null,
    hoverAddr: -1,
    lastHoverAddr: -1,
    pointerX: 0,
    pointerY: 0,
    lensVisible: false,
    lensStamp: 0,
    hexOpen: false,
    hexSel: -1,
    hexPending: '',
    hexWrote: false,
    hexRangeStart: -1,
    hexRangeEnd: -1,
    raf: 0,
    lastTs: 0,
    slowAcc: 0,
    memDirty: true,
    romWarned: false,
    flagEls: [],
    stackRows: [],
    regDefs: [],
    busDefs: []
  };

  /* ---- register model -------------------------------------------------- */
  const REG_DEFS = [
    { key: 'af', name: 'AF', hint: 'Accumulator · flags', bits: 16, get: (c) => c.af, set: (c, v) => { c.af = v; } },
    { key: 'bc', name: 'BC', hint: 'B · C', bits: 16, get: (c) => c.bc, set: (c, v) => { c.bc = v; } },
    { key: 'de', name: 'DE', hint: 'D · E', bits: 16, get: (c) => c.de, set: (c, v) => { c.de = v; } },
    { key: 'hl', name: 'HL', hint: 'H · L', bits: 16, get: (c) => c.hl, set: (c, v) => { c.hl = v; } },
    { key: 'ix', name: 'IX', hint: 'Index X', bits: 16, get: (c) => c.ix, set: (c, v) => { c.ix = v & 0xFFFF; } },
    { key: 'iy', name: 'IY', hint: 'Index Y', bits: 16, get: (c) => c.iy, set: (c, v) => { c.iy = v & 0xFFFF; } },
    { key: 'ir', name: 'IR', hint: 'Interrupt · refresh', bits: 16, get: (c) => ((c.i << 8) | c.r) & 0xFFFF, set: (c, v) => { c.i = (v >> 8) & 0xFF; c.r = v & 0xFF; } },
    { key: 'sp', name: 'SP', hint: 'Stack pointer', bits: 16, get: (c) => c.sp, set: (c, v) => { c.sp = v & 0xFFFF; } },
    { key: 'pc', name: 'PC', hint: 'Program counter', bits: 16, get: (c) => c.pc, set: (c, v) => { c.pc = v & 0xFFFF; } },
    { key: 'af2', name: "AF'", hint: 'Alternate', bits: 16, alt: true, get: (c) => ((c.a2 << 8) | c.f2) & 0xFFFF, set: (c, v) => { c.a2 = (v >> 8) & 0xFF; c.f2 = v & 0xFF; } },
    { key: 'bc2', name: "BC'", hint: 'Alternate', bits: 16, alt: true, get: (c) => ((c.b2 << 8) | c.c2) & 0xFFFF, set: (c, v) => { c.b2 = (v >> 8) & 0xFF; c.c2 = v & 0xFF; } },
    { key: 'de2', name: "DE'", hint: 'Alternate', bits: 16, alt: true, get: (c) => ((c.d2 << 8) | c.e2) & 0xFFFF, set: (c, v) => { c.d2 = (v >> 8) & 0xFF; c.e2 = v & 0xFF; } },
    { key: 'hl2', name: "HL'", hint: 'Alternate', bits: 16, alt: true, get: (c) => ((c.h2 << 8) | c.l2) & 0xFFFF, set: (c, v) => { c.h2 = (v >> 8) & 0xFF; c.l2 = v & 0xFF; } }
  ];

  const BUS_DEFS = [
    { key: 'abus', name: 'ADDRESS BUS', hint: 'A0–A15', bits: 16, readonly: true, get: (c) => c.bus.addr },
    { key: 'dbus', name: 'DATA BUS', hint: 'D0–D7', bits: 8, readonly: true, get: (c) => c.bus.data }
  ];

  const FLAG_DEFS = [
    ['S', 0x80], ['Z', 0x40], ['Y', 0x20], ['H', 0x10],
    ['X', 0x08], ['P/V', 0x04], ['N', 0x02], ['C', 0x01]
  ];

  /* ---- theme ----------------------------------------------------------- */
  function blend(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  function buildPalette() {
    const dark = state.theme === 'dark';
    const bg = dark ? [12, 30, 45] : [230, 235, 240];
    const ram = dark ? [74, 154, 212] : [46, 109, 164];
    const rom = dark ? [95, 123, 145] : [138, 154, 168];
    const ramLut = new Array(256);
    const romLut = new Array(256);
    for (let v = 0; v < 256; v++) {
      const t = Math.pow(v / 255, 0.55);
      ramLut[v] = blend(bg, ram, t);
      romLut[v] = blend(bg, rom, t);
    }
    state.palette = { bg, ram, rom, ramLut, romLut };
  }

  function setTheme(theme, persist) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    document.documentElement.style.colorScheme = state.theme;
    $('themeLight').disabled = state.theme !== 'light';
    $('themeDark').disabled = state.theme !== 'dark';
    themeBtn.textContent = state.theme === 'light' ? 'Dark' : 'Light';
    buildPalette();
    state.memDirty = true;
    drawMemory();
    if (persist !== false) {
      try { localStorage.setItem('z80.theme', state.theme); } catch (e) { /* ignore */ }
    }
  }

  /* ---- number base ----------------------------------------------------- */
  function setNumBase(base, opts) {
    const o = opts || {};
    state.numBase = base === 'dec' ? 'dec' : 'hex';
    if (baseBtn) {
      baseBtn.textContent = state.numBase === 'dec' ? 'Dec' : 'Hex';
      baseBtn.title = state.numBase === 'dec'
        ? 'Numbers are shown in decimal — click for hexadecimal'
        : 'Numbers are shown in hexadecimal — click for decimal';
      baseBtn.setAttribute('aria-pressed', String(state.numBase === 'dec'));
    }
    if (o.persist !== false) {
      try { localStorage.setItem('z80.numBase', state.numBase); } catch (e) { /* ignore */ }
    }
    if (state.asm) {
      rebuildListing();
      rebuildDisasm(state.disasm && state.disasm.length ? state.disasm[0].address : state.asm.entry);
    }
    if (state.hexOpen) {
      state.hexRangeStart = -1;
      updateHexGoto();
      renderHex(true);
      hexStatusFor(state.hexSel);
    }
    updateAll();
    if (o.announce) setStatus('Numbers in ' + (state.numBase === 'dec' ? 'decimal' : 'hexadecimal'), 'idle');
  }

  /* ---- chip construction ----------------------------------------------- */
  function buildPins() {
    for (const id of ['pinsLeft', 'pinsRight']) {
      const el = $(id);
      el.innerHTML = '';
      for (let i = 0; i < 20; i++) {
        const p = document.createElement('span');
        p.className = 'chip__pin';
        el.appendChild(p);
      }
    }
  }

  function makeRegRow(def, parent) {
    const row = document.createElement('div');
    row.className = 'reg' + (def.alt ? ' reg--alt' : '') + (def.bits === 8 ? ' reg--8' : '');
    row.innerHTML =
      '<div class="reg__head">' +
        '<span class="reg__name">' + escapeHtml(def.name) + '</span>' +
        '<span class="reg__hint">' + escapeHtml(def.hint) + '</span>' +
      '</div>' +
      '<div class="reg__bits"></div>' +
      '<div class="reg__values">' +
        '<span class="reg__dec"><em>DEC</em><b>0</b></span>' +
        '<span class="reg__hex"><em>HEX</em><b>0</b></span>' +
      '</div>';

    const bitsEl = row.querySelector('.reg__bits');
    const cells = [];
    for (let i = 0; i < def.bits; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'bit' + (def.readonly ? ' bit--readonly' : '');
      cell.textContent = '0';
      cell.dataset.reg = def.key;
      cell.dataset.bit = String(def.bits - 1 - i);
      cell.title = def.readonly
        ? def.name + ' bit ' + (def.bits - 1 - i)
        : 'Toggle ' + def.name + ' bit ' + (def.bits - 1 - i);
      if (def.readonly) cell.tabIndex = -1;
      bitsEl.appendChild(cell);
      cells.push(cell);
    }

    def.el = {
      row,
      cells,
      dec: row.querySelector('.reg__dec b'),
      hex: row.querySelector('.reg__hex b'),
      last: -1
    };
    parent.appendChild(row);
  }

  function buildChip() {
    buildPins();
    const regList = $('regList');
    const busList = $('busList');
    regList.innerHTML = '';
    busList.innerHTML = '';
    for (const def of REG_DEFS) makeRegRow(def, regList);
    for (const def of BUS_DEFS) makeRegRow(def, busList);

    const flags = $('flags');
    flags.innerHTML = '';
    state.flagEls = FLAG_DEFS.map(([label, mask]) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'flag';
      el.dataset.mask = String(mask);
      el.title = 'Toggle flag ' + label;
      const name = document.createElement('em');
      name.textContent = label;
      const value = document.createElement('b');
      value.textContent = '0';
      el.appendChild(name);
      el.appendChild(value);
      flags.appendChild(el);
      return [el, mask, value];
    });

    buildStack();
  }

  function buildStack() {
    stackEl.innerHTML = '';
    state.stackRows = [];
    for (let i = 0; i < 128; i++) {
      const row = document.createElement('div');
      row.className = 'stack__row';
      row.innerHTML =
        '<span class="stack__addr">----</span>' +
        '<span class="stack__word">----</span>' +
        '<span class="stack__bytes">-- --</span>';
      stackEl.appendChild(row);
      state.stackRows.push({
        row,
        addr: row.querySelector('.stack__addr'),
        word: row.querySelector('.stack__word'),
        bytes: row.querySelector('.stack__bytes')
      });
    }
  }

  let lastStackDraw = 0;

  function updateStack(force) {
    if (!state.stackRows.length) return;
    const now = performance.now();
    if (!force && state.running && now - lastStackDraw < 120) return;
    lastStackDraw = now;
    const sp = state.cpu.sp & 0xFFFF;
    if (stackMeta) stackMeta.textContent = 'SP ' + fmtAddr(sp);
    for (let i = 0; i < state.stackRows.length; i++) {
      const e = state.stackRows[i];
      const addr = (sp + i * 2) & 0xFFFF;
      const lo = state.mem[addr];
      const hi = state.mem[(addr + 1) & 0xFFFF];
      e.addr.textContent = fmtAddr(addr);
      e.word.textContent = fmtAddr((hi << 8) | lo);
      e.bytes.textContent = fmtByte(lo) + ' ' + fmtByte(hi);
      e.row.classList.toggle('is-sp', i === 0);
      e.row.title = i === 0
        ? 'Top of stack · SP = ' + fmtAddr(sp)
        : 'Stack word at ' + fmtAddr(addr);
    }
  }

  function updateReg(def, value) {
    const bits = def.bits;
    value &= bits === 16 ? 0xFFFF : 0xFF;
    const e = def.el;
    if (e.last === value) return;
    e.last = value;
    for (let i = 0; i < bits; i++) {
      const on = (value >> (bits - 1 - i)) & 1;
      const cell = e.cells[i];
      const txt = on ? '1' : '0';
      if (cell.textContent !== txt) cell.textContent = txt;
      cell.classList.toggle('is-on', !!on);
    }
    e.dec.textContent = String(value).padStart(bits === 16 ? 5 : 3, '0');
    e.hex.textContent = value.toString(16).toUpperCase().padStart(bits === 16 ? 4 : 2, '0');
  }

  function updateRegisters() {
    const c = state.cpu;
    for (const def of REG_DEFS) updateReg(def, def.get(c));
    for (const def of BUS_DEFS) updateReg(def, def.get(c));
  }

  function invalidateRegisters() {
    for (const def of REG_DEFS) if (def.el) def.el.last = -1;
    for (const def of BUS_DEFS) if (def.el) def.el.last = -1;
  }

  function updateFlags() {
    const f = state.cpu.f & 0xFF;
    for (const [el, mask, value] of state.flagEls) {
      const on = !!(f & mask);
      el.classList.toggle('is-on', on);
      value.textContent = on ? '1' : '0';
    }
    flagFDec.textContent = String(f).padStart(3, '0');
    flagFHex.textContent = f.toString(16).toUpperCase().padStart(2, '0');
  }

  function updateBusLabel() {
    const t = state.cpu.bus.type;
    const labels = { M1: 'M1 · fetch', MEMR: 'MEMR · read', MEMW: 'MEMW · write', IOR: 'IOR · in', IOW: 'IOW · out' };
    busType.textContent = labels[t] || t;
  }

  /* ---- memory field ---------------------------------------------------- */
  function drawMemory() {
    if (!state.palette) buildPalette();
    if (!state.img) state.img = memCtx.createImageData(128, 512);
    const data = state.img.data;
    const p = state.palette;
    const romBytes = state.romSize;

    for (let addr = 0; addr < 0x10000; addr++) {
      const v = state.mem[addr];
      const c = addr < romBytes ? p.romLut[v] : p.ramLut[v];
      const o = addr * 4;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
    memCtx.putImageData(state.img, 0, 0);
    state.memDirty = false;
  }

  function updateMemLabels() {
    const romPct = state.romSize / 0x10000 * 100;
    const ramKB = 64 - state.romKB;
    memBoundary.style.top = romPct + '%';
    memBoundary.style.display = (state.romKB > 0 && state.romKB < 64) ? '' : 'none';
    romLabel.textContent = 'ROM · ' + state.romKB + ' KB';
    ramLabel.textContent = 'RAM · ' + ramKB + ' KB';
    romLabel.style.top = '4px';
    ramLabel.style.top = 'calc(' + romPct + '% + 5px)';
    romLabel.style.display = state.romKB > 0 ? '' : 'none';
    ramLabel.style.display = ramKB > 0 ? '' : 'none';
    $('memMeta').textContent = state.romKB + ' / ' + ramKB + ' KB';
    updateHexLegend();
    if (state.hexOpen) {
      state.hexRangeStart = -1;
      renderHex(true);
    }
  }

  function updateMemMarkers() {
    const visible = !!state.asm;
    memPc.classList.toggle('is-visible', visible);
    if (visible) {
      memPc.style.top = (state.cpu.pc / 0x10000 * 100) + '%';
      memPc.classList.toggle('is-top', state.cpu.pc < 0x0800);
    }
  }

  function updatePeek() {
    const addr = state.hoverAddr;
    if (addr < 0) {
      memPeek.textContent = state.numBase === 'dec' ? '----- · ---' : '$---- · --';
      return;
    }
    const v = state.mem[addr];
    const ch = (v >= 32 && v < 127) ? " '" + String.fromCharCode(v) + "'" : '';
    memPeek.textContent = fmtAddr(addr) + ' · ' + fmtByte(v) + ch;
  }

  function addrFromPointer(e) {
    const rect = memCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const x = clamp(Math.floor((e.clientX - rect.left) / rect.width * 128), 0, 127);
    const y = clamp(Math.floor((e.clientY - rect.top) / rect.height * 512), 0, 511);
    return y * 128 + x;
  }

  /* ---- hover lens ------------------------------------------------------- */
  const LENS_COLS = 8;
  const LENS_ROWS = 5;
  const HEX_COLS = 16;
  const HEX_ROWS = 0x1000;
  const HEX_ROW_H = 20;

  const cellByte = (v) => state.numBase === 'dec'
    ? String(v & 0xFF).padStart(3, '0')
    : (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');

  const cellAddr = (v) => state.numBase === 'dec'
    ? String(v & 0xFFFF).padStart(5, '0')
    : (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');

  const printableChar = (v) => (v >= 32 && v < 127) ? String.fromCharCode(v) : '.';

  function regionOf(addr) {
    return addr < state.romSize ? 'ROM' : 'RAM';
  }

  function hideLens() {
    if (!state.lensVisible) return;
    state.lensVisible = false;
    memLens.classList.remove('is-open');
  }

  function buildLens() {
    const hot = state.hoverAddr;
    if (hot < 0) { hideLens(); return; }
    const firstRow = clamp((hot >> 3) - 2, 0, (0x10000 >> 3) - LENS_ROWS);
    const first = firstRow * LENS_COLS;
    const pc = state.cpu ? state.cpu.pc : -1;
    const romAt = state.romSize;
    const parts = [
      '<div class="mem-lens__head">' +
        '<span class="mem-lens__addr">' + fmtAddr(hot) + ' · ' + fmtByte(state.mem[hot]) + '</span>' +
        '<span class="mem-lens__region">' + regionOf(hot) + '</span>' +
      '</div>'
    ];

    for (let r = 0; r < LENS_ROWS; r++) {
      const base = first + r * LENS_COLS;
      if (romAt > 0 && romAt < 0x10000 && base === romAt) {
        parts.push('<div class="mem-lens__split"><span>ROM / RAM</span></div>');
      }
      const bytes = [];
      let ascii = '';
      for (let i = 0; i < LENS_COLS; i++) {
        const a = base + i;
        const v = state.mem[a];
        let cls = 'mem-lens__byte';
        if (a === pc) cls += ' is-pc';
        if (a === hot) cls += ' is-hot';
        bytes.push('<span class="' + cls + '">' + cellByte(v) + '</span>');
        ascii += '<span' + (a === hot ? ' class="is-hot"' : '') + '>' + escapeHtml(printableChar(v)) + '</span>';
      }
      parts.push(
        '<div class="mem-lens__row">' +
          '<span class="mem-lens__rowaddr">' + cellAddr(base) + '</span>' +
          '<span class="mem-lens__bytes">' + bytes.join('') + '</span>' +
          '<span class="mem-lens__ascii">' + ascii + '</span>' +
        '</div>'
      );
    }

    parts.push('<div class="mem-lens__hint">Click to open the memory editor</div>');

    memLens.innerHTML = parts.join('');
    memLens.classList.toggle('is-dec', state.numBase === 'dec');
  }

  function placeLens(x, y) {
    const r = memLens.getBoundingClientRect();
    const pad = 16;
    let left = x + pad;
    let top = y + pad;
    if (left + r.width > window.innerWidth - 8) left = x - r.width - pad;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - pad;
    memLens.style.left = Math.max(8, left) + 'px';
    memLens.style.top = Math.max(8, top) + 'px';
  }

  function showLens() {
    if (state.hexOpen || state.hoverAddr < 0) { hideLens(); return; }
    if (!state.lensVisible) {
      state.lensVisible = true;
      memLens.classList.add('is-open');
    }
    buildLens();
    placeLens(state.pointerX, state.pointerY);
  }

  function updateLens() {
    if (!state.lensVisible || state.hexOpen || state.hoverAddr < 0) return;
    const now = performance.now();
    if (now - state.lensStamp < 90) return;
    state.lensStamp = now;
    buildLens();
    placeLens(state.pointerX, state.pointerY);
  }

  /* ---- full memory editor ----------------------------------------------- */
  function updateHexLegend() {
    hexLegend.textContent = 'ROM ' + state.romKB + ' KB · RAM ' + (64 - state.romKB) + ' KB';
  }

  function updateHexGoto() {
    hexGoto.placeholder = state.numBase === 'dec' ? '32768' : '$8000';
  }

  function buildHexCols() {
    let out = '';
    for (let i = 0; i < HEX_COLS; i++) {
      out += '<span class="hex-cell">' + i.toString(16).toUpperCase().padStart(2, '0') + '</span>';
    }
    hexColBytes.innerHTML = out;
  }

  function setHexStatus(text, error) {
    hexStatus.textContent = text;
    hexStatus.classList.toggle('is-error', !!error);
  }

  function hexStatusFor(addr) {
    if (addr < 0) {
      setHexStatus('Click a byte, then type its value.');
      return;
    }
    const v = state.mem[addr];
    const ch = (v >= 32 && v < 127) ? " · '" + String.fromCharCode(v) + "'" : '';
    const rom = addr < state.romSize ? ' · write-protected' : '';
    setHexStatus(fmtAddr(addr) + ' · ' + fmtByte(v) + ch + ' · ' + regionOf(addr) + rom);
  }

  function renderHex(force) {
    if (!state.hexOpen) return;
    hexShell.classList.toggle('is-dec', state.numBase === 'dec');
    const viewH = hexScroll.clientHeight || 400;
    const first = clamp(Math.floor(hexScroll.scrollTop / HEX_ROW_H) - 3, 0, HEX_ROWS - 1);
    const last = clamp(Math.ceil((hexScroll.scrollTop + viewH) / HEX_ROW_H) + 3, 0, HEX_ROWS);
    if (!force && first === state.hexRangeStart && last === state.hexRangeEnd) return;
    state.hexRangeStart = first;
    state.hexRangeEnd = last;

    const sel = state.hexSel;
    const pc = state.cpu ? state.cpu.pc : -1;
    const romSize = state.romSize;
    const dec = state.numBase === 'dec';
    const pending = state.hexPending;
    const parts = [];

    for (let row = first; row < last; row++) {
      const base = row * HEX_COLS;
      let cls = 'hex-row';
      if (base < romSize) cls += ' is-rom';
      if (pc >= base && pc < base + HEX_COLS) cls += ' has-pc';
      if (romSize > 0 && romSize < 0x10000 && base === romSize) cls += ' is-boundary';

      const cells = [];
      let ascii = '';
      for (let i = 0; i < HEX_COLS; i++) {
        const a = base + i;
        const v = state.mem[a];
        let c = 'hex-cell';
        if (a === pc) c += ' is-pc';
        if (a === sel) c += ' is-sel';
        let text = cellByte(v);
        if (a === sel && pending) text = dec ? (pending + '___').slice(0, 3) : text;
        cells.push('<span class="' + c + '" data-addr="' + a + '">' + text + '</span>');
        ascii += '<span' + (a === sel ? ' class="is-sel"' : '') + '>' + escapeHtml(printableChar(v)) + '</span>';
      }

      parts.push(
        '<div class="' + cls + '" data-row="' + row + '" style="top:' + (row * HEX_ROW_H) + 'px">' +
          '<span class="hex-addr">' + cellAddr(base) + '</span>' +
          '<span class="hex-bytes">' + cells.join('') + '</span>' +
          '<span class="hex-ascii">' + ascii + '</span>' +
        '</div>'
      );
    }

    hexInner.innerHTML = parts.join('');
  }

  function scrollHexIntoView(addr) {
    const row = addr >> 4;
    const top = row * HEX_ROW_H;
    const viewTop = hexScroll.scrollTop;
    const viewH = hexScroll.clientHeight;
    if (top < viewTop) {
      hexScroll.scrollTop = Math.max(0, top - HEX_ROW_H);
    } else if (top + HEX_ROW_H > viewTop + viewH) {
      const rows = Math.max(1, Math.floor(viewH / HEX_ROW_H));
      hexScroll.scrollTop = Math.max(0, (row - rows + 2) * HEX_ROW_H);
    }
  }

  function selectHex(addr, reveal) {
    state.hexSel = addr & 0xFFFF;
    state.hexPending = '';
    if (reveal) scrollHexIntoView(state.hexSel);
    renderHex(true);
    hexStatusFor(state.hexSel);
  }

  function openHexEditor(addr) {
    if (state.running) pauseRun('Paused');
    state.hexOpen = true;
    state.hexWrote = false;
    state.hexPending = '';
    state.hexSel = (addr == null || addr < 0)
      ? (state.cpu ? state.cpu.pc : 0)
      : (addr & 0xFFFF);
    hideLens();
    updateHexLegend();
    updateHexGoto();
    buildHexCols();
    hexDialog.classList.remove('hidden');
    hexInner.style.height = (HEX_ROWS * HEX_ROW_H) + 'px';
    state.hexRangeStart = -1;
    const viewH = hexScroll.clientHeight || 400;
    const rows = Math.max(1, Math.floor(viewH / HEX_ROW_H));
    const row = state.hexSel >> 4;
    const target = (row - Math.floor(rows / 2)) * HEX_ROW_H;
    hexScroll.scrollTop = clamp(target, 0, HEX_ROWS * HEX_ROW_H - viewH);
    renderHex(true);
    hexStatusFor(state.hexSel);
    hexScroll.focus();
    setStatus('Memory editor — click a byte and type', 'idle');
  }

  function closeHexEditor() {
    if (!state.hexOpen) return;
    state.hexOpen = false;
    state.hexPending = '';
    hexDialog.classList.add('hidden');
    state.hexRangeStart = -1;
    if (state.hexWrote) {
      state.memDirty = true;
      drawMemory();
      if (state.asm) {
        rebuildDisasm(state.disasm && state.disasm.length ? state.disasm[0].address : state.asm.entry);
      }
      state.hexWrote = false;
    }
    updatePeek();
    $('hexOpenBtn').focus();
    setStatus('Memory editor closed — edits kept until you reassemble', 'idle');
  }

  function hexWrite(addr, value) {
    if (addr < state.romSize) {
      setHexStatus('ROM is write-protected at ' + fmtAddr(addr), true);
      return false;
    }
    state.mem[addr] = value & 0xFF;
    if (state.initialImage) state.initialImage[addr] = value & 0xFF;
    state.memDirty = true;
    state.hexWrote = true;
    return true;
  }

  function advanceHex() {
    state.hexPending = '';
    if (state.hexSel < 0xFFFF) state.hexSel++;
    scrollHexIntoView(state.hexSel);
    renderHex(true);
    hexStatusFor(state.hexSel);
  }

  function hexDigit(ch) {
    const addr = state.hexSel;
    if (addr < 0) return;

    if (state.numBase === 'dec') {
      let buf = (state.hexPending + ch).slice(-3);
      state.hexPending = buf;
      if (buf.length < 3) {
        renderHex(true);
        setHexStatus('Typing ' + buf.padEnd(3, '_') + ' at ' + fmtAddr(addr) + ' — Enter accepts');
        return;
      }
      const n = Number(buf);
      if (n > 255) {
        state.hexPending = buf.slice(0, 2);
        renderHex(true);
        setHexStatus('Decimal bytes run 000–255 — Enter accepts ' + state.hexPending, true);
        return;
      }
      if (!hexWrite(addr, n)) { state.hexPending = ''; renderHex(true); return; }
      advanceHex();
      return;
    }

    const v = state.mem[addr];
    if (!state.hexPending) {
      if (!hexWrite(addr, (parseInt(ch, 16) << 4) | (v & 0x0F))) return;
      state.hexPending = ch;
      renderHex(true);
      hexStatusFor(addr);
      return;
    }
    if (!hexWrite(addr, (v & 0xF0) | parseInt(ch, 16))) {
      state.hexPending = '';
      renderHex(true);
      return;
    }
    advanceHex();
  }

  function commitHexPending() {
    if (!state.hexPending) return;
    const addr = state.hexSel;
    if (addr < 0) return;
    if (state.numBase === 'dec') {
      const n = clamp(Number(state.hexPending || '0'), 0, 255);
      if (!hexWrite(addr, n)) { state.hexPending = ''; renderHex(true); return; }
    }
    advanceHex();
  }

  function hexGotoAddress() {
    const raw = hexGoto.value.trim();
    if (!raw) return;
    const dec = state.numBase === 'dec';
    let v = NaN;
    if (dec) {
      if (/^\d{1,5}$/.test(raw)) v = Number(raw);
    } else {
      const h = raw.replace(/^\$/, '').replace(/^0x/i, '');
      if (/^[0-9a-f]{1,4}$/i.test(h)) v = parseInt(h, 16);
    }
    if (!Number.isFinite(v) || v < 0 || v > 0xFFFF) {
      setHexStatus(dec ? 'Enter a decimal address from 0 to 65535'
                       : 'Enter a hex address from $0000 to $FFFF', true);
      return;
    }
    hexGoto.value = '';
    selectHex(v, true);
    hexScroll.focus();
  }

  function hexKey(e) {
    if (!state.hexOpen) return;
    const sel = state.hexSel;
    const key = e.key;

    if (key === 'Escape') {
      e.preventDefault();
      closeHexEditor();
      return;
    }
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown' ||
        key === 'PageUp' || key === 'PageDown' || key === 'Home' || key === 'End') {
      e.preventDefault();
      let next = sel;
      if (key === 'ArrowLeft') next = sel - 1;
      else if (key === 'ArrowRight') next = sel + 1;
      else if (key === 'ArrowUp') next = sel - HEX_COLS;
      else if (key === 'ArrowDown') next = sel + HEX_COLS;
      else if (key === 'PageUp') next = sel - HEX_COLS * 16;
      else if (key === 'PageDown') next = sel + HEX_COLS * 16;
      else if (key === 'Home') next = (e.ctrlKey || e.metaKey) ? 0 : sel & ~(HEX_COLS - 1);
      else if (key === 'End') next = (e.ctrlKey || e.metaKey) ? 0xFFFF : sel | (HEX_COLS - 1);
      selectHex(clamp(next, 0, 0xFFFF), true);
      return;
    }
    if (key === 'Enter') {
      e.preventDefault();
      commitHexPending();
      return;
    }
    if (key === 'Tab') {
      e.preventDefault();
      selectHex(clamp(sel + 1, 0, 0xFFFF), true);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (state.numBase === 'dec') {
      if (!/^[0-9]$/.test(key)) return;
      e.preventDefault();
      hexDigit(key);
    } else {
      if (!/^[0-9a-fA-F]$/.test(key)) return;
      e.preventDefault();
      hexDigit(key.toUpperCase());
    }
  }

  /* ---- editor ---------------------------------------------------------- */
  let gutterTimer = 0;

  function buildGutter() {
    const count = sourceEl.value.split('\n').length;
    gutterInner.innerHTML = '';
    state.gutterEls = [];
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= count; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gutter-line';
      b.textContent = String(i);
      b.dataset.line = String(i);
      b.title = 'Click to toggle a breakpoint on line ' + i;
      if (state.breakpoints.has(i)) b.classList.add('is-bp');
      if (state.errorLines.has(i)) b.classList.add('has-error');
      frag.appendChild(b);
      state.gutterEls[i] = b;
    }
    gutterInner.appendChild(frag);
    applyCurrentLineClasses();
    syncGutter();
  }

  function rebuildGutter() {
    buildGutter();
  }

  function applyCurrentLineClasses() {
    for (let i = 1; i < state.gutterEls.length; i++) {
      const el = state.gutterEls[i];
      if (el) el.classList.toggle('is-current', i === state.currentLine);
    }
  }

  function syncGutter() {
    gutterInner.style.transform = 'translateY(' + (-sourceEl.scrollTop) + 'px)';
    updateEditorHighlight(false);
  }

  function updateEditorHighlight(reveal) {
    const line = state.currentLine;
    if (line < 1) {
      editorLine.classList.remove('is-visible');
      return;
    }
    const lineTop = EDITOR_PAD_TOP + (line - 1) * EDITOR_LINE_H;
    editorLine.style.top = (lineTop - sourceEl.scrollTop) + 'px';
    editorLine.classList.add('is-visible');
    if (reveal && (!state.running || state.slow)) {
      const top = sourceEl.scrollTop;
      const bottom = top + sourceEl.clientHeight;
      if (lineTop < top || lineTop + EDITOR_LINE_H > bottom) {
        sourceEl.scrollTop = Math.max(0, lineTop - sourceEl.clientHeight / 2);
      }
    }
  }

  function jumpToLine(line) {
    setTab('source');
    const lines = sourceEl.value.split('\n');
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
    const end = start + ((lines[line - 1] || '').length);
    sourceEl.focus();
    sourceEl.setSelectionRange(start, end);
    sourceEl.scrollTop = Math.max(0, (line - 1) * EDITOR_LINE_H - sourceEl.clientHeight / 2);
    syncGutter();
  }

  /* ---- line and breakpoint maps ---------------------------------------- */
  function rebuildLineMap(res) {
    state.lineAtAddr.fill(-1);
    state.addrToLine.clear();
    for (const p of res.lines) {
      if (p.address == null) continue;
      const emitted = p.bytes ? p.bytes.length : 0;
      if (emitted > 0) {
        for (let i = 0; i < emitted && p.address + i < 0x10000; i++) {
          state.lineAtAddr[p.address + i] = p.lineNo;
        }
        state.addrToLine.set(p.address, p.lineNo);
      } else if (p.size > 0) {
        state.addrToLine.set(p.address, p.lineNo);
        state.lineAtAddr[p.address] = p.lineNo;
      }
    }
  }

  function rebuildBpAddrs() {
    state.bpAddrs.clear();
    if (!state.asm) return;
    for (const p of state.asm.lines) {
      if (!state.breakpoints.has(p.lineNo)) continue;
      if (p.address != null && p.bytes && p.bytes.length) state.bpAddrs.add(p.address);
    }
  }

  function toggleBreakpoint(line) {
    if (state.breakpoints.has(line)) state.breakpoints.delete(line);
    else state.breakpoints.add(line);
    rebuildBpAddrs();
    const g = state.gutterEls[line];
    if (g) g.classList.toggle('is-bp', state.breakpoints.has(line));
    if (state.listingRows) {
      const row = state.listingRows.get(line);
      if (row) row.classList.toggle('is-bp', state.breakpoints.has(line));
    }
    setStatus(state.breakpoints.has(line)
      ? 'Breakpoint set on line ' + line
      : 'Breakpoint cleared on line ' + line, 'idle');
  }

  /* ---- listing --------------------------------------------------------- */
  function rebuildListing() {
    const res = state.asm;
    state.listingRows = new Map();
    state.currentListingRow = null;
    if (!res) {
      listingEl.innerHTML = '<div class="lst-empty">Assemble a program to see its listing.</div>';
      return;
    }
    const parts = [];
    for (const p of res.lines) {
      if (p.address == null) continue;
      const bytes = p.bytes || [];
      let byteText;
      if (bytes.length > 6) {
        byteText = bytes.slice(0, 6).map(fmtByte).join(' ') + ' …';
      } else if (bytes.length) {
        byteText = bytes.map(fmtByte).join(' ');
      } else if (p.size > 0) {
        byteText = 'DS ' + p.size;
      } else {
        continue;
      }
      const cls = 'lst-row' +
        (state.breakpoints.has(p.lineNo) ? ' is-bp' : '') +
        (p.error ? ' is-error' : '');
      parts.push(
        '<div class="' + cls + '" data-line="' + p.lineNo + '" data-addr="' + p.address + '" ' +
        'title="Click to toggle a breakpoint on line ' + p.lineNo + '">' +
          '<span class="lst-addr">' + fmtAddr(p.address) + '</span>' +
          '<span class="lst-bytes">' + escapeHtml(byteText) + '</span>' +
          '<span class="lst-src">' + escapeHtml((p.raw || '').trim()) + '</span>' +
        '</div>'
      );
    }
    listingEl.innerHTML = parts.length ? parts.join('') : '<div class="lst-empty">No code emitted.</div>';
    listingEl.querySelectorAll('.lst-row').forEach((row) => {
      state.listingRows.set(Number(row.dataset.line), row);
    });
    updateListingCurrent();
  }

  function updateListingCurrent() {
    const line = state.currentLine;
    const next = (line > 0 && state.listingRows) ? state.listingRows.get(line) : null;
    if (next === state.currentListingRow) return;
    if (state.currentListingRow) state.currentListingRow.classList.remove('is-current');
    state.currentListingRow = next || null;
    if (next) {
      next.classList.add('is-current');
      if (state.activeTab === 'listing' && (!state.running || state.slow)) {
        scrollRowIntoView(next, listingEl);
      }
    }
  }

  function scrollRowIntoView(row, container) {
    if (!row || !container) return;
    const top = row.offsetTop;
    const h = row.offsetHeight;
    if (top < container.scrollTop || top + h > container.scrollTop + container.clientHeight) {
      container.scrollTop = Math.max(0, top - container.clientHeight / 2);
    }
  }

  /* ---- disassembly ----------------------------------------------------- */
  function rebuildDisasm(base) {
    if (!state.asm) {
      state.disasm = null;
      state.disasmRows = null;
      disasmListEl.innerHTML = '<div class="lst-empty">Assemble a program to disassemble it.</div>';
      disasmMeta.textContent = '—';
      return;
    }
    const start = (base == null ? state.asm.entry : base) & 0xFFFF;
    const list = [];
    let addr = start;
    let guard = 0;
    while (list.length < 160 && guard < 220) {
      const ins = Disasm.disassemble(state.mem, addr);
      list.push({ address: addr, text: ins.text, length: ins.length, bytes: ins.bytes });
      if (!ins.length) break;
      addr = (addr + ins.length) & 0xFFFF;
      guard++;
      if (addr === 0 && start !== 0) break;
    }
    state.disasm = list;
    state.disasmRows = new Map();
    state.currentDisasmRow = null;
    state.currentDisasmAddr = -1;
    const parts = [];
    for (const ins of list) {
      const bytes = ins.bytes.slice(0, 4).map(fmtByte).join(' ');
      parts.push(
        '<div class="lst-row" data-addr="' + ins.address + '">' +
          '<span class="lst-addr">' + fmtAddr(ins.address) + '</span>' +
          '<span class="lst-bytes">' + escapeHtml(bytes) + '</span>' +
          '<span class="lst-src">' + escapeHtml(fmtDisasmText(ins.text)) + '</span>' +
        '</div>'
      );
    }
    disasmListEl.innerHTML = parts.join('') || '<div class="lst-empty">Nothing to disassemble.</div>';
    disasmListEl.querySelectorAll('.lst-row').forEach((row) => {
      state.disasmRows.set(Number(row.dataset.addr), row);
    });
    disasmMeta.textContent = fmtAddr(start) + ' · ' + list.length + ' instructions';
    updateDisasmCurrent();
  }

  function updateDisasmCurrent() {
    if (!state.disasmRows) return;
    const pc = state.cpu.pc;
    if (pc === state.currentDisasmAddr) return;
    if (state.currentDisasmRow) state.currentDisasmRow.classList.remove('is-current');
    const row = state.disasmRows.get(pc) || null;
    state.currentDisasmRow = row;
    state.currentDisasmAddr = pc;
    if (row) {
      row.classList.add('is-current');
      if (state.activeTab === 'disasm' && (!state.running || state.slow)) {
        scrollRowIntoView(row, disasmListEl);
      }
    }
  }

  /* ---- console --------------------------------------------------------- */
  function renderConsoleLine(entry) {
    const line = document.createElement('div');
    line.className = 'con-line' + (entry.kind === 'error' ? ' is-error' : entry.kind === 'sys' ? ' is-sys' : '');
    const tag = document.createElement('span');
    tag.className = 'con-line__tag';
    tag.textContent = entry.tag;
    const text = document.createElement('span');
    text.className = 'con-line__text';
    text.innerHTML = entry.html;
    line.appendChild(tag);
    line.appendChild(text);
    return line;
  }

  function logConsole(html, kind, tag) {
    const entry = { html, kind: kind || 'io', tag: tag || 'OUT' };
    state.consoleLines.push(entry);
    if (state.consoleLines.length > 800) state.consoleLines.shift();
    const atBottom = consoleEl.scrollHeight - consoleEl.scrollTop - consoleEl.clientHeight < 24;
    consoleEl.appendChild(renderConsoleLine(entry));
    while (consoleEl.childElementCount > 800) consoleEl.removeChild(consoleEl.firstChild);
    if (atBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  function rebuildConsole() {
    consoleEl.innerHTML = '';
    for (const entry of state.consoleLines) consoleEl.appendChild(renderConsoleLine(entry));
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  function clearConsole() {
    state.consoleLines = [];
    consoleEl.innerHTML = '';
  }

  /* ---- assembly and loading -------------------------------------------- */
  function assembleAndLoad(options) {
    const opts = options || {};
    if (state.running) pauseRun();
    const res = Assembler.assemble(sourceEl.value, { dialect: state.dialect });
    state.asm = res;
    state.dirty = false;
    state.errorLines = new Set(res.errors.map((e) => e.line));
    rebuildLineMap(res);
    rebuildBpAddrs();

    if (res.warnings && res.warnings.length) {
      for (const w of res.warnings.slice(0, 8)) {
        logConsole('Line ' + w.line + ': ' + escapeHtml(w.message), 'error', 'ASM');
      }
    }

    state.mem.fill(0);
    for (const seg of res.segments) state.mem.set(seg.bytes, seg.start);
    state.initialImage = state.mem.slice();
    state.entry = res.entry;
    state.romWarned = false;
    state.listingRows = null;
    state.disasmRows = null;
    state.currentListingRow = null;
    state.currentDisasmRow = null;
    state.currentLine = -1;

    resetCpu();

    rebuildGutter();
    rebuildListing();
    rebuildDisasm(res.entry);
    showErrors(res);
    updateCodeMeta(res);

    if (opts.announce !== false) {
      if (res.ok && res.size > 0) {
        logConsole('Assembled ' + res.size + ' bytes at ' + fmtAddr(res.entry), 'sys', 'ASM');
        setStatus('Assembled · ' + res.size + ' bytes', 'idle');
      } else if (res.ok) {
        setStatus('Nothing to assemble', 'error');
        asmStatus.textContent = 'Empty program';
      } else {
        logConsole(res.errors.length + ' assembly error(s) — see the source gutter', 'error', 'ASM');
        setStatus(res.errors.length + ' assembly error(s)', 'error');
      }
    }

    updateAll();
    return res.ok && res.size > 0;
  }

  function resetCpu() {
    if (!state.initialImage) return;
    state.mem.set(state.initialImage);
    state.cpu.romSize = state.romLocked ? state.romSize : 0;
    state.cpu.reset();
    state.cpu.pc = state.entry & 0xFFFF;
    state.cpu.sp = 0xFFFF;
    state.ignoreBpAt = -1;
    state.romWarned = false;
    state.currentLine = -1;
    state.currentDisasmAddr = -1;
    state.currentListingRow = null;
    state.currentDisasmRow = null;
    invalidateRegisters();
    state.memDirty = true;
  }

  function showErrors(res) {
    asmErrorsEl.innerHTML = '';
    if (!res.errors.length) {
      asmErrorsEl.classList.add('hidden');
      return;
    }
    for (const err of res.errors) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'asm-error';
      b.textContent = 'Line ' + err.line + ': ' + err.message;
      b.addEventListener('click', () => jumpToLine(err.line));
      asmErrorsEl.appendChild(b);
    }
    asmErrorsEl.classList.remove('hidden');
  }

  function updateCodeMeta(res) {
    if (!res) {
      codeMeta.textContent = 'No program';
      return;
    }
    if (!res.ok) {
      codeMeta.textContent = res.errors.length + ' error' + (res.errors.length === 1 ? '' : 's');
      return;
    }
    codeMeta.textContent = res.size + ' bytes · ' + res.symbols.length + ' symbols';
  }

  function ensureAssembled() {
    if (state.dirty || !state.asm) return assembleAndLoad();
    return true;
  }

  /* ---- execution ------------------------------------------------------- */
  function startRun() {
    if (state.running) {
      pauseRun('Paused');
      return;
    }
    if (state.dirty || !state.asm) {
      if (!assembleAndLoad()) return;
    }
    if (!state.asm || state.asm.size === 0) {
      setStatus('Nothing to run', 'error');
      return;
    }
    if (state.cpu.halted) resetCpu();
    state.running = true;
    state.slowAcc = 0;
    state.lastTs = performance.now();
    state.romWarned = false;
    updateControls();
    setStatus(state.slow ? 'Running slowly' : 'Running', state.slow ? 'slow' : 'run');
    state.raf = requestAnimationFrame(runFrame);
  }

  function pauseRun(reason) {
    if (!state.running) {
      if (reason === 'Paused') setStatus('Paused', 'idle');
      return;
    }
    state.running = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
    updateControls();
    if (reason === 'HALTED') setStatus('Halted — press Run to restart', 'halt');
    else if (reason === 'BREAKPOINT') setStatus('Breakpoint at ' + fmtAddr(state.cpu.pc), 'halt');
    else setStatus('Paused', 'idle');
    updateAll();
  }

  function execOne() {
    const cpu = state.cpu;
    if (cpu.halted) {
      pauseRun('HALTED');
      return false;
    }
    if (state.bpAddrs.has(cpu.pc) && cpu.pc !== state.ignoreBpAt) {
      state.ignoreBpAt = cpu.pc;
      pauseRun('BREAKPOINT');
      return false;
    }
    state.ignoreBpAt = -1;
    cpu.step();
    return true;
  }

  function runFrame(ts) {
    if (!state.running) return;
    if (state.slow) {
      const dt = Math.min(0.2, (ts - state.lastTs) / 1000);
      state.slowAcc += dt * state.speed;
      let n = Math.floor(state.slowAcc);
      state.slowAcc -= n;
      if (n > 100000) n = 100000;
      for (let i = 0; i < n; i++) {
        if (!execOne()) break;
      }
    } else {
      const deadline = performance.now() + 7;
      let n = 0;
      while (n < 300000) {
        if (!execOne()) break;
        n++;
        if ((n & 1023) === 0 && performance.now() >= deadline) break;
      }
    }
    state.lastTs = ts;
    render(false);
    if (state.running) state.raf = requestAnimationFrame(runFrame);
  }

  function stepLine() {
    if (state.running) pauseRun();
    if (state.dirty || !state.asm) {
      if (!assembleAndLoad()) return;
    }
    if (!state.asm || state.asm.size === 0) return;
    if (state.cpu.halted) resetCpu();
    const startLine = state.lineAtAddr[state.cpu.pc];
    let guard = 0;
    state.ignoreBpAt = state.cpu.pc;
    do {
      state.cpu.step();
      guard++;
      if (state.cpu.halted) break;
      const line = state.lineAtAddr[state.cpu.pc];
      if (line !== startLine) break;
      if (guard > 50000) break;
    } while (true);
    state.ignoreBpAt = state.cpu.pc;
    state.memDirty = true;
    updateAll();
    if (state.cpu.halted) setStatus('Halted', 'halt');
    else setStatus('Line ' + (state.lineAtAddr[state.cpu.pc] > 0 ? state.lineAtAddr[state.cpu.pc] : '—'), 'idle');
  }

  function stepInsn() {
    if (state.running) pauseRun();
    if (state.dirty || !state.asm) {
      if (!assembleAndLoad()) return;
    }
    if (!state.asm || state.asm.size === 0) return;
    if (state.cpu.halted) resetCpu();
    state.cpu.step();
    state.ignoreBpAt = state.cpu.pc;
    state.memDirty = true;
    updateAll();
    if (state.cpu.halted) setStatus('Halted', 'halt');
    else setStatus('PC ' + fmtAddr(state.cpu.pc), 'idle');
  }

  function resetMachine() {
    if (state.dirty || !state.asm) {
      if (!assembleAndLoad()) return;
    }
    resetCpu();
    updateAll();
    setStatus('Reset — ready', 'idle');
  }

  /* ---- rendering ------------------------------------------------------- */
  function updateCurrentLine() {
    const line = state.lineAtAddr[state.cpu.pc];
    if (line === state.currentLine) {
      updateEditorHighlight(false);
      return;
    }
    const prev = state.currentLine;
    state.currentLine = line;
    if (prev > 0 && state.gutterEls[prev]) state.gutterEls[prev].classList.remove('is-current');
    if (line > 0 && state.gutterEls[line]) state.gutterEls[line].classList.add('is-current');
    updateEditorHighlight(true);
  }

  function fmtCount(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(1) + 'G';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'K';
    return String(n);
  }

  function updateFooter() {
    const c = state.cpu;
    statusDevice.textContent = 'Z80 · PC ' + fmtAddr(c.pc) +
      ' · ' + fmtCount(c.totalInstructions) + ' insn' +
      ' · ' + fmtCount(c.totalCycles) + ' cyc';
  }

  function render(forceMem) {
    updateRegisters();
    updateFlags();
    updateBusLabel();
    updateMemMarkers();
    updateCurrentLine();
    updateListingCurrent();
    updateDisasmCurrent();
    updateFooter();
    updateStack();
    updatePeek();
    updateLens();
    if (forceMem || state.running || state.memDirty) drawMemory();
  }

  function updateAll() {
    invalidateRegisters();
    render(true);
  }

  function updateControls() {
    runBtn.textContent = state.running ? 'Pause' : 'Run';
    slowBtn.classList.toggle('is-active', state.slow);
    slowBtn.setAttribute('aria-pressed', String(state.slow));
    speedLabel.textContent = fmtSpeed(state.speed) + ' IPS';
  }

  function setStatus(text, kind) {
    statusLine.textContent = text;
    statusDot.className = 'dot dot--' + (kind || 'idle');
  }

  /* ---- speed ----------------------------------------------------------- */
  function speedFromSlider(v) {
    return Math.max(1, Math.round(Math.pow(10, v / 25)));
  }

  function fmtSpeed(n) {
    if (n >= 10000) return Math.round(n / 1000) + 'K';
    if (n >= 1000) return (n / 1000).toFixed(1).replace('.0', '') + 'K';
    return String(n);
  }

  /* ---- tabs ------------------------------------------------------------ */
  function setTab(name) {
    state.activeTab = name;
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.tabpane').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.pane === name);
    });
    if (name === 'listing') {
      updateListingCurrent();
      if (state.currentListingRow) scrollRowIntoView(state.currentListingRow, listingEl);
    } else if (name === 'disasm') {
      updateDisasmCurrent();
      if (state.currentDisasmRow) scrollRowIntoView(state.currentDisasmRow, disasmListEl);
    } else if (name === 'source') {
      syncGutter();
      updateEditorHighlight(true);
    }
  }

  /* ---- source loading and saving --------------------------------------- */
  function updateDialectNote(detected) {
    const d = Dialects ? Dialects.get(state.dialect) : null;
    dialectNote.textContent = detected ? 'Auto: ' + (d ? d.name : 'Standard Z80') : '';
    dialectNote.title = d ? d.name + ' assembler syntax' : 'Standard Z80 assembler syntax';
  }

  function setDialect(id, opts) {
    const o = opts || {};
    state.dialect = (Dialects && Dialects.DIALECTS[id]) ? id : 'standard';
    if (dialectSelect) dialectSelect.value = state.dialect;
    updateDialectNote(!!o.detected);
    if (o.persist !== false) {
      try { localStorage.setItem('z80.dialect', state.dialect); } catch (e) { /* ignore */ }
    }
    if (o.announce) {
      const d = Dialects ? Dialects.get(state.dialect) : null;
      setStatus('Syntax: ' + (d ? d.name : 'Standard Z80'), 'idle');
    }
  }

  function loadSource(text, label) {
    pauseRun();
    if (Dialects) {
      const det = Dialects.detect(text);
      if (det.id !== state.dialect && det.confidence >= 35) {
        setDialect(det.id, { detected: true });
      } else if (det.id === state.dialect) {
        updateDialectNote(false);
      }
    }
    sourceEl.value = text;
    state.dirty = true;
    state.breakpoints.clear();
    state.errorLines.clear();
    state.asm = null;
    state.listingRows = null;
    state.disasmRows = null;
    state.currentLine = -1;
    state.gutterEls = [];
    buildGutter();
    setTab('source');
    const ok = assembleAndLoad({ announce: false });
    if (ok) {
      setStatus('Loaded ' + (label || 'source'), 'idle');
      logConsole('Loaded ' + (label || 'source'), 'sys', 'FILE');
    } else {
      setStatus('Loaded ' + (label || 'source') + ' — check errors', 'error');
    }
    sourceEl.scrollTop = 0;
    syncGutter();
  }

  async function saveSource() {
    const text = sourceEl.value;
    const name = state.fileName || 'program.asm';

    if (window.z80Desktop && window.z80Desktop.saveFile) {
      const res = await window.z80Desktop.saveFile(name, text, state.filePath);
      if (res && res.ok) {
        state.fileName = res.name;
        state.filePath = res.path;
        setStatus('Source saved as ' + res.name, 'idle');
      } else if (res && res.canceled) {
        setStatus('Save cancelled', 'idle');
      } else {
        setStatus('Could not save — ' + ((res && res.error) || 'unknown error'), 'error');
      }
      return;
    }

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setStatus('Source saved as ' + name, 'idle');
  }

  async function openSourceDialog() {
    if (window.z80Desktop && window.z80Desktop.openFile) {
      const res = await window.z80Desktop.openFile();
      if (res && res.ok) {
        state.fileName = res.name;
        state.filePath = res.path;
        loadSource(res.text, res.name);
      } else if (res && res.error) {
        setStatus('Could not open — ' + res.error, 'error');
      }
      return;
    }
    fileInput.click();
  }

  function readFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.fileName = file.name;
      state.filePath = null;
      loadSource(String(reader.result || ''), file.name);
    };
    reader.onerror = () => setStatus('Could not read ' + file.name, 'error');
    reader.readAsText(file);
  }

  /* ---- ROM split and lock ---------------------------------------------- */
  function setRomSplit(kb, persist) {
    if (state.romLocked) {
      romSlider.value = String(state.romKB);
      return;
    }
    state.romKB = clamp(Math.round(kb), 0, 64);
    state.romSize = state.romKB * 1024;
    state.cpu.romSize = state.romSize;
    romSlider.value = String(state.romKB);
    updateMemLabels();
    state.memDirty = true;
    drawMemory();
    updateAll();
    if (persist !== false) {
      try { localStorage.setItem('z80.romKB', String(state.romKB)); } catch (e) { /* ignore */ }
    }
    if (state.romKB === 64) setStatus('RAM is 0 KB — writes are blocked', 'error');
  }

  function setRomLocked(locked) {
    state.romLocked = !!locked;
    state.cpu.romSize = state.romSize;
    romLock.checked = state.romLocked;
    romSlider.disabled = state.romLocked;
    romSlider.setAttribute('aria-disabled', String(state.romLocked));
    romSlider.title = state.romLocked ? 'Unlock the split to change it' : 'Drag to set the ROM size';
    romLock.parentElement.title = state.romLocked
      ? 'Unlock to change the ROM/RAM split'
      : 'Lock the ROM/RAM split so it cannot be dragged';
    try { localStorage.setItem('z80.romLocked', state.romLocked ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  /* ---- wiring ---------------------------------------------------------- */
  function wireEvents() {
    runBtn.addEventListener('click', startRun);
    stepLineBtn.addEventListener('click', stepLine);
    stepInsnBtn.addEventListener('click', stepInsn);
    resetBtn.addEventListener('click', resetMachine);

    slowBtn.addEventListener('click', () => {
      state.slow = !state.slow;
      updateControls();
      if (state.running) setStatus(state.slow ? 'Running slowly' : 'Running', state.slow ? 'slow' : 'run');
      try { localStorage.setItem('z80.slow', state.slow ? '1' : '0'); } catch (e) { /* ignore */ }
    });

    speedSlider.addEventListener('input', () => {
      state.speed = speedFromSlider(Number(speedSlider.value));
      updateControls();
      try { localStorage.setItem('z80.speed', String(speedSlider.value)); } catch (e) { /* ignore */ }
    });

    romSlider.addEventListener('input', () => setRomSplit(Number(romSlider.value)));
    romLock.addEventListener('change', () => {
      setRomLocked(romLock.checked);
      setStatus(state.romLocked ? 'ROM/RAM split locked' : 'ROM/RAM split unlocked', 'idle');
    });

    themeBtn.addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
    baseBtn.addEventListener('click', () => {
      setNumBase(state.numBase === 'hex' ? 'dec' : 'hex', { announce: true });
    });

    $('assembleBtn2').addEventListener('click', () => assembleAndLoad());
    $('loadBtn').addEventListener('click', openSourceDialog);
    $('saveBtn').addEventListener('click', saveSource);
    $('clearConsoleBtn').addEventListener('click', clearConsole);

    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      readFile(file);
      fileInput.value = '';
    });

    exampleSelect.addEventListener('change', () => {
      const sample = Samples.byId(exampleSelect.value);
      if (!sample) return;
      state.fileName = null;
      state.filePath = null;
      loadSource(sample.source, sample.name);
      exampleSelect.value = '';
    });

    dialectSelect.addEventListener('change', () => {
      setDialect(dialectSelect.value, { announce: true });
      state.dirty = true;
      if (sourceEl.value.trim()) assembleAndLoad({ announce: false });
    });

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => setTab(tab.dataset.tab));
    });

    $('disasmEntry').addEventListener('click', () => rebuildDisasm(state.asm ? state.asm.entry : 0));
    $('disasmPc').addEventListener('click', () => rebuildDisasm(state.cpu.pc));

    gutterInner.addEventListener('click', (e) => {
      const b = e.target.closest('.gutter-line');
      if (!b) return;
      toggleBreakpoint(Number(b.dataset.line));
    });

    listingEl.addEventListener('click', (e) => {
      const row = e.target.closest('.lst-row');
      if (!row) return;
      toggleBreakpoint(Number(row.dataset.line));
    });

    sourceEl.addEventListener('input', () => {
      state.dirty = true;
      state.memDirty = true;
      setStatus('Modified — assemble to apply', 'idle');
      clearTimeout(gutterTimer);
      gutterTimer = setTimeout(buildGutter, 70);
    });

    sourceEl.addEventListener('scroll', syncGutter);

    sourceEl.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = sourceEl.selectionStart;
        const end = sourceEl.selectionEnd;
        sourceEl.value = sourceEl.value.slice(0, start) + '        ' + sourceEl.value.slice(end);
        sourceEl.selectionStart = sourceEl.selectionEnd = start + 8;
        sourceEl.dispatchEvent(new Event('input'));
      }
    });

    memScreen.addEventListener('mousemove', (e) => {
      state.hoverAddr = addrFromPointer(e);
      state.pointerX = e.clientX;
      state.pointerY = e.clientY;
      if (state.hoverAddr >= 0) state.lastHoverAddr = state.hoverAddr;
      updatePeek();
      showLens();
    });
    memScreen.addEventListener('mouseleave', () => {
      state.hoverAddr = -1;
      hideLens();
      updatePeek();
    });
    memScreen.addEventListener('click', (e) => {
      const addr = addrFromPointer(e);
      if (addr < 0) return;
      openHexEditor(addr);
    });

    $('hexOpenBtn').addEventListener('click', () => {
      openHexEditor(state.lastHoverAddr >= 0 ? state.lastHoverAddr : state.cpu.pc);
    });
    $('hexCloseBtn').addEventListener('click', closeHexEditor);
    $('hexPcBtn').addEventListener('click', () => {
      if (!state.hexOpen) return;
      selectHex(state.cpu.pc, true);
      hexScroll.focus();
    });
    $('hexGoBtn').addEventListener('click', hexGotoAddress);
    hexGoto.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      hexGotoAddress();
    });
    hexDialog.addEventListener('mousedown', (e) => {
      if (e.target === hexDialog) closeHexEditor();
    });
    hexShell.addEventListener('keydown', hexKey);
    hexScroll.addEventListener('scroll', () => renderHex(false));
    hexInner.addEventListener('mousedown', (e) => {
      const cell = e.target.closest('.hex-cell');
      if (!cell) return;
      e.preventDefault();
      selectHex(Number(cell.dataset.addr), false);
      hexScroll.focus();
    });
    window.addEventListener('resize', () => {
      if (state.hexOpen) renderHex(true);
      if (state.lensVisible) placeLens(state.pointerX, state.pointerY);
    });

    $('regList').addEventListener('click', (e) => {
      const cell = e.target.closest('.bit');
      if (!cell) return;
      const def = REG_DEFS.find((d) => d.key === cell.dataset.reg);
      if (!def || def.readonly) return;
      if (state.running) pauseRun('Paused');
      const bit = Number(cell.dataset.bit);
      def.set(state.cpu, def.get(state.cpu) ^ (1 << bit));
      def.el.last = -1;
      updateRegisters();
      updateFlags();
      updateMemMarkers();
      setStatus('Toggled ' + def.name + ' bit ' + bit, 'idle');
    });

    $('flags').addEventListener('click', (e) => {
      const el = e.target.closest('.flag');
      if (!el) return;
      if (state.running) pauseRun('Paused');
      state.cpu.f ^= Number(el.dataset.mask);
      updateFlags();
      setStatus('Toggled flag ' + el.querySelector('em').textContent, 'idle');
    });

    // About dialog
    const dialog = $('aboutDialog');
    const openAbout = () => {
      dialog.classList.remove('hidden');
      $('aboutOk').focus();
    };
    const closeAbout = () => dialog.classList.add('hidden');
    $('aboutBtn').addEventListener('click', openAbout);
    $('aboutOk').addEventListener('click', closeAbout);
    dialog.addEventListener('click', (e) => { if (e.target === dialog) closeAbout(); });

    // File drag and drop
    document.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    document.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        e.preventDefault();
        readFile(files[0]);
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (state.hexOpen) {
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === 'F5' || e.key === 'F8' || e.key === 'F9' || e.key === 'F10' ||
            (mod && (e.key === 'o' || e.key === 'O' || e.key === 's' || e.key === 'S' || e.key === 'Enter'))) {
          e.preventDefault();
        }
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'F5') {
        e.preventDefault();
        startRun();
      } else if (e.key === 'F8') {
        e.preventDefault();
        stepLine();
      } else if (e.key === 'F10') {
        e.preventDefault();
        stepInsn();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (state.currentLine > 0) toggleBreakpoint(state.currentLine);
      } else if (mod && e.key === 'Enter') {
        e.preventDefault();
        assembleAndLoad();
      } else if (mod && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        openSourceDialog();
      } else if (mod && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveSource();
      } else if (e.key === 'Escape') {
        closeAbout();
      }
    });
  }

  /* ---- init ------------------------------------------------------------ */
  function loadPreferences() {
    let theme = 'light';
    try {
      const savedTheme = localStorage.getItem('z80.theme');
      if (savedTheme === 'dark' || savedTheme === 'light') theme = savedTheme;
      else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) theme = 'dark';

      const savedRom = parseInt(localStorage.getItem('z80.romKB') || '8', 10);
      if (Number.isFinite(savedRom)) state.romKB = clamp(savedRom, 0, 64);

      const savedLock = localStorage.getItem('z80.romLocked');
      if (savedLock === '0') state.romLocked = false;

      const savedSpeed = parseInt(localStorage.getItem('z80.speed') || '50', 10);
      if (Number.isFinite(savedSpeed)) speedSlider.value = String(clamp(savedSpeed, 0, 100));

      if (localStorage.getItem('z80.slow') === '1') state.slow = true;

      const savedDialect = localStorage.getItem('z80.dialect');
      if (savedDialect && Dialects && Dialects.DIALECTS[savedDialect]) state.dialect = savedDialect;

      const savedBase = localStorage.getItem('z80.numBase');
      if (savedBase === 'dec' || savedBase === 'hex') state.numBase = savedBase;
    } catch (e) { /* localStorage may be unavailable */ }

    state.theme = theme;
    state.romSize = state.romKB * 1024;
    state.speed = speedFromSlider(Number(speedSlider.value));
    romSlider.value = String(state.romKB);
    romLock.checked = state.romLocked;
    updateControls();
    updateMemLabels();
  }

  function init() {
    buildChip();
    state.cpu = new Z80(state.mem);

    // Warn once if the program tries to write into ROM.
    state.cpu.onBlockedWrite = (addr) => {
      if (!state.romWarned) {
        state.romWarned = true;
        logConsole('Write to ROM blocked at ' + fmtAddr(addr) + ' — address is below the ROM boundary', 'error', 'ROM');
      }
    };

    state.cpu.ioRead = () => 0xFF;
    state.cpu.ioWrite = (port, val) => {
      const lo = port & 0xFF;
      const printable = val >= 32 && val < 127;
      const ch = printable ? String.fromCharCode(val) : (val === 13 ? 'CR' : val === 10 ? 'LF' : '.');
      const shown = printable ? " '<span class=\"con-char\">" + escapeHtml(ch) + '</span>\'' : ' ' + ch;
      logConsole(fmtByte(lo) + ' &larr; ' + fmtByte(val) + shown, 'io', 'OUT');
    };

    loadPreferences();
    setTheme(state.theme, false);
    setDialect(state.dialect, { persist: false });
    setNumBase(state.numBase, { persist: false });
    updateMemLabels();
    setRomLocked(state.romLocked);

    // Examples menu
    for (const sample of Samples.samples) {
      const opt = document.createElement('option');
      opt.value = sample.id;
      opt.textContent = sample.name;
      exampleSelect.appendChild(opt);
    }

    wireEvents();

    // Load the opening example.
    const opening = Samples.byId('gradient');
    sourceEl.value = opening.source;
    state.dirty = true;
    buildGutter();
    assembleAndLoad({ announce: false });
    logConsole('Z80 Simulator ready — ' + opening.name, 'sys', 'SYS');
    setStatus('Ready · ' + opening.name, 'idle');
    setTab('source');
    rebuildConsole();
    updateAll();
  }

  init();
})();
