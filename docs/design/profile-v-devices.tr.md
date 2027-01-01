# Profil V aygıtları (v4 D aşaması, D2 işi) — özet

Ayrıntılar İngilizce belgede: [profile-v-devices.md](profile-v-devices.md).

Hızlı çekirdeğin profil V aygıt takımı (`lds-m-profile.tr.md` §7, QEMU `virt` benzeri). OS makinesi
(`src/soc/osMachine`) bu takımı kullanır. Kod: `src/soc/profileV/`, `src/soc/uart16550/`, `src/soc/rv32im/plic.ts`,
`src/soc/sifiveGpio/`. Testler: `npm run test:profile-v` ve `npm run test:os-gpio`.

## Bellek haritası

| Aygıt | Taban | Boyut | Modül | Kesme |
| --- | --- | --- | --- | --- |
| Test bitirici (`sifive,test0`) | `0x0010_0000` | `0x1000` | `TestFinisher` | - |
| RTC (`google,goldfish-rtc`) | `0x0010_1000` | `0x1000` | `GoldfishRtc` (bilgisayarın saati) | PLIC kaynağı 11 (alarmı) |
| CLINT (`sifive,clint0`) | `0x0200_0000` | `0x1_0000` | `Rv32imClint` | MSIP, MTIP |
| PLIC (`sifive,plic-1.0.0`) | `0x0C00_0000` | `0x40_0000` | `Rv32imPlic` | bağlam 0 MEIP, bağlam 1 SEIP |
| 16550A UART (`ns16550a`) | `0x1000_0000` | `0x100` | `Uart16550` | PLIC kaynağı 10 |
| GPIO portu (`sifive,gpio0`) | `0xF000_2000` | `0x1000` | `SifiveGpio` | PLIC kaynakları 32..63 (pin n = 32 + n) |
| Kesme girişleri (OS makinesinin IRQ0-7 pinleri) | - | - | `OsMachine.setIrqInputs` | PLIC kaynakları 24..31 |
| Ekran (OS makinesinin kendi aygıtı, aygıt ağacında yok) | `0x3000_0000` | `0x2_0000` | `OsDisplay` | - |
| Klavye (OS makinesinin kendi aygıtı, aygıt ağacında yok) | `0x1000_2000` | `0x1000` | `OsKeyboard` | PLIC kaynağı 12 |
| Ses çıkışı (OS makinesinin kendi aygıtı, aygıt ağacında yok) | `0x1000_3000` | `0x1000` | `OsAudio` ([os-machine-sound.tr.md](os-machine-sound.tr.md)) | PLIC kaynağı 13 (FIFO en çok yarı dolu); müzik yazmaçları `0x20` .. `0x2C`'de (§4.1) |
| Kayıt deposu (OS makinesinin kendi aygıtı, aygıt ağacında yok) | `0x1000_4000` | `0x1000` | `OsSaveStore` ([os-machine-sound.tr.md](os-machine-sound.tr.md) §5) | - |
| RAM | `0x8000_0000` | ayarlanır, en çok 64 MB | `FlatRam` | - |

## Kısaca

- **Kurulum**: `buildProfileV(id, ayarlar)` takımı kurar. Ayarlar: RAM boyutu, zaman tabanı (`external` ya da
  `instructions`), 10 MHz zaman tabanı frekansı, PLIC kaynak sayısı (63), GPIO açık/kapalı, UART ve RTC kesme
  numaraları, UART saati (`uartClockHz`) ve hızı (`uartBaud`, aygıt ağacının `current-speed`'i), `isa` (`"rv32ima"`), `mmu-type`, `bootargs`.
- **Çekirdek**: Linux dışı kipte M kipinde RV32IMA, Linux kipinde S ve U kipleriyle `RV32IMA_SU`.
- **Kesmeler**: aygıtlar PLIC kaynaklarını seviyeyle sürer (QEMU gibi). PLIC'in M bağlamı MEIP'i, S bağlamı SEIP'i
  sürer.
- **Bitirici**: geçti (0x5555), kaldı (0x3333, kod üst 16 bitte) ya da yeniden başlat (0x7777). Linux'ta `poweroff`
  ve `reboot` bunu kullanır (`reboot` önce SBI SRST'den geçer).
- **RTC**: bilgisayarın saatini nanosaniye olarak verir. Linux açılışta tarihi buradan alır (`date` artık 1970
  değil). Programın yazdığı saat fark olarak saklanır, sıfırlamada unutulur.
- **GPIO**: SiFive GPIO0 yazmaçlarıyla uyumlu 32 pin. Linux'un hazır `gpio-sifive` sürücüsü ve `gpiodetect`,
  `gpioset`, `gpioget`, `gpiomon` komutları çalışır. Profil T'de aynı adres ve kaynaklar geçerlidir. Devreyle
  eşzamanlama: `os-machine.md` §9.
- **UART**: 16 baytlık FIFO'lu tam 16550A, yongadaki zamanlamayla çalışır. Hat hızı `saat / (16 * bölen)`
  (3,6864 MHz saat, açılışta bölen 2 = 115200 baud); bir karakter başlangıç + 5..8 veri + eşlik + durdurma bitleri
  kadar sürer (115200 baud 8N1'de 86,8 µs). Gönderilen bayt, durdurma biti çıkınca terminale varır; LSR.THRE tutucu
  yazmaç (FIFO) boşken, LSR.TEMT kaydırma yazmacı da boşken 1 olur. Yazılan tuşlar hatta karakter süresinde birer
  birer gelir, akış denetimi yoktur: program zamanında okumazsa alıcı taşar (LSR.OE). Karakter zaman aşımı 4
  karakter süresidir. Sıfırlamadan sonra LCR 0'dır (5 bitlik karakter): program önce 8N1 kurmalıdır.
  `UartTerminalSession` onu terminal penceresine bağlar.
- **Aygıt ağacı**: `profileVTree` / `profileVDts` / `profileVDtb` takımdan aygıt ağacını üretir. Zephyr (`lds_v`
  kartı) ve Linux 6.18 bu ağaçla açılır.
- **PLIC uyumu**: RV32IM parçasının eski davranışı korunur (öncelikler 1'den başlar, eşit öncelikte küçük numara
  önce). Eski programlara görünen fark: dizilerin tamamı eşlenir, etkin olmayan kaynağın tamamlanması yok sayılır.
- **Test programı**: `toolchain/rv32i/lds-v.ld`, `crt0-v.S` ve `uart.c` en küçük profil V C çalışma ortamıdır;
  `build.json`'daki `v` hedefi budur.
