# lds_v: OS makinesinde Zephyr, profil V

[English](README.md)

Logic Design Studio'nun **OS makinesi** parçası için, **profil V**'de (`docs/design/os-machine.md`,
`docs/design/profile-v-devices.md`) ağaç dışı bir [Zephyr](https://zephyrproject.org) kartı. Zephyr M kipinde
çalışır; görüntü RAM'e bağlanır ve makine onu oraya yükler (penceresindeki ELF yükle).

| Öge | Değer |
| --- | --- |
| İşlemci | tek RV32IMA hart, Zicsr, Zifencei, M kipi (C ve PMP yok); Zephyr'in atomik işlemleri A uzantısının AMO ve LR / SC komutlarıdır |
| RAM | 0x8000_0000, 16 MB (makinenin varsayılanı; daha büyük RAM özniteliği aynı görüntüyü çalıştırır) |
| Zamanlayıcı | 0x0200_0000'da CLINT: MTIME +0xBFF8, MTIMECMP +0x4000 (`riscv,machine-timer`) |
| Kesmeler | 0x0C00_0000'da PLIC (`sifive,plic-1.0.0`), 63 kaynak (GPIO kapısı 32..63'te), bağlam 0 = M |
| Konsol, kabuk | 0x1000_0000'da 16550A (`ns16550`), reg-shift 0, PLIC kaynağı 10, kesmeyle çalışır |
| Kapatma / yeniden başlatma | 0x0010_0000'da SiFive test bitiricisi (yeniden kullanılan `qemu_virt_riscv32` SoC'si üzerinden) |
| timebase-frequency | **10 MHz**, sabit |

Kart Zephyr'in `qemu_virt_riscv32` SoC'sini yeniden kullanır: profil V, QEMU virt ile aynı adreslerdedir ve o SoC'nin
yeniden başlatma ve kapatma işlevleri aynı test bitiricisini kullanır. Komut kümesi devicetree'den gelir
(`riscv,isa-extensions`), bu yüzden derleme `CONFIG_RISCV_ISA_EXT_A` (ve `CONFIG_ATOMIC_OPERATIONS_BUILTIN`) ile
`-march=rv32ima_zicsr_zifencei` kullanır: OS makinesinin yalın profil V çekirdeğinde A uzantısı vardır (misa.A).

**Zaman tabanı.** Zephyr'in saati 10 MHz'lik CLINT'tir. Makinenin zaman tabanı **10 MHz** olduğunda gerçek zamanı
tutar. *Komut çevrimleri* zaman tabanında (varsayılan) bir komut 100 ns sayılır ve WFI, en çok 1 s ötedeki bir
zamanlayıcı süresine MTIME'ı doğrudan atlatır (`k_msleep(500)` hiç zaman almaz); işi olmayan boştaki bir Zephyr bundan
çok daha uzak olan en uzun zaman aşımını kurar ve makine o zaman ana bilgisayarın saatiyle, MTIME 10 MHz'de ilerleyerek
uyur, böylece kabuk girdi beklerken `kernel uptime` gerçek kalır.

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
`philosophers`, kabuk örneği ve bu deponun `zephyr/samples/atomics` örneği) `tests/zephyr/elf` içine yeniden derler;
Windows'tan WSL'de çalıştırın: `wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` onları OS makinesinde arayüzsüz başlatır.

## Çalıştırma

Bir OS makinesi yerleştirin, bellek haritasını **profil V**, zaman tabanını **10 MHz** yapın, penceresini açın,
`zephyr.elf` dosyasını yükleyip başlatın. Kabuk örneği `uart:~$` gösterir; `help`, `kernel version`, `kernel uptime`,
`kernel thread list` deneyin. Varsayılan komut zaman tabanında Zephyr makine ne hızda çalışıyorsa o hızda çalışır ve
çalışma süresi yalnız boştayken saati izler.

`zephyr/samples/atomics` (uygulama olarak `<LDS deposu>/zephyr/samples/atomics` verilerek yukarıdaki gibi derlenir)
aynı öncelikte, her tikte zaman dilimiyle kesilen dört iş parçacığı çalıştırır; bunlar `atomic_inc` (AMOADD.W), bir
`atomic_cas` döngüsü (LR.W / SC.W) ve bir `k_spinlock` ile sayar, sonra toplamları ve her sayı tam çıkarsa
`atomics: PASS` yazar.

## Lisans

Kart dosyaları Zephyr gibi Apache-2.0'dır. `tests/zephyr/elf` içindeki hazır ELF'ler Zephyr (Apache-2.0) içerir;
bkz. `tests/zephyr/elf/NOTICE.md`.
