// SiFive GPIO0-compatible GPIO port (v4 leftovers, track O): the OS machine's pins to the circuit, with the pin and
// interrupt layout both of its profiles use. Exported through 'src/soc'.
export { SifiveGpio, SIFIVE_GPIO_SIZE, SIFIVE_GPIO_PINS, SIFIVE_GPIO_REG } from './sifiveGpio';
export { LDS_GPIO_BASE, LDS_GPIO_IRQ_BASE, LDS_EXT_IRQ_BASE, LDS_EXT_IRQS, LDS_PLIC_SOURCES } from './layout';
