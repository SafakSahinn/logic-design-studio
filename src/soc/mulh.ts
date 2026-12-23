// High 32 bits of 32 x 32-bit products (RISC-V mulh*, Nios II mulx*), exactly and without BigInt: the unsigned
// product from 16-bit limbs (each partial product and sum stays below 2^53), the signed ones from it by subtracting
// the other operand for each negative operand (mod 2^32). Results are unsigned; callers store them with `| 0`.

/** High word of the unsigned product of two unsigned 32-bit values */
export function mulhu32(a: number, b: number): number {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
  const p01 = a0 * b1;
  const p10 = a1 * b0;
  const mid = ((a0 * b0) >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
  return (a1 * b1 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
}

/** High word of the signed product of two signed 32-bit values */
export function mulhs32(a: number, b: number): number {
  return (mulhu32(a >>> 0, b >>> 0) - (a < 0 ? b >>> 0 : 0) - (b < 0 ? a >>> 0 : 0)) >>> 0;
}

/** High word of a signed 32-bit value times an unsigned one */
export function mulhsu32(a: number, b: number): number {
  return (mulhu32(a >>> 0, b >>> 0) - (a < 0 ? b >>> 0 : 0)) >>> 0;
}
