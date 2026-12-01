/* Assembler tests: node tests/asm.test.js */
const assert = require('assert');
const { assemble } = require('../js/assembler.js');
require('../js/assembler-encode.js');

function bytesOf(res, from, len) {
  return Array.from(res.image.slice(from, from + len));
}

let src = `
; simple loop
        org $8000
start:  ld hl,$9000
        ld bc,16
loop:   ld a,b
        ld (hl),a
        inc hl
        djnz loop
        halt
`;
let r = assemble(src);
assert.ok(r.ok, JSON.stringify(r.errors));
assert.strictEqual(r.entry, 0x8000);
assert.deepStrictEqual(bytesOf(r, 0x8000, 3), [0x21, 0x00, 0x90]);
assert.deepStrictEqual(bytesOf(r, 0x8003, 3), [0x01, 0x10, 0x00]);
assert.deepStrictEqual(bytesOf(r, 0x8006, 4), [0x78, 0x77, 0x23, 0x10]);
assert.strictEqual(r.image[0x800A], 0xFB, 'DJNZ offset');
assert.strictEqual(r.image[0x800B], 0x76, 'HALT');

// Labels, EQU, DB, DW, DS and expressions
src = `
        org $8100
count   equ 4
start:  ld b,count
        ld hl,table
        ld de,$8200
        ld bc,count*2
        ldir
        halt
table:  db 1,2,3,4
        dw $1234, start
        ds 3, $FF
        db "Hi",0
`;
r = assemble(src);
assert.ok(r.ok, JSON.stringify(r.errors));
assert.deepStrictEqual(bytesOf(r, 0x8100, 2), [0x06, 4]);
assert.strictEqual(r.symbolMap.get('count').value, 4);
assert.deepStrictEqual(bytesOf(r, 0x810E, 4), [1, 2, 3, 4]);
assert.deepStrictEqual(bytesOf(r, 0x8112, 4), [0x34, 0x12, 0x00, 0x81]);
assert.deepStrictEqual(bytesOf(r, 0x8116, 3), [0xFF, 0xFF, 0xFF]);
assert.deepStrictEqual(bytesOf(r, 0x8119, 3), [0x48, 0x69, 0]);

// Indexed and undocumented forms
src = `
        org $8000
        ld ix,$9000
        ld a,(ix+2)
        ld (ix+2),$5A
        ld ixh,5
        ld a,ixh
        rlc (ix+1),b
        res 3,(iy-1),a
        sll b
        im 0/1
        in (c)
        out (c),0
        halt
`;
r = assemble(src);
assert.ok(r.ok, JSON.stringify(r.errors));
const b = Array.from(r.image.slice(0x8000, 0x8000 + r.size));
assert.deepStrictEqual(b.slice(0, 4), [0xDD, 0x21, 0x00, 0x90]);
assert.deepStrictEqual(b.slice(4, 7), [0xDD, 0x7E, 0x02]);
assert.deepStrictEqual(b.slice(7, 11), [0xDD, 0x36, 0x02, 0x5A]);
assert.deepStrictEqual(b.slice(11, 14), [0xDD, 0x26, 0x05]);
assert.deepStrictEqual(b.slice(14, 16), [0xDD, 0x7C]);
assert.deepStrictEqual(b.slice(16, 20), [0xDD, 0xCB, 0x01, 0x00]);
assert.deepStrictEqual(b.slice(20, 24), [0xFD, 0xCB, 0xFF, 0x9F]);
assert.deepStrictEqual(b.slice(24, 26), [0xCB, 0x30]);
assert.deepStrictEqual(b.slice(26, 28), [0xED, 0x4E]);
assert.deepStrictEqual(b.slice(28, 30), [0xED, 0x70]);
assert.deepStrictEqual(b.slice(30, 32), [0xED, 0x71]);

// Immediate ALU, 16-bit ED arithmetic
src = `
        org $8000
        add a,5
        adc a,$10
        sub 3
        sbc a,1
        and $0F
        xor $FF
        or $80
        cp 9
        adc hl,bc
        sbc hl,de
        add ix,sp
        jp (ix)
`;
r = assemble(src);
assert.ok(r.ok, JSON.stringify(r.errors));
assert.deepStrictEqual(Array.from(r.image.slice(0x8000, 0x8000 + r.size)), [
  0xC6, 5, 0xCE, 0x10, 0xD6, 3, 0xDE, 1, 0xE6, 0x0F, 0xEE, 0xFF, 0xF6, 0x80, 0xFE, 9,
  0xED, 0x4A, 0xED, 0x52, 0xDD, 0x39, 0xDD, 0xE9
]);

// Error reporting
src = `org $8000\nfoo: ld a,\n`;
r = assemble(src);
assert.ok(!r.ok);
assert.ok(r.errors.length >= 1);

console.log('Assembler tests passed');
