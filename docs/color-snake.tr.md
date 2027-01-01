# Renkli Yılan: karo ve sprite çipinde bir yılan oyunu

[English](color-snake.md)

Renkli Yılan, RV32I Oyun Konsolu için renkli bir yılan oyunudur. Resimleri, konsolun genişleme yoluna bağlı
yerleşik karo ve sprite grafik işlemcisi üretir. CPU hiçbir zaman piksel çizmez. Renkleri, karo resimlerini,
harita girdilerini ve sprite konumlarını yazar; 256 x 240 resmi çip bunlardan kendisi oluşturur.

Konsolda basit bir **Yılan** örneği de vardır (**Araçlar > C / C++ programı… > Örnekler > Yılan**). Orada konsolun
kendi 32 x 32 ekranının her pikselini CPU çizer ve yılan her seferinde bir hücre zıplar. Renkli Yılan aynı oyunun
resmi çipin oluşturduğu sürümüdür: CPU karede yalnız birkaç kelime yazarken yılan saniyede 40 karede akıcı kayar.

* Hazır devre: **Hazır Devreler > İşlemci > Renkli Yılan (RV32I + Karo ve Sprite)**. ROM oyunu zaten taşır, hazır
  devre açılır açılmaz oynanır.
* Örnek: **Araçlar > C / C++ programı… > Örnekler > Renkli Yılan**. Oyunu okumak ya da değiştirmek için aç, sonra
  **Derle ve yükle**'ye bas.

## Oynamak

| Düğme | |
| --- | --- |
| A | başlatır; GAME OVER'dan sonra yeniden oynatır |
| LEFT / RIGHT / UP / DOWN | yönlendirir |
| B | duraklatır, yeniden basınca devam eder |

Joystick de çalışır: yarıdan fazla itildiğinde ok düğmeleri sayılır.

* Kırmızı elmaları ye; duvarlardan ve kendi kuyruğundan uzak dur.
* Her elma yılanı 2 hücre uzatır ve hız kadar puan verir.
* Her 5 elmada hız 1'den 6'ya kadar artar: hız 1'de bir hücre 8 kare sürer (saniyede 5 hücre), hız 6'da 3 kare (saniyede 13,3 hücre).
* Hızlı art arda basılan iki dönüşün ikisi de saklanır, sonraki iki hücrenin her biri için bir tane. Bu yüzden iki
  basışla geri dönüş hız 6'da bile olur. Doğrudan geri dönüş yok sayılır.
* HIGH, RESET'e kadar en iyi skoru tutar.

## Devre

Hazır devre **Renkli Bloklar**'ın devresidir ([color-blocks.tr.md](color-blocks.tr.md), "Devre"): karo ve sprite
çipi genişleme yolunun 2. yuvasında olan RV32I Oyun Konsolu, çipin taraması "saatte 4 satır". İki şey farklıdır:
ROM'daki program ve saat; saat Renkli Bloklar'ın 4,2 kHz'i yerine kendi **6 kHz** hızında çalışır (nedenini 5.
kısım anlatır). Bir oyun karesi 150 çevrimdir, yani 6 kHz saniyede 40 kare verir; çip her 66 çevrimde yeni bir resim
gösterir, oyunun karelerinden daha sık.

Program çipin görüntü belleğine (paletler, sprite'lar, karo haritası, karo resimleri) iki yazmaç üzerinden ulaşır.
**VADDR** görüntü belleğinde bir adres tutar. **VDATA**'ya yapılan her yazma oraya bir kelime yazar ve VADDR'yi 1
ilerletir; CTRL'de INC32 açıksa 32 ilerletir. Yazmaçların tamamı
[tile-sprite-registers.md](tile-sprite-registers.md) belgesindedir (İngilizce).

## Adım adım program

Aşağıdaki her adım, örneğin `main.c` dosyasının bir bölümüdür; dosyadaki sırayla.

### 1. Renkler ve karo resimleri

| Palet | İçindekiler |
| --- | --- |
| 0 | ekran: 0. renk (arka plan) çimdir; sonra koyu şerit, beyaz, duvarın üç kahverengisi |
| 1 | yılan (yüz, açık kenar, koyu çizgi), elma (kırmızı, parlaklık, sap, yaprak), gözler |
| 3 | başlıklar için sarı |
| 4 | sprite'lar için 1. palet; 11. renk çim |

Her paletin 0. rengi saydamdır; 0. paletin 0. rengi arka plandır. Bu yüzden çim bir resim bile değildir: boş hücre
saydam 0. karodur ve arka plan görünür. Gövde resimlerinin kenarları da saydamdır.

Oyunun bir hücresi 16 x 16 pikseldir, bu yüzden her resmi çipin 4 karosudur (her biri 8 x 8 piksel). Karolar sol
üst, sol alt, sağ üst, sağ alt sırasıyla saklanır. Bu sıra sprite'lara uyar: 8 x 16'lık bir sprite (ATTR'nin TALL
biti) bir karoyu ve onun altına bir sonrakini gösterir; böylece resmin sol yarısı ilk karosu, sağ yarısı üçüncü
karosudur. `main.c` her resmi 64 karo kelimesi olarak tutar; resim, üstündeki bir açıklamada piksel başına bir
onaltılık haneyle çizilidir. `setup_chip` her birini tek bir `ts_write` ile kopyalar.

Gövdenin yatay düz bir parçaya, dikey düz bir parçaya ve dört dönüşe ihtiyacı vardır. Resimler `BODY_H`, onun
köşegen etrafında çevrilmiş kopyası `BODY_V` ((x, y) pikseli (y, x) pikselinden) ve sağa ve aşağı açılan tek bir
`TURN`'dür. Harita girdisi bir karoyu ters çevirebildiği için `TS_MAP_FLIP_H` ve `TS_MAP_FLIP_V` diğer üç dönüşü
verir. Bütün bir hücreyi çevirmek için karoları da yer değiştirir: yatay çevrildiğinde sol sütun sağdaki karoları
gösterir. `CELLS[kind]` tablosu her hücre türünün (çim, elma, yatay, dikey, dört dönüş) 4 harita girdisini tutar;
bunları derleyici hesaplar. Baş ve kuyruk da sprite'ların çevirme bitleriyle aynı şekilde çalışır: sağa giden bir
resim, aşağı giden çevrilmiş kopyası, sola ve yukarı için ters çevrilmiş halleri.

Yazı tipi 5 x 7 pikseldir, satır başına bir bayt. `setup_chip` her satırı çipin 4 bitlik piksellerine açar (harf 2.
renkte, koyu 1. rengin üstünde) ve her karakteri ASCII kodunun karosuna koyar: `'A'` 65. karodur.

### 2. Ekran

Alan, 1. karo sütunu 4. satırdan başlayan 15 x 11 hücredir ve bir karo kalınlığında tuğla duvarla çevrilidir. Bir
hücre 2 x 2 karodur; `put_cell` bir hücreyi ikişer yazmalık iki satırda yazar: sol üst karosunun harita adresi, iki
girdi, bir satır aşağının adresi, diğer iki girdi. `draw_screen` hiç değişmeyen kısımları yazar: duvarlar (yan
duvarlar INC32 açıkken, her yazma bir satır aşağı), SCORE, HIGH, SPEED ve yardım satırı. `clear_field` alanın
satırlarını tur başına 8 yazmalık açılmış bir döngüyle çime boyar, sonra yan duvarları yeniden yazar.

### 3. RAM'deki yılan

* Bir hücrenin numarası `satır * 16 + sütun`'dur: alanın satırları 1-11, sütunları 0-14'tür; böylece bir adım tek
  bir `DELTA[d]` toplamasıdır (1, 16, -1 ya da -16). Alanın çevresindeki numaralar (0. satır, 12-15. satırlar ve
  15. sütun) alanda değildir. 0. sütundan sola atılan adım bir üst satırın 15. sütununa düşer, o da dışarıdadır;
  bu yüzden kenar ek bir denetim istemez.
* `taken[256]`: yılanın altında ve alanın dışındaki her numara için 1, hücre başına bir bayt. Hepsini 1 yapıp alanı
  temizlemek dışarıyı duvar yapar.
* `body[256]`: yılanın hücreleri, kuyruktan başa bir halka olarak.
* Bir hücrenin harita adresi ve sprite konumu numarasından yalnız kaydırma ve toplamayla çıkar (`cell_addr`,
  `cell_x`, `cell_y`): çarpma yok.

### 4. Baş ve kuyruk sprite'tır

Gövde harita karolarıdır, ama baş ve kuyruk sprite'tır. Bir sprite en fazla 8 x 16 pikseldir, bu yüzden her biri
bir çifttir: 0. ve 1. sprite'lar başın sol ve sağ yarısı, 2. ve 3. sprite'lar kuyruğunkiler. Yılanı akıcı yapan
budur. Bir adım (yılanın bir hücre ilerlemesi) haritanın yalnız iki hücresini değiştirir:

* başın terk ettiği hücre gövde olur, düz ya da dönüş (`body_kind`). Baş sprite'ları hâlâ onu örter;
* kuyruğun terk ettiği hücre çim olur. Kuyruk sprite'ları hâlâ onu örter.

Ardından adımın kareleri boyunca sprite çiftleri 16'şar piksel kayar: baş bir sonraki hücreye, kuyruk ondan sonraki
hücreye. Başın kaydığı hücre başı giderek daha çok gösterir, kuyruğun terk ettiği hücre giderek daha çok çim
gösterir; aradaki her hücre olduğu gibi kalır. Yılan büyürken kuyruk sprite'ları hareket etmez. Sprite'lar altlarındaki
şeyi 11. renk olan çimle örter; böylece kuyruk sprite'larının altındaki gövde hücresi saydam kenarlarından görünmez.

### 5. Bir adım

Bir adım parçalar hâlinde, her parça bir önceki adımın başka bir karesinde hesaplanır; böylece hiçbir karenin işi
150 çevrimini fazla aşmaz. 6. hızda bir adımın yalnız 3 karesi vardır ve bir karenin kendi işi (bekleme, düğmeler,
ses ve sprite'lar) her birinin zaten yaklaşık 60 çevrimini alır.

* `tail_part`, ilk karede: kuyruk hücresini boşaltır, böylece baş kuyruğun terk ettiği hücreye girebilir; bir
  sonraki hücresine giden yönü `dirs`'ten alır (başın yılanın her hücresine girdiği yön). Bu parçayı hiçbir düğme
  değiştirmez. Yılan uzarken yalnız `grow`'u bir azaltır.
* `head_part`, sondan bir önceki karede: sırada bekleyen bir dönüş varsa onu alır ve yeni hücreye `taken` içinde
  bakar. Orada 1 varsa çarpışmadır; oyun, son kare sprite'ları hücrelerine getirdikten sonra biter. Yoksa başı
  `body`, `dirs` ve `taken` içinde ilerletir, gövde hücresine `KIND`'da bakar (her giriş ve çıkış yönü için
  hesaplanmış `body_kind`); elmada `grow`'a 2 ekler ve her 5 elmada hızı artırır.
* Adım başlarken (sprite'ları hücrelerin üstüne getiren son kareden sonra) iki hücreyi yazar ve yön değiştiyse
  sprite'ları `dress` ile çevirir (karolar ve çevirme bitleri). İlk karesinde elmanın puanını sayar ve bir sonraki
  elmayı rastgele boş bir hücreye koyar.

Örneğin ilk sürümünde bunların hepsi adım başlarken bir seferde, yaklaşık 140 çevrimde yapılıyordu. O kare bir tam
kare geç bitiyor, sonraki kareler de açığı kapatmak için art arda geliyordu; bu yüzden 5. ve 6. hızda yılan her
hücrede durup sıçrıyordu. 6. hızda oyun hıza yetişemiyordu bile (yaklaşık 60 çevrimlik 3 kare artı 140 çevrim, bir
hücrenin 315 çevriminden fazladır).

İş karelere dağıtılınca 1-5. hızlarda sığdı, ama 6. hızda oyun hâlâ yaklaşık %9 yavaş kalıyordu: saat o zaman
4,2 kHz, bir kare 105 çevrim, bir hücre 315 çevrimdi; yaklaşık 62 çevrimlik 3 kare artı yaklaşık 150 çevrimlik adım
işi sığmıyordu. Bu yüzden hazır devrenin saati 6 kHz, bir kare 150 çevrim oldu. Oyun yine saniyede 40 kare çalışır;
bir hücrenin sürdüğü kare sayıları (`STEP_FRAMES`) aynı kaldı ve 1-5. hızlar eski hızlarını korur. 6. hızda bir
hücrenin artık 450 çevrimi vardır ve yılan saniyede tam 13,3 hücre gider.

### 6. Bir kare

`next_frame` karenin zamanını çevrim sayacında bekler (150 çevrim), düğmeleri okur (`keys` basılı tutulanlar,
`pressed` bu karede yeni basılanlar), sesi ilerletir ve her 10 karede elmanın parlaklık rengini değiştirir; palete tek
bir yazma. Her kare sprite'ları bundan hemen sonra, öteki işlerinden önce yazar; böylece sprite'lar her karenin aynı
anında hareket eder.

`STEP_FRAMES[speed]` karelik bir adım, 16 pikseli kendi karelerine dağıtır. Bir kare `part`'a 16 ekler ve kare
sayısını ondan çıkarabildiği kadar çıkarır; kaç kez çıkardığı o karenin piksel sayısıdır. Son kareden sonra `part`
yeniden 0'dır ve sprite'lar tam olarak hücrenin üstündedir. Bu, bölme komutu olmadan bir bölmedir ve piksel sayıları
olabildiğince düzgün sıralanır (8 kare: ikişer piksel; 3 kare: 5, 5, 6). `main` bu sayıları her hız için bir kez,
bir eklenecek bir çıkarılacak biçimde `glide`'a hesaplar; bir kare yalnız kendi sayısına bakar.

Bir sprite tek eksende hareket eder, bu yüzden bir kare yalnız o kelimeyi, X'i ya da Y'yi yazar: sprite başına iki
yazma (VADDR, sonra kelime), çift başına dört. Sağ sprite'ın X'i soldakinin 8 fazlasıdır; aşağı giderken ikisi aynı
Y'yi alır. Sola ya da yukarı giderken pikseller çıkarılır: adım, onları eksi
tutan tabloyu seçer. Bunu `dx * n` diye yazmak her karede kütüphanenin yavaş çarpmasını çağırırdı:
RV32I'nin çarpma komutu yoktur. Örneğin ilk sürümünde karedeki bu dört çarpma her kareyi yaklaşık 130 çevrim
uzatıyor, yılan 40 yerine saniyede 32 karede çalışıyordu.

### 7. Bölmesiz sayılar

SCORE ve HIGH, BCD olarak tutulur, 4 bitte bir ondalık hane. Toplama `bcd_add`'dir, bölmesiz birkaç komut; bir
haneyi çizmek `'0' + hane`dir. Skor konsolun onaltılık hanelerinde (OUT) de görünür; BCD orada ondalık görünür.

### 8. Ses

Bir ses, saniyede 30 notalık bir nota listesidir (`0x10 | nota`, TONE yazmacının aldığı biçimde), 0 ile biter.
`play()` yalnız listeyi seçer; `next_frame` her 4 karenin 3'ünde bir sonraki notayı çalar, böylece bir ses oyunu
hiç bekletmez. Dönüş, elma, yeni hız, başlangıç, duraklatma ve oyun sonu için sesler vardır.

### 9. Başlık ve oyun sonu

Başlık adı, gövde hücrelerinden küçük bir yılanı ve bir elmayı çizer ve A'yı bekler. A'ya basıldığında çevrim sayacı
rastgele tohuma karıştırılır; böylece her oyun elmalarını farklı yerlere koyar. GAME OVER'da yılan 4 kez gri yanıp
söner (1. ve 4. paletlere yazılan üç palet kelimesi), skor daha iyiyse HIGH onu alır ve A yeni bir oyun başlatır.

## Testler

`npm run test:rv32i-games` oyunu derlenmiş çekirdekte oynar (`colorSnake` işi). Başlığı, yeni bir oyunu, temposunu
(her 8 karede bir hücre, 840 çevrim) ve kaymayı (başın iki hücre arasında karede 2 piksel ilerlemesini) denetler.
Ardından bir sürücü, bir oyuncunun yapacağı gibi bir adım önceden yönlendirerek yılanı 5 elmaya götürür: skor,
uzunluk ve hız 2 (hücre başına 7 kare). Duraklatmayı, GAME OVER ve HIGH ile çarpışmayı, yeni bir oyunu, resmi ve
motorun çekirdeğin çip durumunu koruduğunu da denetler. `colorSnakeImage` işi, hazır devrenin ROM'unun örneğin şu
anki derlenmiş hali olduğunu denetler (`COLOR_SNAKE_IMAGE_UPDATE=1`, `src/presets/rv32i/colorSnakeImage.ts`
dosyasını yeniden yazar). Ardından hazır devreyi kendi ROM'undan oynatır ve yönlendirmenin zaman harcamadığını
denetler: her 840 çevrimde bir hücre. `npm run test:gui-perf colorSnake` oyunu masaüstü uygulamasında ölçer.
