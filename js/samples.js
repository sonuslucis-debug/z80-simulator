/* ==========================================================================
   SONUS LUCIS · Z80 SIMULATOR
   Built-in example programs. Every sample is ordinary Z80 source, assembled
   by js/assembler.js at load time — nothing here is pre-encoded.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Z80Samples = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const samples = [
    {
      id: 'gradient',
      name: 'Gradient ramp',
      note: 'Fills 24 KB of RAM with a rising byte pattern.',
      source: `; ------------------------------------------------------------------
; GRADIENT RAMP
; Writes a rising ramp into RAM from $A000 to $FFFF, then halts.
; Watch the memory field fill from the bottom upwards.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,$A000          ; first byte of the display area
loop:   ld (hl),l            ; store the low byte of the address
        inc hl               ; next address
        ld a,h
        or a                 ; reached $0000 yet?
        jr nz,loop
        halt
`
    },
    {
      id: 'diagonal',
      name: 'Diagonal weave',
      note: 'XORs the address halves into every byte from $9000.',
      source: `; ------------------------------------------------------------------
; DIAGONAL WEAVE
; Each byte is the XOR of its address halves, producing diagonal bands
; across the whole 28 KB field from $9000 to $FFFF.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,$9000
        ld bc,$7000          ; 28 KB
loop:   ld a,l
        xor h
        ld (hl),a
        inc hl
        dec bc
        ld a,b
        or c
        jr nz,loop
        halt
`
    },
    {
      id: 'hello',
      name: 'Hello, console',
      note: 'Writes text to I/O port $01 — see the Console tab.',
      source: `; ------------------------------------------------------------------
; HELLO, CONSOLE
; Sends a string to output port $01. Open the Console tab to read it.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,text
loop:   ld a,(hl)
        or a
        jr z,done
        out ($01),a
        inc hl
        jr loop
done:   halt

text:   db "HELLO FROM THE Z80",13,10
        db "SONUS LUCIS SIMULATOR",13,10,0
`
    },
    {
      id: 'fibonacci',
      name: 'Fibonacci bytes',
      note: 'Stores the first 64 Fibonacci numbers at $9000.',
      source: `; ------------------------------------------------------------------
; FIBONACCI BYTES
; The first 64 Fibonacci numbers, modulo 256, written to $9000.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,$9000
        ld b,0               ; F(n-2)
        ld c,1               ; F(n-1)
        ld e,64              ; count
loop:   ld (hl),b
        inc hl
        ld a,b
        add a,c
        ld b,c
        ld c,a
        dec e
        jr nz,loop
        halt
`
    },
    {
      id: 'sieve',
      name: 'Prime sieve',
      note: 'Sieve of Eratosthenes; primes stay lit at $9000.',
      source: `; ------------------------------------------------------------------
; PRIME SIEVE
; Marks the first 4 KB at $9000, then clears every composite. The primes
; remain as a dotted field you can inspect in the memory display.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,$9000
        ld bc,$1000
clear:  ld (hl),1
        inc hl
        dec bc
        ld a,b
        or c
        jr nz,clear

        ld hl,$9002          ; address of candidate 2
        ld d,2
outer:  ld a,(hl)
        or a
        jr z,next            ; composite, skip
        push hl
        ld b,0
        ld c,d
        add hl,bc            ; first multiple
inner:  ld (hl),0
        add hl,bc
        ld a,h
        cp $A0
        jr c,inner
        pop hl
next:   inc hl
        inc d
        ld a,d
        cp 91
        jr nz,outer
        halt
`
    },
    {
      id: 'spin',
      name: 'Spinning bits',
      note: 'Rotates 4 KB of pattern forever — good in SLOW mode.',
      source: `; ------------------------------------------------------------------
; SPINNING BITS
; Seeds a pattern at $9000, then rotates every byte once per pass,
; forever. Press SLOW and set a comfortable rate to watch it turn.
; ------------------------------------------------------------------
        org $8000

start:  ld hl,$9000
        ld bc,$1000
fill:   ld a,l
        xor h
        ld (hl),a
        inc hl
        dec bc
        ld a,b
        or c
        jr nz,fill

loop:   ld hl,$9000
        ld bc,$1000
rotate: ld a,(hl)
        rlca
        ld (hl),a
        inc hl
        dec bc
        ld a,b
        or c
        jr nz,rotate
        jr loop
`
    }
  ];

  function byId(id) {
    return samples.find((s) => s.id === id) || samples[0];
  }

  return { samples, byId };
});
