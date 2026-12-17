<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/s%C3%BCr%C3%BCm-1.1.0-2563EB" alt="Sürüm 1.1.0"></a>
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

## Ekran görüntüleri

<p align="center">
  <img src="docs/img/screenshot-editor-dark.png" alt="Koyu temada şema düzenleyici ve çalışan SAP-1 tarzı işlemci" width="900">
  <br><sub>Şema düzenleyici (koyu tema): program belleğinden çalışan SAP-1 tarzı bir işlemci.</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/screenshot-editor-light.png" alt="Açık temada 74194 kaydırmalı yazmaç devresi"><br><sub>Açık tema: 74194 TTL kaydırmalı yazmaç.</sub></td>
    <td align="center" width="50%"><img src="docs/img/screenshot-soc.png" alt="Program çalıştırdıktan sonra SoC veriyolu, bellek ve JTAG UART ile RV32IM işlemci"><br><sub>RV32IM SoC: yazmaç dosyası, yürütme izi ve veriyolu işlemleri.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/screenshot-analysis.png" alt="Tam toplayıcının türetilmiş Bool ifadeleri ve doğruluk tablosu" width="70%"><br><sub>Devre çözümleyici: Bool ifadeleri ve doğruluk tablosu.</sub></td>
    <td align="center"><img src="docs/img/screenshot-timing.png" alt="4 bitlik sayıcının zamanlama diyagramı"><br><sub>VCD dışa aktarımlı zamanlama diyagramı (kronogram).</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/img/screenshot-fpga.jpg" alt="Basys 3 kartına eşlenmiş tam toplayıcı ile FPGA kart eşleme penceresi" width="900">
  <br><sub>FPGA akışı: bir devrenin giriş ve çıkışlarını Basys 3 kartına eşleme.</sub>
</p>

---

## Gereksinimler

| Sürüm | Gerekenler |
| --- | --- |
| Masaüstü | Windows 10 ya da 11, 64 bit. Kurulum gerekmez (taşınabilir `.exe`). |
| Web | Güncel bir Chrome, Edge ya da Firefox. Tarayıcı içi FPGA araçları ilk kullanımda indirilir (Yosys ≈ 80 MB, nextpnr-ecp5 ≈ 170 MB). |
| Üretici FPGA akışları (isteğe bağlı) | Aynı bilgisayarda kurulu Vivado, Quartus Prime / Quartus II 13.0 ya da ISE (yalnız masaüstü). |

---

## İndirme

### Masaüstü (Windows)

[Releases](https://github.com/SafakSahinn/logic-design-studio/releases) sayfasından
`LogicDesign Studio-Portable-1.1.0.exe` dosyasını indirip çalıştır. Hiçbir şey kurulmaz.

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
npm run electron:build  # taşınabilir .exe ve kurulum dosyasını dist_electron/ klasörüne üret
```

### Testler

```bash
npm run test:engine     # benzetim motoru regresyon testleri
npm run test:fast-diff  # hızlı kipi referans motorla karşılaştırır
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
