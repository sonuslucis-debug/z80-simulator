/* Spectrum dialect tests: node tests/dialect.test.js */
const assert = require('assert');
const Dialects = require('../js/dialects.js');
const { assemble } = require('../js/assembler.js');

function bytesOf(res) {
  const out = [];
  for (const seg of res.segments) for (const b of seg.bytes) out.push(b);
  return out;
}

/* ---- detection -------------------------------------------------------- */
assert.strictEqual(Dialects.detect('COND 1\nENDC\nORG #8000').id, 'genius');
assert.strictEqual(Dialects.detect('NSUB MAC\nENDM\nORG #8000\nENT start').id, 'gens');
assert.strictEqual(Dialects.detect('0010 ORG #8000\n0020 LD A,1').id, 'picturesque');
assert.strictEqual(Dialects.detect('ORG $8000\nstart: LD A,1').id, 'standard');

/* ---- Laser Genius ----------------------------------------------------- */
let r = assemble(`
        ORG #8000
flag:   EQU 1
start:  LD A,#41
        CALL #BB5A
        DEFB "Hi\\13\\10"
        DW start
        DS 2
        COND flag
        LD B,2
        ELSE
        LD B,3
        ENDC
cnt:    DEFL 3
        *WHILE cnt>0
        DEFB cnt
cnt:    DEFL cnt-1
        *ENDW
        END
`, { dialect: 'genius' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.strictEqual(r.entry, 0x8000);
assert.deepStrictEqual(bytesOf(r), [
  0x3E, 0x41, 0xCD, 0x5A, 0xBB, 0x48, 0x69, 0x0D, 0x0A,
  0x00, 0x80, 0x00, 0x00, 0x06, 0x02, 0x03, 0x02, 0x01
]);

/* ---- HiSoft Devpac / GENS -------------------------------------------- */
r = assemble(`
        ORG #8000
start   LD A,#41
        DEFB #48,#69
        DEFW start
        IF 1
        LD B,2
        ELSE
        LD B,3
        END
        ENT start
`, { dialect: 'gens' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.strictEqual(r.entry, 0x8000, 'ENT resolves a forward label');
assert.deepStrictEqual(bytesOf(r), [0x3E, 0x41, 0x48, 0x69, 0x00, 0x80, 0x06, 0x02]);

// GENS expressions are evaluated strictly left to right.
r = assemble(`        ORG #8000\n        LD A,4+5*3-8\n`, { dialect: 'gens' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.deepStrictEqual(bytesOf(r), [0x3E, 19]);

// GENS macros use =0, =1 ... for their parameters.
r = assemble(`
        ORG #8000
MOVE    MAC
        LD HL,=0
        LD DE,=1
        LD BC,=2
        LDIR
        ENDM
        MOVE #4000,#4001,10
`, { dialect: 'gens' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.deepStrictEqual(bytesOf(r), [
  0x21, 0x00, 0x40, 0x11, 0x01, 0x40, 0x01, 0x0A, 0x00, 0xED, 0xB0
]);

/* ---- Picturesque ------------------------------------------------------ */
r = assemble(`
0010 ORG #8000
0020 START LD A,#41
0030 DEFB "OK"
0040 END
`, { dialect: 'picturesque' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.strictEqual(r.entry, 0x8000);
assert.deepStrictEqual(bytesOf(r), [0x3E, 0x41, 0x4F, 0x4B]);

/* ---- Genius macros and line mapping ---------------------------------- */
r = assemble(`
        ORG #8000
exg:    MACRO \\p1, \\p2
        PUSH \\p1
        PUSH \\p2
        POP \\p1
        POP \\p2
        ENDM
        \\exg BC,DE
`, { dialect: 'genius' });
assert.ok(r.ok, JSON.stringify(r.errors));
assert.deepStrictEqual(bytesOf(r), [0xC5, 0xD5, 0xC1, 0xD1]);

r = assemble(`
        ORG #8000
m:      MACRO
        NOP
        NOP
        ENDM
        \\m
`, { dialect: 'genius' });
assert.ok(r.ok, JSON.stringify(r.errors));
const nops = r.lines.filter((p) => p.mnemonic === 'nop');
assert.strictEqual(nops.length, 2);
assert.strictEqual(nops[0].lineNo, 7, 'expanded lines map back to the invocation line');
assert.strictEqual(nops[1].lineNo, 7);

console.log('Dialect tests passed');
