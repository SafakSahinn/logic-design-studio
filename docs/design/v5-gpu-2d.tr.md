# v5 GPU aşama 1: kapı düzeyinde 2B çizici (özet)

Durum: **aşama 1 bitti** (2026-12-29). Ayrıntılar İngilizce belgede: [v5-gpu-2d.md](v5-gpu-2d.md). Kullanım ve
kurulum: [gpu2d.tr.md](../gpu2d.tr.md).

- **Ne:** Yalnız kapı kitaplığının parçalarıyla (1 bitlik kapılar, D flip-flop'lar, ayırıcılar, kitaplık IC'leri)
  kurulmuş bir 2B GPU. Kapı düzeyindeki RV32I oyun konsolunun genişleme yolunda 1. yuvada durur. 32 x 32 ekranda
  dikdörtgen doldurur ve çizgi çizer. Saat çevrimi başına bir piksel üretir, bu sırada CPU programına devam eder.
- **Yonga:** `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`) 12 kitaplık bloğundan oluşur, 776 kapı ve 125 D flip-flop
  içerir. En büyük sayfasında 53 parça var.
- **Hazır devre:** `rv32i_gate_gpu2d`, "Kapı Düzeyinde RV32I Oyun Konsolu + 2B GPU (v5 önizleme)". ROM'unda "2B GPU"
  örneği yüklüdür.
- **Komut:** Tek bir 32 bitlik yazma. X0, Y0, X1, Y1 alanları 5'er bit, renk 4 bit, LINE 24. bittir. Komutlar dört
  kelimelik bir kuyrukta bekler. Her komut bir kurulum çevrimi alır, sonra her çevrimde bir piksel çizer. Çizgiler 3B
  yonganın Bresenham'ıyla adım adım aynıdır.
- **Ekranı paylaşma:** CPU'nun piksel yazması önceliklidir. O çevrimde STALL sinyali GPU'yu bekletir.
- **Yol üstünde bulunan hız hatası:** Şablonun `MMIO read` çoklayıcısının boşta kalan girişleri z okuyordu. Saat
  kenarından sonra adres otururken bu z, CPU'nun yükleme yoluna ulaşıyordu. Derlenmiş kapı adası her seferinde askıya
  alınıp baştan kuruluyordu. `closeMmioRead` artık boş girişleri tek bir sabit 0'a bağlıyor.
  - GPU konsolu (ada, wasm): 0.1 kHz → 18.9 kHz
  - Kapı düzeyindeki Snake: 19.1 kHz → 26.8 kHz
- **Testler:**
  - `npm run test:v5-gpu2d`: 1.048.576 çizginin tamamı ve 3.000 dikdörtgen denetlenir. Yonga, 60.000 çevrim boyunca
    her çevrimde modelle karşılaştırılır.
  - rv32i-games: `gpu2dDraw`, `gpu2dSample` ve `gpu2dImage` işleri.
  - `ISLAND_GPU2D=1` ile `tests/v5-compiled/island.mjs`.
- **Sıradaki:**
  - aşama 2: sprite'lar ya da blitter;
  - aşama 3: 3B yonganın üçgeni kapı düzeyinde.
