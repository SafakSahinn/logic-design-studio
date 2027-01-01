// The OS machine (v4 phase C, track C1): a free-running RV32IM computer in one behavioural model, its device
// interface and memory maps, and its time-sliced runner; the Linux mode's built-in SBI and boot payload (E1). See docs/design/os-machine.md.
export { OsMachine, DATA_FILE_ADDRESS, DATA_FILE_HEADER, DATA_FILE_MAGIC } from './machine';
export type { OsMachineOptions, OsLoadResult, OsBootConfig, OsDataFile } from './machine';
export { BuiltinSbi, SBI_EXT, SBI_SPEC_VERSION, SBI_IMPL_ID, SBI_MEDELEG, SBI_MIDELEG } from './sbi';
export type { SbiHost } from './sbi';
export { parseLinuxImage, linuxImageProgram, linuxTree, linuxBootLayout, isElf, isInitramfs, LINUX_DEFAULT_BOOTARGS, LINUX_ISA_EXTENSIONS } from './linuxBoot';
export type { LinuxImageHeader, LinuxImageError, LinuxBootLayout, LinuxTreeOptions } from './linuxBoot';
export { OsRunner } from './runner';
export type { OsRunnerHost, OsRunnerOptions, OsRunStatus } from './runner';
export type { OsDevice, OsRegion, OsMachineContext, OsMemoryMap, OsProfile } from './device';
export { PROFILE_T, PROFILE_T_UART_IRQ, PROFILE_T_PLIC_SOURCES, LdsUart, UART_RXAV, UART_TXRDY } from './profileT';
export { PROFILE_V } from './profileV';
export { OsDisplay, OS_DISPLAY_BASE, OS_DISPLAY_SIZE, OS_DISPLAY_WIDTH, OS_DISPLAY_HEIGHT, OS_DISPLAY_ID, OS_DISPLAY_REG } from './display';
export { OsKeyboard, OS_KEYBOARD_BASE, OS_KEYBOARD_SIZE, OS_KEYBOARD_IRQ, OS_KEYBOARD_FIFO, OS_KEYBOARD_REG, OS_KEYBOARD_VALID, OS_KEYBOARD_DOWN, OS_KEYBOARD_LOST, hidUsageOf } from './keyboard';
export { OsAudio, OS_AUDIO_BASE, OS_AUDIO_SIZE, OS_AUDIO_IRQ, OS_AUDIO_FIFO, OS_AUDIO_ID, OS_AUDIO_REG, OS_AUDIO_DEFAULT_RATE, OS_AUDIO_MIN_RATE, OS_AUDIO_MAX_RATE, OS_AUDIO_CTRL_ON, OS_AUDIO_CTRL_IRQ, OS_AUDIO_UNDERRUN, OS_AUDIO_MUSIC, OS_AUDIO_MUSIC_PAUSED, OS_AUDIO_MUSIC_MAX } from './audio';
export type { OsMusic } from './audio';
export { OsSaveStore, OS_SAVE_BASE, OS_SAVE_SIZE, OS_SAVE_ID, OS_SAVE_REG, OS_SAVE_OP, OS_SAVE_ERROR, OS_SAVE_BLOCK_BYTES, OS_SAVE_NAME_BYTES, OS_SAVE_RECORD_BYTES, OS_SAVE_MAX_FILES, OS_SAVE_MAX_BYTES, saveNameOk } from './saveStore';
export type { OsMemoryView } from './saveStore';
export { osMachineGdbTarget, osMachineFreeRun, osMachineDebugTranslate } from './gdbTarget';
