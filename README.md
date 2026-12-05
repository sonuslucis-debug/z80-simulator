# Z80 Simulator

A small, exact Z80 machine for writing and watching real assembly — built for
the desktop by [Sonus Lucis](https://github.com/sonuslucis-debug).

![Z80 Simulator](assets/icon.png)

## What it does

- Assembles Z80 source locally to real machine code and runs it in a full
  64 KB memory model.
- Accepts standard Z80 syntax plus source written for the classic Spectrum
  assemblers: **Laser Genius**, **HiSoft Devpac / GENS** and **Picturesque**.
  The syntax can be picked by hand or detected from the file.
- Implements the documented instruction set and the undocumented forms —
  `SLL`/`SLI`, `IXH`/`IXL`/`IYH`/`IYL`, DDCB register destinations,
  `IM 0/1`, `IN F,(C)` and `OUT (C),0`.
- Shows all registers as live bit patterns with fixed-position decimal and
  hex readouts, the flag register, the address and data buses, and a
  scrollable stack window that follows SP.
- Draws the whole address space as a one-pixel-per-byte field, with an
  adjustable (and lockable) ROM/RAM split. Hovering magnifies the surrounding
  bytes in a hex-editor lens; clicking opens a full byte editor with live hex
  or decimal entry.
- Runs at full speed, at a settable slow speed, or one assembly line at a
  time, with breakpoints and a disassembly view.
- Switches every address and value readout between hexadecimal and
  fixed-width decimal.
- Ships in light and dark themes.

## Download

[Download the latest release](https://github.com/sonuslucis-debug/z80-simulator/releases/latest)
— a single portable executable for Windows 10 and 11 (64-bit). No installer
is required.

> **Windows SmartScreen:** the executable is not code-signed, so the first
> launch may show *Windows protected your PC*. Choose **More info**, then
> **Run anyway**. The SHA-256 hash of each build is listed in its release notes.

## Run from source

The simulator can also be run from source:

```sh
npm install
npm start
```

To build the portable executable:

```sh
npm run dist
```

The result is written to `dist/`.

## Using it

| Action | Shortcut |
| --- | --- |
| Run / pause | `F5` |
| Step one assembly line | `F8` |
| Step one instruction | `F10` |
| Toggle a breakpoint | `F9` |
| Assemble and load | `Ctrl` + `Enter` |
| Open a source file | `Ctrl` + `O` |
| Save the source | `Ctrl` + `S` |

The **Load** and **Save** buttons use native file dialogs in the desktop
build. Dragging a file onto the window also works.

## Project layout

```
index.html            Application shell and panels
css/                  House style themes and application layout
js/z80.js             CPU core
js/z80-ext.js         CB/ED prefixes, block operations and undocumented forms
js/assembler.js       Dialect-aware assembler front end
js/assembler-encode.js Instruction encoder
js/dialects.js        Genius, GENS and Picturesque preprocessing
js/disassembler.js    Disassembly view
js/app.js             Editor, run loop and panel rendering
electron/             Desktop wrapper and native file dialogs
tests/                Node test suites
build/                Application icons used by electron-builder
```

## Tests

```sh
npm test
```

This runs the CPU smoke tests, assembler tests and Spectrum dialect tests.

## Credits

Concept, design and testing by **Sonus Lucis**. Programming by **DeepSeek
V4.1 Flash Free**, an AI agent working in [OpenCode](https://opencode.ai).

References: the Zilog *Z80 CPU User Manual*, Sean Young's *The Undocumented
Z80 Documented*, and the Laser Genius, HiSoft Devpac and Picturesque
assembler manuals.

Z80 is a trademark of Zilog, Inc. This is an independent, non-commercial
simulator, not affiliated with or endorsed by Zilog.

## Licence

MIT — see [LICENSE](LICENSE).
