<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/s%C3%BCr%C3%BCm-6.4.1-2563EB" alt="Sürüm 6.4.1"></a>
  <a href="#lisans"><img src="https://img.shields.io/badge/lisans-GPL--3.0--or--later-1E40AF" alt="Lisans: GPL-3.0-or-later"></a>
  <a href="#gereksinimler"><img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Web-60A5FA" alt="Platform: Windows x64 ve Web"></a>
  <a href="https://safaksahinn.github.io/logic-design-web/"><img src="https://img.shields.io/badge/web-yay%C4%B1nda-2563EB" alt="Web sürümü yayında"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b>
</p>

---

# Logic Design Studio

Tek bir kapıdan, düzenleyicinin kendi parçalarıyla kurulmuş işlemcilere, grafik yongalarına ve işletim
sistemlerine, oradan da gerçek bir FPGA kartına uzanan bir sayısal mantık tasarım ve benzetim programı.

* **İçindekiler**
  * [Vitrin](#vitrin)
  * [Özellikler](#özellikler)
  * [Kendi işlemcin, C ile programlanır](#kendi-işlemcin-c-ile-programlanır)
    * [Kapılara kadar işlemci ve bir 2B GPU](#kapılara-kadar-işlemci-ve-bir-2b-gpu)
    * [Verilog ve VHDL'den kapılara](#verilog-ve-vhdlden-kapılara)
    * [Kendi komut setin ve üstünde küçük bir işletim sistemi](#kendi-komut-setin-ve-üstünde-küçük-bir-işletim-sistemi)
  * [Ders modu](#ders-modu)
  * [Diğer ekran görüntüleri](#diğer-ekran-görüntüleri)
  * [Sınırlar](#sınırlar)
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

## Vitrin

Aşağıdakilerin hepsi düzenleyicinin içinde, açıp yapıldığı parçalara kadar inebileceğin bir devre olarak çalışır.
Görüntüler masaüstü uygulamasından alındı (`npm run showcase:shots`, açık tema, Türkçe arayüz).

<p align="center">
  <img src="docs/img/tr/showcase-logo.gif" alt="Piksel saati, 16 bitlik adres sayacı ve 64K x 12 ROM ile 320 x 80 RGB video ekranına Logic Design Studio logosunu çizen devre" width="900">
  <br><sub><b>Logoyu gerçek bir devre çiziyor.</b> Piksel saati 16 bitlik adres sayacını ilerletiyor, 64K × 12 ROM resmi tutuyor, 320 × 80 RGB video ekranı onu piksel piksel boyuyor. Reset'ten başlayarak, piksel saati 10 kHz'deyken gerçek hızında kaydedildi (devrenin kendi 100 kHz'i 64K adresin hepsini bir saniyeden kısa sürede tarıyor).</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/img/tr/showcase-color-blocks.gif" alt="RV32I Oyun Konsolu'nun karo ve sprite çipinde çalışan renkli düşen bloklar oyunu Color Blocks"><br><sub><b>Renkli Bloklar.</b> Tek çevrimli RV32I işlemcide çalışan bir C programı karo ve sprite çipini sürer: 7 renkli parça, NEXT, puan ve seviyeler; 4,2 kHz'te saniyede 40 kare.</sub></td>
    <td width="50%" valign="top"><img src="docs/img/tr/showcase-color-snake.gif" alt="RV32I Oyun Konsolu'nun karo ve sprite çipinde çalışan, kare bloklardan yılan oyunu Renkli Yılan"><br><sub><b>Renkli Yılan.</b> Resmi karo ve sprite çipi oluşturur: gövde harita karoları, baş ve kuyruk karede birkaç piksel kayan sprite'lar. 6 kHz'te saniyede 40 kare, yönü bir betik verir.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/tr/showcase-color-bricks.gif" alt="RV32I Oyun Konsolu'nun karo ve sprite çipinde çalışan tuğla kırma oyunu Renkli Tuğlalar"><br><sub><b>Renkli Tuğlalar.</b> Tuğlalar harita karoları, top ve 4 parçalı raket sprite'lar; pembe tuğla iki vuruşta kırılır, altın tuğla bir fanfar çalar. 4,2 kHz'te saniyede yaklaşık 31 kare, yönü bir betik verir.</sub></td>
    <td valign="top"><img src="docs/img/tr/showcase-ball.gif" alt="Tüm Çipler örneği: karo ve sprite çipinde damalı bir zeminde seken top sprite'ı"><br><sub><b>Zıplayan top.</b> <i>Tüm Çipler</i> örneği: tek bir C programı yoldaki üç çipi birden sürer; top sprite'ı karo ekranında seker, VGA metni ve UART da çalışır.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/tr/showcase-doom.gif" alt="İşletim sistemi makinesi parçasının ekranında oynayan Freedoom tanıtım demosu; Doom, makinenin RV32IMA işlemcisinde çalışıyor"><br><sub><b>İşletim sistemi makinesinde Doom.</b> Freedoom ile doomgeneric, V profilinin RV32IMA modelinde çalışır: kendine ait 320 × 200 paletli bir ekran ve bir klavye; uygulamada saniyede yaklaşık 13 kare.</sub></td>
    <td valign="top"><img src="docs/img/tr/showcase-doom-window.gif" alt="Doom makinesinin penceresi: freedoom1.wad'ın göründüğü Veri dosyası satırı; Başlat'a basılınca Doom açılır, Ekran panelinde önce başlık ekranı, sonra ilk demo oynar"><br><sub><b>Kendi WAD dosyanız.</b> Örnek, Freedoom'u makinenin RAM'ine veri dosyası olarak yükler; pencerenin Veri dosyası satırı başka bir IWAD da alır (örneğin asıl <code>doom1.wad</code>), Başlat'a basınca Doom onunla açılır.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/tr/showcase-gate-cube.gif" alt="Kapı düzeyi 3B dönüşüm çipinin döndürdüğü, kapı düzeyi 2B GPU'nun doldurduğu küp"><br><sub><b>İki kapı çipinden küp.</b> <code>XFORM3D</code> (717 kapı) köşeleri döndürüp izdüşürür, <code>GPU2D</code> (2.627 kapı) yüzleri doldurur; saat çevrimi başına bir piksel.</sub></td>
    <td valign="top"><img src="docs/img/tr/showcase-shapes3d.gif" alt="Bir ROM'un sürdüğü 3B grafik çipi: üçgen, kare, piramit ve küp dönüyor"><br><sub><b>İşlemcisiz 3B çip.</b> Bir sayaç 64 kare × 32 komutluk bir ROM'u adımlar; 3B grafik çipi bir üçgeni, bir kareyi, bir piramidi ve bir küpü döndürür.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/tr/showcase-landscape.gif" alt="Karo ve sprite çipinde bulutlu, kayan karo manzara ve bir uçak sprite'ı"><br><sub><b>Kayan manzara.</b> <i>Karo ve Sprite</i> örneği: işlemci yalnız kaydırmayı, harita girdilerini ve uçak sprite'ını yazar; 256 × 240 resmi çip oluşturur.</sub></td>
    <td valign="top"><img src="docs/img/tr/showcase-seaside.gif" alt="Karo ve hareketli nesne grafik işlemcisinin Deniz Kıyısı örneği: bulutlar, adalar, güneş, martılar, zıplayan bir balık ve yelkenli bir tekneyle kayan bir deniz kıyısı"><br><sub><b>İşlemcisiz deniz kıyısı.</b> İki sayaç ve bir ROM, karo ve sprite çipine karede 16 yazma verir: martılar, zıplayan balık, tekne; güneş bulutların arkasında kalır.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/tr/showcase-mandelbrot.gif" alt="SoC veriyolunda bellek ve hesapladığı Mandelbrot kümesini çizen VGA ekranıyla RV32IM işlemci"><br><sub><b>RV32IM SoC: Mandelbrot.</b> Bir assembly programı kümeyi sabit noktalı (Q4.12) hesaplayıp 320 × 240 VGA belleğine yazar; 100 kHz'te 2-3 dakika, burada 20 kat hızlı.</sub></td>
    <td valign="top"><img src="docs/img/tr/showcase-gpu2d.gif" alt="2B GPU örneği: kapı düzeyi GPU'nun çizdiği çizgiler, bir uzaylı sprite'ı ve üçgenler"><br><sub><b>2B GPU.</b> Bresenham çizgileri, 8 × 8 sprite'lar ve üçgenler; her biri işlemcinin tek bir yazmasıyla gider. İşlemci, GPU ve ekran mantığı hep kapılar ve D flip-flop'lar.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/img/tr/showcase-own-isa-os.gif" alt="LDS-16 işlemci devresinde üç görevi çalıştıran kesintili çok görevli çekirdek: TTY satırları ve onaltılık haneler değişiyor" width="720">
  <br><sub><b>Kendi işlemcimizde kesintili (preemptive) çok görevli bir işletim sistemi (6.x).</b> LDS-16, standart parçalardan çizilmiş, kendi komut setiyle 16 bitlik bir işlemci. C ve assembly ile yazılmış çekirdek örneği onu zamanlayıcı kesmesiyle üç görev arasında paylaştırıyor: A görevi alt onaltılık hanelerde sayıyor, B görevi üst hanelerde AA / 55 yakıp söndürüyor, C görevi satırlarını TTY'ye yazıyor. Bir görev geçişi en çok 259 saat çevrimi sürüyor; 1.000 çevrimlik tikte çekirdek zamanın yaklaşık %29'unu kullanıyor.</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-own-isa-window.png" alt="Kesintili çekirdeğin C kaynağı ve C derleyicisinin ürettiği LDS-16 assembly'siyle kendi işlemci penceresi" width="900">
  <br><sub>Kendi işlemci penceresi: çekirdeğin C kaynağı ve eşleme güdümlü C derleyicisinin ondan ürettiği LDS-16 assembly'si; 898 kod ve 314 veri sözcüğüne derlendi.</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-linux.gif" alt="İşletim sistemi makinesi parçasında açılıp uname, cpuinfo ve bir aritmetik echo'ya cevap veren BusyBox kabuğuna ulaşan Linux 6.18" width="900">
  <br><sub><b>İşletim sistemi makinesi parçasında gerçek Linux.</b> BusyBox'lı RV32 Linux 6.18, Sv32 sayfalamalı ve yerleşik SBI'lı bir RV32IMA makinede açılıp <code>uname -a</code> ve <code>/proc/cpuinfo</code> komutlarına cevap veren bir kabuğa ulaşıyor. Pencerede açılış yaklaşık 6 s sürüyor; bu kayıt iki kat hızda oynatılıyor. Çekirdek görüntüleri <code>scripts/linux</code> ile derlenir, programla gelmez.</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-debugger.png" alt="Çalışan tek çevrimli RV32I şablonunun yanında RV32I hata ayıklayıcı: sembollü disassembly, yazmaçlar ve bellek" width="900">
  <br><sub><b>RV32I hata ayıklayıcı.</b> Tek çevrimli şablon için derlenmiş bir C programı bir durak noktasında durdu ve adım adım ilerletildi: programın sembolleriyle disassembly, değişenleri işaretli ABI adlı 32 yazmaç, çevrim sayacı ve bir bellek görünümü.</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-serv-gates.png" alt="Verilog ile yazılmış RV32I çekirdeği SERV, TTY'ye Fibonacci sayıları yazan kapı IC'lerinden bir devre olarak" width="900">
  <br><sub><b>Verilog'dan kapılara (6.0).</b> Bit seri RV32I çekirdeği SERV, Verilog kaynağından okunup 48 IC'ye (647 kapı, 185 D flip-flop, yazmaç dosyası bir kütüphane RAM'inde) çevrildi ve konsolun tanıtım programını 5 kHz'de çalıştırıyor. Her IC kapılarına kadar açılır.</sub>
</p>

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
* **Verilog / VHDL'den kapılara (masaüstü, 6.0):** bir HDL parçasında *Kapılara genişlet…* ve *Dosya → HDL'yi Kapı Olarak
  İçe Aktar…* bir tasarımı yerleştirilmiş ve kablolanmış bir kapı IC'leri ağacına çevirir
  ([ayrıntılar aşağıda](#verilog-ve-vhdlden-kapılara)).
* **Kendi komut setin (6.x):** bir komut setini JSON ile tanımla, onun için assembly ya da C alt kümesi yaz; LDS-16
  örnek işlemcisinde kesmeler, tuzaklar (trap), bir zamanlayıcı ve küçük, kesintili bir işletim sistemi var
  ([ayrıntılar aşağıda](#kendi-komut-setin-ve-üstünde-küçük-bir-işletim-sistemi)).
* **İşletim sistemi makinesi:** çıplak programları, FreeRTOS ve Zephyr örneklerini çalıştıran, RV32 Linux'u kabuğa
  kadar açan, GDB sunuculu, komut düzeyinde bir RV32 makine parçası (T ve V profilleri).
* **Ders modu (6.2'de yeni):** senin devrende denetlenen 21 adım adım ders; yarım toplayıcıdan RV32I işlemcisinin
  içindeki kendi ALU'na kadar, ipuçları, karşı örnekler ve öğretmen araçlarıyla ([aşağıda](#ders-modu)).
* **Araçlar (Araçlar menüsü):** sayı tabanı dönüştürücü, bellek hex düzenleyici, Telnet terminali.
* **Türkçe ve İngilizce arayüz.**

---

## Kendi işlemcin, C ile programlanır

**RV32I şablonu** (hazır devrelerin *İşlemciler* kategorisinde), düzenleyicinin standart parçalarıyla çizilmiş eksiksiz,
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

Kapı düzeyi hazır devreleri (*Kapı Düzeyi ve Verilog* kategorisi), şablonun sekiz birim yongasını yalnız 1 bitlik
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

### Verilog ve VHDL'den kapılara

6.0 sürümü (yalnız masaüstü), Verilog ya da VHDL ile yazılmış bir tasarımı elle kurulmuş kapı düzeyi bir yongayla aynı
parçalardan oluşan bir devreye çevirir: 1 bitlik kapılar, D flip-flop'lar, ayırıcılar ve kütüphane IC'leri.

* Bir Verilog / VHDL Entity parçasında **Kapılara genişlet…**, bir dosya için **Dosya → HDL'yi Kapı Olarak İçe Aktar…**.
  Verilog'u yosys (kurulu olan ya da WebAssembly derlemesi), VHDL'yi kurulu olması gereken ghdl okur. Pencere her
  aşamayı ve süresini, ardından bir özet gösterir (IC, kapı, flip-flop, bellek, seviye).
* Kapı kütüphanesinin kuralları geçerlidir: kapılarla üretilmiş bir saat ya da asenkron reset, çıkarsanmış bir
  mandal (latch) ya da hiçbir sentez aracının kabul etmediği şeyler (`#` gecikmeleri, `$display`, sınırsız
  döngüler) HDL satırıyla birlikte hata olarak bildirilir.
* Bellekler biçimleri uyduğunda kütüphane RAM'i, çift kapılı RAM ya da ROM olur, uymadığında flip-flop'lar.
* Tek sayfaya sığmayan tasarımlar bir IC ağacı olur (sayfa başına en çok 70 parça ve 12 IC); girişler solda, çıkışlar
  sağda, kapılar mantık seviyesine göre sütunlarda yerleşir. Sonuç her seferinde aynıdır, IC'ler düzenleyebileceğin
  sıradan kütüphane IC'leridir; yeniden üretmek düzenlenmiş bir IC'yi değiştirmeden önce sorar.
* Örnek olarak iki işlemci gelir: **Verilog'dan SERV** (48 IC, 647 kapı, 185 D flip-flop, konsolda 5 kHz) ve
  **Verilog'dan PicoRV32** (232 IC, 4.052 kapı, 577 D flip-flop, 2 kHz). İkisi de bütün RV32I eş adımlı (lockstep)
  programlarını her komut getirme, RAM yazma ve yazmaç komut seti benzeticisiyle aynı olacak şekilde çalıştırır.

Sürüm notları: [docs/releases/6.0.0.md](docs/releases/6.0.0.md).

### Kendi komut setin ve üstünde küçük bir işletim sistemi

İşlemcinin RISC-V olması gerekmez. *Araçlar → Kendi işlemci programı…* (webde: araç çubuğundaki *ISA* düğmesi) kendi
komut setini tanımlar ve onun için program derler; masaüstünde olduğu gibi tarayıcıda da çalışır:

* **Komut seti:** JSON olarak biçimler, komutlar ve sözde komutlar; bayt ya da sözcük adresli, adlandırılmış işlenen
  kümeleriyle;
* **C eşlemesi:** C derleyicisinin işlemlerinin senin komutlarınla nasıl yazıldığı; isteğe bağlı bir kesme bölümü
  (giriş / çıkış) ve sistem işlemleriyle;
* **Assembly**, **C** ya da **C + Assembly** (bir C dosyası ve bir assembly dosyası tek programa derlenir). C alt
  kümesinde `int`, `unsigned`, `char`, işaretçiler, tek boyutlu diziler ve fonksiyonlar, `__interrupt` işleyicileri ve
  `__ei`, `__di`, `__trap`, `__mfc`, `__mtc` yerleşik fonksiyonları var. Derleyici eşleme üzerinden assembly yazar,
  eşlemenin bıraktığı işlemler için çalışma zamanı yordamları ekler, başka fonksiyon çağırmayan fonksiyonların
  değişkenlerini yazmaçlarda tutar;
* *Derle* listeyi ve üretilen assembly'yi gösterir; *Devreye yükle* programı hedef olarak etiketlenen belleklere
  koyar ve işlemcinin reset düğmesine basar.

*LDS-16 İşlemci* hazır devresi hazır bir örnektir: standart parçalardan çizilmiş, 8 yazmaçlı, 4K sözcüklük komut ROM'u
ve 32K sözcüklük veri RAM'i olan, tek çevrimli 16 bitlik bir işlemci. 6.x sürümleri ona şunları ekledi:

* **kesmeler ve tuzaklar:** `eret`, `ei`, `di`, `trap`, `mfc`, `mtc` ve EPC, STATUS, CAUSE, IVEC makine yazmaçları;
  bir kesmeye girmek tek saat çevrimi sürer; geçersiz bir komut tuzağa düşer;
* bellek haritasında (0xFF04-0xFF06) her periyotta kesme üreten **bir zamanlayıcı**;
* pencerenin örnek kutusunda **dört örnek:** assembly ile bir zamanlayıcı kesmesi ve üç çekirdek. İşbirlikçi
  (cooperative) çekirdek görevleri `yield()` içinde değiştirir; kesintili (preemptive) çekirdek zamanlayıcı
  kesmesiyle ve `trap` ile girer, görevin yazmaçlarını, EPC ve STATUS'u kısa bir assembly `kernel_entry` ile görevin
  kendi yığıtına kaydeder ve C ile yazılmış bir zamanlayıcıyı (scheduler) çalıştırır: sıralı dağıtım (round robin),
  tik cinsinden `sleep`, yığıt bekçileri (canary) ve bir boşta görevi. En uzun görev geçişi 259 saat çevrimi; 1.000
  çevrimlik periyotta çekirdek zamanın yaklaşık %29'unu alır.

Örnekler devrede komut düzeyindeki modelle eş adımlı çalışır (`npm run test:own-isa-circuit`); çekirdek testleri her
geçişte yazmaçları, PC'yi ve kesme iznini denetler. Proje devreyle birlikte kaydedilir.

## Ders modu

*Yardım → Dersler…* (ve örnek galerisindeki *Dersler* düğmesi) devreyi her zamanki düzenleyicide kendin kurduğun adım
adım dersleri açar. Her adım **senin** devrende denetlenir: ne yaptığına göre, ders yapıyla ilgiliyse neden
yapıldığına göre de; parçaların yeri ve adları önemli değildir.

* **Üç seride 21 ders:** *Kapılardan RV32I'ya* (12: yarım toplayıcı, tam toplayıcı, 4 bitlik toplayıcı,
  toplayıcı-çıkarıcı, ALU dilimi, bayraklar, mandaldan yazmaca, yazmaç dosyası, kaydırıcı, 32 bitlik ALU, ALU'nun
  RV32I işlemcisinde, genişleme yolunda kendi çevre birimin), *Tuğla oyunu* (6) ve *Kapılardan UART* (3). Her ders,
  sonrakinin kullandığı bir entegreyle biter; atladığın dersin yerine referans entegre gelir.
* **Denetimler:** doğruluk tabloları (tam ya da örneklemeli), saatli diziler, işlemcinde referans modelle adım adım
  çalışan programlar ve 8N1 seri çerçeveler. Hata olunca bir karşı örnek görürsün: doğruluk tablosu satırı, son saat
  adımları, farklılaşan ilk komut ya da yazmaç, ya da seri çerçevenin baytı ve biti; tuvalde de işaretlenir.
* **İpuçları** istenince kademe kademe gelir, çözüm asla devreye yapıştırılmaz. Düzenleyici hiç kilitlenmez.
* **İlerleme** oturumlar arasında saklanır ve proje dosyasına kaydedilir.
* **Öğretmenler için:** bir sayfadan `.ldslesson` ders dosyası üret, başkalarının yazdığı dersleri içe aktar, bütün
  adımları aç ve öğrencilerin `.ldsprogress` dosyalarını tek bir tabloda topla (CSV).
* Dersler kullanım kılavuzuna ve *Sıfırdan İşlemciye* kitabının ilgili bölümlerine bağlanır.

---

## Diğer ekran görüntüleri

<p align="center">
  <img src="docs/img/tr/showcase-ttl-clock.gif" alt="74192 sayıcılar, 7447 kod çözücüler, bir 7408 ve altı yedi parçalı göstergeden kurulmuş, saniyeleri sayan dijital saat" width="900">
  <br><sub>Gerçek 7400 serisi çiplerden 24 saatlik dijital saat: altı 74192 BCD sayıcı, altı 7447 kod çözücü ve 6 ile 24 sıfırlamaları için bir 7408, 1 Hz'de ilerliyor (kayıttan önce birkaç saniye 1 kHz'de çalıştırıldı).</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-fsm.png" alt="Üç fazlı trafik ışığı ve çözülmüş flip-flop denklemleriyle sonlu durum makinesi tasarımcısı" width="900">
  <br><sub>FSM tasarımcısı: durum tablosu olarak bir trafik ışığı; D flip-flop ve çıkış denklemleri çözülüyor, devre tuvale çiziliyor.</sub>
</p>

<p align="center">
  <img src="docs/img/tr/showcase-fpga.png" alt="TTL dijital saatin DE10-Lite kartının altı yedi parçalı göstergesine eşlendiği FPGA kart eşleme penceresi" width="900">
  <br><sub>FPGA akışı: TTL saat Verilog'a çevriliyor, altı göstergesi Terasic DE10-Lite kartının HEX0–HEX5 göstergelerine eşleniyor.</sub>
</p>

## Sınırlar

Programın yapmadıkları ya da yavaş yaptıkları. Hızlar tek bir bilgisayarda ölçüldü, seninkinde farklı olacaktır.

* **Kapı düzeyi tasarımlar yavaştır.** Kapı düzeyindeki RV32I konsolunun tamamı Yılan'ı uygulamada derlenmiş kapı
  adasıyla yaklaşık 25 kHz'de çalıştırır (adasız, başsız 9,3 kHz); 2B GPU'lu ve 3B dönüşümlü konsol yaklaşık 16 kHz'de,
  Verilog'dan SERV 5 kHz'de, PicoRV32 2 kHz'de çalışır. Kapı Küpü'nün üçgen üçgen çizildiğini görebilirsin. Linux açan
  işletim sistemi makinesi bir devre değil, komut düzeyinde bir modeldir (yaklaşık 5-18 MIPS).
* **Derlenmiş kapı adası deneyseldir** ve varsayılan olarak kapalıdır (*Ayarlar → Tercihler → Performans*).
  Masaüstünde kurulumla gelen clang'a ihtiyaç duyar; yalnız *Hızlı* zamanlama kipini hızlandırır.
* **Masaüstü: yalnız Windows** (Windows 10 / 11, x64). macOS ya da Linux derlemesi yok.
* **Web sürümü 5.0'da kalıyor.** 6 (HDL'den kapılara) ve 6.x (LDS-16'nın kesmeleri, zamanlayıcısı ve çekirdekleri)
  masaüstü sürümleridir; webde kendi işlemci penceresi 5.0'daki hâliyle durur. Tarayıcıda RV32I için C / C++
  derleyicisi yoktur: başka yerde derlenmiş bir ELF yükle ya da assembly yaz.
* **HDL'den kapılara** sentezlenebilir Verilog'u yosys ile okur; VHDL için ghdl kurulu olmalıdır. `#` gecikmeleri,
  `$display`, sınırsız döngüler, kapılarla üretilmiş saatler ya da asenkron resetler ve çıkarsanmış mandallar olmaz.
* **Kendi komut seti C derleyicisi bir alt kümedir:** `struct`, `union`, `enum`, `typedef`, `switch`, `goto`,
  `float`, `double`, `long`, `short`, çok boyutlu diziler, fonksiyon işaretçisi üzerinden çağrı, değişken sayıda
  argüman ve satır içi assembly yoktur (C + Assembly kipini kullan).
* **Küçük ekranlar:** oyun konsolunun ekranı 16 renkli 32 × 32 piksel; karo ve sprite yongası 256 × 240 (ya da
  256 × 192), VGA metin örneği 20 × 15 karakter verir.
* **Linux** için çekirdek ve BusyBox görüntüleri `scripts/linux` (WSL) ile derlenmelidir; bunlar GPL ikilileridir ve
  programla gelmez. İşletim sistemi makinesinde disk, ağ ya da ekran yoktur: bir 16550 seri konsol, bir RTC, GPIO
  ve en çok 64 MB RAM.
* **Üretici FPGA akışları** için Vivado, Quartus ya da ISE kurulu olmalıdır; tarayıcıda yalnız Yosys ve nextpnr-ecp5
  çalışır.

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
`Logic.Design.Studio-Kurulum-6.4.1.exe` dosyasını indirip kurulumu çalıştır.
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
npm run test:v5-xform3d         # kapı düzeyi 3B dönüşüm yongasını modeliyle karşılaştırır
npm run test:v6-gates           # HDL'den kapılara: üretilen devreleri netlist benzeticisiyle her çevrimde karşılaştırır
npm run test:v6-cpu             # Verilog'dan SERV ve PicoRV32'yi komut seti benzeticisiyle karşılaştırır
npm run test:v6-samples         # programla gelen SERV / PicoRV32 IC'lerini yeniden üretip bayt bayt karşılaştırır
npm run test:v6-ui              # Kapılara genişlet penceresi: yerleşim ve yeniden üretim
npm run test:own-isa            # kendi komut seti assembler'ı, C alt küme derleyicisi, kesmeler ve modelde çekirdekler
npm run test:own-isa-circuit    # LDS-16 örnek programları LDS-16 devresinde, eş adımlı
npm run test:own-isa-gui        # masaüstü derlemesi: kendi işlemci penceresi ve çalışan kesintili çekirdek (npm run build sonrası)
npm run test:linux-boot         # RV32 Linux işletim sistemi makinesinde kabuğa kadar açılır (build/linux görüntüleri gerekir)
npm run test:lessons           # ders modu: her dersin çözümü geçer, başlangıcı ve mutantları kalır, en + tr
npm run test:preset-layout      # hazır devrelerde hiçbir parça ya da etiket üst üste binmez
npm run test:gui-perf           # masaüstü derlemesi: oyunlar saniyede 30 ekran güncellemesi ve kare tutar (npm run build sonrası)
npm run bench           # benzetim hızı ölçümü
npm run showcase:shots  # README görüntüleri ve GIF'leri (npm run build sonrası; ffmpeg gerekir)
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

Telif hakkı © 2026-2027 Şafak Şahin.

Logic Design Studio, [GNU Genel Kamu Lisansı v3.0 ya da sonrası](LICENSE) ile lisanslanmıştır. Bu lisansın
şartlarıyla kopyalanabilir, değiştirilebilir ve paylaşılabilir: ondan yapılan bir program bu telif bildirimini
korumalı ve kaynak koduyla birlikte aynı lisansla yayımlanmalıdır.

*Logic Design Studio* adı ve logosu lisansın kapsamında değildir. Değiştirilmiş bir sürüm kendi adını ve logosunu
kullanmalı; kendini Logic Design Studio ya da onun geliştiricisinin yaptığı bir program olarak sunmamalıdır.

DOOM, id Software LLC'nin markasıdır. Bu proje id Software ile bağlantılı değildir ve onun onayını taşımaz; OS
makinesi doomgeneric uyarlamasını özgür Freedoom oyun verisiyle çalıştırır.

`src/fpga/boards` klasöründeki FPGA kart tanımlarının çoğu
[Logisim-evolution](https://github.com/logisim-evolution/logisim-evolution) projesinden alınmıştır (GPL-3.0) ve onun
kart dosyası biçimini kullanır. Bu dosyaların kaynakları ve bu proje için yazılan kartlar
[`src/fpga/boards/NOTICE.md`](src/fpga/boards/NOTICE.md) dosyasında listelenmiştir.

Programla gelen üçüncü taraf parçalar kendi lisanslarını korur:

| Parça | Yer | Lisans |
| --- | --- | --- |
| SERV (Olof Kindgren), *Verilog'dan SERV* örneğinin Verilog'u | `src/presets/rv32i/hdlSamples` | ISC, [licenses/SERV-LICENSE.txt](licenses/SERV-LICENSE.txt) |
| PicoRV32 (Claire Xenia Wolf), *Verilog'dan PicoRV32* örneğinin Verilog'u | `src/presets/rv32i/hdlSamples` | ISC, [licenses/PICORV32-LICENSE.txt](licenses/PICORV32-LICENSE.txt) |
| LLVM (clang, ld.lld), masaüstü kurulumuyla gelir | `build/llvm` (depoda değil) | LLVM istisnalı Apache-2.0, [licenses/LLVM-LICENSE.TXT](licenses/LLVM-LICENSE.TXT); içine bağlı zlib, zstd ve libxml2: [Zlib](licenses/ZLIB-LICENSE.txt), [BSD-3-Clause](licenses/ZSTD-LICENSE.txt), [MIT](licenses/LIBXML2-LICENSE.txt) |
| OS makinesi için Doom: doomgeneric (sabitlenmiş commit) ve karşılık gelen kaynağı, compiler-rt yerleşik işlevleri, Freedoom 0.13.0 `freedoom1.wad`, masaüstü kurulumuyla gelir | `build/doom-dist` (`npm run bundle:doom`, depoda değil) | GPL-2.0-or-later (GPL-3.0-or-later olarak kullanılır), LLVM istisnalı Apache-2.0, BSD-3-Clause; bildirimler paketin `LICENSES/` klasöründe |
| FreeRTOS çekirdeği, *FreeRTOS* örneği için | `toolchain/rv32i/freertos` | MIT, [LICENSE.md](toolchain/rv32i/freertos/LICENSE.md) |
| LDS makineleri için Zephyr kart ve SoC dosyaları | `zephyr` | Apache-2.0 (SPDX başlıkları) |

`toolchain/rv32i` içindeki, programlarına bağlanan çalışma zamanı dosyaları MIT lisanslıdır
([toolchain/rv32i/LICENSE](toolchain/rv32i/LICENSE)); derlediğin programları istediğin gibi lisanslayabilirsin.

[licenses/THIRD-PARTY.md](licenses/THIRD-PARTY.md) masaüstü kurulumunun içindeki her şeyi ve lisansını listeler;
`licenses` klasörü kurulumla birlikte gelir. id Software'in paylaşımlı sürüm `doom1.wad` dosyası özgür yazılım değildir ve hiçbir zaman pakete konmaz.
