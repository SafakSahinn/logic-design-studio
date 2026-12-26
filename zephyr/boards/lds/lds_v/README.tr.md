# lds_v: OS makinesinde Zephyr, profil V

[English](README.md)

Logic Design Studio'nun **OS makinesi** parçası için, **profil V**'de (`docs/design/os-machine.md`,
`docs/design/profile-v-devices.md`) ağaç dışı bir [Zephyr](https://zephyrproject.org) kartı. Zephyr M kipinde
çalışır; görüntü RAM'e bağlanır ve makine onu oraya yükler (penceresindeki ELF yükle).

| Öge | Değer |
| --- | --- |
| İşlemci | tek RV32IM hart, Zicsr, Zifencei, M kipi (A, C ve PMP yok); atomik işlemler Zephyr'in C gerçeklemesine düşer |
| RAM | 0x8000_0000, 16 MB (makinenin varsayılanı; daha büyük RAM özniteliği aynı görüntüyü çalıştırır) |
| Zamanlayıcı | 0x0200_0000'da CLINT: MTIME +0xBFF8, MTIMECMP +0x4000 (`riscv,machine-timer`) |
| Kesmeler | 0x0C00_0000'da PLIC (`sifive,plic-1.0.0`), 32 kaynak, bağlam 0 = M |
| Konsol, kabuk | 0x1000_0000'da 16550A (`ns16550`), reg-shift 0, PLIC kaynağı 10, kesmeyle çalışır |
| Kapatma / yeniden başlatma | 0x0010_0000'da SiFive test bitiricisi (yeniden kullanılan `qemu_virt_riscv32` SoC'si üzerinden) |
| timebase-frequency | **10 MHz**, sabit |

Kart Zephyr'in `qemu_virt_riscv32` SoC'sini yeniden kullanır: profil V, QEMU virt ile aynı adreslerdedir ve o SoC'nin
yeniden başlatma ve kapatma işlevleri aynı test bitiricisini kullanır. Komut kümesi devicetree'den gelir
(`riscv,isa-extensions`), bu yüzden derleme `-march=rv32im_zicsr_zifencei` ile yapılır. OS makinesinin çekirdeği A
uzantısıyla çalıştığında oraya `"a"` eklenmelidir.

**Zaman tabanı.** Zephyr'in saati 10 MHz'lik CLINT'tir. Gerçek zamanı korumak için makinenin zaman tabanını **10 MHz**
yapın. *Komut çevrimleri* zaman tabanında bir komut 100 ns sayılır ve WFI, MTIME'ı doğrudan bir sonraki zamanlayıcı
süresine atlatır; işi olmayan boştaki bir Zephyr en uzun zaman aşımını kurar (1 ms'lik 2^31 tik, yaklaşık 25 gün), bu
yüzden orada sistem her girdi beklediğinde çalışma süresi (uptime) bu kadar atlar.

## Derleme

Linux ya da WSL'de, bir Zephyr çalışma alanı ve Zephyr SDK ile (Zephyr v4.5.1 ve SDK 1.0.1 ile denendi: minimal paket
ve `riscv64-zephyr-elf` araç zinciri, Python 3.14, pip'ten CMake ve Ninja):

```sh
python3 -m venv ~/zephyrproject/.venv && . ~/zephyrproject/.venv/bin/activate
pip install west cmake ninja
git clone --depth 1 -b v4.5.1 https://github.com/zephyrproject-rtos/zephyr ~/zephyrproject/zephyr
pip install -r ~/zephyrproject/zephyr/scripts/requirements-base.txt
cd ~/zephyrproject && west init -l zephyr          # `west update` gerekmez: hiçbir modül kullanılmıyor
# SDK: zephyr-sdk-1.0.1_linux-x86_64_minimal.tar.xz ~ içine açılır, sonra
#   toolchain_gnu_linux-x86_64_riscv64-zephyr-elf.tar.xz ~/zephyr-sdk-1.0.1/gnu içine açılır,
#   ~/zephyr-sdk-1.0.1/hosttools/zephyr-sdk-x86_64-hosttools-standalone-0.10.sh -y -d ~/zephyr-sdk-1.0.1/hosttools (dtc),
#   cmake -P ~/zephyr-sdk-1.0.1/cmake/zephyr_sdk_export.cmake

west build -p always -b lds_v zephyr/samples/hello_world -- -DBOARD_ROOT=<LDS deposu>/zephyr
```

ELF `build/zephyr/zephyr.elf` dosyasıdır. `tests/zephyr/build.sh` test ELF'lerini (`hello_world`, `synchronization`,
`philosophers`, kabuk örneği) `tests/zephyr/elf` içine yeniden derler; Windows'tan WSL'de çalıştırın:
`wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` onları OS makinesinde arayüzsüz başlatır.

## Çalıştırma

Bir OS makinesi yerleştirin, bellek haritasını **profil V**, zaman tabanını **10 MHz** yapın, penceresini açın,
`zephyr.elf` dosyasını yükleyip başlatın. Kabuk örneği `uart:~$` gösterir; `help`, `kernel version`, `kernel uptime`,
`kernel thread list` deneyin.

## Lisans

Kart dosyaları Zephyr gibi Apache-2.0'dır. `tests/zephyr/elf` içindeki hazır ELF'ler Zephyr (Apache-2.0) içerir;
bkz. `tests/zephyr/elf/NOTICE.md`.
