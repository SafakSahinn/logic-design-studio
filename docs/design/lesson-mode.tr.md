# Ders modu: tasarım özeti

[English](lesson-mode.md)

Bu belge, ayrıntılı İngilizce tasarımın (`lesson-mode.md`) kısa Türkçe özetidir. Durum: 6.2.0'da uygulandı (11. bölümdeki
1-6. fazlar), kod `src/lessons`'ta, testler `npm run test:lessons` ve tıklama testi `npm run test:lessons-gui`. Bu belge işten önce neyin, nasıl yapılacağını
kararlaştırdı; kodun ayrıldığı yerlerde (örneğin ek `program` ve `serial` denetimleri) başvuru kodun kendisidir.

## Ne istiyoruz?

Şu an öğrenci, bir kapıdan RV32I yoluna kadar olan yolu adım ön ayarlarından (`rv32i_brick_1` … `_6`,
`uart_gates_*`, `vga_*_gates`) ve "kapılardan" rehberlerinden izliyor. Bunlar bitmiş sonucu gösteriyor ama
öğrencinin **kendi** devresinin doğru olup olmadığını söylemiyor. Ders modu bu boşluğu kapatıyor:

- Öğrenci devreyi normal düzenleyicide, küçük adımlarla kendisi kuruyor.
- Her adım öğrencinin kendi devresi üzerinde otomatik denetleniyor. Parçaların yeri, yönü ve adı sonucu
  etkilemiyor.
- Yanlışta somut bir neden gösteriliyor (örneğin "A=1, B=1 iken S 0 olmalıydı, 1 çıktı") ve kademeli ipuçları
  veriliyor. Çözüm hiçbir zaman tuvale yapıştırılmıyor.
- Düzenleyici asla kilitlenmiyor; ders yalnız izliyor ve işaretliyor.
- İlerleme yeniden başlatınca kaybolmuyor, proje dosyasıyla birlikte de taşınıyor.

Hedef kitle öğrenciler, laboratuvar hazırlayan öğretmenler ve ders yazanlar.

## Ders nasıl tanımlanıyor?

- Her seri bir modül: `src/lessons/series/<seri>/`, her ders bir TypeScript dosyası. Ders verisi tipli; başlangıç
  devresi için ön ayarlardaki `Sheet` kurucusu kullanılabiliyor.
- **Ders dosyasında metin yok.** Yönerge, ipucu, başlık hep yerel ayar anahtarı; metinler serinin
  `locales/en.json` ve `locales/tr.json` dosyalarında. Böylece her metin iki dilde de var ve testle denetleniyor.
- Bir ders: kimlik, sürüm, ön koşullar, başlangıç (boş, ön ayar, kurucu ya da önceki dersteki öğrenci sonucu),
  **roller** (A, B, S, COUT gibi sinyal adları, genişlik ve kabul edilen eş adlarla), önerilen ve yasak parçalar,
  adımlar.
- Bir adım: yönerge anahtarı, kademeli ipuçları, vurgulanacak hedefler ve hepsi geçmesi gereken denetimler.

## Adım nasıl denetleniyor?

1. **Rolleri bağlama.** Ders "A" der; öğrencinin hangi anahtarı A olarak kullandığını bağlayıcı bulur: önce etiket
   (büyük/küçük harf, alt çizgi, Türkçe ı farkı gözetmeden), sonra HDL uç adları, sonra genişlikten eleme, en son
   davranıştan deneme (toplayıcının A ve B'si gibi yer değiştirebilen girişler ve çıkışlar). Bulunan eşleşme panelde
   hep gösteriliyor; öğrenci bir tıkla düzeltebiliyor. Belirsizse tahmin edilmiyor, etiket isteniyor.
2. **Yapısal denetimler** (ucuz, her düzenlemede): parça sayısı, yasak parçalar (öğrencinin entegrelerinin içine de
   iniliyor: hazır toplayıcıyla kurulmuş "yarım toplayıcı" geçmiyor), bağlantı, boşta kalan giriş, çakışma.
3. **Davranış denetimleri** (Kontrol düğmesiyle): ders beklenen işlevi bir fonksiyonla ya da test vektörüyle
   veriyor; motor mevcut test vektörü çalıştırıcısını (`evaluateTestRows`) öğrencinin devresinde, adlardan bağımsız
   olarak çalıştırıyor. 12 giriş bitine kadar tüm satırlar, üstünde köşe değerleri ve tohumlu rastgele örnekler.
   Sonuç her makinede aynı olsun diye birim gecikme, gürültüsüz.
4. **Entegre denetimi:** öğrencinin entegresi görünmeyen bir test düzeneğine konup tek başına sınanıyor; ada değil
   uçlarına ve davranışına bakılıyor.
5. **Program denetimi:** son derslerde öğrencinin bloğu RV32I işlemcisine takılıyor, bir örnek program
   çalıştırılıyor; referans çekirdekle adım adım karşılaştırılıp ilk sapan komut gösteriliyor ("0x40'taki `sub`
   sonrası x5 yanlış").

   **OS makinesinde** (`machine: 'os'`, `src/lessons/check/osProgram.ts`; "Port nedir?" serisi,
   `src/lessons/series/portLesson`): burada program öğrencinin, makine sabit. Denetim, sayfadaki OS makinesine
   yüklenmiş programı alıyor (parçanın çalışma zamanındaki makinesi, yoksa parçanın yerleşik ELF'i), onu yeni bir
   profil V makinesinde yalın M kipinde (16 MB RAM, komut sayan zaman tabanı) en çok `cycles` komut boyunca, program
   test bitiricisi (test finisher) üzerinden sonlanana kadar çalıştırıyor ve şunları karşılaştırıyor: çıkış kodu,
   konsol (`tty`: 16550'nin çıktısı), `ttyValue` (konsolda bir aralıktaki `ad=<sayı>` satırı), ekran (`display`:
   PRESENT sayısı, gösterilen resmin piksel renkleri) ve bitişte denetimin saati (`time`). Saat denetimin kendisine
   ait: goldfish RTC, geçen komut sayısı / 20.000 ms okuyor, böylece her çalıştırma aynı sonucu veriyor; `keys`, bu
   saat belirtilen zamana gelince basılan USB HID tuş olaylarıdır. Sayfada hiç OS makinesi yoksa, birden çok varsa,
   makine profil V değilse ya da Linux kipindeyse, program yüklenmemişse denetim kurulum hatası veriyor; 100-199
   arası bir çıkış kodu tuzak (trap) olarak, nedeniyle birlikte gösteriliyor. Başlangıç programları program
   penceresinin örnekleri (`port1` … `port6`, derleme hedefi `v`); `tests/lessons/portLessons.ts` her başlangıç
   programını ve çözümü masaüstü derleme kurallarıyla derliyor, çözümün geçtiğini, başlangıç programının ise sonucunda
   (kurulumda değil) kaldığını denetliyor.

İlk yanlış satır karşı örnek olarak gösteriliyor; "Bu satırı uygula" düğmesi öğrencinin anahtarlarını o değerlere
getiriyor (geri alınabilir bir düzenleme), öğrenci yanlış LED'i kendi gözüyle görüyor.

**Kilit açma:** ders içinde adımlar sırayla açılıyor. Dersler arası ön koşul yumuşak: "Yine de aç" bağlantısı var.
Öğretmen için "tüm adımları aç" tercihi.

## Arayüz

- Yardım menüsünde **Dersler…**, şablon galerisinde **Dersler** düğmesi, web'de `?lesson=<kimlik>` bağlantısı.
  Ders kendi yeni sayfasında açılıyor; öğrencinin başka işi silinmiyor.
- Tuvalin sağında, daraltılabilen bir panel: seri ve ders başlığı, adım noktaları, yönerge (parça çipleri,
  belge bağlantıları), bağlanan sinyaller, Kontrol / İpucu / İleri düğmeleri, sonuçlar.
- Vurgular tuvalin üstünde, tıklamayı engellemeyen bir katmanda: parça ve uç çerçeveleri, araç kutusunda yanıp
  sönen parça, karşı örnekte beklenen/gerçek değer etiketleri.

## İlerleme kaydı

- `lds.lessons.progress` (localStorage): adım kimliğine göre geçilen adımlar, kullanılan ipucu sayısı, elle
  düzeltilen eşleşmeler. Ders güncellenince kimliği aynı kalan adımlar korunuyor.
- Proje dosyası ve otomatik kayıt isteğe bağlı bir `lesson` alanı taşıyor; dosya açılınca panel kaldığı adımdan
  devam ediyor.
- Sonra: öğretmen için ilerleme dışa/içe aktarma.

## Ders yazma akışı

Önce çözüm devresi, sonra ders modülü, sonra iki dilde metinler. Yeni `npm run test:lessons` paketi her ders için
şunları denetliyor: anahtarlar iki dilde de var mı; başlangıç devresi ilk adımda kalıyor mu (boş geçen denetim
olmasın); çözüm tüm adımları geçiyor mu; bozulmuş çözümler (tel silme, kapı değiştirme) kalıyor mu; parçaları
taşınmış, döndürülmüş, etiketleri silinmiş çözüm hâlâ geçiyor mu. `npm run test:lessons-gui` (`tests/lessons/gui.mjs`; `npm run build` ve clang
gerekir) "Port nedir?" serisini masaüstü uygulamada bir öğrenci gibi baştan sona geçer: Yardım > Dersler…, her
dersin çözümü Araçlar > C / C++ programı… penceresinde derlenir, OS makinesinin penceresinde yüklenip çalıştırılır,
Denetle, Sonraki ders; yanlış program ve boş makine görünür bir iletiyle reddedilir, sonunda liste altı dersin
hepsini bitmiş gösterir.

## Mevcut malzemenin dönüştürülmesi

Adım ön ayarları zaten her adımın çözümü. Tuğla oyunu 6 derslik, UART 3 derslik, VGA 2 derslik seri oluyor;
genişleme yolu rehberinin 6. bölümü ana serinin son dersi oluyor. Belgeler kalıyor: ders "ne"yi söylüyor, belge
"neden"i; ders belgeye bağlantı veriyor. Ön ayarlar galeride kalıyor.

## İlk seri: "Kapılardan RV32I'ya"

On iki ders, her biri bir sonrakinin kullandığı bir entegreyle bitiyor:

1. Kapılardan yarım toplayıcı · 2. İki yarım toplayıcıdan tam toplayıcı · 3. 4 bitlik dalgalı elde toplayıcısı ·
4. Toplayıcı-çıkarıcı · 5. ALU dilimi · 6. Bayraklar ve karşılaştırma · 7. Mandaldan yazmaca · 8. Yazmaç dosyası ·
9. Kaydırıcı · 10. RV32I arayüzlü 32 bitlik ALU · 11. Kendi ALU'nu işlemciye tak · 12. Yola kendi çevre birimin.

İlk üç ders İngilizce belgede adım adım, iki dildeki metinleri, denetimleri ve ipuçlarıyla eksiksiz yazıldı.

## Riskler

Bağlayıcının yanlış eşlemesi, boş geçen denetimler, doğru davranıp yanlış kurulmuş devreler (hazır parça, HDL),
boşta girişin tesadüfen doğru tablo vermesi, büyük devrelerde yavaşlık, 12.600 satırlık `CircuitSimulator.tsx` ile
bütünleşme, öğrencinin önceki entegresinin kaybolması, ders güncellemesinde ilerleme kaybı, iki dil arasında
kayma. Her biri için önlem İngilizce belgenin 10. bölümünde.

## Aşamalar ve süre tahmini

| Aşama | İçerik | Süre |
| --- | --- | --- |
| 1 | Denetim motoru, bağlayıcı, entegre düzeneği, `test:lessons` | 4–5 gün |
| 2 | Panel, ders listesi, ilerleme kaydı, ilk 3 ders (tr + en) | 4–5 gün |
| 3 | Vurgular, "satırı uygula", otomatik denetim, proje dosyasından devam | 2–3 gün |
| 4 | Ardışık devre denetimi, 4–9. dersler | 4–5 gün |
| 5 | Program denetimi, 10–12. dersler, tuğla oyunu ve UART serilerinin dönüşümü | 5–6 gün |
| 6 | Yazar aracı, öğretmen dersi içe aktarma, ilerleme tablosu, kılavuza ders modu bölümü | 3–4 gün |

Toplam yaklaşık 22–28 iş günü. Yayınlanabilir en küçük sürüm 1–3. aşamalar (10–13 gün). 4. ve 5. aşamalar çoğunlukla
içerik; 1. aşamadan sonra seri başına ayrı kollarda paralel yürüyebilir.
