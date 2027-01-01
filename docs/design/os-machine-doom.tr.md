# Uygulamada OS makinesinde Doom (Doom adım 2) — özet

Ayrıntılar İngilizce belgede: [os-machine-doom.md](os-machine-doom.md).

Durum: Doom planının 2. adımı ([doom-step0.tr.md](doom-step0.tr.md) ve [os-display-keyboard.tr.md](os-display-keyboard.tr.md)
sonrası). Doom masaüstü uygulamasında oynanabiliyor: **"İşletim Sistemi Makinesi: Doom"** hazır devresi (Örnek devreler,
İşletim Sistemi ve Doom grubu) oyunu OS makinesinin penceresinde çalıştırıyor. Dosyalar [doom-bundle.tr.md](doom-bundle.tr.md)'den
geliyor (`npm run bundle:doom`).

## 1. Hazır devre

`src/presets/osMachine/doom.ts`: tek OS makinesi, profil V, yalın M kipi, 64 MB RAM, komut sayan zaman tabanı; devrede
program yok. Parçanın durumunda base64 ELF yerine `builtIn: 'doom'` ve `autorun: true` var, böylece devre dosyası küçük
kalıyor (ELF 0,5 MB, WAD 27,5 MB).

- **Zaman tabanı.** Doom zamanını MTIME'dan değil, ana makinenin saatini (`Date.now`) okuyan goldfish RTC'den alıyor;
  zaman tabanı oyunun hızını değiştirmiyor. Yavaş bir bilgisayarda oyunun tic'leri yine gerçek zamanı izliyor: Doom daha
  az kare çiziyor, yavaşlamıyor.
- **Makine kurulunca** (gövde gösterilince ya da pencere açılınca) çalışma zamanı `doom.elf` ve `freedoom1.wad`
  dosyalarını `window.ldsDoom` üzerinden alıyor, WAD'ı makinenin veri dosyası yapıyor (os-machine.md §10: baytlar
  `0x8200_0000`'da, başlık `0x81FF_FFF0`'da), ELF'i yükleyip başlatıyor. Bu sırada durum satırı "Doom uygulamadan
  yükleniyor…" diyor. Kullanıcı bu arada kendi veri dosyasını verdiyse o kalıyor.
- **Pencere** Ekran paneli açık başlıyor; oynamak için resme tıklayın (oklar, Ctrl ateş, Boşluk kullan, Alt yana kay,
  Shift koş, menülerde Enter / Escape).
- **Başka bir IWAD**: pencerenin Veri dosyası satırı (Dosya yükle…) 32 MB'a kadar bir dosya alır, örneğin paylaşılan
  sürümün `doom1.wad` dosyası; makine onunla sıfırlanır, duraklatılmış kalır (Başlat).
- **Dosyalar yoksa**: web sürümünde `window.ldsDoom` yok, durum Doom'un yalnızca masaüstü uygulamasıyla geldiğini söylüyor.
  Dosyasız bir masaüstü derlemesi (geliştirmede `npm run bundle:doom` öncesi) onu çalıştırmayı söylüyor. Başka bir şey
  olmuyor; parça pencereden ELF ve veri dosyası almaya devam ediyor.

## 2. Köprü (yalnız masaüstü)

`electron/main.cjs` `lds-doom:read` (ad) ve `lds-doom:available` isteklerini karşılıyor; `electron/preload.cjs`
`window.ldsDoom.read(ad)` / `available()` sunuyor. Yalnız `doom.elf` ve `freedoom1.wad` verilir (ana süreçte bir liste,
yol geçmez), yalnız uygulamanın kendi üst sayfasına (`fromAppFrame`). Paketlenmişte `<resources>/doom/`, geliştirmede
`<repo>/build/doom-dist/`. Eksik dosya: `{ ok: false, reason: 'missing' }`.

## 3. Hız

Yürütücü 15 ms'lik dilimler çalıştırıyor; `duty` zamanın ne kadarını aldığı (varsayılan 0,8). Üretim masaüstü
derlemesinde ölçüldü (fps = saniyedeki PRESENT sayısı):

| Yürütücü | MIPS | fps (10 s) | sayfanın rAF'ı | tıklamanın çizilmesi |
| --- | --- | --- | --- | --- |
| duty 0,8 (varsayılan) | 23 - 24 | 12,4 | 125 Hz | 18 ms |
| duty 0,95 | 23 - 24 | 12,6 | 122 Hz | 19 ms |
| **duty 1 (Doom'un)** | **30 - 31** | 13,2 | 64 Hz | 34 ms |

- 0,8 ile 1 arası bir duty 15 ms'lik dilimlerde bir şey kazandırmıyor: 4 ms'den kısa dinlenme iç içe bir `setTimeout`,
  tarayıcı onu 4 ms yapıyor.
- Duty 1 dilimleri arka arkaya, aralarında sıfır gecikmeli bir yol vermeyle (`MessageChannel`) çalıştırıyor: sayfa yine
  çiziyor (64 Hz) ve girdi alıyor, makine yaklaşık dörtte bir hızlanıyor (24 yerine 30 MIPS), aynı sahneler dörtte bir
  kadar daha çok kare gösteriyor. Bu yüzden Doom parçası duty 1'de (`DOOM_DUTY`), diğer makineler 0,8'de.

## 4. Ekran odaktayken tuşlar

Uygulamada CDP ile denendi (yalnız Alt, Ctrl+W, Ctrl+R, F5, F11, F12, Ctrl+Shift+I, Ctrl+Z, Delete, Ctrl+S): sayfa
yenilenmiyor, tam ekran ve DevTools açılmıyor, pencere ve parça yerinde, odak tuvalde kalıyor. Uygulamanın menüsü yok,
Electron'un hızlandırıcısı da yok; ekran panelinin tuş işleyicisi olayları uygulamanın kısayollarından önce durduruyor.
`before-input-event`'e bir şey eklenmedi.

## 5. Testler ve açık işler

- `npm run test:os-machine`: veri dosyası. `npm run measure:doom -- saves`: başsız olarak bir oyun kaydediliyor (F2)
  ve geri yükleniyor (F3); bir ayar (F8, mesajlar kapalı) sıfırlamadan sonra `default.cfg`'de duruyor. `node tests/os-machine/gui.mjs` (`npx vite build` sonrası): son adımda `build/doom-dist`
  varsa Doom hazır devresi, yoksa SKIP satırı.
- Oyun kayıtları: portun C kitaplığı (`tests/doom-step0/libc.c`) `*.dsg` dosyalarıyla RAM'de çalışıyor: F2
  `temp.dsg`'yi yazıyor, Doom yuvanın dosyasını silip `temp.dsg`'nin adını ona çeviriyor, menüler yuvaların
  açıklamalarını okuyor, F3 birini tamamen okuyor (E1M1'in başında yaklaşık 60 KB; bellek ayırıcı hiç serbest
  bırakmadığından silinen dosyanın arabelleği sonrakine kullanılıyor). Her değişiklik makinenin kayıt deposuna
  (0x1000_4000) da gidiyor; uygulama depoyu kullanıcı verisi klasöründe (`doom-saves/`) tutuyor ve bir başlangıçtan
  sonraki ilk dosya işlemi depodaki kayıtları geri okuyor. Böylece kayıtlar sıfırlamadan ve uygulamayı kapatmaktan
  sonra da duruyor ([os-machine-sound.tr.md](os-machine-sound.tr.md) §5.1). Pencere onları listeliyor.
- Ayarlar: doomgeneric `m_config.c`'yi dosya kodu olmadan derliyor (`ORIGCODE` kapalı), bu yüzden Doom'un kendi
  `M_LoadDefaults` / `M_SaveDefaults` işlevleri hiçbir şey okuyup yazmıyor. Bağlama ikisini sarıyor (`build.mjs`,
  `LINK_WRAPS`: `--wrap`; doomgeneric değiştirilmiyor). Platform katmanının sarmalayıcıları (`dg_lds.c`) menülerin
  değiştirdiği altı ayarı (fare duyarlılığı, efekt ve müzik sesi, mesajlar, ekran boyutu, ayrıntı) Doom'un "ad değer"
  satırlarıyla `default.cfg`'de tutuyor. Dosya başlangıçta `M_SetVariable` ile okunuyor. Doom çıkarken yazılıyor; makineden
  nadiren çıkıldığı için bir menü ayarı değiştirdikten sonraki bir saniye içinde de yazılıyor (`DG_DrawFrame` saniyede
  bir bakıyor). `libc.c` `*.cfg` dosyalarını kayıtlar gibi tutuyor (RAM, sonra kayıt deposu): pencerenin Kayıtlar
  satırında `default.cfg` de görünüyor, Temizle ayarları da sıfırlıyor. C kitaplığına bir `sscanf` / `fscanf`
  (tamsayılar, dizgiler, tarama kümeleri; `M_SetVariable` sayılarını bununla ayrıştırıyor) ve yazılan dosyaya `fputc`
  eklendi. Derlemeye compiler-rt'nin `truncdfsf2.c`'si katıldı (`M_SetVariable` bir float ayarı kuruyor). Tuş atamaları ve
  parlaklık (F11) tutulmuyor: tuşları hiçbir menü değiştirmiyor, doomgeneric de parlaklığı ayar olarak bağlamıyor.
- Ses: efektler ses çıkışından (0x1000_3000) çalıyor, port onları kesmesinde karıştırıyor; müzik MIDI dosyası olarak
  teslim ediliyor ve sayfanın kendi sentezleyicisiyle çalıyor ([os-machine-sound.tr.md](os-machine-sound.tr.md) §4.1).
- Hazır devre makinenin penceresini kendisiyle birlikte açıyor (`CircuitPreset.openDialog`); çift tıklama yeniden açar.
