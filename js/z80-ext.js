/* ==========================================================================
   Z80 CPU core — CB / ED prefixes, block instructions, rotates, DAA.
   ========================================================================== */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Z80Ext = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const core = root.Z80Core || (typeof require === 'function' ? require('./z80.js') : null);
  const { Z80, F_S, F_Z, F_Y, F_H, F_X, F_PV, F_N, F_C, PARITY, s8 } = core;
  const P = Z80.prototype;

  /* ---- accumulator rotates --------------------------------------------- */
  P.rlca = function () {
    const c = this.a >> 7;
    this.a = ((this.a << 1) | c) & 0xFF;
    this.f = (this.f & (F_S | F_Z | F_PV)) | (this.a & (F_Y | F_X)) | (c ? F_C : 0);
  };
  P.rrca = function () {
    const c = this.a & 1;
    this.a = (this.a >> 1) | (c << 7);
    this.f = (this.f & (F_S | F_Z | F_PV)) | (this.a & (F_Y | F_X)) | (c ? F_C : 0);
  };
  P.rla = function () {
    const c = this.a >> 7;
    this.a = ((this.a << 1) | ((this.f & F_C) ? 1 : 0)) & 0xFF;
    this.f = (this.f & (F_S | F_Z | F_PV)) | (this.a & (F_Y | F_X)) | (c ? F_C : 0);
  };
  P.rra = function () {
    const c = this.a & 1;
    this.a = (this.a >> 1) | ((this.f & F_C) ? 0x80 : 0);
    this.f = (this.f & (F_S | F_Z | F_PV)) | (this.a & (F_Y | F_X)) | (c ? F_C : 0);
  };

  /* ---- CB rotate / shift ------------------------------------------------ */
  P.rot = function (kind, v) {
    let r, c;
    switch (kind) {
      case 0: c = v >> 7; r = ((v << 1) | c) & 0xFF; break;          // RLC
      case 1: c = v & 1; r = (v >> 1) | (c << 7); break;             // RRC
      case 2: c = v >> 7; r = ((v << 1) | ((this.f & F_C) ? 1 : 0)) & 0xFF; break; // RL
      case 3: c = v & 1; r = (v >> 1) | ((this.f & F_C) ? 0x80 : 0); break;        // RR
      case 4: c = v >> 7; r = (v << 1) & 0xFF; break;                // SLA
      case 5: c = v & 1; r = (v >> 1) | (v & 0x80); break;           // SRA
      case 6: c = v >> 7; r = ((v << 1) | 1) & 0xFF; break;          // SLL
      default: c = v & 1; r = v >> 1;                                // SRL
    }
    this.f = (r & (F_S | F_Y | F_X)) | (r === 0 ? F_Z : 0) | PARITY[r] | (c ? F_C : 0);
    return r;
  };

  P.bit = function (b, v, xy) {
    const set = v & (1 << b);
    this.f = (this.f & F_C) | F_H
      | (set ? (b === 7 ? F_S : 0) : (F_Z | F_PV))
      | (xy & (F_Y | F_X));
  };

  P.execCB = function (indexed) {
    let op, addr = 0;
    if (indexed) {
      const d = s8(this.fetch());
      const base = this.prefix === 0xDD ? this.ix : this.iy;
      addr = (base + d) & 0xFFFF;
      op = this.fetchM1();
      this.cycles = 23;
    } else {
      op = this.fetchM1();
      this.cycles = 8;
    }

    const reg = op & 7, kind = op & 0xC0, bit = (op >> 3) & 7;
    let val;
    if (indexed) {
      val = this.rd(addr);
    } else if (reg === 6) {
      val = this.rd(this.hl);
      this.cycles = kind === 0x40 ? 12 : 15;
    } else {
      val = this.r8(reg);
    }

    if (kind === 0x00) {
      const res = this.rot((op >> 3) & 7, val);
      if (indexed) {
        this.wr(addr, res);
        if (reg !== 6) this.w8(reg, res);
      } else this.w8(reg, res);
    } else if (kind === 0x40) {
      this.bit(bit, val, indexed ? (addr >> 8) : reg === 6 ? (this.hl >> 8) : val);
    } else if (kind === 0x80) {
      const res = val & ~(1 << bit);
      if (indexed) {
        this.wr(addr, res);
        if (reg !== 6) this.w8(reg, res);
      } else this.w8(reg, res);
    } else {
      const res = val | (1 << bit);
      if (indexed) {
        this.wr(addr, res);
        if (reg !== 6) this.w8(reg, res);
      } else this.w8(reg, res);
    }
  };

  /* ---- DAA, NEG, RRD, RLD ---------------------------------------------- */
  P.daa = function () {
    const oldA = this.a, wasN = this.f & F_N;
    let correction = 0;
    let carry = this.f & F_C;
    if ((this.f & F_H) || (!wasN && (oldA & 0x0F) > 9)) correction |= 0x06;
    if (carry || (!wasN && oldA > 0x99)) { correction |= 0x60; carry = F_C; }
    else carry = 0;

    const res = wasN ? (oldA - correction) & 0xFF : (oldA + correction) & 0xFF;
    const half = wasN
      ? ((oldA & 0x0F) < (correction & 0x0F) ? F_H : 0)
      : (((oldA & 0x0F) + (correction & 0x0F)) > 0x0F ? F_H : 0);

    this.a = res;
    this.f = (res & (F_S | F_Y | F_X)) | (res === 0 ? F_Z : 0)
      | wasN | half | carry | PARITY[res];
  };

  P.neg = function () {
    const v = this.a;
    this.a = 0;
    this.sub8(v);
  };

  P.rrd = function () {
    const t = this.rd(this.hl);
    const newA = (this.a & 0xF0) | (t & 0x0F);
    this.wr(this.hl, (t >> 4) | ((this.a & 0x0F) << 4));
    this.a = newA;
    this.f = (this.f & F_C) | (this.a & (F_S | F_Y | F_X)) | (this.a === 0 ? F_Z : 0) | PARITY[this.a];
  };
  P.rld = function () {
    const t = this.rd(this.hl);
    const newA = (this.a & 0xF0) | (t >> 4);
    this.wr(this.hl, ((t << 4) | (this.a & 0x0F)) & 0xFF);
    this.a = newA;
    this.f = (this.f & F_C) | (this.a & (F_S | F_Y | F_X)) | (this.a === 0 ? F_Z : 0) | PARITY[this.a];
  };

  /* ---- block transfers and compares ------------------------------------ */
  P.blockTransfer = function (step) {
    const v = this.rd(this.hl);
    this.wr(this.de, v);
    this.hl = (this.hl + step) & 0xFFFF;
    this.de = (this.de + step) & 0xFFFF;
    this.bc = (this.bc - 1) & 0xFFFF;
    const n = (v + this.a) & 0xFF;
    this.f = (this.f & (F_S | F_Z | F_C)) | (this.bc !== 0 ? F_PV : 0)
      | (n & F_X) | ((n & 0x02) ? F_Y : 0);
    return this.bc !== 0;
  };

  P.blockCompare = function (step) {
    const v = this.rd(this.hl);
    const res = (this.a - v) & 0xFF;
    this.hl = (this.hl + step) & 0xFFFF;
    this.bc = (this.bc - 1) & 0xFFFF;
    const half = ((this.a & 0x0F) < (v & 0x0F)) ? F_H : 0;
    const n = (res - (half ? 1 : 0)) & 0xFF;
    this.f = (this.f & F_C) | (res & F_S) | (res === 0 ? F_Z : 0) | half | F_N
      | (this.bc !== 0 ? F_PV : 0) | (n & F_X) | ((n & 0x02) ? F_Y : 0);
    return this.bc !== 0 && res !== 0;
  };

  P.blockIn = function (step) {
    const v = this.inPort(this.bc);
    this.wr(this.hl, v);
    this.b = (this.b - 1) & 0xFF;
    this.hl = (this.hl + step) & 0xFFFF;
    const k = v + ((this.c + step) & 0xFF);
    this.f = (this.b === 0 ? F_Z : 0) | (v & F_S) | (v & (F_Y | F_X))
      | (k > 0xFF ? (F_H | F_C) : 0)
      | (PARITY[(k & 7) ^ this.b] ? F_PV : 0) | F_N;
    return this.b !== 0;
  };

  P.blockOut = function (step) {
    const v = this.rd(this.hl);
    this.b = (this.b - 1) & 0xFF;
    this.outPort(this.bc, v);
    this.hl = (this.hl + step) & 0xFFFF;
    const k = v + this.l;
    this.f = (this.b === 0 ? F_Z : 0) | (v & F_S) | (v & (F_Y | F_X))
      | (k > 0xFF ? (F_H | F_C) : 0)
      | (PARITY[(k & 7) ^ this.b] ? F_PV : 0) | F_N;
    return this.b !== 0;
  };

  /* ---- ED prefix -------------------------------------------------------- */
  P.execED = function () {
    const op = this.fetchM1();
    this.cycles = 8;

    if ((op & 0xC7) === 0x40) { // IN r,(C)
      const r = (op >> 3) & 7;
      const v = this.inPort(this.bc);
      if (r !== 6) this.w8(r, v);
      this.f = (this.f & F_C) | (v & (F_S | F_Y | F_X)) | (v === 0 ? F_Z : 0) | PARITY[v];
      return;
    }
    if ((op & 0xC7) === 0x41) { // OUT (C),r
      const r = (op >> 3) & 7;
      this.outPort(this.bc, r === 6 ? 0 : this.r8(r));
      return;
    }
    if ((op & 0xC7) === 0x44) { this.neg(); return; }
    if ((op & 0xC7) === 0x45) { // RETN / RETI
      this.iff1 = this.iff2;
      this.pc = this.pop16();
      this.cycles = 14;
      return;
    }
    if ((op & 0xC7) === 0x46) { // IM 0/1/2
      const table = [0, 0, 1, 2, 0, 0, 1, 2];
      this.im = table[(op >> 3) & 7];
      return;
    }

    if ((op & 0xCF) === 0x43) { // LD (nn),rr
      const i = (op >> 4) & 3;
      const nn = this.fetch16();
      this.wr16(nn, this.rr(i));
      this.cycles = 20;
      return;
    }
    if ((op & 0xCF) === 0x4B) { // LD rr,(nn)
      const i = (op >> 4) & 3;
      const nn = this.fetch16();
      this.setRR(i, this.rd16(nn));
      this.cycles = 20;
      return;
    }
    if ((op & 0xCF) === 0x42) { // SBC HL,rr
      const i = (op >> 4) & 3;
      this.hl = this.sbc16(this.hl, this.rr(i));
      this.cycles = 15;
      return;
    }
    if ((op & 0xCF) === 0x4A) { // ADC HL,rr
      const i = (op >> 4) & 3;
      this.hl = this.adc16(this.hl, this.rr(i));
      this.cycles = 15;
      return;
    }

    switch (op) {
      case 0x47: this.i = this.a; break;                       // LD I,A
      case 0x4F: this.r = this.a; break;                       // LD R,A
      case 0x57:                                               // LD A,I
        this.a = this.i;
        this.f = (this.f & F_C) | (this.a & (F_S | F_Y | F_X))
          | (this.a === 0 ? F_Z : 0) | (this.iff2 ? F_PV : 0);
        break;
      case 0x5F:                                               // LD A,R
        this.a = this.r;
        this.f = (this.f & F_C) | (this.a & (F_S | F_Y | F_X))
          | (this.a === 0 ? F_Z : 0) | (this.iff2 ? F_PV : 0);
        break;
      case 0x67: this.rrd(); break;
      case 0x6F: this.rld(); break;

      case 0xA0: this.blockTransfer(1); break;                 // LDI
      case 0xA8: this.blockTransfer(-1); break;                // LDD
      case 0xB0:                                               // LDIR
        if (this.blockTransfer(1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;
      case 0xB8:                                               // LDDR
        if (this.blockTransfer(-1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;

      case 0xA1: this.blockCompare(1); break;                  // CPI
      case 0xA9: this.blockCompare(-1); break;                 // CPD
      case 0xB1:                                               // CPIR
        if (this.blockCompare(1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;
      case 0xB9:                                               // CPDR
        if (this.blockCompare(-1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;

      case 0xA2: this.blockIn(1); break;                       // INI
      case 0xAA: this.blockIn(-1); break;                      // IND
      case 0xB2:                                               // INIR
        if (this.blockIn(1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;
      case 0xBA:                                               // INDR
        if (this.blockIn(-1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;

      case 0xA3: this.blockOut(1); break;                      // OUTI
      case 0xAB: this.blockOut(-1); break;                     // OUTD
      case 0xB3:                                               // OTIR
        if (this.blockOut(1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;
      case 0xBB:                                               // OTDR
        if (this.blockOut(-1)) { this.pc = (this.pc - 2) & 0xFFFF; this.cycles = 21; }
        break;

      default:
        this.cycles = 8; // undefined ED opcodes behave as NOP
    }
  };

  return { ok: true };
});
