# Sürüm yol haritası

[English](roadmap.md)

Her ana sürümün getirdikleri, sırada ne olduğu ve tasarım notlarının nerede durduğu. Sürüm notları:
[docs/releases](../releases/6.0.0.tr.md).

| Sürüm | Konu | Durum | Tasarım notları |
| --- | --- | --- | --- |
| 3 | Kapı düzeyinde RV32I işlemci | bitti | [v3-gate-level-rv32i.tr.md](v3-gate-level-rv32i.tr.md) |
| 4 | İşletim sistemi / RTOS platformu: ayrıcalıklı RV32I, OS makinesi, Linux, FreeRTOS, Zephyr | bitti (4.0.0) | [v4-os-platform.tr.md](v4-os-platform.tr.md), [lds-m-profile.tr.md](lds-m-profile.tr.md), [v4-gate-priv.tr.md](v4-gate-priv.tr.md), [os-machine.tr.md](os-machine.tr.md) |
| 5 | Kapılardan grafik yongaları ve daha hızlı bir kapı düzeyi benzetimi | bitti (5.0.0) | [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md), bu sayfa |
| 6 | Verilog / VHDL'den otomatik olarak kapı devresi (örnek olarak SERV ve PicoRV32; yalnız masaüstü, web 5'te kalır) | bitti (6.0.0) | [v6-hdl-to-gates.tr.md](v6-hdl-to-gates.tr.md) |
| 6.1 | Kendi işlemcinde işletim sistemi: kendi komut mimarisi yoluna (LDS-16) kesme, zamanlayıcı ve trap, C derleyicisine kesme işleyicileri ve C + assembly derlemesi, üzerinde iş birlikçi ve kesintili iki çok görevli çekirdek (kullanım kılavuzu, bölüm 12); RV32I'de Zephyr kapı düzeyinde, Linux OS makinesinde kalır | bitti (6.1.0) | [v6x-own-isa-os.tr.md](v6x-own-isa-os.tr.md) |
| 6.2 | Ders modu | tamamlandı (6.2.0): üç seride 21 ders, öğretmen ders dosyaları ve ilerleme dosyaları | [lesson-mode.tr.md](lesson-mode.tr.md), `src/lessons`, `npm run test:lessons` |
| 6.3 | İS makinesinde Doom | tamamlandı (6.3.0): profil V'de ekran ve klavye, veri dosyası, Doom örneği, Port nedir? dersleri | [os-display-keyboard.tr.md](os-display-keyboard.tr.md), [os-machine-doom.tr.md](os-machine-doom.tr.md), `npm run test:os-machine` |
| 6.4 | İS makinesinde ses ve kalıcı kayıtlar | tamamlandı (6.4.0): profil V'de ses çıkışı ve kayıt deposu; Doom'un efektleri, müziği (uygulamanın kendi MIDI sentezleyicisi) ve makineden uzun yaşayan kayıtları; her TTL yongasına bir veri sayfası | [os-machine-sound.tr.md](os-machine-sound.tr.md), `npm run test:os-machine`, `npm run measure:doom -- sound` |
| 6.4.1 | Daha düzenli galeri ve Doom'un ayarları | tamamlandı (6.4.1): öğrenme sırasına göre on kategorili örnek galerisi; Doom menü ayarlarını kayıt deposunda default.cfg'de saklıyor; kılavuz ses çıkışını, müziği ve kayıt deposunu anlatıyor | [os-machine-doom.tr.md](os-machine-doom.tr.md) §6, `npm run measure:doom -- saves` |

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
| XFORM3D: 2. yuvada 3B dönüşüm yongası (döndürme matrisi CPU'dan, sıralı çarpıcı ve bölücü) | bitti ([xform3d.tr.md](../xform3d.tr.md)) | |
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

Web sürümünde (5.0.0, başsız Chrome, `vite preview`, serbest saat; web'de ada JavaScript arka ucunda çalışır,
WebAssembly derleyicisi yoktur):

| Devre | Ana iş parçacığı | Ana iş parçacığı ve ada | Benzetim iş parçacığı | İş parçacığı ve ada |
| --- | ---: | ---: | ---: | ---: |
| Kapı düzeyi Yılan konsolu | 4,4 kHz | 11,0 kHz | 8,0 kHz | 15,2 kHz |
| 2B GPU konsolu | 2,3 kHz | | 4,4 kHz | 11,3 kHz |

"2D GPU" ve "Gate Cube" örnekleri tarayıcıdaki clang ile uyarısız derlenip çalıştı.

Prototipte bütün çekirdeğin tek bir ada hesabı: JavaScript'te 12 µs, kurulumla gelen clang'ın derlediği
WebAssembly'de 3,5 µs.
