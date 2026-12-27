# RV32IM işlemcide gdb ya da lldb ile hata ayıklama

[English](gdb.md)

Masaüstü uygulamasında RV32IM parçasının bir **GDB sunucusu** var. Bir hata ayıklayıcı ona TCP üzerinden bağlanır ve
işlemciyi yönetir: yazmaçlar, CSR'ler, bellek, durak noktaları, izleme noktaları, tek adım ve Ctrl-C. GDB uzak
protokolünü konuşan her hata ayıklayıcı çalışır: `riscv64-unknown-elf-gdb`, `riscv32-unknown-elf-gdb`,
`gdb-multiarch` ya da `lldb`. Web sürümünde soket olmadığı için bu denetim gösterilmez.

## 1. Sunucuyu başlat

1. RV32IM parçasını seç. Çalıştırma düğmelerinin altındaki **GDB sunucusu** kutusunu işaretle. Varsayılan bağlantı
   noktası 3333'tür. Değiştirmek istersen kutuyu işaretlemeden önce değiştir.
2. Durum satırında `127.0.0.1:3333 üzerinde gdb bekleniyor` yazar. Bir hata görürsen o bağlantı noktası kullanımdadır,
   başka birini seç.
3. Programı her zamanki gibi yükle ("ELF yükle…" ya da Assembler penceresi). ELF dosyasını sakla, çünkü hata
   ayıklayıcı sembolleri ve satır numaralarını ondan okur. Kaynak düzeyinde hata ayıklamak için `-g` ile derle.

Sunucu 127.0.0.1 üzerinde dinler, yani yalnız bu bilgisayar bağlanabilir. Uygulama geneli ağ ayarı (Telnet terminal
penceresindeki ayar) onu 0.0.0.0'a taşır. O zaman ağdaki başka makineler de bağlanabilir. Aynı anda yalnız bir hata
ayıklayıcı bağlı olabilir.

## 2. gdb ile bağlan

```
riscv64-unknown-elf-gdb program.elf
(gdb) target remote 127.0.0.1:3333
(gdb) break main
(gdb) continue
(gdb) info registers
(gdb) stepi
(gdb) x/4wx $sp
(gdb) watch counter        # onu yazan saklama komutundan önce durur
(gdb) detach
```

`gdb-multiarch` de aynı biçimde çalışır. gdb hedef tanımını sunucudan okur. Böylece makinenin RV32 olduğunu ve hangi
CSR'lerin bulunduğunu bilir (`info registers csr`, `p $mstatus`). `hbreak` donanım durak noktası koyar. `rwatch`
okumada, `awatch` her erişimde durur. Ctrl-C çalışan programı durdurur.

## 3. lldb ile bağlan

```
lldb program.elf
(lldb) gdb-remote 127.0.0.1:3333
(lldb) breakpoint set --name main
(lldb) continue
(lldb) register read
(lldb) stepi
(lldb) detach
```

Windows için LLVM kurulumu `lldb.exe` ile gelir (örneğin `C:\Program Files\LLVM\bin` içinde).

## 4. Nasıl davranır

- **Bağlanınca** işlemci durur. `detach` ile çalışmaya devam eder. `kill` onu durmuş bırakır.
- **continue** çekirdeği devrenin saatiyle çalıştırır: her yükselen kenarda bir komut. Bu yüzden benzetimin çalışıyor
  olması gerekir. Çevre birimleri programı hata ayıklayıcı yokken nasıl görüyorsa öyle görür. **stepi** bir komutu
  hemen yürütür, tıpkı paneldeki Adım düğmesi gibi. Saat duraklatılmışken de çalışır.
- **Durak ve izleme noktalarını** sunucu tutar, belleğe yazmaz. Bu yüzden ROM'da da çalışırlar. Bir izleme noktası,
  yükleme ya da saklama komutu *çalışmadan önce* durdurur, RISC-V hata ayıklama tetikleyicilerinin yaptığı gibi.
  Ardından gdb komutun üzerinden kendisi adım atar ve eski ile yeni değeri gösterir.
- gdb bağlıyken panel de çalışmaya devam eder. Paneldeki Duraklat düğmesi bir continue'yu durdurur (gdb SIGINT
  bildirir). Paneldeki durak noktaları da çekirdeği durdurur (gdb SIGTRAP bildirir).
- Bir `ebreak` ya da tuzak işleyicisi olmayan bir `ecall` SIGTRAP ile durur. Geçersiz bir komut SIGILL ile durur.
  Hizasız bir erişim SIGBUS, başarısız bir veri yolu erişimi SIGSEGV ile durur.
- Bellek okuma ve yazmaları işlemcinin veri yolundan geçer ama veri yolu izinde görünmez. Salt okunur bir bellek bir
  yazmayı reddedebilir, örneğin gdb'nin `load` komutunu.

## 4b. Tuvaldeki işlemci (RV32I şablonu)

**RV32I hata ayıklayıcı** penceresinde (menüde "RV32I hata ayıklayıcı…") masaüstünde aynı **GDB sunucusu** satırı
vardır. Hata ayıklayıcının tuvalde bulduğu işlemciye hizmet eder: RV32I şablonu, ayrıcalıklı türevi ya da parçaları
pencerede etiketlenmiş veya bağlanmış kendi işlemciniz (en az bir PC ve bir IMEM).

- gdb'den gelen bir paket tuvalin saatini duraklatır. Sunucu devrenin bir kopyasını çalıştırır ve her duruştan,
  adımdan ya da bellek yazımından sonra, `continue` sırasında da saniyede birkaç kez tuvalde gösterir. gdb devam
  ederken devreyi tuvalde çalıştırır ya da düzenlerseniz devam durur (gdb SIGINT bildirir) ve hata ayıklayıcı
  tuvalden sürer.
- Bellek: IMEM 0x0000_0000'da, DMEM 0x1000_0000'da. Yazımlar belleklerin içeriğine gider (gdb'nin `load` komutu
  çalışır); yazmaçlara, pc'ye ve CSR'lere yazılamaz, CSR'ler okunmaz.
- Programın sonu bildirilir: EXIT'e yazım çıkış kodu ile bir çıkış, işleyicisi olmayan bir tuzak (mtvec = 0) SIGTRAP
  (ecall, ebreak, kesme) ya da SIGILL (geçersiz komut) olarak.
- Ayrıcalıklı şablonda pc, PCU'nun getirme PC'sidir (FPC); bu yüzden bir kesme işleyicisindeki kesme noktası
  işleyicinin ilk komutundan önce durur (RV32IM parçasının çekirdeği de orada durur).

## 4c. OS makinesi ve üzerindeki Linux çekirdeği

OS makinesinin penceresinde de masaüstünde aynı **GDB sunucusu** satırı vardır. Bir `continue` makineyi kendi
hızında, kendi çalıştırıcısı üzerinde (bir devre saatine bağlı olmadan) çalıştırır; sunucu her komuttan önce kesme
ve izleme noktalarını denetler.

**Linux kipinde** bellek, QEMU'nun gdb sunucusunda olduğu gibi o anki adres uzayıdır: hart S ya da U kipindeyken ve
sayfalama açıkken bir adres hart'ın `satp` yazmacı üzerinden Sv32 ile çevrilir. Böylece hem çekirdek adresleri
(0xC000_0000 ve üstü) hem de çalışan sürecin kullanıcı adresleri okunur; eşlenmemiş bir sayfa hata olarak döner.
Çeviri yan etkisizdir (TLB'ye kayıt eklemez, A / D bitlerini kurmaz) ve sayfa izinlerine bakmaz; hata ayıklayıcı
çekirdekteyken bir kullanıcı sayfasını da okuyabilir. Sayfalama kapalıyken (satp Bare, açılışın başı) adres
fizikseldir.

`scripts/linux` görüntüleriyle çekirdekte hata ayıklama (`vmlinux` sembolleri ve DWARF bilgisini taşır):

```
lldb vmlinux
(lldb) gdb-remote 127.0.0.1:3333          # makine durur, genellikle arch_cpu_idle içinde
(lldb) breakpoint set --name do_sys_openat2
(lldb) continue                            # pencerede bir komut yazın, örneğin cat /proc/version
(lldb) frame variable                      # filename="/proc/version": satp üzerinden okunan kullanıcı işaretçisi
(lldb) memory read --format c --count 13 &linux_banner
(lldb) breakpoint delete --force
(lldb) detach                              # makine çalışmayı sürdürür
```

`riscv64-unknown-elf-gdb vmlinux` ile `target remote 127.0.0.1:3333` de aynı biçimde çalışır. Kesme noktası sanal
adres olan pc ile karşılaştırılır; `vmlinux` içindeki çekirdek sembolleri doğru yerde durur. İzleme noktaları da
sanal adres kullanır. Makine dururken onun için zaman geçmez: komut zaman tabanında konuk saati (MTIME) durur,
gerçek zamanlı tabanda da ilerletilmez; uzun bir duruştan sonra çekirdek bir zamanlayıcı kesmesi yağmuruna
uğramaz. Goldfish RTC ise ana bilgisayarın saatini izlemeyi sürdürür.

Görüntüler varsa `npm run test:linux-boot` bunların hepsini başsız denetler (`tests/linux-boot/gdb.ts`): bağlanma,
yazmaçlar ve satp, çekirdek adresindeki `linux_banner`, kabuk komutuyla tetiklenen `do_sys_openat2` kesme noktası
ve kullanıcı alanındaki dosya adı bağımsız değişkeni, Ctrl-C, ayrılma; ayrıca aynısı TCP üzerinden lldb ve
`vmlinux` ile.

## 5. Protokol desteği (araç yazanlar için)

Sunucunun protokol tarafı `src/gdb/stub.ts` içindedir. Şunları destekler: `qSupported` (PacketSize=4000,
QStartNoAckMode, qXfer:features:read, swbreak, hwbreak, vContSupported), `?`, `g`/`G`, `p`/`P`, `m`/`M`/`X`,
`c`/`C`, `s`/`S`, `vCont` (c, C, s, S, t), `Z0`-`Z4`/`z0`-`z4`, `k`, `vKill`, `D`, `qAttached`, `qC`,
`qfThreadInfo`, `qHostInfo`, `qProcessInfo` ve Ctrl-C (0x03). Yazmaçlar gdb'nin riscv uyarlamasındaki gibi
numaralanır: x0..x31 0..31, pc 32, CSR n ise 65 + n. Tek bir iş parçacığı vardır (kimlik 1) ve sunucu hepsi-dur
(all-stop) kipinde çalışır. Diğer paketlere boş yanıt döner.
