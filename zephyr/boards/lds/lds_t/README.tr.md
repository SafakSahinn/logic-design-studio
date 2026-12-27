# lds_t: RV32I şablonunda Zephyr, profil T

[English](README.md)

Logic Design Studio'nun **RV32I şablonu** için, **LDS-M profil T**'de (`docs/design/lds-m-profile.md`) ağaç dışı bir
[Zephyr](https://zephyrproject.org) kartı: **ROM veri kapısı** seçeneği açık ayrıcalıklı sürüm (*RV32I + CSR / Kesmeler + UART
Terminal + ROM Veri Kapısı* hazır devresindeki gibi) ve aynı bellek haritasına sahip, profil T'deki **OS
makinesi**. Zephyr M kipinde doğrudan ROM'dan çalışır (XIP); salt okunur verisi ROM'da kalır, `.data` görüntüsü
açılışta ROM veri kapısı üzerinden oradan RAM'e kopyalanır.

| Öge | Değer |
| --- | --- |
| İşlemci | tek RV32I hart, Zicsr, Zifencei, yalnız M kipi (M, A ve C uzantısı, PMP yok); çarpma, bölme ve atomik işlemler libgcc'den ve Zephyr'in C yedeklerinden gelir |
| ROM | 0x0000_0000, 64 KB (`lds_t/lds_t/rom128` çeşidinde 128 KB): kod, salt okunur veri, `.data` görüntüsü; giriş (`__start`) 0'da, şablonun reset PC'sinde |
| RAM | 0x1000_0000, 64 KB |
| Zamanlayıcı | şablonun MMIO yazmaçları: MTIME 0xF000_0020'de, MTIMECMP 0xF000_0028'de (`riscv,machine-timer`, mcause 7) |
| Kesmeler | kesme denetleyicisi yok: hart'ın kendi zamanlayıcı, yazılım ve dış hatları (`riscv,cpu-intc`) |
| Konsol | genişleme yuvası 0'daki LDS UART (0xF000_1000: +0 DATA, +4 STATUS), yoklamayla (`lds,uart`, `zephyr/dts/bindings`) |
| Kapatma / yeniden başlatma | şablonun EXIT yazmacına (0xF000_0010) yazma: şablon durur; reset yazmacı yok |
| timebase-frequency | **1 MHz**: MTIME komut çevrimlerini sayar, bir komut 1 us sayılır |

Kart kendi SoC'sini (`zephyr/soc/lds/lds_t`: Kconfig, UART sürücüsü `uart_lds.c`, kapatma) ve UART'ın devicetree
bağlamasını (`zephyr/dts/bindings/serial/lds,uart.yaml`) getirir. Komut kümesi devicetree'den gelir
(`riscv,isa-extensions = "i", "zicsr", "zifencei"`), derleme `-march=rv32i_zicsr_zifencei` ile yapılır.

**Neler sığıyor.** `hello_world` (16 KB ROM), `synchronization` ve `philosophers` (yaklaşık 20 KB) rahatça sığar.
Kabuk örneği yaklaşık 100 KB ROM (100.416 bayt; 13 KB RAM) ister, 64 KB'tan fazla: aynı kartın 128 KB ROM'lu çeşidi
**`lds_t/lds_t/rom128`** (`lds_t_lds_t_rom128.dts`) için derlenir, şablonun 128 KB ROM seçeneği (`romKb`) bunu verir.
ROM veri kapılı iki hazır devrenin ROM'u da 128 KB'tır, her lds_t ELF'i onlarda çalışır; OS makinesinde bir rom128
derlemesi için ROM boyutunu 128 KB yapın.

**Hız.** Şablon devresinde (derlenmiş çekirdek, başsız) Zephyr "Hello World!"e yaklaşık 10.000 çevrimde, yaklaşık bir
saniyede (yüklü bir makinede 2-3 s), kabuğun istemine yaklaşık 67.000 çevrimde, 15 s kadarda ulaşır; Terminal'e
yazılan bir komut (`kernel version`) yaklaşık 37.000 çevrim, 6 s kadar sonra yanıtlanır (kabuğun UART arka ucu her
10 ms'de, 10.000 çevrimde bir yoklar). Orada bir uyku, uzunluğu kadar çevrime mal olur (WFI, MTIME süre sonuna varana dek bekler, çevrim
başına bir tık): `synchronization`'ın 500 ms'lik uykusu 500.000 çevrim, yaklaşık bir dakikadır. Profil T'deki OS
makinesinde aynı ELF'ler tam hızda çalışır; komut zaman tabanında WFI, MTIME'ı doğrudan süre sonuna atlatır.

## Derleme

`zephyr/boards/lds/lds_v/README.tr.md`'deki Zephyr çalışma alanı ve SDK, sonra:

```sh
west build -p always -b lds_t zephyr/samples/hello_world -- \
  -DBOARD_ROOT=<LDS deposu>/zephyr -DSOC_ROOT=<LDS deposu>/zephyr -DDTS_ROOT=<LDS deposu>/zephyr
```

Kabuk için 128 KB'lık çeşit: `-b lds_t/lds_t/rom128 zephyr/samples/subsys/shell/shell_module`.

ELF `build/zephyr/zephyr.elf`'tir. `tests/zephyr/build.sh` test ELF'lerini (`hello_world`, `synchronization`,
`philosophers` ve çeşit için `shell`) `tests/zephyr/elf/lds_t` içine yeniden derler; Windows'ta WSL'de çalıştırın:
`wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` onları profil T'deki OS makinesinde başsız açar (kabuğu
128 KB ROM ile: `help`, `kernel version`, `kernel uptime` yazılarak) ve şablon devresinde `hello_world`'ü ve kabuğu
(istemi ve `kernel version`) açar (`LDS_ZEPHYR_TEMPLATE=full` orada `synchronization`'ı da çalıştırır).

## Çalıştırma

Şablonda: *RV32I + CSR / Kesmeler + UART Terminal + ROM Veri Kapısı* hazır devresini yerleştirin, `zephyr.elf`'i ona
yükleyin (Program, ELF yükle) ve saati çalıştırın; Terminal açılış satırını ve selamı gösterir. OS makinesinde: bellek
haritasını **profil T** yapın, penceresini açın, `zephyr.elf`'i yükleyin ve başlatın.

## Lisans

Kart ve SoC dosyaları Zephyr gibi Apache-2.0'dır. `tests/zephyr/elf/lds_t` içindeki hazır ELF'ler Zephyr içerir
(Apache-2.0); bkz. `tests/zephyr/elf/NOTICE.md`.
