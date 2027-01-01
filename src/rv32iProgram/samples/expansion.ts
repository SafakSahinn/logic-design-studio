// The expansion bus sample (samples.ts): drives the example peripheral of the "RV32I Expansion Bus Example" preset
// (src/presets/rv32i/expansionDemo.ts) in slot 0 of the expansion connector.
export const EXPANSION_C = String.raw`// Expansion Bus: talks to a peripheral built from standard parts (the EXP DEMO IC) on slot 0 of the
// expansion connector. Needs the "RV32I Expansion Bus Example" circuit (Presets, Processors).
//   slot 0, register 0 (0xF000_1000): LEDS   write bits 7:0 to the LED bar, read them back
//   slot 0, register 1 (0xF000_1004): TIMER  an 8-bit counter of clock cycles; a write loads it
#include "lds.h"

#define DEMO_LEDS EXP_REG(0, 0)
#define DEMO_TIMER EXP_REG(0, 1)

#ifdef LDS_TEST
#define STEP 20u
#else
#define STEP 1500u
#endif

int main(void) {
  puts("Expansion bus: slot 0");

  // A running light, twice: each store lights one LED; the load reads the register back from the peripheral
  for (unsigned int round = 0; round < 2; round++)
    for (unsigned int i = 0; i < 8; i++) {
      DEMO_LEDS = 1u << i;
      out(DEMO_LEDS);
      wait_cycles(STEP);
    }

  // The peripheral's timer counts clock cycles: load 0, wait, read it back
  DEMO_TIMER = 0;
  wait_cycles(100);
  unsigned int t = DEMO_TIMER;
  print("timer after 100 cycles: ");
  print_int((int)t);
  putchar('\n');

  // A slot with no peripheral on it reads 0
  print("slot 1 reads ");
  print_hex(expansion_read(1, 0));
  putchar('\n');

  expansion_write(0, 0, 0xA5u);
  out(DEMO_LEDS);
  return 0;
}
`;
