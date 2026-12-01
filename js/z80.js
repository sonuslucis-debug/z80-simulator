/* ==========================================================================
   SONUS LUCIS · Z80 SIMULATOR
   Z80 CPU core — main decode, registers, ALU and flags.
   Classic script (no modules) so it runs from file:// and inside Electron.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Z80Core = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const F_S = 0x80, F_Z = 0x40, F_Y = 0x20, F_H = 0x10;
  const F_X = 0x08, F_PV = 0x04, F_N = 0x02, F_C = 0x01;

  const PARITY = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i, p = 0;
    while (v) { p ^= v & 1; v >>>= 1; }
    PARITY[i] = p ? 0 : F_PV;
  }

  /* Base T-state counts. Conditional instructions use their not-taken
     timing; the taken penalty is added at the branch. */
  const T_MAIN = new Uint8Array(256).fill(4);
  [
    [0x01, 10], [0x02, 7], [0x03, 6], [0x06, 7], [0x09, 11], [0x0A, 7],
    [0x0B, 6], [0x0E, 7], [0x10, 8], [0x11, 10], [0x12, 7], [0x13, 6],
    [0x16, 7], [0x18, 12], [0x19, 11], [0x1A, 7], [0x1B, 6], [0x1E, 7],
    [0x20, 7], [0x21, 10], [0x22, 16], [0x23, 6], [0x26, 7], [0x28, 7],
    [0x29, 11], [0x2A, 16], [0x2B, 6], [0x2E, 7], [0x30, 7], [0x31, 10],
    [0x32, 13], [0x33, 6], [0x34, 11], [0x35, 11], [0x36, 10], [0x38, 7],
    [0x39, 11], [0x3A, 13], [0x3B, 6], [0x3E, 7],
    [0xC0, 5], [0xC1, 10], [0xC2, 10], [0xC3, 10], [0xC4, 10], [0xC5, 11],
    [0xC6, 7], [0xC7, 11], [0xC8, 5], [0xC9, 10], [0xCA, 10], [0xCC, 10],
    [0xCD, 17], [0xCE, 7], [0xCF, 11], [0xD0, 5], [0xD1, 10], [0xD2, 10],
    [0xD3, 11], [0xD4, 10], [0xD5, 11], [0xD6, 7], [0xD7, 11], [0xD8, 5],
    [0xD9, 4], [0xDA, 10], [0xDB, 11], [0xDC, 10], [0xDE, 7], [0xDF, 11],
    [0xE0, 5], [0xE1, 10], [0xE2, 10], [0xE3, 19], [0xE4, 10], [0xE5, 11],
    [0xE6, 7], [0xE7, 11], [0xE8, 5], [0xE9, 4], [0xEA, 10], [0xEB, 4],
    [0xEC, 10], [0xEE, 7], [0xEF, 11], [0xF0, 5], [0xF1, 10], [0xF2, 10],
    [0xF3, 4], [0xF4, 10], [0xF5, 11], [0xF6, 7], [0xF7, 11], [0xF8, 5],
    [0xF9, 6], [0xFA, 10], [0xFB, 4], [0xFC, 10], [0xFE, 7], [0xFF, 11]
  ].forEach(([op, t]) => { T_MAIN[op] = t; });
  for (let op = 0x40; op <= 0x7F; op++) {
    if (op === 0x76) { T_MAIN[op] = 4; continue; }
    if ((op & 7) === 6 || ((op >> 3) & 7) === 6) T_MAIN[op] = 7;
  }
  for (let op = 0x80; op <= 0xBF; op++) {
    if ((op & 7) === 6) T_MAIN[op] = 7;
  }

  function s8(v) { return v < 0x80 ? v : v - 0x100; }

  class Z80 {
    constructor(memory) {
      this.mem = memory instanceof Uint8Array && memory.length === 0x10000
        ? memory : new Uint8Array(0x10000);
      this.romSize = 0;               // bytes at 0x0000 protected from writes
      this.ioRead = null;
      this.ioWrite = null;
      this.onBlockedWrite = null;
      this.bus = { addr: 0, data: 0, type: 'M1' };
      this.reset();
    }

    /* ---- register pairs ------------------------------------------------ */
    get af() { return (this.a << 8) | this.f; }
    set af(v) { this.a = (v >> 8) & 0xFF; this.f = v & 0xFF; }
    get bc() { return (this.b << 8) | this.c; }
    set bc(v) { this.b = (v >> 8) & 0xFF; this.c = v & 0xFF; }
    get de() { return (this.d << 8) | this.e; }
    set de(v) { this.d = (v >> 8) & 0xFF; this.e = v & 0xFF; }
    get hl() { return (this.h << 8) | this.l; }
    set hl(v) { this.h = (v >> 8) & 0xFF; this.l = v & 0xFF; }

    /* ---- memory and I/O ------------------------------------------------ */
    rd(addr) {
      addr &= 0xFFFF;
      this.bus.addr = addr; this.bus.data = this.mem[addr]; this.bus.type = 'MEMR';
      return this.mem[addr];
    }
    wr(addr, val) {
      addr &= 0xFFFF; val &= 0xFF;
      this.bus.addr = addr; this.bus.data = val; this.bus.type = 'MEMW';
      if (addr < this.romSize) {
        if (this.onBlockedWrite) this.onBlockedWrite(addr, val);
        return;
      }
      this.mem[addr] = val;
    }
    rd16(addr) { const lo = this.rd(addr); const hi = this.rd((addr + 1) & 0xFFFF); return lo | (hi << 8); }
    wr16(addr, val) { this.wr(addr, val & 0xFF); this.wr((addr + 1) & 0xFFFF, (val >> 8) & 0xFF); }

    inPort(port) {
      const v = this.ioRead ? (this.ioRead(port & 0xFFFF) & 0xFF) : 0xFF;
      this.bus.addr = port & 0xFFFF; this.bus.data = v; this.bus.type = 'IOR';
      return v;
    }
    outPort(port, val) {
      port &= 0xFFFF; val &= 0xFF;
      this.bus.addr = port; this.bus.data = val; this.bus.type = 'IOW';
      if (this.ioWrite) this.ioWrite(port, val);
    }

    /* ---- reset --------------------------------------------------------- */
    reset() {
      this.a = 0; this.f = 0; this.b = 0; this.c = 0; this.d = 0; this.e = 0; this.h = 0; this.l = 0;
      this.a2 = 0; this.f2 = 0; this.b2 = 0; this.c2 = 0; this.d2 = 0; this.e2 = 0; this.h2 = 0; this.l2 = 0;
      this.ix = 0; this.iy = 0; this.sp = 0xFFFF; this.pc = 0;
      this.i = 0; this.r = 0;
      this.iff1 = 0; this.iff2 = 0; this.im = 0;
      this.halted = false;
      this.prefix = 0;
      this.cycles = 0; this.totalCycles = 0; this.totalInstructions = 0;
      this.bus.addr = 0; this.bus.data = 0; this.bus.type = 'M1';
    }

    /* ---- fetch and stack ----------------------------------------------- */
    fetchM1() {
      this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
      const addr = this.pc & 0xFFFF;
      const v = this.mem[addr];
      this.bus.addr = addr; this.bus.data = v; this.bus.type = 'M1';
      this.pc = (this.pc + 1) & 0xFFFF;
      return v;
    }
    fetch() {
      const addr = this.pc & 0xFFFF;
      const v = this.mem[addr];
      this.bus.addr = addr; this.bus.data = v; this.bus.type = 'MEMR';
      this.pc = (this.pc + 1) & 0xFFFF;
      return v;
    }
    fetch16() { const lo = this.fetch(); const hi = this.fetch(); return lo | (hi << 8); }
    push16(v) {
      this.sp = (this.sp - 1) & 0xFFFF; this.wr(this.sp, (v >> 8) & 0xFF);
      this.sp = (this.sp - 1) & 0xFFFF; this.wr(this.sp, v & 0xFF);
    }
    pop16() {
      const lo = this.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
      const hi = this.rd(this.sp); this.sp = (this.sp + 1) & 0xFFFF;
      return lo | (hi << 8);
    }

    /* ---- register helpers ---------------------------------------------- */
    r8(i) {
      switch (i) {
        case 0: return this.b;
        case 1: return this.c;
        case 2: return this.d;
        case 3: return this.e;
        case 4: return this.h;
        case 5: return this.l;
        case 6: return this.rd(this.hl);
        default: return this.a;
      }
    }
    w8(i, v) {
      switch (i) {
        case 0: this.b = v & 0xFF; break;
        case 1: this.c = v & 0xFF; break;
        case 2: this.d = v & 0xFF; break;
        case 3: this.e = v & 0xFF; break;
        case 4: this.h = v & 0xFF; break;
        case 5: this.l = v & 0xFF; break;
        case 6: this.wr(this.hl, v); break;
        default: this.a = v & 0xFF;
      }
    }
    r8p(i) {
      if (this.prefix === 0xDD) {
        if (i === 4) return (this.ix >> 8) & 0xFF;
        if (i === 5) return this.ix & 0xFF;
      } else if (this.prefix === 0xFD) {
        if (i === 4) return (this.iy >> 8) & 0xFF;
        if (i === 5) return this.iy & 0xFF;
      }
      return this.r8(i);
    }
    w8p(i, v) {
      v &= 0xFF;
      if (this.prefix === 0xDD) {
        if (i === 4) { this.ix = (this.ix & 0x00FF) | (v << 8); return; }
        if (i === 5) { this.ix = (this.ix & 0xFF00) | v; return; }
      } else if (this.prefix === 0xFD) {
        if (i === 4) { this.iy = (this.iy & 0x00FF) | (v << 8); return; }
        if (i === 5) { this.iy = (this.iy & 0xFF00) | v; return; }
      }
      this.w8(i, v);
    }
    rr(i) {
      switch (i) {
        case 0: return this.bc;
        case 1: return this.de;
        case 2: return this.prefix === 0xDD ? this.ix : this.prefix === 0xFD ? this.iy : this.hl;
        default: return this.sp;
      }
    }
    setRR(i, v) {
      v &= 0xFFFF;
      switch (i) {
        case 0: this.bc = v; break;
        case 1: this.de = v; break;
        case 2:
          if (this.prefix === 0xDD) this.ix = v;
          else if (this.prefix === 0xFD) this.iy = v;
          else this.hl = v;
          break;
        default: this.sp = v;
      }
    }
    qq(i) { return i === 3 ? this.af : this.rr(i); }
    setQQ(i, v) {
      if (i === 3) this.af = v & 0xFFFF;
      else this.setRR(i, v);
    }
    idxAddr() {
      const d = s8(this.fetch());
      this.cycles += 8;
      const base = this.prefix === 0xDD ? this.ix : this.iy;
      return (base + d) & 0xFFFF;
    }
    cond(i) {
      switch (i) {
        case 0: return !(this.f & F_Z);
        case 1: return !!(this.f & F_Z);
        case 2: return !(this.f & F_C);
        case 3: return !!(this.f & F_C);
        case 4: return !(this.f & F_PV);
        case 5: return !!(this.f & F_PV);
        case 6: return !(this.f & F_S);
        default: return !!(this.f & F_S);
      }
    }

    /* ---- ALU ----------------------------------------------------------- */
    add8(v) {
      const a = this.a, res = a + v, r = res & 0xFF;
      this.f = (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0)
        | (((a & 0x0F) + (v & 0x0F)) > 0x0F ? F_H : 0)
        | (((~(a ^ v) & (a ^ res)) & 0x80) ? F_PV : 0)
        | (res > 0xFF ? F_C : 0);
      this.a = r;
    }
    adc8(v) {
      const a = this.a, c = (this.f & F_C) ? 1 : 0, res = a + v + c, r = res & 0xFF;
      this.f = (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0)
        | (((a & 0x0F) + (v & 0x0F) + c) > 0x0F ? F_H : 0)
        | (((~(a ^ v) & (a ^ res)) & 0x80) ? F_PV : 0)
        | (res > 0xFF ? F_C : 0);
      this.a = r;
    }
    sub8(v) {
      const a = this.a, res = a - v, r = res & 0xFF;
      this.f = (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0) | F_N
        | (((a & 0x0F) < (v & 0x0F)) ? F_H : 0)
        | ((((a ^ v) & (a ^ res)) & 0x80) ? F_PV : 0)
        | (a < v ? F_C : 0);
      this.a = r;
    }
    sbc8(v) {
      const a = this.a, c = (this.f & F_C) ? 1 : 0, res = a - v - c, r = res & 0xFF;
      this.f = (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0) | F_N
        | (((a & 0x0F) < ((v & 0x0F) + c)) ? F_H : 0)
        | ((((a ^ v) & (a ^ res)) & 0x80) ? F_PV : 0)
        | (a < (v + c) ? F_C : 0);
      this.a = r;
    }
    cp8(v) {
      const a = this.a, res = a - v, r = res & 0xFF;
      this.f = (r & F_S) | (r === 0 ? F_Z : 0) | (v & (F_Y | F_X)) | F_N
        | (((a & 0x0F) < (v & 0x0F)) ? F_H : 0)
        | ((((a ^ v) & (a ^ res)) & 0x80) ? F_PV : 0)
        | (a < v ? F_C : 0);
    }
    and8(v) {
      this.a &= v;
      this.f = (this.a & (F_S | F_Y | F_X)) | (this.a === 0 ? F_Z : 0) | F_H | PARITY[this.a];
    }
    or8(v) {
      this.a |= v;
      this.f = (this.a & (F_S | F_Y | F_X)) | (this.a === 0 ? F_Z : 0) | PARITY[this.a];
    }
    xor8(v) {
      this.a ^= v;
      this.f = (this.a & (F_S | F_Y | F_X)) | (this.a === 0 ? F_Z : 0) | PARITY[this.a];
    }
    inc8(v) {
      const r = (v + 1) & 0xFF;
      this.f = (this.f & F_C) | (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0)
        | ((v & 0x0F) === 0x0F ? F_H : 0) | (v === 0x7F ? F_PV : 0);
      return r;
    }
    dec8(v) {
      const r = (v - 1) & 0xFF;
      this.f = (this.f & F_C) | (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0) | F_N
        | ((v & 0x0F) === 0 ? F_H : 0) | (v === 0x80 ? F_PV : 0);
      return r;
    }
    alu(k, v) {
      switch (k) {
        case 0: this.add8(v); break;
        case 1: this.adc8(v); break;
        case 2: this.sub8(v); break;
        case 3: this.sbc8(v); break;
        case 4: this.and8(v); break;
        case 5: this.xor8(v); break;
        case 6: this.or8(v); break;
        default: this.cp8(v);
      }
    }
    add16(a, b) {
      const res = a + b;
      this.f = (this.f & (F_S | F_Z | F_PV))
        | ((res >> 8) & (F_Y | F_X))
        | (((a & 0x0FFF) + (b & 0x0FFF)) > 0x0FFF ? F_H : 0)
        | (res > 0xFFFF ? F_C : 0);
      return res & 0xFFFF;
    }
    adc16(a, b) {
      const c = (this.f & F_C) ? 1 : 0, res = a + b + c, r = res & 0xFFFF;
      this.f = ((r >> 8) & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0)
        | (((a & 0x0FFF) + (b & 0x0FFF) + c) > 0x0FFF ? F_H : 0)
        | (((~(a ^ b) & (a ^ res)) & 0x8000) ? F_PV : 0)
        | (res > 0xFFFF ? F_C : 0);
      return r;
    }
    sbc16(a, b) {
      const c = (this.f & F_C) ? 1 : 0, res = a - b - c, r = res & 0xFFFF;
      this.f = ((r >> 8) & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0) | F_N
        | (((a & 0x0FFF) < ((b & 0x0FFF) + c)) ? F_H : 0)
        | ((((a ^ b) & (a ^ res)) & 0x8000) ? F_PV : 0)
        | (res < 0 ? F_C : 0);
      return r;
    }

    /* ---- instruction step ---------------------------------------------- */
    step() {
      if (this.halted) { this.cycles = 4; return 4; }
      this.cycles = 0;
      this.prefix = 0;
      let op = this.fetchM1();
      if (op === 0xDD || op === 0xFD) {
        this.prefix = op;
        let op2 = this.fetchM1();
        while (op2 === 0xDD || op2 === 0xFD) { this.prefix = op2; op2 = this.fetchM1(); }
        if (op2 === 0xCB) this.execCB(true);
        else if (op2 === 0xED) { this.prefix = 0; this.execED(); }
        else this.execMain(op2);
      } else if (op === 0xCB) {
        this.execCB(false);
      } else if (op === 0xED) {
        this.execED();
      } else {
        this.execMain(op);
      }
      this.totalCycles += this.cycles;
      this.totalInstructions++;
      return this.cycles;
    }

    execMain(op) {
      const p = this.prefix;
      this.cycles = T_MAIN[op] || 4;
      if (p) this.cycles += 4;

      /* LD r,r' ---------------------------------------------------------- */
      if (op >= 0x40 && op <= 0x7F) {
        if (op === 0x76) { this.halted = true; this.pc = (this.pc - 1) & 0xFFFF; return; }
        const dst = (op >> 3) & 7, src = op & 7;
        if (p) {
          if (dst === 6) { const addr = this.idxAddr(); this.wr(addr, this.r8(src)); }
          else if (src === 6) { const addr = this.idxAddr(); this.w8(dst, this.rd(addr)); }
          else this.w8p(dst, this.r8p(src));
        } else {
          this.w8(dst, this.r8(src));
        }
        return;
      }

      /* ALU A,r ---------------------------------------------------------- */
      if (op >= 0x80 && op <= 0xBF) {
        const k = (op >> 3) & 7, src = op & 7;
        let v;
        if (p && src === 6) v = this.rd(this.idxAddr());
        else v = p ? this.r8p(src) : this.r8(src);
        this.alu(k, v);
        return;
      }

      /* ALU A,n ----------------------------------------------------------- */
      if ((op & 0xC7) === 0xC6) {
        this.alu((op >> 3) & 7, this.fetch());
        return;
      }

      if (op < 0x40) {
        /* INC/DEC r and (HL) ---------------------------------------------- */
        if ((op & 7) === 4 || (op & 7) === 5) {
          const r = (op >> 3) & 7;
          if (r === 6) {
            const addr = p ? this.idxAddr() : this.hl;
            const v = this.rd(addr);
            this.wr(addr, (op & 7) === 4 ? this.inc8(v) : this.dec8(v));
          } else {
            const v = p ? this.r8p(r) : this.r8(r);
            const nv = (op & 7) === 4 ? this.inc8(v) : this.dec8(v);
            if (p) this.w8p(r, nv); else this.w8(r, nv);
          }
          return;
        }

        /* INC/DEC rr ------------------------------------------------------ */
        if ((op & 0x0F) === 0x03) {
          const i = (op >> 4) & 3;
          this.setRR(i, (this.rr(i) + 1) & 0xFFFF);
          return;
        }
        if ((op & 0x0F) === 0x0B) {
          const i = (op >> 4) & 3;
          this.setRR(i, (this.rr(i) - 1) & 0xFFFF);
          return;
        }

        /* ADD HL,rr ------------------------------------------------------- */
        if ((op & 0x0F) === 0x09) {
          const i = (op >> 4) & 3;
          this.setRR(2, this.add16(this.rr(2), this.rr(i)));
          return;
        }

        /* LD rr,nn -------------------------------------------------------- */
        if ((op & 0x0F) === 0x01) {
          const i = (op >> 4) & 3;
          this.setRR(i, this.fetch16());
          return;
        }

        /* LD r,n ---------------------------------------------------------- */
        if (op !== 0x36 && (op & 0xC7) === 0x06) {
          const r = (op >> 3) & 7;
          this.w8p(r, this.fetch());
          return;
        }
      }

      switch (op) {
        case 0x00: break;
        case 0x02: this.wr(this.bc, this.a); break;
        case 0x0A: this.a = this.rd(this.bc); break;
        case 0x12: this.wr(this.de, this.a); break;
        case 0x1A: this.a = this.rd(this.de); break;
        case 0x22: { const nn = this.fetch16(); this.wr16(nn, this.rr(2)); break; }
        case 0x2A: { const nn = this.fetch16(); this.setRR(2, this.rd16(nn)); break; }
        case 0x32: { const nn = this.fetch16(); this.wr(nn, this.a); break; }
        case 0x3A: { const nn = this.fetch16(); this.a = this.rd(nn); break; }
        case 0x36:
          if (p) { const addr = this.idxAddr(); this.wr(addr, this.fetch()); }
          else this.wr(this.hl, this.fetch());
          break;

        case 0x07: this.rlca(); break;
        case 0x0F: this.rrca(); break;
        case 0x17: this.rla(); break;
        case 0x1F: this.rra(); break;
        case 0x27: this.daa(); break;
        case 0x2F: this.a ^= 0xFF; this.f = (this.f & (F_S | F_Z | F_PV | F_C)) | F_H | F_N | (this.a & (F_Y | F_X)); break;
        case 0x37: this.f = (this.f & (F_S | F_Z | F_PV)) | (this.f & (F_Y | F_X)) | F_C; break;
        case 0x3F: this.f = (this.f & (F_S | F_Z | F_PV)) | (this.f & (F_Y | F_X)) | ((this.f & F_C) ? F_H : F_C); break;

        case 0x08: { const a = this.a, f = this.f; this.a = this.a2; this.f = this.f2; this.a2 = a; this.f2 = f; break; }
        case 0xD9: {
          const b = this.b, c = this.c, d = this.d, e = this.e, h = this.h, l = this.l;
          this.b = this.b2; this.c = this.c2; this.d = this.d2; this.e = this.e2; this.h = this.h2; this.l = this.l2;
          this.b2 = b; this.c2 = c; this.d2 = d; this.e2 = e; this.h2 = h; this.l2 = l;
          break;
        }
        case 0xEB: { const d = this.d, e = this.e; this.d = this.h; this.e = this.l; this.h = d; this.l = e; break; }
        case 0xE3: { const v = this.rd16(this.sp); this.wr16(this.sp, this.rr(2)); this.setRR(2, v); break; }
        case 0xF9: this.sp = this.rr(2); break;
        case 0xE9: this.pc = this.rr(2); break;

        case 0xC5: case 0xD5: case 0xE5: case 0xF5:
          this.push16(this.qq((op >> 4) & 3));
          break;
        case 0xC1: case 0xD1: case 0xE1: case 0xF1:
          this.setQQ((op >> 4) & 3, this.pop16());
          break;

        case 0xC3: this.pc = this.fetch16(); break;
        case 0xCD: { const nn = this.fetch16(); this.push16(this.pc); this.pc = nn; break; }
        case 0xC9: this.pc = this.pop16(); break;

        case 0x10: { const e = s8(this.fetch()); this.b = (this.b - 1) & 0xFF; if (this.b) { this.pc = (this.pc + e) & 0xFFFF; this.cycles += 5; } break; }
        case 0x18: { const e = s8(this.fetch()); this.pc = (this.pc + e) & 0xFFFF; break; }

        case 0x20: case 0x28: case 0x30: case 0x38: {
          const e = s8(this.fetch());
          if (this.cond((op >> 3) & 3)) { this.pc = (this.pc + e) & 0xFFFF; this.cycles += 5; }
          break;
        }

        case 0xDB: { const n = this.fetch(); this.a = this.inPort((this.a << 8) | n); break; }
        case 0xD3: { const n = this.fetch(); this.outPort((this.a << 8) | n, this.a); break; }

        case 0xF3: this.iff1 = 0; this.iff2 = 0; break;
        case 0xFB: this.iff1 = 1; this.iff2 = 1; break;

        default:
          if (op >= 0xC0 && op <= 0xFF) {
            if (op === 0xC7 || op === 0xCF || op === 0xD7 || op === 0xDF ||
                op === 0xE7 || op === 0xEF || op === 0xF7 || op === 0xFF) {
              this.push16(this.pc); this.pc = op & 0x38; break;
            }
            if ((op & 0xC7) === 0xC0) { // RET cc
              if (this.cond((op >> 3) & 7)) { this.pc = this.pop16(); this.cycles += 6; }
              break;
            }
            if ((op & 0xC7) === 0xC2) { // JP cc,nn
              const nn = this.fetch16();
              if (this.cond((op >> 3) & 7)) this.pc = nn;
              break;
            }
            if ((op & 0xC7) === 0xC4) { // CALL cc,nn
              const nn = this.fetch16();
              if (this.cond((op >> 3) & 7)) { this.push16(this.pc); this.pc = nn; this.cycles += 7; }
              break;
            }
          }
          break;
      }
    }
  }

  Z80.FLAG = { S: F_S, Z: F_Z, Y: F_Y, H: F_H, X: F_X, PV: F_PV, N: F_N, C: F_C };
  Z80.PARITY = PARITY;
  Z80.s8 = s8;
  return { Z80, F_S, F_Z, F_Y, F_H, F_X, F_PV, F_N, F_C, PARITY, s8 };
});
