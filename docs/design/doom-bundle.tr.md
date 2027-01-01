# Doom paketi: kurulumun Doom için taşıdıkları (adım 2)

Durum: 2027-01-01. Plan: Doom planının 2. adımı (Doom uygulamada oynanır). Bu not, masaüstü kurulumunun taşıdığı
dosyaları ve lisanslarını anlatır; OS makinesinin onları nasıl yükleyip çalıştırdığı `os-machine-doom.md`'de. Adım 0 /
1 (ölçüm, ekran, klavye) `doom-step0.md` ve `os-display-keyboard.md`'de. Ayrıntılar İngilizce `doom-bundle.md`'de.

## 1. `npm run bundle:doom`

`scripts/bundle-doom.mjs` etkileşimli Doom'u derler ve `build/doom-dist/`'e yazar (git'e girmez, `/build/` altında):

| Dosya | Ne |
| --- | --- |
| `doom.elf` | doomgeneric + `tests/doom-step0/dg_lds.c`, `-DINTERACTIVE -DMAXFRAMES=0` ile: `-iwad freedoom1.wad`, `-timedemo` yok, kare sınırı yok. Bir tuşa basılana kadar tanıtım demosu oynar. |
| `freedoom1.wad` | Freedoom 0.13.0 Phase 1, değiştirilmeden (28,8 MB). |
| `doomgeneric-source.zip` | `doom.elf`'in GPL'in istediği karşılık gelen kaynağı: `doomgeneric/` (sabitlenmiş commit, `git archive` ile), `lds-platform/` (dg_lds.c, libc.c, include/, doom.ld, crt0-v.S, derleme betikleri, LDS lisansı), `compiler-rt/` (kullanılan yerleşik işlevler ve lisansı) ve derleme komutlarını veren `README.txt`. Her seferinde aynı bayt: sıralı adlar, sabit tarihler. |
| `LICENSES/` | `NOTICE.txt` (her parça, sürümü ya da commit'i, lisansı, kaynağı), doomgeneric'in GPL v2 metni, Freedoom'un `COPYING.txt`'si (BSD-3-Clause), compiler-rt'nin lisansı (LLVM istisnalı Apache-2.0), LDS'nin GPL v3 metni. |
| `manifest.json` | doomgeneric adresi + commit, Freedoom sürümü, compiler-rt etiketi, clang sürümü, derleme tanımları, bellek düzeni, üç dosyanın boyu ve SHA-256'sı, `builtAt`. |

Boyutlar: `doom.elf` 507 216 bayt, `freedoom1.wad` 28 795 076, kaynak zip 3 309 844; toplam yaklaşık 32,7 MB.

İndirme ve derleme `tests/doom-step0/build.mjs`'te, `npm run measure:doom` ile ortak. `build/doom/obj`'daki nesneler
kaynaklarından yeni oldukça yeniden kullanılır, paketteki bir dosya yalnız baytları değişince yazılır: ikinci çalıştırma
bir saniyeden kısa sürer ve hiçbir şeyi değiştirmez. `build/llvm` yoksa betik durur ve `npm run bundle:llvm`'i söyler.
`MAXFRAMES=0` ile `dg_lds.c` kare sınırı koymaz, yalnız 500 karede bir `LDS running` satırını basar; ölçüm derlemelerinin
sayıları değişmedi.

## 2. Kurulum

`package.json` `build.extraResources`: `build/doom-dist` → `<resources>/doom`, `licenses` → `<resources>/licenses`.
`npm run electron:build` önce `bundle:llvm`, sonra `bundle:doom`, sonra uygulama derlemesini ve electron-builder'ı
çalıştırır. `electron-builder --win --dir` ile geçici bir klasöre denendi (16 s): iki klasör de yerinde.

## 3. Lisanslar

- doom.elf bütün olarak GPL-3.0-or-later (doomgeneric GPL-2.0-or-later; compiler-rt ve crt0-v.S uyumlu). Kaynak zip
  ikilinin yanında gelir; aynı dosyalar sürüm etiketinde depoda.
- Freedoom BSD-3-Clause: bildirimi `resources/doom/LICENSES` içinde.
- id Software'in `doom1.wad` dosyası özgür değil: hiçbir zaman pakete konmaz.
- Adım 0 incelemesinin bulduğu eksikler giderildi: `licenses/` kuruluma hiç girmiyordu (artık `<resources>/licenses`);
  LLVM'in Windows ikilileri zlib 1.3.2, zstd ve (ld.lld) libxml2'yi içlerine bağlıyor, bildirimleri yoktu:
  `licenses/ZLIB-LICENSE.txt`, `ZSTD-LICENSE.txt`, `LIBXML2-LICENSE.txt`. `licenses/THIRD-PARTY.md` kurulumdaki her
  şeyi listeler.
- Açık kalan: uygulama paketindeki JavaScript kitaplıklarının (React, i18next, lucide-react, ...) lisans metinleri
  kurulumda toplanmış değil.
