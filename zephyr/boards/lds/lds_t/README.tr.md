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
| ROM | 0x0000_0000, 64 KB: kod, salt okunur veri, `.data` görüntüsü; giriş (`__start`) 0'da, şablonun reset PC'sinde |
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
Kabuk örneği sığmaz: yaklaşık 100 KB ROM ister, şablonda olandan 35 KB fazla.

**Hız.** Şablon devresinde (derlenmiş çekirdek, başsız) Zephyr "Hello World!"e yaklaşık 10.000 çevrimde, yaklaşık bir
saniyede ulaşır. Orada bir uyku, uzunluğu kadar çevrime mal olur (WFI, MTIME süre sonuna varana dek bekler, çevrim
başına bir tık): `synchronization`'ın 500 ms'lik uykusu 500.000 çevrim, yaklaşık bir dakikadır. Profil T'deki OS
makinesinde aynı ELF'ler tam hızda çalışır; komut zaman tabanında WFI, MTIME'ı doğrudan süre sonuna atlatır.

## Derleme

`zephyr/boards/lds/lds_v/README.tr.md`'deki Zephyr çalışma alanı ve SDK, sonra:

```sh
west build -p always -b lds_t zephyr/samples/hello_world -- \
  -DBOARD_ROOT=<LDS deposu>/zephyr -DSOC_ROOT=<LDS deposu>/zephyr -DDTS_ROOT=<LDS deposu>/zephyr
```

ELF `build/zephyr/zephyr.elf`'tir. `tests/zephyr/build.sh` test ELF'lerini (`hello_world`, `synchronization`,
`philosophers`) `tests/zephyr/elf/lds_t` içine yeniden derler; Windows'ta WSL'de çalıştırın:
`wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` onları profil T'deki OS makinesinde başsız açar ve
`hello_world`'ü şablon devresinde açar (`LDS_ZEPHYR_TEMPLATE=full` orada `synchronization`'ı da çalıştırır).

## Çalıştırma

Şablonda: *RV32I + CSR / Kesmeler + UART Terminal + ROM Veri Kapısı* hazır devresini yerleştirin, `zephyr.elf`'i ona
yükleyin (Program, ELF yükle) ve saati çalıştırın; Terminal açılış satırını ve selamı gösterir. OS makinesinde: bellek
haritasını **profil T** yapın, penceresini açın, `zephyr.elf`'i yükleyin ve başlatın.

## Lisans

Kart ve SoC dosyaları Zephyr gibi Apache-2.0'dır. `tests/zephyr/elf/lds_t` içindeki hazır ELF'ler Zephyr içerir
(Apache-2.0); bkz. `tests/zephyr/elf/NOTICE.md`.
