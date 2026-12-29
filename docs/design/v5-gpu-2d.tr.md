# v5 GPU aşama 1 ve 2: kapı düzeyinde 2B çizici (özet)

Durum: **aşama 1 bitti** (2026-12-29), **aşama 2 (sprite'lar) bitti** (2026-12-29). Ayrıntılar İngilizce belgede:
[v5-gpu-2d.md](v5-gpu-2d.md). Kullanım ve kurulum: [gpu2d.tr.md](../gpu2d.tr.md).

- **Ne:** Yalnız kapı kitaplığının parçalarıyla (1 bitlik kapılar, D flip-flop'lar, ayırıcılar, kitaplık IC'leri)
  kurulmuş bir 2B GPU. Kapı düzeyindeki RV32I oyun konsolunun genişleme yolunda 1. yuvada durur. 32 x 32 ekranda
  dikdörtgen doldurur, çizgi ve 8 x 8 sprite çizer. Saat çevrimi başına bir piksel üretir, bu sırada CPU programına
  devam eder.
- **Yonga:** `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`, IC kimliği `sub_rv32i_gpu2d_gate_v2`) 25 kitaplık IC'sinden
  oluşur, 1.444 kapı ve 389 D flip-flop içerir (aşama 1: 776 kapı, 125 flip-flop). En büyük sayfasında 53 parça var.
- **Hazır devre:** `rv32i_gate_gpu2d`, "Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)". ROM'unda "2B GPU"
  örneği yüklüdür. Aşama 2 örneğe iki resimli bir istilacı ekledi.
- **Komut:** Tek bir 32 bitlik yazma. X0, Y0, X1, Y1 alanları 5'er bit, renk 4 bit, LINE 24. bittir. Komutlar dört
  kelimelik bir kuyrukta bekler. Her komut bir kurulum çevrimi alır, sonra her çevrimde bir piksel çizer. Çizgiler 3B
  yonganın Bresenham'ıyla adım adım aynıdır.
- **Sprite'lar (aşama 2):** Üç tasarım tartıldı: (A1) yongada bir bitlik sprite'lar, (A2) yongada 4 bitlik renkli
  sprite'lar, (B) RAM'den ekrana blok kopyalayan blitter. Kullanıcı **A1**'i seçti.
  - Bellek: 4 sprite x 8 satır x 8 bit = 256 D flip-flop (GPU-SPRITES, dört GPU-SPR8). Şablon değişmedi.
  - ROW komutu (26. bit): bir yazma bir satır. Çizimlerle aynı kuyruktan geçer, bu yüzden önceden kuyruğa girmiş bir
    sprite eski satırıyla çizilir. Adres biti gerekmez.
  - SPRITE komutu (25. bit): sol üst köşesi (X0, Y0), sprite N 11:10 bitlerinde. Kapladığı dikdörtgen olarak çiziciye
    verilir (GPU-SPRCMD). Değişen tek şey PWE'dir: `SPRITE değil VEYA MASK`. 0 bitleri dahil 64 çevrim sürer.
  - Renk çizim komutuyla gelir. Arka plan rengiyle yeniden çizmek yalnız sprite'ın piksellerini siler.
  - Sağ ve alt kenarda kesilir: X1, Y1 = min(X0 + 7, 31), min(Y0 + 7, 31) (GPU-END).
  - 7. bit en soldaki pikseldir. Öncelik sırası ROW, SPRITE, LINE.
  - Değişen IC'ler yeni kimlik aldı (yonga `..._v2`, kuyruk `gpu_queue27`). Böylece kitaplıkta aşama 1'in kopyası
    varsa üzerine yazılmaz.
  - Hız düşmedi: başsız ölçümde 18.8 kHz yerine 19.2 kHz (ölçüm gürültüsü içinde aynı).
- **Ekranı paylaşma:** CPU'nun piksel yazması önceliklidir. O çevrimde STALL sinyali GPU'yu bekletir.
- **Yol üstünde bulunan hız hatası:** Şablonun `MMIO read` çoklayıcısının boşta kalan girişleri z okuyordu. Saat
  kenarından sonra adres otururken bu z, CPU'nun yükleme yoluna ulaşıyordu. Derlenmiş kapı adası her seferinde askıya
  alınıp baştan kuruluyordu. `closeMmioRead` artık boş girişleri tek bir sabit 0'a bağlıyor.
  - GPU konsolu (ada, wasm): 0.1 kHz → 18.9 kHz
  - Kapı düzeyindeki Snake: 19.1 kHz → 26.8 kHz
  - Uygulamada (aşama 1, `npm run build` sonrası): 15.5 kHz. Düzeltmeden önce derlenmiş eski bir `dist/` 0.3 kHz
    veriyordu: ölçmeden önce yeniden derle.
- **Testler:**
  - `npm run test:v5-gpu2d`: 1.048.576 çizginin tamamı, 3.000 dikdörtgen ve 1.024 konumun her birinde bir sprite
    denetlenir. Yonga, 60.000 çevrim boyunca (sprite satırları ve sprite'lar dahil) her çevrimde modelle
    karşılaştırılır. Her IC'nin en ve tr sözlük girdileri de denetlenir.
  - rv32i-games: `gpu2dDraw` (şekiller, sprite'lar, aralarda değişen satırlar, CPU pikselleri), `gpu2dSample`
    (istilacı iki resminden biri olmalı) ve `gpu2dImage` işleri.
  - `ISLAND_GPU2D=1` ile `tests/v5-compiled/island.mjs`.
- **Sıradaki:**
  - istenirse ileride blitter (veri RAM'ine bir DMA okuma kapısı gerekir);
  - aşama 3: 3B yonganın üçgeni kapı düzeyinde.
