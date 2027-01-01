# OS makinesi (v4 C aşaması, C1 işi) — özet

Ayrıntılar İngilizce belgede: [os-machine.md](os-machine.md).

Durum: profil T ve profil V için uygulandı. Arka plan: [v4-os-platform.tr.md](v4-os-platform.tr.md) (İngilizce belgede
§3.1) ve profil: [lds-m-profile.tr.md](lds-m-profile.tr.md) (§1, 2. karar: hızlı çekirdek platformu yeni bir parça;
RV32IM parçası öğretim parçası olarak kalıyor; makinenin başka parçalara bağlanması sonraya bırakıldı).

## 1. Nedir?

Tek bir parça, **OS makinesi** (`src/parts/osMachine`), bütün bir bilgisayarı tek bir davranışsal modelde
(`src/soc/osMachine`) tutuyor: `Rv32imCore` (RV32IM + Zicsr + Zifencei, M kipi; profil V'de RV32IMA:
`OsProfile.atomics`), düz bir ROM ve RAM, makine zamanlayıcısı (`Rv32imClint`), PLIC (`Rv32imPlic`, kesme denetleyicisi)
ve kendi terminaline bağlı bir UART. Devrenin saatiyle çalışmıyor: penceresi onu başlatıyor ve bilgisayarın izin
verdiği hızda koşuyor. Uçları (GPIO giriş, GPIO çıkış, IRQ0-7) onu bir SiFive GPIO0 kapısı ve PLIC üzerinden devrenin
geri kalanına bağlıyor (§9).

| Dosya | İçerik |
| --- | --- |
| `src/soc/osMachine/device.ts` | aygıt arayüzü (`OsDevice`), aygıtlara verilen makine bağlamı (`OsMachineContext`), bellek haritası tipleri (`OsRegion`, `OsMemoryMap`, `OsProfile`) |
| `src/soc/osMachine/machine.ts` | `OsMachine`: veri yolu, program yükleme, sıfırlama, konsol, zaman tabanı, `run(n)` |
| `src/soc/osMachine/profileT.ts` | `PROFILE_T`: şablonla uyumlu harita ve aygıtları (MMIO yazmaçları, LDS UART, boş genişleme yuvaları) |
| `src/soc/osMachine/profileV.ts` | `PROFILE_V`: D2 işinin aygıtlarından (`src/soc/profileV`, `src/soc/uart16550`) kurulan, QEMU virt benzeri harita |
| `src/soc/osMachine/runner.ts` | `OsRunner`: zaman dilimleriyle serbest çalışma, WFI uykusu, gerçek zamanlı MTIME, hız göstergesi, GDB sunucusu için bir geçit |
| `src/soc/osMachine/gdbTarget.ts` | makinedeki GDB sunucusunun hedefi (C3 işinin `Rv32imGdbTarget`'ı ve yürütücü üzerinde serbest çalışma) |
| `src/parts/osMachine/` | parça: durum, çalışma zamanı nesneleri, gövde, pencere, öznitelik satırı, GDB sunucusu, yerel ayarlar (en, tr) |
| `tests/os-machine/` | `npm run test:os-machine`; `gui.mjs`: üretim masaüstü derlemesinde tıklama denetimi (önce `npm run build`) |

## 2. Veri yolu

`OsMachine.transact(t)` çekirdeğin işlemlerini (transaction) yönlendiriyor:

1. Önce **RAM**, sonra **ROM**: her biri bir `ArrayBuffer` ve onun üzerinde tipli dizi görünümleri; bir isabet tek bir
   işaretsiz karşılaştırma ve tek bir dizi erişimi, arama ya da aygıt çağrısı yok. Çekirdek hizasız erişimleri veri
   yoluna gelmeden tuzağa (trap) düşürüyor. Program ROM'a yazamıyor (yazma erişim hatası); gizli işlemler (yükleyici,
   hata ayıklayıcı, gdb'nin `load`'u) yazabiliyor.
2. **Aygıt tablosu**, sırayla: adresi kendi aralığında tutan ilk aygıt işliyor (aralıklar çakışırsa önceki kazanıyor).
   Her aygıt erişiminden sonra makine aygıtların kesme hatlarını PLIC'e örnekliyor ve `mip.MEIP`'i ondan kuruyor.
3. Hiçbiri değilse `noResponse`: çekirdek bunu erişim hatası (neden 1, 5 ya da 7) olarak alıyor.

Ölçüm: işlem nesnesini her seferinde ayırmak yerine havuzdan almak bir şey değiştirmiyor (gürültü düzeyinde); komut
başına maliyet veri yolunda değil çekirdeğin kendisinde. Daha hızlı bir yol çekirdekte değişiklik istiyor (§7).

## 3. Aygıt arayüzü

`OsDevice`, `SocSlave`'i genişletiyor; isteğe bağlı olarak `reset()`, bir PLIC kaynağı (`irqSource`, 1'den başlayan) ve
hattın o anki düzeyi (`irqLevel()`) var.

- `handle(t)` bir okumada `t.readData`'yı, erişim hatası için `t.error`'u kuruyor; `t.access` genişlik (1 bayt, 2 yarım
  sözcük, 3 sözcük).
- `t.hidden` yükleyiciyi ya da hata ayıklayıcıyı işaretliyor: aygıt bunun için yan etki üretmemeli (bir FIFO'nun veri
  yazmacını gizli okumak onu boşaltmamalı).
- Mevcut bağımlı birimler (slave) olduğu gibi kullanılıyor: `Rv32imClint`, `Rv32imPlic`, D2'nin `Uart16550`'si ve
  `TestFinisher`'ı.
- Kesme hattı PLIC'e iki yoldan ulaşıyor: aygıt `irqSource` / `irqLevel()` bildirir ve makine onu her aygıt
  erişiminden ve girdi geldikten sonra örnekler (profil T'nin LDS UART'ı; yalnız düzey değiştiğinde PLIC güncellenir)
  ya da aygıt kaynağını `plic.setSource` ile kendisi sürer (16550'nin `onIrq`'su).

Aygıtlar makineden (`OsMachineContext`) şunları alıyor: konsol (`output`, `inputReady`, `takeInput`, `inputPending`),
`exit(code)` (çekirdek o komuttan sonra durur, pencere kodu gösterir, gdb `W` alır), `reboot()` (makine programla
birlikte sıfırlanıp çalışmaya devam eder) ve `setOut(value)`.

## 4. Bellek haritaları

`OsProfile` bir kimlik (`'T'` ya da `'V'`, parçayla kaydediliyor), ROM ve RAM bölgeleri ve aygıt tablosunu kuran bir
`build` tutuyor. `OsMemoryMap` zamanlayıcıyı, PLIC'i, aygıt listesini, sıfırlama vektörünü ve isteğe bağlı kancaları
(`poll`, `nextEvent`, `settleTime`, Linux kipinin SBI konsolu için `consoleIn` / `consoleOut` / `consoleInit`) veriyor.
ROM ve RAM boyutu parçadan geliyor (4 KB'a yuvarlanıyor, `maxBytes`'ta kırpılıyor), tablodan önce yönlendiriliyor.

**Profil T** (`PROFILE_T`): ROM 0'da (varsayılan 64 KB, en çok 1 MB), RAM 0x1000_0000'da (64 KB, en çok 64 MB):

| Aralık | Aygıt |
| --- | --- |
| 0xF000_0020 - 0xF000_0033 | zamanlayıcı / MSIP (`Rv32imClint`, `lds-t` düzeni: MTIME +00, MTIMECMP +08, MSIP +10) |
| 0xF000_0000 - 0xF000_0FFF | MMIO yazmaçları: +00 OUT, +04 TTY (konsola), +08 SWITCHES (0), +0C CYCLES, +10 EXIT; gerisi 0 okur |
| 0xF000_1000 - 0xF000_11FF | LDS UART, 0. genişleme yuvası: +0 DATA, +4 STATUS; alma hattı PLIC kaynağı 1 |
| 0xF000_1200 - 0xF000_1FFF | boş genişleme yuvaları: okuma 0, yazma yok sayılır |
| 0xF000_2000 - 0xF000_2FFF | GPIO kapısı (SiFive GPIO0, §9), PLIC kaynakları 32..63 |
| 0x0C00_0000 + 4 MB | PLIC (63 kaynak: 1 UART, 24..31 IRQ girişleri, 32..63 GPIO uçları) |

Şablondan farklar (profil programları görmez): UART'ta gönderme zaman almıyor, alma FIFO'su konsolun girdi kuyruğu,
UART'ın alma hattı PLIC'e ulaşıyor (şablonda kesme denetleyicisi yok), şablonun çözmediği adresler yansımak yerine hata
veriyor; 0xF000_2000'daki GPIO kapısı OS makinesine özgü. **CYCLES**, MTIME'ın alt sözcüğünü okuyor: komut sayan zaman
tabanında şablondaki gibi komut döngüleri, gerçek zamanlı tabanda o hızda sayıyor (`lds_task.h`, `LDS_TASK_HZ` 10000
ile 10 kHz tabanı gerçek zamanı tutuyor).

**Profil V** (`PROFILE_V`, [profile-v-devices.tr.md](profile-v-devices.tr.md)): ROM yok, RAM 0x8000_0000'da (varsayılan
16 MB, en çok 64 MB) ve D2'nin aygıtları:

| Aralık | Aygıt |
| --- | --- |
| 0x0010_0000 + 4 KB | test bitiricisi (`sifive,test0`): 0x5555 programı 0 koduyla, 0x3333 31:16 bitlerindeki kodla bitirir, 0x7777 yeniden başlatır |
| 0x0200_0000 + 64 KB | CLINT (`Rv32imClint`, `clint` düzeni: MSIP +0, MTIMECMP +0x4000, MTIME +0xBFF8) |
| 0x0010_1000 + 4 KB | goldfish RTC (gerçek zamanlı saat), PLIC kaynağı 11 |
| 0x0C00_0000 + 4 MB | PLIC (63 kaynak, bağlam 0 = M, 1 = S) |
| 0x1000_0000 + 256 B | 16550A UART, PLIC kaynağı 10: makinenin konsolu |
| 0xF000_2000 + 4 KB | GPIO kapısı (`sifive,gpio0`, §9), PLIC kaynakları 32..63 |

16550, makinenin saatinde yonganın kendisi gibi zamanlanıyor: 115200 baud 8N1'de bir baytın durdurma biti 86,8 µs'de
(komut sayan tabanda 868 komut) çıkıyor; terminalin gönderme tamponundan gelen baytlar alma hattında akış denetimi
olmadan birer karakter süresi yol alıyor, zamanında okumayan program alıcıyı taşırıyor (LSR.OE, bayt kaybı), donanımda
olduğu gibi. Sıfırlamadan sonra LCR 5 bitlik karakter seçiyor (veri sayfasına göre): yalın bir program önce 8N1'i
kurmalı (`tests/profile-v/uart.c`). Makine aygıtları zamanında çalıştırıyor: `run(n)` önce onları yokluyor, komut sayan
tabanda bir toplu çalıştırmayı UART'ın sonraki kesme olayında bitiriyor ve WFI uykusunun sonu MTIMECMP, o olay ve
konsolun son durdurma bitinin en erkeni oluyor; çekirdek durunca programın son satırı yine terminale ulaşıyor.
Programlar 0x8000_0000'a bağlanıyor (`toolchain/rv32i/lds-v.ld`, `crt0-v.S`, derleme hedefi `v`). Yalın kip M kipinde
bir RV32IMA çekirdeği (A uzantısı: LR.W / SC.W ve AMO'lar; rv32ua-p geçiyor), bu yüzden Zephyr'in `lds_v` kartı
`CONFIG_RISCV_ISA_EXT_A` ile derleniyor; profil T RV32IM kalıyor.

## 5. Çalıştırma

`OsRunner`, makineyi **zaman dilimleriyle** çalıştırıyor: `sliceMs` (15 ms) dolana kadar `core.run(n)` toplu
çalıştırmaları (8192 komut, gerçek zamanlı tabanda 1024), sonra çalışmanın zamanın yaklaşık `duty` (0,8) kadarını
alacağı bir dinlenme. Başlat / duraklat / adım / sıfırla, hız göstergesi (son saniyenin MIPS'i) ve konsol için
`type(bytes)`.

- **Zaman tabanı** (parça özniteliği): 0 = komut döngüleri (her komutta MTIME 1 artar, her çalıştırma aynıdır) ya da
  gerçek zamanda 10 kHz / 100 kHz / 1 MHz / 10 MHz (her toplu çalıştırmadan önce MTIME saatten kuruluyor). Profil V'nin
  timebase-frequency değeri 10 MHz, uyan ayar bu. Duraklatınca zaman duruyor. Yazılım hızı `LDS_TIMEBASE_HZ` /
  `configCPU_CLOCK_HZ` olarak derlemeden alıyor (makinede bunun için yazmaç yok).
- **WFI**: etkin bekleyen kesme yokken WFI çalışınca komut sayan tabanda MTIME hemen zamanlayıcının son tarihine
  atlıyor (uyku komut harcamıyor). `idleHz` tanımlı bir profil (profil V: 10 MHz) yalnız en çok `IDLE_SKIP_MS` (1 s)
  ötedeki bir son tarihi atlıyor; daha uzaktakinde ya da hiç yoksa ana makinenin saatinde uyuyor ve MTIME onu izliyor
  (boşta bir kabuğun çalışma süresi günlerce ileri atlamasın diye). Gerçek zamanlı tabanda son tarihe kadar uyuyor.
  Basılan bir tuş makineyi uyandırıyor. Program uykuyu etkisiz bir WFI'dan ayırt edemiyor.
- **Geçit**: `runner.gate` kuruluyken her komuttan önce soruluyor (GDB sunucusunun kesme ve izleme noktaları).

**Nerede çalışıyor: sayfanın iş parçacığında**, benzetim işçisinde (simulation worker) değil. Benzetim işçisi isteğe
bağlı ve yalnız devrenin saati çalışırken devrenin bir kopyasını çalıştırıyor; OS makinesi ise devre çalışsa da
çalışmasa da koşmalı. Penceresi, yazmaç görünümü ve eşzamanlı (senkron) GDB hedefi makineyi doğrudan okuyor. Model
DOM'suz, saati ve zamanlayıcısı bir `OsRunnerHost`'tan geliyor; makine başına ayrı bir işçi sonraki bir seçenek.

**Sayfa ve parça başına bir makine** (`src/parts/osMachine/runtime.ts`): sayfa, makineleri sayfa ve bileşen kimliğiyle
tutuyor; tuval, parçaları çizilmeden ve benzetilmeden önce hangi sayfayı gösterdiğini bildiriyor (`setMachineSheet`).
Aynı kimliği taşıyan iki sayfa (eski bir dosya, bir dersin sayfası, bir sayfada kesilip başkasına yapıştırılan bir
parça) iki ayrı makine: her birinin kendi programı, veri dosyası ve konsolu var. Gösterilen sayfanın makineleri
çalışıyor; başka bir sayfanınkiler bir sonraki benzetimde duraklayıp durumlarını koruyor, işçi çalışmasına giden GPIO
çıkışı da gösterilen sayfanınki.

## 6. Parça

- **Gövde** (420 x 330): ad, harita ve boyutlar, durum satırı (n MIPS'te çalışıyor, WFI'da uyuyor, duraklatıldı, çıkış
  kodu ya da çekirdeğin neden durduğu) ve konsolun 80 x 24'lük kopyası; alt kenarda IRQ0-7, GPIO giriş ve GPIO çıkış
  (32'şer bit), §9.
- **Öznitelikler**: ROM boyutu, RAM boyutu (değişince yeni makine kurulup program yeniden yükleniyor), zaman tabanı
  (hemen uygulanıyor), bellek haritası (profil T ya da V), makine satırı (pencereyi aç, başlat / duraklat, sıfırla),
  durum.
- **Pencere** (çift tıklama ya da "Pencereyi aç"): yüzen bir pencere, tuval kullanılmaya devam ediyor. Terminal, Başlat /
  Duraklat, Adım, Sıfırla, "ELF yükle…" (bir dosya ya da program penceresinin son derlediği ELF), zaman tabanı, hız, yazmaçlar
  (x0-x31 ABI adlarıyla, pc, mstatus, mie, mip, mtvec, mepc, mcause, mtval, mscratch, MTIME, MTIMECMP, instret, OUT) ve
  GDB sunucusu satırı (yalnız masaüstü).
- Parçası devreden çıkan makine duraklıyor; kopyalar yeni makinedir.

## 7. Çekirdek için notlar (bu işte değiştirilmedi)

- Kesmeyle girilen bir tuzak işleyicisinin **ilk komutundaki** kesme noktası hiç tutmuyor: çekirdek tuzağa girip
  işleyicinin ilk komutunu aynı adımda çalıştırıyor. Testler ikinci komutta duruyor.
- Hız: -O2'de bir C karışımında ekransız 20 - 23 MIPS (`test:os-machine`), aynı çekirdek başvuru veri yolunda 18 - 20;
  artık sınır veri yolu değil. Daha fazlası çekirdekte iş istiyor (işlemsiz düz bellek arayüzü, izleme halkası ve kod
  çözme önbelleği denetiminin sıcak yoldan çıkması). Masaüstü uygulamasında pencere işlemciye yüklenen bir programda
  (speed.c) 19,3 MIPS gösterdi (ekransız 21 - 22).

## 8. Linux kipi (v4 E aşaması, E1 işi)

Profil V'nin ikinci bir kipi var (parçanın **Kip** özniteliği): çekirdek M, S ve U kipli, Sv32 ve PMP'li RV32IMA
(`RV32IMA_SU`), PLIC'in S bağlamı mip.SEIP'i sürüyor ve yerleşik SBI (`src/soc/osMachine/sbi.ts`) M kipi katmanı
oluyor: S ya da U'dan M'ye girecek her tuzak ona veriliyor, konuk M kipi kodu çalışmıyor.

- **Açılış** (`linuxBoot.ts`, her sıfırlamada): çekirdek Image'ı RAM tabanına (0x8000_0000) yükleniyor, aygıt ağacı RAM'in
  tepesine, initramfs hemen altına. Hart, a0 = 0, a1 = aygıt ağacı ve satp = 0 ile S kipinde başlıyor; öncesinde donanım
  yazılımı OpenSBI gibi PMP'yi açıyor ve medeleg / mideleg'i kuruyor.
- **SBI v2.0**: Base, TIME, IPI, RFENCE, HSM (yalnız hart 0), SRST (kapatma ve yeniden başlatma), DBCN ve eski 0x00 -
  0x08 uzantıları. Konsol 16550; SBI onu açılışta OpenSBI'nin uart8250 sürücüsü gibi kuruyor.
- **M kipi öykünmesi**: S / U'dan gelen hizasız okuma ve yazmalar bayt bayt yapılıyor; diğer tuzaklar devredilmiş gibi
  S'ye yönlendiriliyor (stvec = 0 ise makine duruyor).
- **Pencere**: profil V satırı (kip, RAM 32 / 64 MB), Çekirdek…, Initramfs…, bootargs ve Profil düğmesi.
- Testler: `test:sbi`. Gerçek Linux + BusyBox kabuğa kadar açılıyor (E3 işi): `test:linux-boot`,
  [linux-boot.tr.md](linux-boot.tr.md).

## 9. Uçlar: GPIO kapısı ve IRQ girişleri (v4 artıkları, O işi)

| Uç | Genişlik | Bağlandığı yer |
| --- | --- | --- |
| IRQ0 - IRQ7 (giriş) | 1 | PLIC kaynağı 24 + i, düzey duyarlı (yüksek = etkin) |
| GPIO giriş | 32 | dışarıdan sürülen kapı uçları: bit n = uç n; 0 ya da 1 olmayan bit (Z, X, bağlı değil) sürülmemiş sayılır |
| GPIO çıkış | 32 | programın sürdüğü uçlar: output_en kurulu yerde output_val ^ out_xor, başka yerde Z |

Adresler ve kaynaklar profil T ve V'de aynı, tek bir başlık dosyası ikisine de yetiyor (`toolchain/rv32i/lds_gpio.h`):
GPIO kapısı 0xF000_2000'da (4 KB), uç n'nin kesmesi PLIC kaynağı 32 + n, IRQ girişi i PLIC kaynağı 24 + i.

**Kapı** (`src/soc/sifiveGpio/sifiveGpio.ts`) SiFive GPIO0 ile (FE310 / FU540, QEMU `sifive_gpio`) yazmaç uyumlu, bu
yüzden Linux'un `gpio-sifive` sürücüsü onu değiştirmeden sürüyor. Yalnız 32 bitlik sözcük erişimi; yazmaç tablosu
İngilizce belgede. `*_ip` yazmaçları yapışkan (1 yazınca temizleniyor); uç n'nin kesme hattı rise, fall, high ve low
(ip & ie) değerlerinin VEYA'sı; uçlar yalnız input_en kuruluyken kesme üretiyor.

**Devreyle eşzamanlama.** Parçanın bir `simulate` kancası ve hızlı kip için derlenmiş çekirdekte aynı işi yapan bir
kancası (`compileOsMachine`) var, böylece OS makineli bir devre çekirdekte kalıyor. Sayfada girişler her benzetimde
makineye geçiyor (yalnız değişince) ve WFI'da uyuyan yürütücüyü uyandırıyor; çıkışları değiştiren bir yazma tuvalden bir
benzetim daha istiyor. Hiç uç bağlı değilse çalışma döngüsüne bir şey eklenmiyor (`speed.c` aynı MIPS'te).
**Benzetim işçisiyle** (Tercihler > Performans, Q işi; `src/parts/osMachine/pinLink.ts`) makineler sayfada kalıyor, işçi
devreyi çevrelerinde çalıştırıyor; çıkışlar sayfadan işçiye ileti olarak, girişler ve aradaki her kenar (`osEdges`,
parça başına en çok `OS_EDGES_MAX` = 4096) işçiden sayfaya anlık görüntülerle (snapshot) gidiyor, böylece her kenar
mandallanıyor.

**Gecikme (uç eşzamanlaması).** GPIO çıkış bağlıyken kapının çıkışlarını değiştiren bir yazma çekirdeği hemen durduruyor
ve devre yeni düzeyleri alana kadar (sayfada parçanın sonraki benzetimi, işçide o iletiyi adıyla anan ilk anlık
görüntü; kimse almazsa `PIN_WAIT_MS` = 50 ms sonra) çalışma bekliyor. Ölçüm (`test:os-gpio` 11. bölüm): GPIO çıkış 0'ın
400 değişiminin hepsini devre görüyor (önce 0), geri döngünün izlenmesi bir yolculukta 1,0 okuma (önce yaklaşık 90 000).
Bedel çıkışların her değişimi için bir benzetim ya da anlık görüntü turu: uçları yazılımla hızla değiştiren
(bit-bang) bir program saniyede milyonlarca yerine birkaç yüz ile birkaç bin kenar üretiyor. Donanımdan kalan farklar:
makine ile devrenin ortak bir zaman ekseni yok, `input_val` yeni düzeyi iki döngü sonra değil hemen alıyor, işçi
üzerinden girişler bir anlık görüntü geç (en çok yaklaşık bir kare) geliyor.

**Uçlardan önce kaydedilmiş dosyalar** (main b267a9e ve öncesi) eski dosya dönüştürücüsünden
(`src/utils/legacyOsMachine.ts`) geçerek uçlarını alıyor, ayarlarını koruyor; gövdesi 30 px uzuyor.

**Aygıt ağacı** (profil V ve Linux kipi, `devicetree.ts` `gpioNodes`): `gpio@f0002000`, `compatible = "sifive,gpio0"`,
uç başına bir PLIC kaynağı (32..63). Çekirdeğin `CONFIG_GPIO_SIFIVE`, `GPIO_CDEV` ve libgpiod ile BusyBox kabuğu
`gpiochip0 [f0002000.gpio] (32 lines)` görüyor; `test:linux-boot` onu gpioset / gpioget / gpiomon ile sürüyor.

**C**: `lds_gpio.h` (`gpio_output`, `gpio_write` / `toggle` / `read`, `gpio_irq_rise` / `fall` / `high` / `low`,
`plic_enable` / `claim` / `complete` / `pending`, `LDS_GPIO_IRQ(n)`, `LDS_EXT_IRQ(i)`). Talep edilen (claim) bir kaynağı
devre dışı bırakmadan önce tamamlayın (complete): PLIC devre dışı kaynağın tamamlanmasını yok sayıyor. PLIC'in kapıları
(gateway) QEMU'yu değil RISC-V PLIC belirtimini izliyor: düzey tetiklemeli bir kaynağın bekleme biti yalnız talep
edilince temizleniyor, bu yüzden bekleme biti düzey okuması değil. "İS makinesi bacakları" örneği (`src/rv32iProgram/samples/osGpio.ts`,
hedef t-m) ve **İşletim Sistemi Makinesi: LED'ler, Anahtarlar ve Bir Düğme** hazır devresi (`os_machine_gpio`, İşlemci grubu): GPIO çıkış
7:0'da makine zamanlayıcısıyla (1 MHz taban) ilerleyen kayan ışık, hızı GPIO giriş 23:16'daki 8 anahtardan, IRQ0'daki
düğme basışları iki onaltılık basamakta (GPIO çıkış 15:8) ve terminal. FreeRTOS ve Mini RTOS sürümleri ("FreeRTOS ile İS makinesi
bacakları", "Mini İşletim Sistemi ile İS makinesi bacakları") `src/rv32iProgram/samples/osGpioRtos.ts`'te.

Testler: `npm run test:os-gpio`.

## 10. Bellekte bir dosya (veri dosyası; Doom adım 2)

Yalın bir programın diski yok. Makine onun yerine bir dosya tutabiliyor (`OsMachine.setDataFile({ bytes, name })`,
profil V'nin yalın kipinde pencerenin **Veri dosyası** satırı): her sıfırlama dosyanın baytlarını RAM'de
`DATA_FILE_ADDRESS` = `0x8200_0000`'a, hemen altına da bir başlık yazıyor:

| Adres | Sözcük |
| --- | --- |
| `0x81FF_FFF0` | `DATA_FILE_MAGIC` = `0x4C44_5357` (küçük uçlu bir sözcük olarak "LDSW"); başka bir değer: dosya yok |
| `0x81FF_FFF4` | dosyanın bayt cinsinden uzunluğu |
| `0x8200_0000` | dosya |

- Program dosyayı bellek olarak okuyor (Doom portunun WAD için `fopen`'ı bunun üzerinde bir `FILE` veriyor); dosyaya
  yazmak kopyayı sonraki sıfırlamaya kadar değiştiriyor. Dosyayı kullanan program yığınını (heap) ve yığıtını (stack)
  `0x81FF_FFF0` ve üstünden uzak tutmalı.
- RAM başlığa ve dosyanın tamamına ulaşmalı: 64 MB RAM ile en çok 32 MB; 16 MB RAM'de ya da profil T'de hiç.
  Sığmazsa `setDataFile` false döndürüyor; Linux kipi reddediyor (Linux initramfs alıyor).
- Parça dosyayı çalışma zamanı nesnesinde tutuyor (devre dosyasında değil) ve yeniden kurulan her makineye veriyor.
  Yüklemek ya da temizlemek makineyi sıfırlayıp duraklatıyor.
- Testler: `npm run test:os-machine`.

"İşletim Sistemi Makinesi: Doom" hazır devresi bunu freedoom1.wad için kullanıyor: [os-machine-doom.tr.md](os-machine-doom.tr.md).
