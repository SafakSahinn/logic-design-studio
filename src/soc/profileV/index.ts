// Profile V (v4 phase D, docs/design/profile-v-devices.md): the QEMU virt-like device set of the fast core, its
// test finisher, flat RAM and device tree (source text and DTB). Exported through 'src/soc'.
export {
  buildProfileV,
  PROFILE_V_DEFAULT_CONFIG,
  PROFILE_V_RAM_BASE,
  PROFILE_V_UART_IRQ,
  PROFILE_V_TIMEBASE_HZ,
  PROFILE_V_MAX_RAM,
} from './devices';
export type { ProfileVConfig, ProfileVDevice, ProfileVDeviceKind, ProfileVPlatform } from './devices';
export { TestFinisher, FINISHER_DEFAULT_BASE, FINISHER_SIZE, FINISHER_PASS, FINISHER_FAIL, FINISHER_RESET } from './finisher';
export type { FinisherEvent, FinisherKind } from './finisher';
export { FlatRam } from './flatRam';
export { GoldfishRtc, GOLDFISH_RTC_DEFAULT_BASE, GOLDFISH_RTC_SIZE, GOLDFISH_RTC_IRQ, GOLDFISH_RTC_REG } from './goldfishRtc';
export { profileVTree, profileVDts, profileVDtb, dtsText, dtEmpty, dtCells, dtStrings, dtRef, dtProp } from './devicetree';
export type { DtCell, DtValue, DtProperty, DtNode } from './devicetree';
export { fdtWrite, fdtRead, fdtFind, fdtCells, fdtStrings, fdtPhandles, fdtValueBytes, FDT_MAGIC } from './fdt';
export type { FdtBlob, FdtNode, FdtProperty, FdtReservation, FdtWriteOptions } from './fdt';
