/* ==========================================================================
   Z80 assembler — dialect compatibility layer.
   Normalises source written for the Spectrum's classic assemblers before it
   reaches the core assembler:

     · Laser Genius (Ocean)        #hex, @octal, COND/ENDC, MACRO, DEFL, *repeat
     · HiSoft Devpac / GENS        #hex, %bin, column-1 labels, IF/ELSE/END, MAC
     · Picturesque Editor Assembler  hex line numbers, bare labels, #hex

   The output keeps an explicit map from every emitted line back to the
   original source line, so the editor's gutter, error markers and
   breakpoints continue to line up even after macros and repeats expand.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Z80Dialects = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DIALECTS = {
    standard: {
      id: 'standard',
      name: 'Standard Z80',
      short: 'Standard',
      hexPrefixes: ['$', '0x'],
      dollarHex: true,
      octalPrefix: null,
      labelAtColumn1Only: false,
      requireColon: false,
      angleLowHigh: true,
      flatExpr: false,
      ifStyle: null,
      starComments: true,
      lineNumbers: false,
      endIsEndOfSource: true
    },
    genius: {
      id: 'genius',
      name: 'Laser Genius',
      short: 'Genius',
      hexPrefixes: ['#'],
      dollarHex: false,
      octalPrefix: '@',
      labelAtColumn1Only: false,
      requireColon: false,
      angleLowHigh: false,
      flatExpr: false,
      ifStyle: 'cond',
      starComments: true,
      lineNumbers: false,
      endIsEndOfSource: true
    },
    gens: {
      id: 'gens',
      name: 'HiSoft Devpac (GENS)',
      short: 'Devpac',
      hexPrefixes: ['#'],
      dollarHex: false,
      octalPrefix: null,
      labelAtColumn1Only: true,
      requireColon: false,
      angleLowHigh: false,
      flatExpr: true,
      ifStyle: 'if',
      starComments: true,
      lineNumbers: false,
      endIsEndOfSource: false
    },
    picturesque: {
      id: 'picturesque',
      name: 'Picturesque',
      short: 'Picturesque',
      hexPrefixes: ['#'],
      dollarHex: false,
      octalPrefix: '@',
      labelAtColumn1Only: true,
      requireColon: false,
      angleLowHigh: true,
      flatExpr: false,
      ifStyle: null,
      starComments: true,
      lineNumbers: true,
      endIsEndOfSource: true
    }
  };

  function get(id) {
    return DIALECTS[id] || DIALECTS.standard;
  }

  /* ---- detection -------------------------------------------------------- */
  function detect(source) {
    const lines = String(source).replace(/^\uFEFF/, '').split(/\r?\n/);
    let total = 0, numbered = 0, hash = 0, cond = 0, endc = 0;
    let ifd = 0, elseD = 0, ent = 0, defl = 0, oct = 0;
    let colonLabel = 0, bareLabel = 0, star = 0;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      total++;
      if (/^[0-9A-Fa-f]{1,5}[ \t]+\S/.test(raw)) numbered++;
      if (/(^|[\s,(=])#[0-9A-Fa-f]/.test(raw)) hash++;
      if (/^COND\b/i.test(line)) cond++;
      if (/^ENDC\b/i.test(line)) endc++;
      if (/^IF\b/i.test(line)) ifd++;
      if (/^ELSE\b/i.test(line)) elseD++;
      if (/^ENT\b/i.test(line)) ent++;
      if (/^(DL|DEFL)\b/i.test(line)) defl++;
      if (/(^|[\s,(])@[0-7]/.test(raw)) oct++;
      if (/^[A-Za-z_][\w.$]*\s*:\s*\S/.test(line)) colonLabel++;
      else if (/^[A-Za-z_][\w.$]*[ \t]+\S/.test(line) && !/^\s/.test(raw)) bareLabel++;
      if (/^\s*\*/.test(raw)) star++;
    }

    const score = { standard: 1, genius: 0, gens: 0, picturesque: 0 };
    if (hash) { score.genius += 2; score.gens += 2; score.picturesque += 2; }
    if (cond || endc) score.genius += 6;
    if (defl) score.genius += 2;
    if (oct) score.genius += 2;
    if (ifd || ent) score.gens += 6;
    if (elseD) score.gens += 1;
    if (colonLabel) score.genius += 2;
    if (bareLabel) { score.gens += 2; score.picturesque += 1; }
    if (numbered >= Math.max(2, total * 0.5)) score.picturesque += 7;
    if (star) score.gens += 1;
    if (!hash && !cond && !ifd && !numbered && !colonLabel) score.standard += 5;
    if (/\$[0-9A-Fa-f]{2,4}\b/.test(source) && !hash) score.standard += 5;

    let best = 'standard';
    for (const id of Object.keys(score)) if (score[id] > score[best]) best = id;
    const sum = Object.values(score).reduce((a, b) => a + b, 0) || 1;
    return {
      id: best,
      name: DIALECTS[best].name,
      confidence: Math.round(score[best] / sum * 100)
    };
  }

  /* ---- small helpers ---------------------------------------------------- */
  function stripComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ';') {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function splitArgs(s) {
    const out = [];
    let depth = 0, quote = null, cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        cur += c;
        if (c === '\\') cur += s[++i] || '';
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; cur += c; continue; }
      if (c === '(' || c === '[') depth++;
      if (c === ')' || c === ']') depth--;
      if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* ---- fallback constant evaluator -------------------------------------- */
  /* Used only when the assembler does not supply its own evaluator (for
     example when this module is exercised on its own).  It understands the
     same number prefixes as the dialects and the usual arithmetic operators,
     evaluated with ordinary precedence. */
  function fallbackEval(expr, consts) {
    const s = String(expr);
    const tokens = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '#' || (c === '@' && /[0-7]/.test(s[i + 1] || ''))) {
        const base = c === '#' ? 16 : 8;
        let j = i + 1;
        const re = base === 16 ? /[0-9a-f]/i : /[0-7]/;
        while (j < s.length && re.test(s[j])) j++;
        tokens.push({ t: 'n', v: parseInt(s.slice(i + 1, j), base) });
        i = j; continue;
      }
      if (c === '%' && /[01]/.test(s[i + 1] || '')) {
        let j = i + 1;
        while (j < s.length && /[01]/.test(s[j])) j++;
        tokens.push({ t: 'n', v: parseInt(s.slice(i + 1, j), 2) });
        i = j; continue;
      }
      if (/[0-9]/.test(c)) {
        let j = i;
        while (j < s.length && /[0-9]/.test(s[j])) j++;
        tokens.push({ t: 'n', v: parseInt(s.slice(i, j), 10) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i + 1;
        while (j < s.length && /[\w.$]/.test(s[j])) j++;
        tokens.push({ t: 'n', v: consts.get(s.slice(i, j).toLowerCase()) || 0 });
        i = j; continue;
      }
      if (c === '$') { tokens.push({ t: 'n', v: 0 }); i++; continue; }
      if (s.slice(i, i + 2) === '<<' || s.slice(i, i + 2) === '>>') {
        tokens.push({ t: 'o', v: s.slice(i, i + 2) }); i += 2; continue;
      }
      if ('+-*/%&|^~()<>!?@'.includes(c)) { tokens.push({ t: 'o', v: c }); i++; continue; }
      throw new Error('Unexpected character "' + c + '"');
    }

    let pos = 0;
    const peek = () => tokens[pos];
    const primary = () => {
      const t = tokens[pos++];
      if (!t) throw new Error('Unexpected end of expression');
      if (t.t === 'n') return t.v;
      if (t.t === 'o') {
        if (t.v === '(') { const v = parse(); if (!peek() || peek().v !== ')') throw new Error('Missing )'); pos++; return v; }
        if (t.v === '-') return -primary();
        if (t.v === '+') return primary();
        if (t.v === '~') return (~primary()) & 0xFFFF;
        if (t.v === '<') return primary() & 0xFF;
        if (t.v === '>') return (primary() >> 8) & 0xFF;
      }
      throw new Error('Unexpected token');
    };
    const mul = () => {
      let v = primary();
      while (peek() && peek().t === 'o' && ['*', '/', '%'].includes(peek().v)) {
        const op = tokens[pos++].v, r = primary();
        v = op === '*' ? v * r : op === '/' ? Math.trunc(v / r) : v % r;
      }
      return v;
    };
    const add = () => {
      let v = mul();
      while (peek() && peek().t === 'o' && ['+', '-'].includes(peek().v)) {
        const op = tokens[pos++].v, r = mul();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    };
    const shift = () => {
      let v = add();
      while (peek() && peek().t === 'o' && ['<<', '>>'].includes(peek().v)) {
        const op = tokens[pos++].v, r = add();
        v = op === '<<' ? v << r : v >> r;
      }
      return v;
    };
    const band = () => { let v = shift(); while (peek() && peek().v === '&') { pos++; v &= shift(); } return v; };
    const bxor = () => { let v = band(); while (peek() && (peek().v === '^' || peek().v === '!')) { pos++; v ^= band(); } return v; };
    const bor = () => { let v = bxor(); while (peek() && (peek().v === '|' || peek().v === '@')) { pos++; v |= bxor(); } return v; };
    const parse = () => bor();
    const v = parse();
    if (pos < tokens.length) throw new Error('Unexpected token');
    return v;
  }

  /* ---- preprocessor ----------------------------------------------------- */
  function prepare(source, dialectId, evalConst) {
    const dialect = get(dialectId);
    const warnings = [];
    const errors = [];
    const consts = new Map();
    const macros = new Map();
    const out = [];
    let entry = null;

    let raw = String(source).replace(/^\uFEFF/, '').split(/\r?\n/);

    const numberedLines = raw.filter((l) => /^\s*[0-9A-Fa-f]{1,5}[ \t]+\S/.test(l)).length;
    const nonBlank = raw.filter((l) => l.trim()).length;
    const looksNumbered = numberedLines >= Math.max(2, nonBlank * 0.6);
    if (dialect.lineNumbers || (dialect.id === 'gens' && looksNumbered)) {
      raw = raw.map((l) => l.replace(/^\s*[0-9A-Fa-f]{1,5}[ \t]+/, ''));
    }

    const evalValue = (expr, line) => {
      if (expr == null || String(expr).trim() === '') return 0;
      try {
        return (evalConst ? evalConst(expr, consts) : fallbackEval(expr, consts)) | 0;
      } catch (e) {
        warnings.push({ line, message: 'Could not evaluate "' + String(expr).trim() + '": ' + e.message });
        return 0;
      }
    };

    const emit = (text, line) => out.push({ text, line });

    const noteEqu = (t, line) => {
      let m;
      if ((m = /^([A-Za-z_][\w.$]*)\s*:\s*(EQU|DEFL|DL)\b(.*)$/i.exec(t)) ||
          (m = /^([A-Za-z_][\w.$]*)\s+(EQU|DEFL|DL)\b(.*)$/i.exec(t))) {
        consts.set(m[1].toLowerCase(), evalValue(m[3], line));
        return;
      }
      if ((m = /^([A-Za-z_][\w.$]*)\s*=\s*(.*)$/.exec(t))) {
        consts.set(m[1].toLowerCase(), evalValue(m[2], line));
      }
    };

    const normaliseDefm = (t) => {
      const m = /^(DEFM|DM)\b\s*(.*)$/i.exec(t);
      if (!m) return t;
      const rest = m[2].trim();
      if (!rest) return t;
      const d = rest[0];
      if (d === '"' || d === "'") return t;
      const end = rest.indexOf(d, 1);
      if (end < 0) return t;
      const str = rest.slice(1, end).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const tail = rest.slice(end + 1).trim();
      return 'DEFB "' + str + '"' + (tail ? ',' + tail : '');
    };

    const substitute = (line, env) => {
      let outLine = line;
      if (env.gens) {
        outLine = outLine.replace(/=(\d+)/g, (all, n) =>
          env.gens.has('=' + n) ? env.gens.get('=' + n) : all);
      }
      if (env.named && env.named.size) {
        const names = Array.from(env.named.keys()).sort((a, b) => b.length - a.length);
        const re = new RegExp('\\\\(?:' + names.map(escapeRe).join('|') + ')\\b', 'gi');
        outLine = outLine.replace(re, (all) => {
          const key = all.slice(1).toLowerCase();
          return env.named.has(key) ? env.named.get(key) : all;
        });
      }
      return outLine;
    };

    function processBlock(lines, mapLine, depth) {
      if (depth > 12) {
        errors.push({ line: mapLine(0), message: 'Macro nesting is too deep' });
        return;
      }

      const cond = [];
      let active = true;
      const refresh = () => { active = cond.length ? cond[cond.length - 1].active : true; };

      for (let i = 0; i < lines.length; i++) {
        const original = lines[i];
        const orig = mapLine(i);
        const t = stripComment(original).trim();

        /* ---- conditional assembly ---------------------------------- */
        let m;
        if (dialect.ifStyle === 'cond') {
          if ((m = /^COND\b(.*)$/i.exec(t))) {
            const parent = active;
            const val = parent ? evalValue(m[1], orig) : 0;
            cond.push({ parent, active: parent && val !== 0, taken: parent && val !== 0 });
            refresh(); emit('', orig); continue;
          }
          if (/^ELSE\b/i.test(t)) {
            const c = cond[cond.length - 1];
            if (c) {
              c.active = c.parent && !c.taken;
              c.taken = true;
              refresh();
            }
            emit('', orig); continue;
          }
          if (/^ENDC\b/i.test(t)) {
            if (cond.length) cond.pop();
            refresh(); emit('', orig); continue;
          }
        } else if (dialect.ifStyle === 'if') {
          if ((m = /^IF\b(.*)$/i.exec(t))) {
            const parent = active;
            const val = parent ? evalValue(m[1], orig) : 0;
            cond.push({ parent, active: parent && val !== 0, taken: parent && val !== 0 });
            refresh(); emit('', orig); continue;
          }
          if (/^ELSE\b/i.test(t)) {
            const c = cond[cond.length - 1];
            if (c) {
              c.active = c.parent && !c.taken;
              c.taken = true;
              refresh();
            }
            emit('', orig); continue;
          }
          if (/^END\b/i.test(t)) {
            if (cond.length) cond.pop();
            refresh(); emit('', orig); continue;
          }
        }

        if (!active) { emit('', orig); continue; }

        /* ---- macros ------------------------------------------------ */
        const atColumn1 = !/^\s/.test(original);
        if (!dialect.labelAtColumn1Only || atColumn1) {
          const def =
            /^([A-Za-z_][\w.$]*)\s*:\s*(MACRO|MAC)\b(.*)$/i.exec(t) ||
            /^([A-Za-z_][\w.$]*)\s+(MACRO|MAC)\b(.*)$/i.exec(t);
          if (def) {
            const name = def[1].toLowerCase();
            const params = splitArgs(def[3]).map((p) => p.trim().replace(/^\\/, '')).filter(Boolean);
            const body = [];
            let j = i + 1, nest = 0;
            for (; j < lines.length; j++) {
              const bt = stripComment(lines[j]).trim();
              if (/(^|\s)(MACRO|MAC)\b/i.test(bt)) nest++;
              if (/^ENDM\b/i.test(bt)) {
                if (nest === 0) break;
                nest--;
              }
              body.push(lines[j]);
            }
            if (j >= lines.length) errors.push({ line: orig, message: 'MACRO without a matching ENDM' });
            macros.set(name, { name, params, body });
            for (let k = i; k <= Math.min(j, lines.length - 1); k++) emit('', mapLine(k));
            i = j;
            continue;
          }
        }

        const inv =
          /^\\([A-Za-z_][\w.$]*)\s*(.*)$/.exec(t) ||
          /^([A-Za-z_][\w.$]*)(?:\s+(.*))?$/.exec(t);
        if (inv && macros.has(inv[1].toLowerCase())) {
          const macro = macros.get(inv[1].toLowerCase());
          const args = splitArgs(inv[2] || '');
          const named = new Map();
          const gens = new Map();
          macro.params.forEach((p, idx) => named.set(p.toLowerCase(), args[idx] || ''));
          args.forEach((arg, idx) => gens.set('=' + idx, arg));
          const env = { named, gens };
          const expanded = macro.body.map((l) => substitute(l, env));
          processBlock(expanded, () => orig, depth + 1);
          continue;
        }

        /* ---- Laser Genius repeat / while loops --------------------- */
        if (dialect.starComments) {
          let loop;
          if ((loop = /^\*\s*(REPEAT|WHILE)\b(.*)$/i.exec(t))) {
            const kind = loop[1].toUpperCase();
            const test = loop[2].trim();
            const endRe = kind === 'REPEAT' ? /^\*\s*UNTIL\b(.*)$/i : /^\*\s*ENDW\b/i;
            let j = i + 1, nest = 0;
            for (; j < lines.length; j++) {
              const bt = stripComment(lines[j]).trim();
              if (/^\*\s*(REPEAT|WHILE)\b/i.test(bt)) nest++;
              if (endRe.test(bt)) {
                if (nest === 0) break;
                nest--;
              }
            }
            const block = lines.slice(i + 1, j);
            const until = kind === 'REPEAT'
              ? ((/^\*\s*UNTIL\b(.*)$/i.exec(stripComment(lines[j] || '').trim()) || [])[1] || '0')
              : null;
            let iter = 0;
            while (iter++ < 10000) {
              if (kind === 'WHILE' && evalValue(test, orig) === 0) break;
              processBlock(block, () => orig, depth + 1);
              if (kind === 'REPEAT' && evalValue(until, orig) !== 0) break;
            }
            if (iter >= 10000) warnings.push({ line: orig, message: 'Repeat loop stopped after 10000 iterations' });
            i = j;
            continue;
          }
          if (/^\*/.test(t)) { emit('', orig); continue; }
        }

        /* ---- ordinary directives ---------------------------------- */
        if ((m = /^ENT\b(.*)$/i.exec(t))) {
          /* Leave the expression for the assembler: it is evaluated after
             pass one, when forward-referenced labels are known. */
          emit('ENT ' + m[1], orig);
          continue;
        }
        if ((m = /^PUT\b(.*)$/i.exec(t))) {
          warnings.push({ line: orig, message: 'PUT is treated as ORG in this simulator' });
          emit('ORG ' + m[1], orig);
          continue;
        }

        noteEqu(t, orig);

        if (/^(DEFM|DM)\b/i.test(t)) {
          emit(normaliseDefm(t), orig);
          continue;
        }

        emit(original, orig);
      }
    }

    processBlock(raw, (i) => i + 1, 0);

    return {
      text: out.map((o) => o.text).join('\n'),
      lineMap: out.map((o) => o.line),
      dialect: dialect.id,
      dialectName: dialect.name,
      warnings,
      errors,
      entry
    };
  }

  return { DIALECTS, get, detect, prepare, splitArgs, stripComment, fallbackEval };
});
