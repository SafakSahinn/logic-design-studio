# Sürüm yol haritası

[English](roadmap.md)

Her ana sürümün getirdikleri, sırada ne olduğu ve tasarım notlarının nerede durduğu. Sürüm notları:
[docs/releases](../releases/5.0.0.tr.md).

| Sürüm | Konu | Durum | Tasarım notları |
| --- | --- | --- | --- |
| 3 | Kapı düzeyinde RV32I işlemci | bitti | [v3-gate-level-rv32i.tr.md](v3-gate-level-rv32i.tr.md) |
| 4 | İşletim sistemi / RTOS platformu: ayrıcalıklı RV32I, OS makinesi, Linux, FreeRTOS, Zephyr | bitti (4.0.0) | [v4-os-platform.tr.md](v4-os-platform.tr.md), [lds-m-profile.tr.md](lds-m-profile.tr.md), [v4-gate-priv.tr.md](v4-gate-priv.tr.md) |
| 5 | Kapılardan grafik yongaları ve daha hızlı bir kapı düzeyi benzetimi | bitti (5.0.0) | [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md), bu sayfa |
| 5.1 | Ders modu | planlandı | [lesson-mode.tr.md](lesson-mode.tr.md) (yalnız tasarım) |
| 6 | Verilog / VHDL'den otomatik olarak kapı devresi | sırada | henüz yazılmadı |

## 5. sürüm

| Madde | Durum | Nerede |
| --- | --- | --- |
| Adım 1: derlenmiş kapı adası prototipi (yalnız ölçüm) | bitti | `tests/v5-compiled/proto.ts` |
| Adım 2: çekirdekte ada (JS arka ucu), masaüstünde WebAssembly, Tercihler anahtarı, tanımsız girişte kenara çekilme | bitti | `src/kernel/island`, `electron/islandWasm.cjs`, `src/preferences/kernelIsland.ts` |
| Adım 3: yalnız bildirilen giriş değişiklikleri, flip-flop dizileri; 3b: yalnız görünümlerin okuduğu birleşik ağlar bekler | bitti | `src/kernel/island/runtime.ts`, `src/kernel/engine.ts` |
| MMIO okuma düzeltmesi: `MMIO read` çoklayıcısının boş girişleri 0 okur | bitti | `src/presets/rv32i/template.ts` içinde `closeMmioRead` |
| GPU aşama 1: dikdörtgenler ve çizgiler | bitti | [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md), [gpu2d.tr.md](../gpu2d.tr.md) |
| GPU aşama 2: 8 x 8 bir bitlik sprite'lar (A1 tasarımı) | bitti | aynı |
| GPU aşama 3a: dolu üçgenler | bitti | aynı |
| XFORM3D: 2. yuvada 3B dönüşüm yongası (döndürme matrisi CPU'dan, sıralı çarpıcı ve bölücü) | sürüyor <!-- xform3d: fill in (status: bitti, link to ../xform3d.tr.md) --> | |
| Blitter (RAM'den ekrana) | planlanmadı; veri RAM'inde bir DMA okuma kapısı ister | [v5-gpu-2d.md](v5-gpu-2d.md) §5 |

### Adım adım ada hızı

Yılan'ı çalıştıran kapı düzeyi oyun konsolu (CPU'nun tamamı kapı düzeyinde), başsız (`tests/sim-worker/speed.mjs`,
benzetim iş parçacığının kendi saati). Adımlar farklı günlerde ölçüldü, bu yüzden satırlar arasında bilgisayarın
durumu farklı; her commit kendi öncesini ve sonrasını aynı gün karşılaştırdı.

| Sonra | Saat hızı |
| --- | ---: |
| 4.0.0, düz çekirdek | 9,3 kHz |
| Adım 2, ada JS arka ucunda | 10,4 - 10,8 kHz |
| Adım 3, WebAssembly'de ada, yalnız bildirilen giriş değişiklikleri | 14,9 kHz |
| Adım 3b, yalnız görünümlerin okuduğu birleşik ağlar bekler | 19,1 kHz |
| MMIO okuma düzeltmesi | 26,8 kHz |

Masaüstü uygulamasında (`npm run build` sonrası `tests/gui-perf/run.mjs gateSnake --free-clock --sim-worker
--island`): ana iş parçacığı 4,0 kHz, benzetim iş parçacığı 8,8 kHz, iş parçacığı ve ada 24,8 kHz (MMIO okuma
düzeltmesinden önce). 2B GPU konsolu: uygulamada 15,5 kHz, başsız 18,9 kHz ([v5-gpu-2d.md](v5-gpu-2d.md) §3).

Prototipte bütün çekirdeğin tek bir ada hesabı: JavaScript'te 12 µs, kurulumla gelen clang'ın derlediği
WebAssembly'de 3,5 µs.
