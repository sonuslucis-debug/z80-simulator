/* ==========================================================================
   Z80 assembler — instruction encoder.
   Standard Z80 mnemonics and operand forms, including IX/IY displacement
   addressing and the ED/CB instruction groups.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AssemblerEncode = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const R8 = { b: 0, c: 1, d: 2, e: 3, h: 4, l: 5, a: 7 };

  function reg8(s) {
    const t = String(s).trim().toLowerCase();
    if (t in R8) return { code: R8[t], prefix: 0 };
    if (t === 'ixh') return { code: 4, prefix: 0xDD };
    if (t === 'ixl') return { code: 5, prefix: 0xDD };
    if (t === 'iyh') return { code: 4, prefix: 0xFD };
    if (t === 'iyl') return { code: 5, prefix: 0xFD };
    return null;
  }

  function pairInfo(s) {
    const t = String(s).trim().toLowerCase();
    if (t === 'bc') return { code: 0 };
    if (t === 'de') return { code: 1 };
    if (t === 'hl') return { code: 2 };
    if (t === 'sp') return { code: 3 };
    if (t === 'af') return { code: 3, af: true };
    if (t === 'ix') return { code: 2, prefix: 0xDD };
    if (t === 'iy') return { code: 2, prefix: 0xFD };
    return null;
  }

  function mem(s) {
    const t = String(s).trim();
    if (t.length < 2 || t[0] !== '(' || t[t.length - 1] !== ')') return null;
    const inner = t.slice(1, -1).trim();
    const low = inner.toLowerCase();
    if (low === 'hl' || low === 'bc' || low === 'de' || low === 'sp' || low === 'c') {
      return { kind: low };
    }
    const im = /^(ix|iy)\s*([+-].*)?$/i.exec(inner);
    if (im) return { kind: 'index', index: im[1].toLowerCase(), disp: (im[2] || '0').trim() };
    return { kind: 'indirect', expr: inner };
  }

  const COND = { nz: 0, z: 1, nc: 2, c: 3, po: 4, pe: 5, p: 6, m: 7 };
  function cond(s) {
    const t = String(s).trim().toLowerCase();
    return t in COND ? COND[t] : null;
  }

  function encodeInstruction(mnemonic, ops, ctx) {
    const m = String(mnemonic).toLowerCase();
    const E = (msg) => { throw new Error(msg); };
    const need = (k) => { if (ops.length !== k) E(`${mnemonic.toUpperCase()} expects ${k} operand${k === 1 ? '' : 's'}`); };
    const val = (e) => ctx.evalExpr(e);
    const imm8 = (e) => {
      const v = val(e);
      if (ctx.pass === 2 && (v < -128 || v > 255)) ctx.warn(`8-bit value ${v} truncated`);
      return v & 0xFF;
    };
    const imm16 = (e) => val(e) & 0xFFFF;
    const word = (e) => { const v = imm16(e); return [v & 0xFF, (v >> 8) & 0xFF]; };
    const disp = (e) => {
      const v = val(e);
      if (ctx.pass === 2 && (v < -128 || v > 127)) E(`Index displacement ${v} out of range (-128..127)`);
      return v & 0xFF;
    };
    const rel = (e) => {
      const d = val(e) - (ctx.pc + 2);
      if (ctx.pass === 2 && (d < -128 || d > 127)) E(`Relative jump out of range (${d})`);
      return d & 0xFF;
    };
    const idxPrefix = (mm) => mm.index === 'ix' ? 0xDD : 0xFD;

    /* ---- no-operand and simple instructions ---------------------------- */
    switch (m) {
      case 'nop': need(0); return [0x00];
      case 'halt': need(0); return [0x76];
      case 'di': need(0); return [0xF3];
      case 'ei': need(0); return [0xFB];
      case 'daa': need(0); return [0x27];
      case 'cpl': need(0); return [0x2F];
      case 'neg': need(0); return [0xED, 0x44];
      case 'ccf': need(0); return [0x3F];
      case 'scf': need(0); return [0x37];
      case 'rla': need(0); return [0x17];
      case 'rra': need(0); return [0x1F];
      case 'rlca': need(0); return [0x07];
      case 'rrca': need(0); return [0x0F];
      case 'rld': need(0); return [0xED, 0x6F];
      case 'rrd': need(0); return [0xED, 0x67];
      case 'exx': need(0); return [0xD9];
      case 'reti': need(0); return [0xED, 0x4D];
      case 'retn': need(0); return [0xED, 0x45];
      case 'ldi': need(0); return [0xED, 0xA0];
      case 'ldd': need(0); return [0xED, 0xA8];
      case 'ldir': need(0); return [0xED, 0xB0];
      case 'lddr': need(0); return [0xED, 0xB8];
      case 'cpi': need(0); return [0xED, 0xA1];
      case 'cpd': need(0); return [0xED, 0xA9];
      case 'cpir': need(0); return [0xED, 0xB1];
      case 'cpdr': need(0); return [0xED, 0xB9];
      case 'ini': need(0); return [0xED, 0xA2];
      case 'ind': need(0); return [0xED, 0xAA];
      case 'inir': need(0); return [0xED, 0xB2];
      case 'indr': need(0); return [0xED, 0xBA];
      case 'outi': need(0); return [0xED, 0xA3];
      case 'outd': need(0); return [0xED, 0xAB];
      case 'otir': need(0); return [0xED, 0xB3];
      case 'otdr': need(0); return [0xED, 0xBB];
      default: break;
    }

    /* ---- LD ------------------------------------------------------------ */
    if (m === 'ld') {
      need(2);
      const d = ops[0].trim(), s = ops[1].trim();
      const dl = d.toLowerCase(), sl = s.toLowerCase();
      const dm = mem(d), sm = mem(s);
      const dr = reg8(d), sr = reg8(s);

      if (dl === 'a' && sl === 'i') return [0xED, 0x57];
      if (dl === 'a' && sl === 'r') return [0xED, 0x5F];
      if (dl === 'i' && sl === 'a') return [0xED, 0x47];
      if (dl === 'r' && sl === 'a') return [0xED, 0x4F];

      if (dl === 'a' && dm && dm.kind === 'indirect') return [0x3A, ...word(dm.expr)];
      if (dm && dm.kind === 'indirect' && sl === 'a') return [0x32, ...word(dm.expr)];
      if (dl === 'a' && dm && dm.kind === 'bc') return [0x0A];
      if (dl === 'a' && dm && dm.kind === 'de') return [0x1A];
      if (dm && dm.kind === 'bc' && sl === 'a') return [0x02];
      if (dm && dm.kind === 'de' && sl === 'a') return [0x12];

      if (dl === 'sp' && (sl === 'hl' || sl === 'ix' || sl === 'iy')) {
        if (sl === 'hl') return [0xF9];
        return [sl === 'ix' ? 0xDD : 0xFD, 0xF9];
      }

      if (dm && dm.kind === 'indirect' && pairInfo(sl)) {
        const p = pairInfo(sl);
        if (p.af) E('AF cannot be stored with LD');
        const addr = word(dm.expr);
        if (sl === 'hl') return [0x22, ...addr];
        if (sl === 'ix') return [0xDD, 0x22, ...addr];
        if (sl === 'iy') return [0xFD, 0x22, ...addr];
        const ed = { bc: 0x43, de: 0x53, sp: 0x73 }[sl];
        return [0xED, ed, ...addr];
      }
      if (pairInfo(dl) && sm && sm.kind === 'indirect') {
        const p = pairInfo(dl);
        if (p.af) E('AF cannot be loaded with LD');
        const addr = word(sm.expr);
        if (dl === 'hl') return [0x2A, ...addr];
        if (dl === 'ix') return [0xDD, 0x2A, ...addr];
        if (dl === 'iy') return [0xFD, 0x2A, ...addr];
        const ed = { bc: 0x4B, de: 0x5B, sp: 0x7B }[dl];
        return [0xED, ed, ...addr];
      }

      const dp = pairInfo(dl);
      if (dp && !dm && !sm && !dr) {
        if (dp.af) E('AF cannot be loaded with an immediate');
        const nn = word(s);
        if (dp.prefix) return [dp.prefix, 0x21, ...nn];
        return [0x01 | (dp.code << 4), ...nn];
      }

      if (dr && sr) {
        if (dr.prefix && sr.prefix && dr.prefix !== sr.prefix) E('Cannot mix IX and IY registers');
        const prefix = dr.prefix || sr.prefix;
        const op = 0x40 | (dr.code << 3) | sr.code;
        return prefix ? [prefix, op] : [op];
      }
      if (dr && sm && sm.kind === 'hl') {
        if (dr.prefix) E('Index halves cannot be loaded directly from (HL)');
        return [0x46 | (dr.code << 3)];
      }
      if (dm && dm.kind === 'hl' && sr) {
        if (sr.prefix) E('Index halves cannot be stored directly to (HL)');
        return [0x70 | sr.code];
      }
      if (dm && dm.kind === 'hl' && !sr && !sm) return [0x36, imm8(s)];

      if (dr && sm && sm.kind === 'index') {
        if (dr.prefix) E('Index halves cannot be loaded from (IX/IY+d)');
        return [idxPrefix(sm), 0x46 | (dr.code << 3), disp(sm.disp)];
      }
      if (dm && dm.kind === 'index' && sr) {
        if (sr.prefix) E('Index halves cannot be stored to (IX/IY+d)');
        return [idxPrefix(dm), 0x70 | sr.code, disp(dm.disp)];
      }
      if (dm && dm.kind === 'index' && !sr) {
        return [idxPrefix(dm), 0x36, disp(dm.disp), imm8(s)];
      }
      if (dr) {
        const op = 0x06 | (dr.code << 3);
        return dr.prefix ? [dr.prefix, op, imm8(s)] : [op, imm8(s)];
      }
      E('Invalid operands for LD');
    }

    /* ---- PUSH / POP ---------------------------------------------------- */
    if (m === 'push' || m === 'pop') {
      need(1);
      const p = pairInfo(ops[0]);
      if (!p) E(`${m.toUpperCase()} expects BC, DE, HL, AF, IX or IY`);
      if (p.prefix) return [p.prefix, m === 'push' ? 0xE5 : 0xE1];
      return [(m === 'push' ? 0xC5 : 0xC1) + (p.code << 4)];
    }

    /* ---- EX ------------------------------------------------------------ */
    if (m === 'ex') {
      need(2);
      const a = ops[0].trim().toLowerCase(), b = ops[1].trim().toLowerCase();
      if (a === 'de' && b === 'hl') return [0xEB];
      if (a === 'hl' && b === 'de') return [0xEB];
      if (a === 'af' && (b === "af'" || b === 'af')) return [0x08];
      if (b === 'af' && (a === "af'" || a === 'af')) return [0x08];
      const mm = mem(ops[0]);
      if (mm && (mm.kind === 'indirect' || mm.kind === 'sp') && (b === 'hl' || b === 'ix' || b === 'iy')) {
        if (b === 'hl') return [0xE3];
        return [b === 'ix' ? 0xDD : 0xFD, 0xE3];
      }
      E('Invalid operands for EX');
    }

    /* ---- ADD / ADC / SUB / SBC / AND / OR / XOR / CP ------------------- */
    const ALU = { add: 0, adc: 1, sub: 2, sbc: 3, and: 4, xor: 5, or: 6, cp: 7 };
    if (m in ALU) {
      if (ops.length < 1 || ops.length > 2) E(`${m.toUpperCase()} expects 1 or 2 operands`);
      let src = ops[ops.length - 1];
      let dst = ops.length === 2 ? ops[0].trim().toLowerCase() : 'a';
      const sl = src.trim().toLowerCase();

      if (dst !== 'a') {
        if (m === 'add' && (dst === 'hl' || dst === 'ix' || dst === 'iy')) {
          const sp = pairInfo(sl);
          if (!sp || sp.af || sp.prefix && sp.prefix !== (dst === 'ix' ? 0xDD : 0xFD) && dst !== 'hl') {
            E('ADD expects BC, DE, HL or SP');
          }
          let code;
          if (sl === 'bc') code = 0; else if (sl === 'de') code = 1;
          else if (sl === 'hl' || sl === 'ix' || sl === 'iy') code = 2;
          else if (sl === 'sp') code = 3;
          else E('ADD expects BC, DE, HL or SP');
          if (dst === 'hl') {
            if (sl === 'ix' || sl === 'iy') E('Cannot ADD IX/IY to HL');
            return [0x09 | (code << 4)];
          }
          return [dst === 'ix' ? 0xDD : 0xFD, 0x09 | (code << 4)];
        }
        if ((m === 'adc' || m === 'sbc') && dst === 'hl') {
          const sp = pairInfo(sl);
          if (!sp || sp.af) E(`${m.toUpperCase()} HL expects BC, DE, HL or SP`);
          return [0xED, (m === 'adc' ? 0x4A : 0x42) | (sp.code << 4)];
        }
        E('Invalid operands');
      }

      const sr = reg8(src), sm = mem(src);
      const base = ALU[m] << 3;
      if (sr) {
        if (sr.prefix) return [sr.prefix, 0x80 | base | sr.code];
        return [0x80 | base | sr.code];
      }
      if (sm && sm.kind === 'hl') return [0x80 | base | 6];
      if (sm && sm.kind === 'index') return [idxPrefix(sm), 0x80 | base | 6, disp(sm.disp)];
      return [0xC6 | base, imm8(src)];
    }

    /* ---- INC / DEC ----------------------------------------------------- */
    if (m === 'inc' || m === 'dec') {
      need(1);
      const r = ops[0].trim(), rl = r.toLowerCase();
      const rr = reg8(r), mm = mem(r);
      if (rr) {
        const op = (m === 'inc' ? 0x04 : 0x05) | (rr.code << 3);
        return rr.prefix ? [rr.prefix, op] : [op];
      }
      if (mm && mm.kind === 'hl') return [m === 'inc' ? 0x34 : 0x35];
      if (mm && mm.kind === 'index') return [idxPrefix(mm), m === 'inc' ? 0x34 : 0x35, disp(mm.disp)];
      const p = pairInfo(rl);
      if (p && !p.af) {
        if (rl === 'ix') return [0xDD, m === 'inc' ? 0x23 : 0x2B];
        if (rl === 'iy') return [0xFD, m === 'inc' ? 0x23 : 0x2B];
        return [(m === 'inc' ? 0x03 : 0x0B) | (p.code << 4)];
      }
      E(`${m.toUpperCase()} expects a register, (HL), (IX/IY+d) or a register pair`);
    }

    /* ---- rotates and shifts (including undocumented SLL/SLI) ---------- */
    const ROT = { rlc: 0x00, rrc: 0x08, rl: 0x10, rr: 0x18, sla: 0x20, sra: 0x28, sll: 0x30, sli: 0x30, srl: 0x38 };
    if (m in ROT) {
      if (ops.length < 1 || ops.length > 2) E(`${m.toUpperCase()} expects 1 or 2 operands`);
      const rr = reg8(ops[0]), mm = mem(ops[0]);
      if (rr) {
        if (ops.length === 2) E('A destination register is only valid with (IX/IY+d)');
        if (rr.prefix) E('Use (IX/IY+d) for indexed rotates');
        return [0xCB, ROT[m] | rr.code];
      }
      if (mm && mm.kind === 'hl') {
        if (ops.length === 2) E('A destination register is only valid with (IX/IY+d)');
        return [0xCB, ROT[m] | 6];
      }
      if (mm && mm.kind === 'index') {
        let reg = 6;
        if (ops.length === 2) {
          const dr = reg8(ops[1]);
          if (!dr || dr.prefix || dr.code === 6) E('DDCB destination must be A, B, C, D, E, H or L');
          reg = dr.code;
        }
        return [idxPrefix(mm), 0xCB, disp(mm.disp), ROT[m] | reg];
      }
      E('Rotate expects a register, (HL) or (IX/IY+d)');
    }

    /* ---- BIT / RES / SET (including DDCB register destinations) -------- */
    if (m === 'bit' || m === 'res' || m === 'set') {
      if (ops.length < 2 || ops.length > 3) E(`${m.toUpperCase()} expects 2 or 3 operands`);
      const b = val(ops[0]);
      if (b < 0 || b > 7) E('Bit number must be 0..7');
      const base = m === 'bit' ? 0x40 : m === 'res' ? 0x80 : 0xC0;
      const op = base | (b << 3);
      const rr = reg8(ops[1]), mm = mem(ops[1]);
      if (rr) {
        if (ops.length === 3) E('A destination register is only valid with (IX/IY+d)');
        if (rr.prefix) E('Use (IX/IY+d) for indexed bit operations');
        return [0xCB, op | rr.code];
      }
      if (mm && mm.kind === 'hl') {
        if (ops.length === 3) E('A destination register is only valid with (IX/IY+d)');
        return [0xCB, op | 6];
      }
      if (mm && mm.kind === 'index') {
        let reg = 6;
        if (ops.length === 3) {
          const dr = reg8(ops[2]);
          if (!dr || dr.prefix || dr.code === 6) E('DDCB destination must be A, B, C, D, E, H or L');
          reg = dr.code;
        }
        return [idxPrefix(mm), 0xCB, disp(mm.disp), op | reg];
      }
      E('BIT/RES/SET expects a register, (HL) or (IX/IY+d)');
    }

    /* ---- jumps, calls, returns ----------------------------------------- */
    if (m === 'jp') {
      if (ops.length === 1) {
        const mm = mem(ops[0]);
        if (mm && mm.kind === 'hl') return [0xE9];
        if (mm && mm.kind === 'index') return [mm.index === 'ix' ? 0xDD : 0xFD, 0xE9];
        return [0xC3, ...word(ops[0])];
      }
      if (ops.length === 2) {
        const c = cond(ops[0]);
        if (c === null) E(`Unknown condition '${ops[0]}'`);
        return [0xC2 | (c << 3), ...word(ops[1])];
      }
      E('JP expects 1 or 2 operands');
    }
    if (m === 'jr') {
      if (ops.length === 1) return [0x18, rel(ops[0])];
      if (ops.length === 2) {
        const c = cond(ops[0]);
        if (c === null || c > 3) E('JR supports NZ, Z, NC and C only');
        return [0x20 | (c << 3), rel(ops[1])];
      }
      E('JR expects 1 or 2 operands');
    }
    if (m === 'djnz') { need(1); return [0x10, rel(ops[0])]; }
    if (m === 'call') {
      if (ops.length === 1) return [0xCD, ...word(ops[0])];
      if (ops.length === 2) {
        const c = cond(ops[0]);
        if (c === null) E(`Unknown condition '${ops[0]}'`);
        return [0xC4 | (c << 3), ...word(ops[1])];
      }
      E('CALL expects 1 or 2 operands');
    }
    if (m === 'ret') {
      if (ops.length === 0) return [0xC9];
      if (ops.length === 1) {
        const c = cond(ops[0]);
        if (c === null) E(`Unknown condition '${ops[0]}'`);
        return [0xC0 | (c << 3)];
      }
      E('RET expects 0 or 1 operands');
    }
    if (m === 'rst') {
      need(1);
      const v = val(ops[0]);
      if (v < 0 || v > 0x38 || (v & 7)) E('RST expects 0, 8, 16, 24, 32, 40, 48 or 56');
      return [0xC7 | v];
    }
    if (m === 'im') {
      need(1);
      const t = ops[0].trim();
      if (t === '0/1' || t === '1/0') return [0xED, 0x4E];
      const v = val(ops[0]);
      if (v === 0) return [0xED, 0x46];
      if (v === 1) return [0xED, 0x56];
      if (v === 2) return [0xED, 0x5E];
      E('IM expects 0, 1, 2 or 0/1');
    }

    /* ---- I/O ------------------------------------------------------------ */
    if (m === 'in') {
      if (ops.length === 1) {
        const only = mem(ops[0]);
        if (only && only.kind === 'c') return [0xED, 0x70];
        E('IN expects A,(n), r,(C) or (C)');
      }
      need(2);
      const dst = ops[0].trim().toLowerCase();
      const mm = mem(ops[1]);
      if (dst === 'a' && mm && mm.kind === 'indirect') return [0xDB, imm8(mm.expr)];
      if (mm && mm.kind === 'c') {
        if (dst === 'f') return [0xED, 0x70];
        const rr = reg8(dst);
        if (!rr || rr.prefix) E('IN (C) expects A, B, C, D, E, H or L');
        return [0xED, 0x40 | (rr.code << 3)];
      }
      E('IN expects A,(n) or r,(C)');
    }
    if (m === 'out') {
      need(2);
      const mm = mem(ops[0]);
      const src = ops[1].trim().toLowerCase();
      if (mm && mm.kind === 'indirect' && src === 'a') return [0xD3, imm8(mm.expr)];
      if (mm && mm.kind === 'c') {
        if (src === '0') return [0xED, 0x71];
        const rr = reg8(src);
        if (!rr || rr.prefix) E('OUT (C) expects A, B, C, D, E, H, L or 0');
        return [0xED, 0x41 | (rr.code << 3)];
      }
      E('OUT expects (n),A or (C),r');
    }

    E(`Unknown instruction '${mnemonic}'`);
  }

  return { encodeInstruction, reg8, pairInfo, mem, cond };
});
