/* ==========================================================================
   Z80 disassembler — used by the Machine view. Handles the documented set
   and the undocumented IXH/IXL, DDCB-register and SLL forms.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Z80Disasm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const R8 = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A'];
  const R8P = { 0xDD: ['B', 'C', 'D', 'E', 'IXH', 'IXL', '(IX+d)', 'A'], 0xFD: ['B', 'C', 'D', 'E', 'IYH', 'IYL', '(IY+d)', 'A'] };
  const ALU = ['ADD A,', 'ADC A,', 'SUB ', 'SBC A,', 'AND ', 'XOR ', 'OR ', 'CP '];
  const ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SLL', 'SRL'];
  const CC = ['NZ', 'Z', 'NC', 'C', 'PO', 'PE', 'P', 'M'];
  const P16 = ['BC', 'DE', 'HL', 'SP'];

  const h2 = (v) => '$' + (v & 0xFF).toString(16).toUpperCase().padStart(2, '0');
  const h4 = (v) => '$' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
  const sdisp = (d) => (d < 0 ? '-' : '+') + h2(Math.abs(d));

  function disassemble(mem, addr) {
    let pc = addr & 0xFFFF;
    const start = pc;
    const bytes = [];
    const rd = () => { const v = mem[pc & 0xFFFF]; bytes.push(v); pc = (pc + 1) & 0xFFFF; return v; };
    const rd16 = () => { const lo = rd(); const hi = rd(); return lo | (hi << 8); };
    const signed = (v) => v < 0x80 ? v : v - 0x100;
    const dispStr = (prefix, d) => `(${prefix === 0xDD ? 'IX' : 'IY'}${sdisp(d)})`;
    const finish = (text) => ({ length: pc - start, text, bytes });

    let prefix = 0;
    let op = rd();
    if (op === 0xDD || op === 0xFD) {
      prefix = op;
      op = rd();
      if (op === 0xCB) {
        const d = signed(rd());
        const cb = rd();
        const reg = cb & 7, kind = cb & 0xC0, bit = (cb >> 3) & 7;
        const target = dispStr(prefix, d);
        if (kind === 0x00) {
          const dest = reg === 6 ? '' : ',' + R8[reg];
          return finish(`${ROT[(cb >> 3) & 7]} ${target}${dest}`);
        }
        if (kind === 0x40) return finish(`BIT ${bit},${target}`);
        const dest = reg === 6 ? '' : ',' + R8[reg];
        return finish(`${kind === 0x80 ? 'RES' : 'SET'} ${bit},${target}${dest}`);
      }
      if (op === 0xED) { prefix = 0; }
    } else if (op === 0xCB) {
      const cb = rd();
      const reg = cb & 7, kind = cb & 0xC0, bit = (cb >> 3) & 7;
      if (kind === 0x00) return finish(`${ROT[(cb >> 3) & 7]} ${R8[reg]}`);
      if (kind === 0x40) return finish(`BIT ${bit},${R8[reg]}`);
      return finish(`${kind === 0x80 ? 'RES' : 'SET'} ${bit},${R8[reg]}`);
    } else if (op === 0xED) {
      const e = rd();
      const rr = (e >> 4) & 3;
      if ((e & 0xC7) === 0x40) {
        const r = (e >> 3) & 7;
        return finish(r === 6 ? 'IN (C)' : `IN ${R8[r]},(C)`);
      }
      if ((e & 0xC7) === 0x41) {
        const r = (e >> 3) & 7;
        return finish(r === 6 ? 'OUT (C),0' : `OUT (C),${R8[r]}`);
      }
      if ((e & 0xC7) === 0x44) return finish('NEG');
      if ((e & 0xC7) === 0x45) return finish(e === 0x4D ? 'RETI' : 'RETN');
      if ((e & 0xC7) === 0x46) {
        const im = [0, 0, 1, 2, 0, 0, 1, 2][(e >> 3) & 7];
        return finish(e === 0x4E ? 'IM 0/1' : `IM ${im}`);
      }
      if ((e & 0xCF) === 0x43) return finish(`LD (${h4(rd16())}),${P16[rr]}`);
      if ((e & 0xCF) === 0x4B) return finish(`LD ${P16[rr]},(${h4(rd16())})`);
      if ((e & 0xCF) === 0x42) return finish(`SBC HL,${P16[rr]}`);
      if ((e & 0xCF) === 0x4A) return finish(`ADC HL,${P16[rr]}`);
      switch (e) {
        case 0x47: return finish('LD I,A');
        case 0x4F: return finish('LD R,A');
        case 0x57: return finish('LD A,I');
        case 0x5F: return finish('LD A,R');
        case 0x67: return finish('RRD');
        case 0x6F: return finish('RLD');
        case 0xA0: return finish('LDI');
        case 0xA8: return finish('LDD');
        case 0xB0: return finish('LDIR');
        case 0xB8: return finish('LDDR');
        case 0xA1: return finish('CPI');
        case 0xA9: return finish('CPD');
        case 0xB1: return finish('CPIR');
        case 0xB9: return finish('CPDR');
        case 0xA2: return finish('INI');
        case 0xAA: return finish('IND');
        case 0xB2: return finish('INIR');
        case 0xBA: return finish('INDR');
        case 0xA3: return finish('OUTI');
        case 0xAB: return finish('OUTD');
        case 0xB3: return finish('OTIR');
        case 0xBB: return finish('OTDR');
        default: return finish(`DB $ED,${h2(e)}`);
      }
    }

    const idx = prefix ? (prefix === 0xDD ? 'IX' : 'IY') : '';
    const rname = (i) => prefix ? R8P[prefix][i] : R8[i];

    if (op >= 0x40 && op <= 0x7F) {
      if (op === 0x76) return finish('HALT');
      const dst = (op >> 3) & 7, src = op & 7;
      if (prefix && (dst === 6 || src === 6)) {
        const d = signed(rd());
        const other = dst === 6 ? src : dst;
        const otherName = R8[other];
        return finish(dst === 6 ? `LD ${dispStr(prefix, d)},${otherName}` : `LD ${otherName},${dispStr(prefix, d)}`);
      }
      return finish(`LD ${rname(dst)},${rname(src)}`);
    }

    if (op >= 0x80 && op <= 0xBF) {
      const k = (op >> 3) & 7, src = op & 7;
      if (prefix && src === 6) {
        const d = signed(rd());
        return finish(`${ALU[k]}${dispStr(prefix, d)}`);
      }
      return finish(`${ALU[k]}${rname(src)}`);
    }

    if (op < 0x40 && ((op & 7) === 4 || (op & 7) === 5)) {
      const r = (op >> 3) & 7;
      const name = (op & 7) === 4 ? 'INC' : 'DEC';
      if (prefix && r === 6) {
        const d = signed(rd());
        return finish(`${name} ${dispStr(prefix, d)}`);
      }
      return finish(`${name} ${rname(r)}`);
    }

    if (op < 0x40 && (op & 0x0F) === 0x03) {
      const i = (op >> 4) & 3;
      return finish(`INC ${i === 2 && prefix ? idx : P16[i]}`);
    }
    if (op < 0x40 && (op & 0x0F) === 0x0B) {
      const i = (op >> 4) & 3;
      return finish(`DEC ${i === 2 && prefix ? idx : P16[i]}`);
    }
    if (op < 0x40 && (op & 0x0F) === 0x09) {
      const i = (op >> 4) & 3;
      const dst = i === 2 && prefix ? idx : P16[2];
      return finish(`ADD ${dst},${i === 2 && prefix ? idx : P16[i]}`);
    }
    if (op < 0x40 && (op & 0x0F) === 0x01) {
      const i = (op >> 4) & 3;
      const nn = rd16();
      if (i === 2 && prefix) return finish(`LD ${idx},${h4(nn)}`);
      return finish(`LD ${P16[i]},${h4(nn)}`);
    }
    if (op < 0x40 && op !== 0x36 && (op & 0xC7) === 0x06) {
      const r = (op >> 3) & 7;
      return finish(`LD ${rname(r)},${h2(rd())}`);
    }

    switch (op) {
      case 0x00: return finish('NOP');
      case 0x02: return finish('LD (BC),A');
      case 0x0A: return finish('LD A,(BC)');
      case 0x12: return finish('LD (DE),A');
      case 0x1A: return finish('LD A,(DE)');
      case 0x22: return finish(`LD (${h4(rd16())}),${prefix ? idx : 'HL'}`);
      case 0x2A: return finish(`LD ${prefix ? idx : 'HL'},(${h4(rd16())})`);
      case 0x32: return finish(`LD (${h4(rd16())}),A`);
      case 0x3A: return finish(`LD A,(${h4(rd16())})`);
      case 0x36: {
        if (prefix) {
          const d = signed(rd());
          return finish(`LD ${dispStr(prefix, d)},${h2(rd())}`);
        }
        return finish(`LD (HL),${h2(rd())}`);
      }
      case 0x07: return finish('RLCA');
      case 0x0F: return finish('RRCA');
      case 0x17: return finish('RLA');
      case 0x1F: return finish('RRA');
      case 0x27: return finish('DAA');
      case 0x2F: return finish('CPL');
      case 0x37: return finish('SCF');
      case 0x3F: return finish('CCF');
      case 0x08: return finish("EX AF,AF'");
      case 0xD9: return finish('EXX');
      case 0xEB: return finish('EX DE,HL');
      case 0xE3: return finish(`EX (SP),${prefix ? idx : 'HL'}`);
      case 0xF9: return finish(`LD SP,${prefix ? idx : 'HL'}`);
      case 0xE9: return finish(`JP (${prefix ? idx : 'HL'})`);
      case 0xC5: return finish(`PUSH ${P16[(op >> 4) & 3]}`);
      case 0xD5: return finish('PUSH DE');
      case 0xE5: return finish(`PUSH ${prefix ? idx : 'HL'}`);
      case 0xF5: return finish('PUSH AF');
      case 0xC1: return finish('POP BC');
      case 0xD1: return finish('POP DE');
      case 0xE1: return finish(`POP ${prefix ? idx : 'HL'}`);
      case 0xF1: return finish('POP AF');
      case 0xC3: return finish(`JP ${h4(rd16())}`);
      case 0xCD: return finish(`CALL ${h4(rd16())}`);
      case 0xC9: return finish('RET');
      case 0x10: { const e = signed(rd()); return finish(`DJNZ ${h4((pc + e) & 0xFFFF)}`); }
      case 0x18: { const e = signed(rd()); return finish(`JR ${h4((pc + e) & 0xFFFF)}`); }
      case 0x20: case 0x28: case 0x30: case 0x38: {
        const e = signed(rd());
        return finish(`JR ${CC[(op >> 3) & 3]},${h4((pc + e) & 0xFFFF)}`);
      }
      case 0xDB: return finish(`IN A,(${h2(rd())})`);
      case 0xD3: return finish(`OUT (${h2(rd())}),A`);
      case 0xF3: return finish('DI');
      case 0xFB: return finish('EI');
      default: break;
    }

    if (op >= 0xC0) {
      if (op === 0xC7 || op === 0xCF || op === 0xD7 || op === 0xDF ||
          op === 0xE7 || op === 0xEF || op === 0xF7 || op === 0xFF) {
        return finish(`RST ${h2(op & 0x38)}`);
      }
      if ((op & 0xC7) === 0xC0) return finish(`RET ${CC[(op >> 3) & 7]}`);
      if ((op & 0xC7) === 0xC2) return finish(`JP ${CC[(op >> 3) & 7]},${h4(rd16())}`);
      if ((op & 0xC7) === 0xC4) return finish(`CALL ${CC[(op >> 3) & 7]},${h4(rd16())}`);
      if ((op & 0xC7) === 0xC6) return finish(`${ALU[(op >> 3) & 7].replace('A,', '')}${h2(rd())}`);
    }

    return finish(`DB ${h2(op)}`);
  }

  function disassembleRange(mem, start, count, maxBytes) {
    const out = [];
    let addr = start & 0xFFFF;
    const limit = maxBytes || 512;
    let used = 0;
    while (out.length < count && used < limit) {
      const ins = disassemble(mem, addr);
      out.push({ address: addr, ...ins });
      addr = (addr + ins.length) & 0xFFFF;
      used += ins.length;
      if (ins.length === 0) break;
    }
    return out;
  }

  return { disassemble, disassembleRange };
});
