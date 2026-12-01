/* ==========================================================================
   Z80 assembler — line parser, expressions, directives and two-pass assembly.
   Supports standard Z80 syntax plus the undocumented forms handled by the
   encoder (SLL/SLI, IXH/IXL/IYH/IYL, DDCB register destinations).
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Assembler = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const ENC = root.AssemblerEncode || (typeof require === 'function' ? require('./assembler-encode.js') : null);
  if (!ENC) throw new Error('assembler-encode.js must be loaded before assembler.js');
  const DIA = root.Z80Dialects || (typeof require === 'function' ? require('./dialects.js') : null);

  const DIRECTIVES = new Set([
    'org', 'equ', 'defl', 'dl', 'put', 'ent',
    'db', 'defb', 'byte', 'dw', 'defw', 'word',
    'ds', 'defs', 'space', 'defm', 'dm', 'end', 'align', 'include'
  ]);

  const MNEMONICS = new Set([
    'ld', 'push', 'pop', 'ex', 'exx', 'ldi', 'ldd', 'ldir', 'lddr',
    'cpi', 'cpd', 'cpir', 'cpdr', 'ini', 'ind', 'inir', 'indr',
    'outi', 'outd', 'otir', 'otdr', 'add', 'adc', 'sub', 'sbc',
    'and', 'or', 'xor', 'cp', 'inc', 'dec', 'daa', 'cpl', 'neg',
    'ccf', 'scf', 'rla', 'rra', 'rlca', 'rrca', 'rlc', 'rrc', 'rl',
    'rr', 'sla', 'sra', 'sll', 'sli', 'srl', 'bit', 'res', 'set',
    'jp', 'jr', 'djnz', 'call', 'ret', 'reti', 'retn', 'rst', 'im',
    'in', 'out', 'nop', 'halt', 'di', 'ei', 'rld', 'rrd'
  ]);

  /* ---- source scanning -------------------------------------------------- */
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
      } else if (c === '/' && line[i + 1] === '/') {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function splitOperands(s) {
    const out = [];
    let depth = 0, quote = null, cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        cur += c;
        if (c === '\\') { cur += s[++i] || ''; }
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; cur += c; continue; }
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function parseLine(raw, lineNo, cfg) {
    const opts = cfg || {};
    const text = stripComment(raw).trim();
    if (!text) return { lineNo, raw, blank: true, address: null };
    let rest = text, label = null;
    const leadingSpace = /^\s/.test(raw);

    let m = /^([A-Za-z_.][\w.$]*)\s*:\s*(.*)$/.exec(rest);
    if (m) {
      label = m[1];
      rest = m[2].trim();
    } else if (!(opts.labelAtColumn1Only && leadingSpace)) {
      m = /^([A-Za-z_.][\w.$]*)\s*(.*)$/.exec(rest);
      if (m) {
        const w = m[1].toLowerCase().replace(/^\./, '');
        const next = m[2].trim();
        if (!MNEMONICS.has(w) && !DIRECTIVES.has(w)) {
          label = m[1];
          if (next.startsWith('=')) rest = 'equ ' + next.slice(1).trim();
          else rest = next;
        }
      }
    }

    let mnemonic = '', operands = [];
    if (rest) {
      const sp = rest.search(/\s/);
      if (sp === -1) mnemonic = rest;
      else {
        mnemonic = rest.slice(0, sp);
        operands = splitOperands(rest.slice(sp + 1));
      }
    }
    return { lineNo, raw, label, mnemonic, operands, address: null, bytes: [] };
  }

  function parseStringLiteral(s) {
    const t = String(s).trim();
    if (t.length < 2) return null;
    const q = t[0];
    if ((q !== '"' && q !== "'") || t[t.length - 1] !== q) return null;
    let out = '';
    for (let i = 1; i < t.length - 1; i++) {
      const c = t[i];
      if (c === '\\') {
        const dm = /^([0-9]{1,3})/.exec(t.slice(i + 1));
        if (dm) {
          out += String.fromCharCode(parseInt(dm[1], 10) & 0xFF);
          i += dm[1].length;
          continue;
        }
        const n = t[++i];
        out += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t'
          : n === '0' ? '\0' : n === '\\' ? '\\' : n === '"' ? '"' : n === "'" ? "'" : n;
      } else out += c;
    }
    return out;
  }

  /* ---- expressions ------------------------------------------------------ */
  function tokenizeExpr(input, cfg) {
    const opts = cfg || {};
    const hexPrefixes = opts.hexPrefixes || ['$', '0x'];
    const dollarHex = opts.dollarHex !== false;
    const octal = opts.octalPrefix || null;
    const flat = !!opts.flatExpr;

    const s = String(input);
    const out = [];
    let i = 0, prevValue = false;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }

      if (c === "'" || c === '"') {
        let j = i + 1, str = '';
        while (j < s.length && s[j] !== c) {
          if (s[j] === '\\') {
            const dm = /^([0-9]{1,3})/.exec(s.slice(j + 1));
            if (dm) {
              str += String.fromCharCode(parseInt(dm[1], 10) & 0xFF);
              j += 1 + dm[1].length;
              continue;
            }
            const n = s[j + 1];
            str += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t'
              : n === '0' ? '\0' : n === '\\' ? '\\' : n === '"' ? '"' : n === "'" ? "'" : n;
            j += 2;
          } else { str += s[j]; j++; }
        }
        if (j >= s.length) throw new Error('Unterminated character literal');
        if (!str.length) throw new Error('Empty character literal');
        out.push({ t: 'num', v: str.charCodeAt(0) & 0xFF });
        i = j + 1; prevValue = true; continue;
      }

      if (c === '$') {
        if (dollarHex && /[0-9a-f]/i.test(s[i + 1] || '')) {
          let j = i + 1;
          while (j < s.length && /[0-9a-f]/i.test(s[j])) j++;
          out.push({ t: 'num', v: parseInt(s.slice(i + 1, j), 16) });
          i = j;
        } else { out.push({ t: 'cur' }); i++; }
        prevValue = true; continue;
      }

      if (c === '#' && hexPrefixes.includes('#')) {
        let j = i + 1;
        while (j < s.length && /[0-9a-f]/i.test(s[j])) j++;
        if (j === i + 1) throw new Error("Missing digits after '#'");
        out.push({ t: 'num', v: parseInt(s.slice(i + 1, j), 16) });
        i = j; prevValue = true; continue;
      }

      if (c === '@' && octal === '@' && /[0-7]/.test(s[i + 1] || '')) {
        let j = i + 1;
        while (j < s.length && /[0-7]/.test(s[j])) j++;
        out.push({ t: 'num', v: parseInt(s.slice(i + 1, j), 8) });
        i = j; prevValue = true; continue;
      }

      if (c === '%' && !prevValue && /[01]/.test(s[i + 1] || '')) {
        let j = i + 1;
        while (j < s.length && /[01]/.test(s[j])) j++;
        out.push({ t: 'num', v: parseInt(s.slice(i + 1, j), 2) });
        i = j; prevValue = true; continue;
      }

      if (c === '0' && /[xX]/.test(s[i + 1] || '')) {
        let j = i + 2;
        while (j < s.length && /[0-9a-f]/i.test(s[j])) j++;
        if (j === i + 2) throw new Error('Missing digits after 0x');
        out.push({ t: 'num', v: parseInt(s.slice(i + 2, j), 16) });
        i = j; prevValue = true; continue;
      }
      if (c === '0' && /[bB]/.test(s[i + 1] || '')) {
        let j = i + 2;
        while (j < s.length && /[01]/.test(s[j])) j++;
        if (j === i + 2) throw new Error('Missing digits after 0b');
        out.push({ t: 'num', v: parseInt(s.slice(i + 2, j), 2) });
        i = j; prevValue = true; continue;
      }

      if (/[0-9]/.test(c)) {
        let j = i;
        while (j < s.length && /[0-9A-Za-z]/.test(s[j])) j++;
        const raw = s.slice(i, j);
        let v;
        if (/^[0-9][0-9a-f]*h$/i.test(raw)) v = parseInt(raw.slice(0, -1), 16);
        else if (/^[01]+b$/i.test(raw)) v = parseInt(raw.slice(0, -1), 2);
        else if (/^[0-7]+[oq]$/i.test(raw)) v = parseInt(raw.slice(0, -1), 8);
        else if (/^\d+$/.test(raw)) v = parseInt(raw, 10);
        else throw new Error(`Invalid number '${raw}'`);
        out.push({ t: 'num', v });
        i = j; prevValue = true; continue;
      }

      if (/[A-Za-z_.]/.test(c)) {
        let j = i + 1;
        while (j < s.length && /[\w.$]/.test(s[j])) j++;
        out.push({ t: 'id', v: s.slice(i, j) });
        i = j; prevValue = true; continue;
      }

      const two = s.slice(i, i + 2);
      if (['<<', '>>', '>=', '<=', '?=', '!=', '==', '<>', '@<', '@>'].includes(two)) {
        out.push({ t: 'op', v: two });
        i += 2; prevValue = false; continue;
      }

      if ('+-*/%&|^~()<>'.includes(c)) {
        out.push({ t: 'op', v: c });
        i++; prevValue = false; continue;
      }
      if (flat && (c === '@' || c === '!' || c === '?')) {
        out.push({ t: 'op', v: c });
        i++; prevValue = false; continue;
      }
      throw new Error(`Unexpected character '${c}' in expression`);
    }
    return out;
  }

  function evalExpr(expr, symbols, pc, pass, state, cfg) {
    const opts = cfg || {};
    const tokens = tokenizeExpr(expr, opts);
    let pos = 0;
    const peek = () => tokens[pos];
    const eat = (v) => {
      const t = tokens[pos];
      if (!t || t.t !== 'op' || t.v !== v) throw new Error(`Expected '${v}' in expression`);
      pos++;
    };

    const lookup = (t) => {
      const sym = symbols.get(t.v.toLowerCase());
      if (!sym) {
        if (pass === 1) { if (state) state.unresolved = true; return 0; }
        throw new Error(`Unknown symbol '${t.v}'`);
      }
      return sym.value;
    };

    /* GENS evaluates strictly left to right, with no operator precedence. */
    if (opts.flatExpr) {
      let p = 0;
      const pk = () => tokens[p];
      const apply = (op, a, b) => {
        switch (op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': if (b === 0) throw new Error('Division by zero'); return Math.trunc(a / b);
          case '%': case '?': if (b === 0) throw new Error('Division by zero'); return a % b;
          case '&': return a & b;
          case '|': case '@': return a | b;
          case '^': case '!': return a ^ b;
          case '<<': return a << b;
          case '>>': return a >> b;
          case '@<': return ((a << b) | (a >>> (16 - b))) & 0xFFFF;
          case '@>': return ((a >>> b) | (a << (16 - b))) & 0xFFFF;
          case '>': return a > b ? 1 : 0;
          case '<': return a < b ? 1 : 0;
          case '>=': return a >= b ? 1 : 0;
          case '<=': return a <= b ? 1 : 0;
          case '?=': case '==': return a === b ? 1 : 0;
          case '!=': case '<>': return a !== b ? 1 : 0;
          default: throw new Error(`Unknown operator '${op}'`);
        }
      };
      const flatPrimary = () => {
        const t = tokens[p++];
        if (!t) throw new Error('Unexpected end of expression');
        if (t.t === 'num') return t.v;
        if (t.t === 'cur') return pc;
        if (t.t === 'id') return lookup(t);
        if (t.t === 'op') {
          if (t.v === '(') {
            const v = flatExpr();
            if (!pk() || pk().v !== ')') throw new Error("Expected ')' in expression");
            p++;
            return v;
          }
          if (t.v === '-') return -flatPrimary();
          if (t.v === '+') return flatPrimary();
          if (t.v === '~') return (~flatPrimary()) & 0xFFFF;
        }
        throw new Error('Unexpected token in expression');
      };
      const flatExpr = () => {
        let v = flatPrimary();
        while (pk() && pk().t === 'op' && pk().v !== ')') {
          const op = tokens[p++].v;
          v = apply(op, v, flatPrimary());
        }
        return v;
      };
      const v = flatExpr();
      if (p < tokens.length) throw new Error('Unexpected token in expression');
      return v;
    }

    const resolveId = (t) => {
      const name = t.v.toLowerCase();
      if ((name === 'low' || name === 'high') && peek() && peek().t === 'op' && peek().v === '(') {
        pos++;
        const v = bor();
        eat(')');
        return name === 'low' ? (v & 0xFF) : ((v >> 8) & 0xFF);
      }
      return lookup(t);
    };

    const primary = () => {
      const t = tokens[pos++];
      if (!t) throw new Error('Unexpected end of expression');
      if (t.t === 'num') return t.v;
      if (t.t === 'cur') return pc;
      if (t.t === 'id') return resolveId(t);
      if (t.t === 'op') {
        if (t.v === '(') { const v = bor(); eat(')'); return v; }
        if (t.v === '-') return -primary();
        if (t.v === '+') return primary();
        if (t.v === '~') return (~primary()) & 0xFFFF;
        if (t.v === '<' && opts.angleLowHigh !== false) return primary() & 0xFF;
        if (t.v === '>' && opts.angleLowHigh !== false) return (primary() >> 8) & 0xFF;
      }
      throw new Error('Unexpected token in expression');
    };

    const mul = () => {
      let v = primary();
      while (peek() && peek().t === 'op' && ['*', '/', '%'].includes(peek().v)) {
        const op = tokens[pos++].v, r = primary();
        if ((op === '/' || op === '%') && r === 0) throw new Error('Division by zero');
        v = op === '*' ? v * r : op === '/' ? Math.trunc(v / r) : v % r;
      }
      return v;
    };
    const add = () => {
      let v = mul();
      while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = tokens[pos++].v, r = mul();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    };
    const shift = () => {
      let v = add();
      while (peek() && peek().t === 'op' && (peek().v === '<<' || peek().v === '>>')) {
        const op = tokens[pos++].v, r = add();
        v = op === '<<' ? (v << r) : (v >> r);
      }
      return v;
    };
    const band = () => { let v = shift(); while (peek() && peek().t === 'op' && peek().v === '&') { pos++; v &= shift(); } return v; };
    const bxor = () => { let v = band(); while (peek() && peek().t === 'op' && peek().v === '^') { pos++; v ^= band(); } return v; };
    const bor = () => { let v = bxor(); while (peek() && peek().t === 'op' && peek().v === '|') { pos++; v |= bxor(); } return v; };
    const cmp = () => {
      let v = bor();
      while (peek() && peek().t === 'op' &&
             ['>', '<', '>=', '<=', '?=', '!=', '==', '<>'].includes(peek().v)) {
        const op = tokens[pos++].v, r = bor();
        let b;
        if (op === '>') b = v > r;
        else if (op === '<') b = v < r;
        else if (op === '>=') b = v >= r;
        else if (op === '<=') b = v <= r;
        else if (op === '?=' || op === '==') b = v === r;
        else b = v !== r;
        v = b ? 1 : 0;
      }
      return v;
    };

    const v = cmp();
    if (pos < tokens.length) throw new Error('Unexpected token in expression');
    return v;
  }

  /* ---- assembly --------------------------------------------------------- */
  function assemble(source, options) {
    const opts = options || {};
    const dialectId = opts.dialect || 'standard';
    const cfg = DIA ? DIA.get(dialectId) : null;
    const originalSource = String(source);

    const constEval = (expr, consts) => {
      const map = new Map();
      for (const [k, v] of consts) map.set(k, { value: v });
      return evalExpr(expr, map, 0, 2, null, cfg);
    };

    let prep = null;
    if (DIA) prep = DIA.prepare(originalSource, dialectId, constEval);

    const rawLines = (prep ? prep.text : originalSource).split(/\r?\n/);
    const lines = rawLines.map((raw, i) =>
      parseLine(raw, prep ? (prep.lineMap[i] || (i + 1)) : (i + 1), cfg));
    const errors = [];
    const warnings = [];
    if (prep) {
      for (const w of prep.warnings) warnings.push(w);
      for (const e of prep.errors) errors.push(e);
    }
    const symbols = new Map();
    let entryOverride = prep && prep.entry != null ? prep.entry : null;

    const addError = (line, message) => {
      if (!errors.some(e => e.line === line && e.message === message)) errors.push({ line, message });
    };
    const addWarning = (line, message) => {
      if (!warnings.some(e => e.line === line && e.message === message)) warnings.push({ line, message });
    };
    const define = (name, value, lineNo, kind) => {
      const key = name.toLowerCase();
      if (symbols.has(key)) { addError(lineNo, `Duplicate symbol '${name}'`); return; }
      symbols.set(key, { name, value: value & 0xFFFF, kind });
    };

    /* ---- pass 1: layout and symbols ----------------------------------- */
    let pc = 0, entry = null, endPass1 = false;
    for (const p of lines) {
      if (p.blank) continue;
      const mn = (p.mnemonic || '').toLowerCase().replace(/^\./, '');
      p.mnemonic = mn;
      p.address = pc;

      if (endPass1) { p.address = null; continue; }

      if (p.label && mn !== 'equ' && mn !== 'defl' && mn !== 'dl') define(p.label, pc, p.lineNo, 'label');
      if (!mn) continue;

      if (DIRECTIVES.has(mn)) {
        switch (mn) {
          case 'org': {
            if (!p.operands.length) { addError(p.lineNo, 'ORG needs an address'); break; }
            const st = { unresolved: false };
            const v = evalExpr(p.operands[0], symbols, pc, 1, st, cfg);
            if (st.unresolved) addError(p.lineNo, 'ORG needs a constant expression');
            pc = v & 0xFFFF;
            p.address = pc;
            break;
          }
          case 'put': {
            if (!p.operands.length) { addError(p.lineNo, 'PUT needs an address'); break; }
            const v = evalExpr(p.operands[0], symbols, pc, 1, null, cfg);
            pc = v & 0xFFFF;
            p.address = pc;
            addWarning(p.lineNo, 'PUT is treated as ORG in this simulator');
            break;
          }
          case 'ent': {
            p.address = null;
            break;
          }
          case 'equ': {
            if (!p.label) { addError(p.lineNo, 'EQU needs a label'); break; }
            if (!p.operands.length) { addError(p.lineNo, 'EQU needs a value'); break; }
            const st = { unresolved: false };
            const v = evalExpr(p.operands[0], symbols, pc, 1, st, cfg);
            if (st.unresolved) addError(p.lineNo, 'EQU cannot use forward references');
            define(p.label, v, p.lineNo, 'equ');
            p.value = v;
            p.address = null;
            break;
          }
          case 'defl': case 'dl': {
            if (!p.label) { addError(p.lineNo, 'DEFL needs a label'); break; }
            if (!p.operands.length) { addError(p.lineNo, 'DEFL needs a value'); break; }
            const v = evalExpr(p.operands[0], symbols, pc, 1, null, cfg) & 0xFFFF;
            symbols.set(p.label.toLowerCase(), { name: p.label, value: v, kind: 'defl' });
            p.address = null;
            break;
          }
          case 'db': case 'defb': case 'byte': case 'defm': case 'dm': {
            let len = 0;
            for (const op of p.operands) {
              const sv = parseStringLiteral(op);
              if (sv !== null) len += sv.length;
              else { evalExpr(op, symbols, pc, 1, { unresolved: false }, cfg); len += 1; }
            }
            p.size = len; pc += len;
            break;
          }
          case 'dw': case 'defw': case 'word': {
            let len = 0;
            for (const op of p.operands) {
              const sv = parseStringLiteral(op);
              if (sv !== null) len += sv.length * 2;
              else { evalExpr(op, symbols, pc, 1, { unresolved: false }, cfg); len += 2; }
            }
            p.size = len; pc += len;
            break;
          }
          case 'ds': case 'defs': case 'space': {
            const st = { unresolved: false };
            const count = p.operands.length ? evalExpr(p.operands[0], symbols, pc, 1, st, cfg) : 0;
            if (st.unresolved) addError(p.lineNo, 'DS needs a constant size');
            const n = Math.max(0, Math.min(0x10000, count | 0));
            p.size = n; pc += n;
            break;
          }
          case 'align': {
            const st = { unresolved: false };
            const n = p.operands.length ? evalExpr(p.operands[0], symbols, pc, 1, st, cfg) : 2;
            const pad = n > 0 ? ((n - (pc % n)) % n) : 0;
            p.size = pad; pc += pad;
            break;
          }
          case 'end':
            p.size = 0; endPass1 = true; break;
          case 'include':
            addWarning(p.lineNo, 'INCLUDE is not available here — paste the file contents instead');
            p.size = 0; break;
        }
        if (pc > 0x10000) { addError(p.lineNo, 'Program exceeds 64 KB'); pc &= 0xFFFF; }
        continue;
      }

      try {
        const bytes = ENC.encodeInstruction(p.mnemonic, p.operands, {
          pc, pass: 1, symbols,
          evalExpr: (e) => evalExpr(e, symbols, pc, 1, null, cfg),
          warn: () => {}
        });
        p.size = bytes.length;
        if (entry === null) entry = pc;
        pc += bytes.length;
        if (pc > 0x10000) { addError(p.lineNo, 'Program exceeds 64 KB'); pc &= 0xFFFF; }
      } catch (e) {
        p.size = 0;
      }
    }

    /* ---- pass 2: emit -------------------------------------------------- */
    pc = 0;
    let endPass2 = false, emitted = 0;
    const image = new Uint8Array(0x10000);
    const written = new Uint8Array(0x10000);

    const emit = (b, lineNo) => {
      if (pc >= 0x10000) { addError(lineNo, 'Write beyond 64 KB'); return; }
      image[pc] = b & 0xFF; written[pc] = 1; pc++; emitted++;
    };

    for (const p of lines) {
      if (p.blank) continue;
      if (endPass2) { p.address = null; continue; }
      const mn = p.mnemonic;
      if (!mn) { p.address = pc; continue; }
      p.address = pc;
      p.bytes = [];
      p.error = null;

      if (DIRECTIVES.has(mn)) {
        switch (mn) {
          case 'org': {
            const st = { unresolved: false };
            pc = evalExpr(p.operands[0], symbols, pc, 2, st, cfg) & 0xFFFF;
            p.address = pc;
            break;
          }
          case 'put': {
            pc = evalExpr(p.operands[0] || '0', symbols, pc, 2, null, cfg) & 0xFFFF;
            p.address = pc;
            break;
          }
          case 'ent':
            entryOverride = evalExpr(p.operands[0] || '0', symbols, pc, 2, null, cfg) & 0xFFFF;
            p.address = null;
            break;
          case 'equ':
            p.address = null;
            break;
          case 'defl': case 'dl': {
            if (p.label) {
              const v = evalExpr(p.operands[0] || '0', symbols, pc, 2, null, cfg) & 0xFFFF;
              symbols.set(p.label.toLowerCase(), { name: p.label, value: v, kind: 'defl' });
            }
            p.address = null;
            break;
          }
          case 'db': case 'defb': case 'byte': case 'defm': case 'dm': {
            const out = [];
            for (const op of p.operands) {
              const sv = parseStringLiteral(op);
              if (sv !== null) {
                for (let i = 0; i < sv.length; i++) { out.push(sv.charCodeAt(i) & 0xFF); emit(sv.charCodeAt(i) & 0xFF, p.lineNo); }
              } else {
                const v = evalExpr(op, symbols, pc, 2, null, cfg);
                if (v < -128 || v > 255) addWarning(p.lineNo, `8-bit value ${v} truncated`);
                out.push(v & 0xFF); emit(v & 0xFF, p.lineNo);
              }
            }
            p.bytes = out;
            break;
          }
          case 'dw': case 'defw': case 'word': {
            const out = [];
            for (const op of p.operands) {
              const sv = parseStringLiteral(op);
              if (sv !== null) {
                for (let i = 0; i < sv.length; i++) {
                  const v = sv.charCodeAt(i) & 0xFFFF;
                  out.push(v & 0xFF, (v >> 8) & 0xFF);
                  emit(v & 0xFF, p.lineNo); emit((v >> 8) & 0xFF, p.lineNo);
                }
              } else {
                const v = evalExpr(op, symbols, pc, 2, null, cfg) & 0xFFFF;
                out.push(v & 0xFF, (v >> 8) & 0xFF);
                emit(v & 0xFF, p.lineNo); emit((v >> 8) & 0xFF, p.lineNo);
              }
            }
            p.bytes = out;
            break;
          }
          case 'ds': case 'defs': case 'space': {
            const count = p.operands.length ? evalExpr(p.operands[0], symbols, pc, 2, null, cfg) : 0;
            const fill = p.operands.length > 1 ? evalExpr(p.operands[1], symbols, pc, 2, null, cfg) : 0;
            const n = Math.max(0, Math.min(0x10000, count | 0));
            for (let i = 0; i < n; i++) emit(fill & 0xFF, p.lineNo);
            p.size = n;
            p.bytes = n <= 16 ? new Array(n).fill(fill & 0xFF) : [];
            break;
          }
          case 'align': {
            const n = p.operands.length ? evalExpr(p.operands[0], symbols, pc, 2, null, cfg) : 2;
            const fill = p.operands.length > 1 ? evalExpr(p.operands[1], symbols, pc, 2, null, cfg) : 0;
            const pad = n > 0 ? ((n - (pc % n)) % n) : 0;
            for (let i = 0; i < pad; i++) emit(fill & 0xFF, p.lineNo);
            p.size = pad;
            break;
          }
          case 'end':
            p.address = null; endPass2 = true; break;
          case 'include':
            break;
        }
        continue;
      }

      try {
        const bytes = ENC.encodeInstruction(p.mnemonic, p.operands, {
          pc, pass: 2, symbols,
          evalExpr: (e) => evalExpr(e, symbols, pc, 2, null, cfg),
          warn: (msg) => addWarning(p.lineNo, msg)
        });
        p.bytes = bytes;
        for (const b of bytes) emit(b, p.lineNo);
      } catch (e) {
        p.error = e.message;
        addError(p.lineNo, e.message);
      }
    }

    /* ---- segments ------------------------------------------------------ */
    const segments = [];
    let segStart = -1;
    for (let i = 0; i <= 0x10000; i++) {
      if (i < 0x10000 && written[i]) {
        if (segStart < 0) segStart = i;
      } else if (segStart >= 0) {
        segments.push({ start: segStart, end: i, bytes: image.slice(segStart, i) });
        segStart = -1;
      }
    }

    return {
      ok: errors.length === 0,
      errors, warnings, lines, segments,
      symbols: Array.from(symbols.values()),
      symbolMap: symbols,
      image, written,
      entry: entryOverride != null
        ? entryOverride
        : (entry === null ? (segments.length ? segments[0].start : 0) : entry),
      size: emitted,
      source: originalSource,
      dialect: dialectId,
      lineMap: prep ? prep.lineMap : null,
      preprocessed: prep ? prep.text : null
    };
  }

  return { assemble, evalExpr, tokenizeExpr, parseLine, splitOperands, DIRECTIVES, MNEMONICS };
});
