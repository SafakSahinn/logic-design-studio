# isa-diff

Checks the RV32I description file (`src/isa/rv32i.json`) run through the table-driven code in `src/isa` against the
hand-written RV32IM tools in `src/soc/rv32im`:

1. disassembly of 200 000 targeted and random words (null for words that are not RV32I);
2. the disassembly of 30 000 of them assembles back to the same word;
3. `encode()` and `instructionSize()` of all 68 mnemonics on 408 000 random operand lists (same bytes, or both an error);
4. fence set letters, `%hi` / `%lo`, and a whole program through the generic assembler;
5. a 16-bit big-endian toy set (multi-word pc-relative expansions, aliases, byte order) and 8 malformed files.

```
npm run test:isa-diff
```
