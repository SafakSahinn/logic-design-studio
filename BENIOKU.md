<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/s%C3%BCr%C3%BCm-5.0.0-2563EB" alt="Sürüm 5.0.0"></a>
  <a href="#lisans"><img src="https://img.shields.io/badge/lisans-GPL--3.0--or--later-1E40AF" alt="Lisans: GPL-3.0-or-later"></a>
  <a href="#gereksinimler"><img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Web-60A5FA" alt="Platform: Windows x64 ve Web"></a>
  <a href="https://safaksahinn.github.io/logic-design-web/"><img src="https://img.shields.io/badge/web-yay%C4%B1nda-2563EB" alt="Web sürümü yayında"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b>
</p>

---

# Logic Design Studio

* **İçindekiler**
  * [Özellikler](#özellikler)
  * [Kendi işlemcin, C ile programlanır](#kendi-işlemcin-c-ile-programlanır)
  * [Ekran görüntüleri](#ekran-görüntüleri)
  * [Gereksinimler](#gereksinimler)
  * **[İndirme](#i̇ndirme)**
    * [Masaüstü (Windows)](#masaüstü-windows)
    * [Web sürümü](#web-sürümü)
  * [Geliştiriciler için](#geliştiriciler-için)
    * [Kaynaktan derleme](#kaynaktan-derleme)
    * [Testler](#testler)
    * [Proje yapısı](#proje-yapısı)
  * [Lisans](#lisans)

---

## Özellikler

`Logic Design Studio`, tek bir kapıdan küçük bir yonga üstü sisteme (SoC) kadar sayısal mantık devreleri tasarlayıp
benzetimini yapmak ve aynı tasarımı gerçek bir FPGA kartına aktarmak için geliştirilmiş bir yazılımdır.
[Ücretsiz ve açık kaynaklıdır](#lisans); [Windows masaüstü uygulaması](#masaüstü-windows) olarak ya da
[tarayıcıda](#web-sürümü) çalışır.

Öne çıkanlar:

* **Şema düzenleyici:** dik açılı kablolama, kablonun herhangi bir noktasından dal çekme, tüneller, çok sayfalı
  çalışma, geri al/yinele, açık ve koyu tema, PNG ve SVG olarak dışa aktarma.
* **Üç zamanlama kipiyle benzetim:**
  * *Birim gecikme:* her parça tek adımda hesaplanır.
  * *Parça gecikmeleri:* her parçanın çıkışı kendi yayılım gecikmesinden sonra değişir; ani darbeler (glitch) ve
    yarışlar görünür hale gelir. İsteğe bağlı olarak gecikmelere rastgele gürültü eklenebilir.
  * *Hızlı:* kombinasyonel mantık anında oturur, en hızlı koşu budur.

  Salınım yapan devreler algılanır ve durdurulur.
* **Derlenmiş kapı adası (deneysel, 5.0'da yeni):** *Hızlı* kipte büyük bir kapı düzeyi devrenin kapıları ve D
  flip-flop'ları tek bir derlenmiş blok olarak çalışabilir; masaüstünde bu blok, kurulumla gelen clang ile arka planda
  WebAssembly'ye derlenir. Kapı düzeyindeki RV32I konsolu Yılan'ı yaklaşık üç kat hızlı çalıştırır
  ([ölçümler aşağıda](#kapılara-kadar-işlemci-ve-bir-2b-gpu)). *Ayarlar → Tercihler → Performans* altından açılır.
* **Geniş parça kütüphanesi (193 parça):**
  * girişler: anahtarlar, butonlar, saat, DIP anahtar, tuş takımı, klavye, joystick, gerçek zamanlı saat;
  * kapılar, PLA, üç durumlu tamponlar, transistörler ve iletim kapıları;
  * aritmetik: toplayıcılar, çarpıcı, bölücü, karşılaştırıcı, kaydırıcı, ALU;
  * bellek: flip-flop'lar, yazmaçlar, sayıcılar, kaydırmalı yazmaçlar, RAM, çift kapılı RAM, ROM;
  * çıkışlar: LED'ler, 7 parçalı ve onaltılık göstergeler, LED çubuğu, nokta matris, RGB LED, buzzer, ton üreteci,
    RGB video ekranı, TTY terminali;
  * gerçek bacak dizilimleri ve yayılım gecikmeleriyle **85 TTL 74xx entegresi**.
* **Alt devreler:** bir devreyi kendi entegren olarak paketle, sembolünü görünüm düzenleyicide çiz.
* **Çözümleme araçları:**
  * doğruluk tablosu (CSV dışa aktarma), en sade SOP veren Karnaugh haritası çözücü, doğruluk tablosundan ya da Bool
    ifadesinden devre sentezi;
  * zamanlama diyagramı (kronogram) ve GTKWave için VCD dışa aktarma;
  * mantık çözümleyici ve osiloskop;
  * CMOS transistör sayısıyla birlikte devre istatistikleri;
  * otomatik test vektörleri ve testbench (test düzeneği) çalıştırıcı.
* **HDL:**
  * her devreden Verilog ya da VHDL kodu ve buna uygun testbench üretme;
  * parçaları VHDL, Verilog, BLIF ya da Tcl ile tanımlama.
* **İçini açabildiğin, C / C++ ile programlanan bir işlemci:** düzenleyicinin kendi parçalarıyla kurulmuş tek
  çevrimli bir RV32I işlemci, onun için bir C / C++ derleyicisi ve durak noktaları, adım adım çalıştırma ve
  yazmaçlar sunan bir hata ayıklayıcı ([ayrıntılar aşağıda](#kendi-işlemcin-c-ile-programlanır)). Aynı işlemcinin
  yalnız mantık kapıları ve D flip-flop'larla kurulmuş bir sürümü de var; yanında bir oyun konsolu ve **kapılardan
  yapılmış bir 2B GPU** (5.0'da yeni) bulunur.
* **Yonga üstü sistem (SoC) parçaları:**
  * dahili çevirici (assembler) ve ELF yükleme desteğiyle RV32IM ve Nios II işlemciler;
  * veri yolu, bellek, DMA, PIO, VGA ve JTAG UART çevre birimleri.
* **FPGA akışı:**
  * tasarım kuralı denetimiyle birlikte **34 karta** bacak eşleme (Basys 3, Nexys A7, PYNQ-Z2, DE serisi ve
    diğerleri);
  * Vivado, Quartus ya da ISE ile veya açık kaynak akışlarla (Yosys; ECP5 ve Xilinx 7 serisi için nextpnr) derleme;
  * kartı openFPGALoader ile programlama;
  * web sürümünde Yosys ve nextpnr-ecp5 tarayıcının içinde çalışır (WebAssembly).
* **Araçlar:** sayı tabanı dönüştürücü, bellek hex düzenleyici, Telnet terminali.
* **Türkçe ve İngilizce arayüz.**

---

## Kendi işlemcin, C ile programlanır

**RV32I şablonu** (hazır devrelerin *İşlemci* kategorisinde), düzenleyicinin standart parçalarıyla çizilmiş eksiksiz,
tek çevrimli bir RISC-V işlemcidir: PC birimi, komut çözücü, sabit üreteci, 31 × 32 bitlik yazmaç dosyası, ALU, dal
birimi, yükleme / saklama hizalayıcısı, 64 KB'lık komut ROM'u (`IMEM`), 64 KB'lık veri RAM'i (`DMEM`) ve bellek
eşlemeli G/Ç. Her birim açıp inceleyebileceğin, kendi tasarımınla değiştirebileceğin bir IC'dir. Her saat çevriminde
bir komut çalıştırır; *Hızlı* zamanlama kipinde derlenmiş benzetim çekirdeğinde koşar.

| Adres | Ne |
| --- | --- |
| `0x0000_0000` | ROM, 64 KB: programın kodu |
| `0x1000_0000` | RAM, 64 KB: veri, yığın (heap) ve yığıt (stack) |
| `0xF000_0000` | `OUT`: 8 onaltılık hane |
| `0xF000_0004` | `TTY`: terminale bir karakter yaz |
| `0xF000_0008` | `SWITCHES`: 8 anahtarı oku |
| `0xF000_000C` | `CYCLES`: sıfırlamadan beri geçen saat çevrimi |
| `0xF000_0010` | `EXIT`: çıkış kodunu yaz, işlemci durur |

**Programı yazmak.** *Araçlar → C / C++ programı…* (webde: araç çubuğundaki *C / C++* düğmesi), devrenin kendi
kaynak dosyalarını düzenleyen küçük bir editör açar; dosyalar devreyle birlikte kaydedilir. `#include "lds.h"` ile
`putchar`, `puts`, `print_int`, `print_hex`, `out`, `switches`, `cycles` ve `exit` gelir. *Derle*, programı clang ile
derler (`-march=rv32i`, `-O0` ile `-Os` arası) ve ROM ile RAM'e yükler; *RESET* programı yüklenen hâlinden yeniden
başlatır. Tanılamaya tıklayınca dosya o satırda açılır; *Dış editör* dosyaları kaydedince derleyecek şekilde VS Code'a
bağlar.

* **Masaüstü:** kurulum programı kırpılmış bir LLVM (clang ve ld.lld) ile gelir, başka bir şey gerekmez. `PATH`'te
  ya da ayarlarda bir LLVM varsa o kullanılır.
* **Web:** tarayıcıda derleyici yoktur; başka yerde derlenmiş bir ELF dosyasını *ELF yükle…* ile yükle ya da
  assembly yaz.

**Hata ayıklamak.** *Araçlar → RV32I hata ayıklayıcı…* (webde: böcek düğmesi), çalışan devrenin yanında bir pencere
açar:

* Devam, Duraklat, tek komut Adım ve Sıfırla (`F5`, `F10`);
* PC ve çevrim sayacı, PC'nin çevresindeki komutların programın sembolleriyle disassembly'si;
* durak noktaları: listede bir satıra tıkla ya da bir sembol yaz (`main`, `fib_rec`). Çalışma, PC o adrese geldiği
  saat kenarında, o komut çalışmadan durur;
* ABI adlarıyla 32 yazmaç; son adımın ya da çalışmanın değiştirdikleri işaretlidir;
* adrese ya da sembole göre bellek görünümü ve TTY çıktısı.

Durak noktaları projeyle birlikte kaydedilir. PC'yi izlemek çalışmayı yavaşlatmaz.

Hata ayıklayıcı kendi kurduğun işlemcide de çalışır: parçalarını `PC`, `x1`…`x31` (ya da `ra`, `sp`, …), `IMEM` ve
`DMEM` diye etiketle ya da bir parçaya sağ tıklayıp *Hata ayıklayıcı* altından görevini seç.

**Oyunlar: RV32I Oyun Konsolu.** *RV32I Oyun Konsolu* hazır devresi, oyun G/Ç'si eklenmiş şablondur: 16 renkli
32 × 32 ekran, bir joystick, altı düğme (sol, sağ, yukarı, aşağı, A, B) ve bir buzzer. `lds.h` buna `draw_pixel`,
`fill_rect`, `clear_screen`, `read_input`, `play_tone`, `stop_tone` ve `frame_wait` ekler. Program penceresinin
*Örnekler* menüsünde bunun için yazılmış iki oyun var: *Yılan* ve *Düşen Bloklar*.

| Adres | Ne |
| --- | --- |
| `0xF000_0014` | `VIDEO`: bir piksel yaz, `renk << 16 \| y << 8 \| x` |
| `0xF000_0018` | `INPUT` (okuma): düğmeler ve joystick; `TONE` (yazma): bit 4 açık, bit 3:0 nota |
| `0xF000_001C` | `CLEAR`: yazınca ekran silinir |

**İşlemciyi kendin kur.** *RV32I: Kendi İşlemcini Kur* hazır devresi şablonun ROM'unu, RAM'ini, G/Ç'sini, saatini ve
reset'ini tutar, ortada boş bir CPU IC'si bırakır. IC'yi açıp veri yolunu kur; uçları giriş olarak `clk`, `rst`,
`iData`, `dRead`, çıkış olarak `iAddr`, `dAddr`, `dWrite`, `we`, `byteMask`, `halt`. Program penceresi ve hata
ayıklayıcı bununla da şablondaki gibi çalışır.

### Kapılara kadar işlemci ve bir 2B GPU

Kapı düzeyi hazır devreleri (*v3 (kapı düzeyi, önizleme)* kategorisi), şablonun sekiz birim yongasını yalnız 1 bitlik
kapılar, D flip-flop'lar ve ayırıcılarla yeniden kurar: *Kapı Düzeyinde RV32I İşlemci*, *Kapı Düzeyinde RV32I Oyun
Konsolu* ve CSR'li, kesmeli ayrıcalıklı sürümler. Herhangi bir birimi açıp kapılara kadar seviye seviye inebilirsin.
Program penceresi ve örnekleri bunlarla da şablondaki gibi çalışır.

**Hız.** 5.0 sürümü **derlenmiş kapı adasını** getirir (*Ayarlar → Tercihler → Performans → Derlenmiş kapı adası*,
deneysel, varsayılan olarak kapalı). *Hızlı* kipte devrenin düz kapılarını ve D flip-flop'larını tek bir derlenmiş
blok olarak çalıştırır; masaüstünde kurulumla gelen clang bu bloğu arka planda WebAssembly'ye derler. Sonuçlar her saat
tikinin sonunda aynıdır. Yılan'ı çalıştıran kapı düzeyi oyun konsolunda ölçülen değerler:

| Koşu | Saat hızı |
| --- | ---: |
| Başsız, düz çekirdek (4.0.0) | 9,3 kHz |
| Başsız, WebAssembly'de ada | 26,8 kHz |
| Masaüstü uygulaması, benzetim iş parçacığı + ada | 24,8 kHz |

Konsolu kendi 2 kHz'inin üstünde çalıştırmak için saatini *Genel* yap. Değerler `tests/sim-worker/speed.mjs` ve
`tests/gui-perf/run.mjs` ile tek bir bilgisayarda, farklı günlerde ölçüldü; senin bilgisayarında farklı olacaktır.

**Kapılardan yapılmış bir 2B GPU.** *Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU* hazır devresi (`rv32i_gate_gpu2d`),
konsolun [genişleme yolunun](docs/expansion-bus.tr.md) 1. yuvasına bir grafik yongası takar. `GPU2D` yongası 2.627 kapı
ve 489 D flip-flop'tur. 32 × 32 ekranda kendi başına dikdörtgen doldurur, Bresenham çizgisi çizer, 8 × 8 bir bitlik
sprite çizer ve üçgen doldurur. Her saat çevriminde bir piksel üretir, CPU da bu sırada çalışmayı sürdürür. Bir şekil
tek bir yazmayla gönderilir (üçgen iki yazma ister); bu yüzden ekranı silmek CPU'ya 1.024 yerine tek bir yazmaya mal
olur. `#include "gpu2d.h"` ile `gpu_rect`, `gpu_line`, `gpu_fill`, `gpu_sprite_load`, `gpu_sprite`, `gpu_triangle` ve
`gpu_wait` gelir; program penceresindeki *2B GPU* örneği bunları kullanır. Ada açıkken iki yongalı konsol uygulamada yaklaşık
16 kHz'de çalışır. Nasıl programlandığı ve blok blok nasıl kurulduğu: [docs/gpu2d.tr.md](docs/gpu2d.tr.md).

**Kapılardan yapılmış bir 3B dönüşüm yongası.** `XFORM3D` aynı konsolun 2. yuvasında durur. CPU ona bir döndürme
matrisi gönderir; yonga noktaları sıralı bir kaydır-topla çarpıcı ve sıralı bir bölücüyle döndürüp izdüşürür, üçgenleri
de 2B GPU doldurur.
Yonga 717 kapı ve 240 D flip-flop'tur. Bir köşe noktası 103 saat çevrimi sürer: paylaşılan tek bir toplayıcıyla eye = M v + T, ardından 32 × 32 ekrana perspektif bölmesi; fazla yakın ya da ekran dışı noktalar için bir OFF bayrağı vardır. `#include "xform3d.h"` ile `xform_rotate` (üç açıdan matris, C'de bir sinüs tablosu), `xform_translate`, `xform_vertex` ve `xform_depth` gelir; program penceresindeki *Kapı Küpü* örneği iki yongayla bir küp döndürür. Nasıl programlandığı ve blok blok nasıl kurulduğu: [docs/xform3d.tr.md](docs/xform3d.tr.md).

### Kendi komut setin

İşlemcinin RISC-V olması gerekmez. *Araçlar → Kendi işlemci programı…* (webde: araç çubuğundaki *ISA* düğmesi) kendi
komut setini tanımlar ve onun için program derler; masaüstünde olduğu gibi tarayıcıda da çalışır:

* **Komut seti:** JSON olarak biçimler, komutlar ve sözde komutlar; bayt ya da sözcük adresli;
* **C eşlemesi:** C derleyicisinin işlemlerinin senin komutlarınla nasıl yazıldığı;
* **Assembly** ya da **C** (alt küme: `int`, `unsigned`, `char`, işaretçiler, diziler ve fonksiyonlar). C derleyicisi
  eşleme üzerinden assembly yazar, eşlemenin bıraktığı işlemler için çalışma zamanı yordamları ekler;
* *Derle* listeyi ve üretilen assembly'yi gösterir; *Devreye yükle* programı hedef olarak etiketlenen belleklere
  koyar ve işlemcinin reset düğmesine basar.

*LDS-16 İşlemci* hazır devresi hazır bir örnektir: 8 yazmaçlı, 4K sözcüklük komut ROM'u ve 32K sözcüklük veri RAM'i
olan, kendi komut setiyle tek çevrimli 16 bitlik bir işlemci. Penceredeki *Örneği yükle* onun komut setini, eşlemesini
ve programlarını doldurur. Proje devreyle birlikte kaydedilir.

---

## Ekran görüntüleri

<p align="center">
  <img src="docs/img/screenshot-logo.png" alt="Piksel saati, 16 bitlik adres sayacı ve 64K x 12 ROM ile 320 x 80 RGB video ekranına Logic Design Studio logosunu çizen devre" width="900">
  <br><sub>Logoyu gerçek bir devre çiziyor: piksel saati 16 bitlik adres sayacını ilerletiyor, 64K × 12 ROM resmi tutuyor, 320 × 80 RGB video ekranı onu piksel piksel boyuyor.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-soc.png" alt="SoC veriyolunda bellek ve hesapladığı Mandelbrot kümesini gösteren VGA ekranıyla RV32IM işlemci" width="900">
  <br><sub>RV32IM SoC: bir assembly programı Mandelbrot kümesini sabit noktalı aritmetikle hesaplayıp VGA çerçeve tamponuna yazıyor; solda yazmaç dosyası ve yürütme izi.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-ttl-clock.png" alt="74192 sayıcılar, 7447 kod çözücüler, bir 7408 ve altı yedi parçalı göstergeden kurulmuş dijital saat" width="900">
  <br><sub>Gerçek 7400 serisi çiplerden 24 saatlik dijital saat: altı 74192 BCD sayıcı, altı 7447 kod çözücü ve 6 ile 24 sıfırlamaları için bir 7408.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-fsm.png" alt="Üç fazlı trafik ışığı ve çözülmüş flip-flop denklemleriyle sonlu durum makinesi tasarımcısı" width="900">
  <br><sub>FSM tasarımcısı: durum tablosu olarak bir trafik ışığı; D flip-flop ve çıkış denklemleri çözülüyor, devre tuvale çiziliyor.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-fpga.png" alt="TTL dijital saatin DE10-Lite kartının altı yedi parçalı göstergesine eşlendiği FPGA kart eşleme penceresi" width="900">
  <br><sub>FPGA akışı: TTL saat Verilog'a çevriliyor, altı göstergesi Terasic DE10-Lite kartının HEX0–HEX5 göstergelerine eşleniyor.</sub>
</p>

---

## Gereksinimler

| Sürüm | Gerekenler |
| --- | --- |
| Masaüstü | Windows 10 ya da 11, 64 bit. Kurulum dosyasıyla (`.exe`, NSIS) kurulur. |
| Web | Güncel bir Chrome, Edge ya da Firefox. Tarayıcı içi FPGA araçları ilk kullanımda indirilir (Yosys ≈ 80 MB, nextpnr-ecp5 ≈ 170 MB). |
| Üretici FPGA akışları (isteğe bağlı) | Aynı bilgisayarda kurulu Vivado, Quartus Prime / Quartus II 13.0 ya da ISE (yalnız masaüstü). |

---

## İndirme

### Masaüstü (Windows)

[Releases](https://github.com/SafakSahinn/logic-design-studio/releases) sayfasından
`Logic.Design.Studio-Kurulum-5.0.0.exe` dosyasını indirip kurulumu çalıştır.
Kurulum dosyası C / C++ program penceresi için kırpılmış bir LLVM araç zinciri de (clang + ld.lld, yaklaşık 192 MB) getirir; ayrıca derleyici kurmak gerekmez. Önceki sürümler taşınabilir bir `.exe` ile geliyordu; 2.0.0 ile birlikte yalnız kurulum dosyası var.

### Web sürümü

**[safaksahinn.github.io/logic-design-web](https://safaksahinn.github.io/logic-design-web/)** adresini aç. Web
sürümünün kendi deposu var: [logic-design-web](https://github.com/SafakSahinn/logic-design-web).

---

## Geliştiriciler için

### Kaynaktan derleme

Proje React 19, TypeScript, Vite ve Electron kullanır. [Node.js](https://nodejs.org/) 22 ya da daha yenisi gerekir.

```bash
git clone https://github.com/SafakSahinn/logic-design-studio.git
cd logic-design-studio
npm install

npm run dev             # tarayıcıda çalıştır (Vite geliştirme sunucusu)
npm run build           # dist/ klasörüne derle
npm run electron:dev    # masaüstü kabuğunu dist/ ile çalıştır
npm run electron:build  # kurulum dosyasını dist_electron/ klasörüne üret
```

### Testler

```bash
npm run test:engine     # benzetim motoru regresyon testleri
npm run test:fast-diff  # hızlı kipi referans motorla karşılaştırır
npm run test:kernel-diff        # derlenmiş çekirdeği motorla karşılaştırır
npm run test:rv32i              # RV32I şablonunu Rv32imCore referansıyla çevrim çevrim karşılaştırır
npm run test:rv32i-c-template   # C test programlarını derleyip şablonda çalıştırır
npm run test:rv32i-debug        # hata ayıklayıcının durak noktalarını ve adımlarını referansla karşılaştırır
npm run test:rv32i-games        # oyun konsolu, oyunlar ve kendin-kur iskeleti
npm run test:v5-gpu2d           # kapı düzeyi 2B GPU'yu çevrim çevrim modeliyle karşılaştırır
npm run test:v5-island-wasm     # derlenmiş kapı adasının WebAssembly derlemesi (masaüstü, kurulumla gelen clang)
npm run test:own-isa            # kendi komut seti assembler'ı ve C alt küme derleyicisi
npm run test:own-isa-circuit    # LDS-16 örnek programları LDS-16 devresinde
npm run test:preset-layout      # hazır devrelerde hiçbir parça ya da etiket üst üste binmez
npm run test:gui-perf           # masaüstü derlemesi: oyunlar saniyede 30 ekran güncellemesi ve kare tutar (npm run build sonrası)
npm run bench           # benzetim hızı ölçümü
npm run lint
```

### Proje yapısı

| Klasör | İçerik |
| --- | --- |
| `src/components` | Düzenleyici, tuval ve paneller |
| `src/parts` | Her parça için bir modül (çizim, benzetim, HDL) |
| `src/utils` | Benzetim motoru ve ortak yardımcılar |
| `src/netlist` | HDL ve BLIF parçaları için netlist motoru |
| `src/hdl` | Verilog / VHDL üretimi ve ayrıştırma |
| `src/soc` | İşlemciler, çeviriciler, ELF yükleyici ve çevre birimleri |
| `src/kernel` | Hızlı kipin derlenmiş benzetim çekirdeği; `src/kernel/island`: derlenmiş kapı adası |
| `src/isa` | Komut seti tanım dosyaları ve tablo güdümlü çevirici / disassembler |
| `src/presets/rv32i` | Kodla üretilen RV32I şablon, oyun konsolu ve iskelet devreleri |
| `src/rv32iProgram` | C / C++ program penceresi ve şablona yükleme |
| `src/rv32iDebug` | Hata ayıklayıcı |
| `src/ownIsa` | Kendi işlemci araç zinciri (assembler, C alt küme derleyicisi, yükleyici) ve LDS-16 örneği |
| `toolchain/rv32i` | Şablon için `crt0`, bağlayıcı betiği, `lds.h`, `gpu2d.h` ve çalışma zamanı |
| `src/fpga` | Kartlar, bacak eşleme, tasarım kuralı denetimi, derleme akışları |
| `src/tools` | Harici ve WebAssembly araç çalıştırıcıları |
| `src/i18n` | Çeviriler (Türkçe, İngilizce) |
| `electron` | Masaüstü kabuğu |
| `tests` | Regresyon testleri ve hız ölçümleri |

---

## Lisans

Logic Design Studio, [GNU Genel Kamu Lisansı v3.0 ya da sonrası](LICENSE) ile lisanslanmıştır.

`src/fpga/boards` klasöründeki FPGA kart tanımlarının çoğu
[Logisim-evolution](https://github.com/logisim-evolution/logisim-evolution) projesinden alınmıştır (GPL-3.0) ve onun
kart dosyası biçimini kullanır. Bu dosyaların kaynakları ve bu proje için yazılan kartlar
[`src/fpga/boards/NOTICE.md`](src/fpga/boards/NOTICE.md) dosyasında listelenmiştir.
