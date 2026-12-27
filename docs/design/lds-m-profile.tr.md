# LDS-M profili, sürüm 1: Türkçe özet

Ayrıntılı ve bağlayıcı metin: [lds-m-profile.md](lds-m-profile.md). Bu sayfa v4'ün B ve C aşamalarındaki her işin
uyduğu ortak kuralları özetler: aynı C programı hem RV32I şablonunun yeni ayrıcalıklı sürümünde (devre katmanı) hem
hızlı çekirdekte aynı sonuçla çalışır, adım adım karşılaştırma testi (lockstep) bunu kesmelerle birlikte denetler.

## Kararlar (2026-12-26)

1. Zamanlayıcı şablonun boş MMIO yazmaçlarında (+20..+2C); ROM'a veri okuma kapısı eklenmiyor, Zephyr yalnız hızlı
   çekirdekte. *Sonra bakılabilir*: şablon seçeneği olarak ROM veri kapısı.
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
- **Araç zinciri**: yeni derleme hedefleri, kesme yığını simgesi, `lds.h` içinde CSR / kesme / zamanlayıcı
  yardımcıları.
- **Uygunluk**: riscv-tests rv32ui / um / mi ve lockstep programları.
- **İsteğe bağlı (v1.1)**: 0xF000_0034 TRACE yazmacı; programın yazdığı olay sözcükleri (görev geçişi, kesme
  işleyicisi giriş / çıkış, işaret) izleyicide görev zaman çizelgesine dönüşür (İngilizce sürümde §10).
