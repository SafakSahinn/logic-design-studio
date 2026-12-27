# LDS-M profili, sürüm 1.1: Türkçe özet

Sürüm 1, v4'ün B ve C aşamaları için sabitlendi; 1.1 iki seçenek ekler: TRACE yazmacı (§10) ve ROM veri kapısı (§7).

Ayrıntılı ve bağlayıcı metin: [lds-m-profile.md](lds-m-profile.md). Bu sayfa v4'ün B ve C aşamalarındaki her işin
uyduğu ortak kuralları özetler: aynı C programı hem RV32I şablonunun yeni ayrıcalıklı sürümünde (devre katmanı) hem
hızlı çekirdekte aynı sonuçla çalışır, adım adım karşılaştırma testi (lockstep) bunu kesmelerle birlikte denetler.

## Kararlar (2026-12-26)

1. Zamanlayıcı şablonun boş MMIO yazmaçlarında (+20..+2C); varsayılan olarak ROM'a veri okuma kapısı yok, şablon
   Harvard kalır. *1.1'den beri*: ROM veri kapısı bir şablon seçeneği (§7, varsayılan kapalı); onunla Zephyr şablonda
   da çalışır (`lds_t` kartı).
2. Hızlı çekirdek platformu yeni bir **"OS makinesi" parçası** (C aşaması). *Sonra bakılabilir*: başka parçalara
   bağlanması.
3. E aşaması için **yerleşik SBI**.
4. Şimdilik **C uzantısı yok**: Linux ve busybox `rv32ima` olarak derlenecek.
5. Şablonun ayrıcalıklı donanımı önce **birim düzeyinde** ve **yeni bir sürüm** olarak yapılır; mevcut birimler ve
   kapı düzeyi ikizleri değişmez. *Sonra*: kapı düzeyi ayrıcalıklı sürüm (E'den sonra ya da gerekirse daha önce).
   Kapı düzeyi sürüm: bitti (2026-12-27, [v4-gate-priv.tr.md](v4-gate-priv.tr.md)).

## Kısaca kurallar

- **Komut kümesi**: RV32I + Zicsr + Zifencei (FENCE.I etkisiz) iki katmanda; çarpma / bölme (M) yalnız hızlı
  çekirdekte.
- **Kip**: yalnız makine kipi. Denetim yazmaçları: mstatus (MIE, MPIE), misa, mie, mtvec (şablonda yalnız doğrudan
  kip), mscratch, mepc, mcause, mtval (0 okunabilir), mip, sayaçlar, time = mtime, mhartid. Başka bir yazmaç
  numarası geçersiz komut tuzağı verir.
- **Tuzaklar**: geçersiz komut (2), EBREAK (3), ECALL (11); kesmeler yazılım (3), zamanlayıcı (7), dış (11).
  Hizasız erişimleri şablon denetlemez, profil programları yapmaz. mtvec 0 iken gelen tuzak çekirdeği durdurur, eski
  programlar bu yüzden aynen çalışır.
- **Zamanlayıcı**: 0xF000_0020 / 24 MTIME (salt okunur, her komut çevriminde 1 artar), 0xF000_0028 / 2C MTIMECMP
  (açılışta en büyük değer), 0xF000_0030 MSIP.
- **Dış kesme**: şablonda bir IRQ girişi, hızlı çekirdekte mevcut PLIC.
- **Bellek haritaları**: profil T (şablonla aynı) iki katmanda; profil V (QEMU `virt` benzeri) yalnız hızlı
  çekirdekte.
- **İsteğe bağlı (v1.1): ROM veri kapısı** (şablon seçeneği `romDataPort`, varsayılan kapalı; *RV32I + ROM Veri
  Kapısı* ve *RV32I + CSR / Kesmeler + UART Terminal + ROM Veri Kapısı* hazır devreleri): ROM'a ikinci bir okuma
  kapısı eklenir (IMEM iki kapılı belleğe döner, yazma kapıları bağlı değil); ROM bölgesinden (adres bitleri
  31..28 = 0) yükleme ROM'u bu kapıdan okur. ROM'a yazma hiçbir şeyi değiştirmez: düz şablon yok sayar, ayrıcalıklı
  sürüm **yazma erişim hatası** verir (mcause 7; şablonda mtval, öteki tuzaklarda olduğu gibi 0 okunur; mtvec 0 iken o komutta durur). İşi iki yeni birim IC'si
  ve üst düzey bağlantılar yapar, mevcut birimler değişmez: ROMP (veri adresinin ROM seçimi ve ROM'a yazma hattı) ve
  ayrıcalıklı sürümde AFAULT (bu hatayı TRAP'in EXC / ECAUSE / KILL / HALT / HOLD çıkışlarına katar; TRAP'in kendi
  istisnaları önce gelir). Seçenek kapalıyken devreler sürüm 1'deki gibidir. Hızlı katman ayrıcalıklı seçimi zaten
  modelliyor: profil T'de OS makinesinin ROM'u veri olarak okunur, ROM'a yazma erişim hatasıdır; lockstep testleri
  seçenek açıkken de çalışır. ROM'dan okuyan bir program (`t-rom` hedefi) seçeneği ister; başka her program
  seçenek açık da kapalı da aynı çalışır.
- **Araç zinciri**: yeni derleme hedefleri, kesme yığını simgesi, `lds.h` içinde CSR / kesme / zamanlayıcı
  yardımcıları. *1.1*: `t-rom` hedefi (`lds-rom.ld`: `.rodata` ve kurucu tablosu ROM'da kalır), ROM veri kapısı
  için.
- **Uygunluk**: riscv-tests rv32ui / um / mi ve lockstep programları.
- **İsteğe bağlı (v1.1)**: 0xF000_0034 TRACE yazmacı; programın yazdığı olay sözcükleri (görev geçişi, kesme
  işleyicisi giriş / çıkış, işaret) izleyicide görev zaman çizelgesine dönüşür (İngilizce sürümde §10).
