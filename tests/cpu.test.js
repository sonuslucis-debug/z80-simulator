/* Quick CPU smoke tests (Node): node tests/cpu.test.js */
const assert = require('assert');
const { Z80 } = require('../js/z80.js');
require('../js/z80-ext.js');

function run(bytes, opts = {}) {
  const mem = new Uint8Array(0x10000);
  bytes.forEach((b, i) => { mem[(opts.at || 0) + i] = b; });
  if (opts.pre) opts.pre(mem);
  const cpu = new Z80(mem);
  cpu.pc = opts.at || 0;
  cpu.sp = opts.sp || 0xFF00;
  let n = 0;
  while (!cpu.halted && n < (opts.limit || 100000)) { cpu.step(); n++; }
  return { cpu, mem, n };
}

// LD A,5 / LD B,3 / ADD A,B
let r = run([0x3E, 5, 0x06, 3, 0x80, 0x76]);
assert.strictEqual(r.cpu.a, 8, 'ADD A,B');

// Loop: LD A,0 / LD B,10 / loop: INC A / DJNZ loop / HALT
r = run([0x3E, 0, 0x06, 10, 0x3C, 0x10, 0xFD, 0x76]);
assert.strictEqual(r.cpu.a, 10, 'DJNZ loop');
assert.strictEqual(r.cpu.b, 0, 'DJNZ counter');

// CALL / RET: CALL sub / LD B,7 / HALT / sub: LD A,9 / RET
r = run([0xCD, 0x07, 0x00, 0x06, 7, 0x76, 0x00, 0x3E, 9, 0xC9]);
assert.strictEqual(r.cpu.a, 9, 'CALL/RET A');
assert.strictEqual(r.cpu.b, 7, 'CALL/RET continues');

// DAA: 9 + 8 = 17 BCD
r = run([0x3E, 0x09, 0xC6, 0x08, 0x27, 0x76]);
assert.strictEqual(r.cpu.a, 0x17, 'DAA');
assert.ok(!(r.cpu.f & 0x01), 'DAA no carry');

// 99 + 01 -> 00 carry
r = run([0x3E, 0x99, 0xC6, 0x01, 0x27, 0x76]);
assert.strictEqual(r.cpu.a, 0x00, 'DAA carry result');
assert.ok(r.cpu.f & 0x01, 'DAA carry flag');

// LDIR copy 4 bytes
r = run([0x21, 0x00, 0x02, 0x11, 0x00, 0x03, 0x01, 0x04, 0x00, 0xED, 0xB0, 0x76],
  { pre: (mem) => { [1, 2, 3, 4].forEach((v, i) => { mem[0x0200 + i] = v; }); } });
assert.deepStrictEqual(Array.from(r.mem.slice(0x0300, 0x0304)), [1, 2, 3, 4], 'LDIR');

// IX displacement: LD (IX+2),$5A / LD A,(IX+2)
r = run([0xDD, 0x21, 0x00, 0x90, 0xDD, 0x36, 0x02, 0x5A, 0xDD, 0x7E, 0x02, 0x76]);
assert.strictEqual(r.mem[0x9002], 0x5A, 'IX+d store');
assert.strictEqual(r.cpu.a, 0x5A, 'IX+d load');

// CB: SET 3,A / BIT 3,A
r = run([0x3E, 0x00, 0xCB, 0xDF, 0xCB, 0x5F, 0x76]);
assert.strictEqual(r.cpu.a, 8, 'CB SET 3,A');
assert.ok(!(r.cpu.f & 0x40), 'BIT with bit set clears Z');

// CB: RES 3,A
r = run([0x3E, 0x00, 0xCB, 0xDF, 0xCB, 0x9F, 0x76]);
assert.strictEqual(r.cpu.a, 0, 'CB RES 3,A');

// CP: A=5 CP 5 -> Z
r = run([0x3E, 5, 0xFE, 5, 0x76]);
assert.ok(r.cpu.f & 0x40, 'CP equal sets Z');
assert.ok(r.cpu.f & 0x02, 'CP sets N');

// 16-bit ADD: HL=0x1234 + BC=0x1111
r = run([0x21, 0x34, 0x12, 0x01, 0x11, 0x11, 0x09, 0x76]);
assert.strictEqual(r.cpu.hl, 0x2345, 'ADD HL,BC');

// JR forward/back
r = run([0x06, 3, 0x04, 0x05, 0x10, 0xFC, 0x76]);
assert.strictEqual(r.cpu.b, 0, 'DJNZ back');

// EX DE,HL
r = run([0x21, 0x34, 0x12, 0x11, 0x78, 0x56, 0xEB, 0x76]);
assert.strictEqual(r.cpu.hl, 0x5678, 'EX DE,HL');

// PUSH/POP AF
r = run([0x3E, 0x42, 0xF5, 0x3E, 0x00, 0xF1, 0x76]);
assert.strictEqual(r.cpu.a, 0x42, 'PUSH/POP AF');

console.log('CPU smoke tests passed');
