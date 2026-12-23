# v4 yol haritası: işletim sistemi / RTOS platformu (özet)

Ayrıntılar İngilizce belgede: [v4-os-platform.md](v4-os-platform.md). Bu belge yalnızca durum tespiti, eksikler ve
plan içerir; ürün kodu yoktur.

## Bugün elimizde ne var

- **RV32I şablonu (devre katmanı)**: tek çevrimli RV32I, 8 birim IC. CSR, kesme, zamanlayıcı yok; SYSTEM grubundaki
  her komut (ECALL, EBREAK, dolayısıyla CSR komutları ve MRET de) çekirdeği durdurur. Harvard yapısında: veri yolu
  ROM'u okuyamaz. ROM 64 KB, RAM 64 KB, zaman kaynağı yalnızca CYCLES yazmacı. Kesme girişi yok.
- **Rv32imCore (davranışsal çekirdek)**: RV32IM + Zicsr, yalnızca makine kipi. mstatus, mie, mip, mtvec (doğrudan ve
  vektörlü), mepc, mcause, mtval, mscratch, sayaçlar var; tuzaklar doğru nedenlerle çalışıyor, MRET var, PLIC
  üzerinden harici kesme var. **Zamanlayıcı kesmesi (mtime / mtimecmp) yok**, FENCE.I, A, C, S/U kipleri, MMU, PMP
  yok.
- **Hız** (başka testler çalışırken ölçüldü): şablon 11 - 27 bin komut/s; Rv32imCore 3,1 - 3,6 milyon komut/s. Profil:
  zamanın yarısı her komutta iz kaydı tutmaya ve komutu metne çevirmeye gidiyor. Atılacak küçük bir JS yorumlayıcı
  aynı döngüde 180 - 210 milyon komut/s yaptı; yani yavaşlık dilden değil, yapıdan geliyor. Tam özellikli bir JS
  motoru için 30 - 100 MIPS gerçekçi.
- Arayüzde RV32IM parçası her saat kenarında bir komut çalıştırıyor, yani hızı devrenin saatiyle (kHz) sınırlı.
- Derleyici zinciri (clang 23), ELF yükleyici, RV32I hata ayıklayıcı (kesme noktası, adım, sembol), VT100 terminal
  ve Telnet için gerçek TCP sunucusu var. GDB desteği yok.

## Eksikler

- **İş birliğine dayalı küçük RTOS bugün çalışır**: yalnızca yazılım ister (görev başına yığın, birkaç satırlık
  bağlam değiştirme). Eksik olan bir kütüphane ve örnek.
- **Kesmeli (preemptive) RTOS** için iki katmanda da mtime / mtimecmp zamanlayıcısı ve MTIP gerekiyor; şablonda
  ayrıca CSR birimi, MRET, tuzak yolu ve bir kesme girişi.
- **FreeRTOS**: RV32I + Zicsr, makine kipi, mstatus / mie / mepc / mcause / mtvec, MRET, ECALL ile görev değişimi,
  herhangi bir adreste 64 bit mtime / mtimecmp, kesme yığını. Şablonun Harvard yapısı sorun değil.
- **Zephyr**: ek olarak FENCE.I, PLIC öncelik yazmaçları, 16550 ya da Altera JTAG UART ve bir kart tanımı. Zephyr
  veriyi ROM'dan okuduğu için şablonda olduğu gibi çalışmaz; ya ROM'a veri okuma kapısı ya da yalnızca hızlı
  çekirdek.
- **Linux**: RV32IMA, M/S/U kipleri, Sv32 MMU, SBI (OpenSBI ya da gömülü), aygıt ağacı, 16550 UART, 32 - 64 MB RAM.
  MMU'suz (nommu) yol daha kısa olabilir; güncel destek doğrulanmalı.

## Önerilen mimari

- Hızlı işletim sistemi çekirdeği olarak Rv32imCore seçilir; çalıştırma motoru (toplu çalıştırma, çözüm önbelleği,
  düz RAM, halka iz tamponu) ile öğretim sarmalayıcısı (bugünkü parça) ayrılır. Tüm platformu tek modelde tutan bir
  "OS makinesi" simülasyon işçisinde kendi hızında çalışır.
- Aynı C programının iki katmanda da çalışması için ortak bir **LDS-M profili**: RV32I + Zicsr, aynı CSR kümesi,
  aynı zamanlayıcı adresleri (şablonun boş MMIO yazmaçları +20..+2C), bilinmeyen CSR iki tarafta da tuzak. Hızlı
  çekirdekte ayrıca QEMU `virt` benzeri bir bellek haritası; böylece hazır Zephyr / Linux ayarları az değişiklikle
  kullanılır.
- Uygunluk testleri: riscv-tests (BSD-3) rv32ui / um / mi, sonra si / ua; riscv-arch-test imzaları (BSD-3 ve
  Apache-2.0, dosya dosya bakılmalı). Hepsi LDS'nin GPL-3.0 lisansıyla uyumlu.
- GDB: Electron ana süreçte TCP sunucusu (Telnet gibi), protokol ayrı bir TS modülünde; önce hızlı çekirdek, sonra
  şablon.
- C++ yalnızca Linux aşamasında ve ölçülmüş kazançla: önce WebAssembly (masaüstü ve ileride web), gerekirse N-API.

## Aşamalar ve süreler

| Aşama | İçerik | Süre |
| --- | --- | ---: |
| A | İş birliğine dayalı RTOS kütüphanesi + UART üstünde kabuk örneği, donanım değişikliği yok | 3 - 5 gün |
| B | İki katmanda CSR / tuzak / zamanlayıcı, motorun hızlandırılması, riscv-tests | 3 - 4 hafta |
| C | Kesmeli zamanlayıcı örneği, FreeRTOS, GDB sunucusu, iz / profil görünümü | 3 - 4 hafta |
| D | S / U kipleri, Sv32 MMU, PMP, A uzantısı, Zephyr | 4 - 6 hafta |
| E | Linux: SBI, aygıt ağacı, 64 MB RAM, busybox kabuğu, gerekirse C++ motoru | 5 - 8 hafta |

İlk adım A: hemen başlanabilir ve karar beklemez. B'den önce ortak profil (özellikle zamanlayıcı adresleri)
kararlaştırılmalı.
