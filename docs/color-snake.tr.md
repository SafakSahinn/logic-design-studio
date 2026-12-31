# Renkli Yılan: karo ve sprite çipinde bir yılan oyunu

[English](color-snake.md)

Renkli Yılan, RV32I Oyun Konsolu için renkli bir yılan oyunudur. Resimleri, konsolun genişleme yoluna bağlı
yerleşik karo ve sprite grafik işlemcisi üretir. CPU hiçbir zaman piksel çizmez. Renkleri, 8 x 8 karo resimlerini,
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
* Her 5 elmada hız 1'den 6'ya kadar artar: hız 1'de bir hücre 8 kare sürer (saniyede 5 hücre), hız 6'da 3 kare.
* Hızlı art arda basılan iki dönüşün ikisi de saklanır, sonraki iki hücrenin her biri için bir tane. Bu yüzden iki
  basışla geri dönüş hız 6'da bile olur. Doğrudan geri dönüş yok sayılır.
* HIGH, RESET'e kadar en iyi skoru tutar.

## Devre

Hazır devre **Renkli Bloklar** ile aynı devredir ([color-blocks.tr.md](color-blocks.tr.md), "Devre"): karo ve
sprite çipi genişleme yolunun 2. yuvasında olan RV32I Oyun Konsolu; saat kendi **4,2 kHz** hızında, çipin taraması
"saatte 4 satır". Yalnız ROM'daki program farklıdır. Bir oyun karesi 105 çevrimdir, yani 4,2 kHz saniyede 40 kare
verir; çip her 66 çevrimde yeni bir resim gösterir, oyunun karelerinden daha sık.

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
saydam 0. karodur ve arka plan görünür. Gövde karolarının köşeleri de saydamdır.

Gövdenin yatay düz bir parçaya, dikey düz bir parçaya ve dört dönüşe ihtiyacı vardır. Program yalnız iki resim
saklar: `BODY_H` ve `TURN`. Dikey düz parça, `BODY_H`'nin köşegeni etrafında çevrilmiş halidir: oyun başlarken
`tile_transposed`, (x, y) pikselini (y, x) pikselinden yazar. Dönüş sağa ve aşağı açılacak şekilde çizilmiştir;
harita girdisi bir karoyu ters çevirebildiği için `TS_MAP_FLIP_H` ve `TS_MAP_FLIP_V` diğer üç dönüşü verir. Baş ve
kuyruk da sprite'ların çevirme bitleriyle aynı şekilde çalışır: sağa giden bir resim, aşağı giden çevrik kopyası,
sola ve yukarı için ters çevrilmiş halleri.

Yazı tipi 5 x 7 pikseldir, satır başına bir bayt. `setup_chip` her satırı çipin 4 bitlik piksellerine açar (harf 2.
renkte, koyu 1. rengin üstünde) ve her karakteri ASCII kodunun karosuna koyar: `'A'` 65. karodur.

### 2. Ekran

Alan, 1. sütun 4. satırdan başlayan 30 x 23 hücredir ve tuğla karolarından bir duvarla çevrilidir. Bir hücre bir
karodur. `draw_screen` hiç değişmeyen kısımları yazar: duvarlar (yan duvarlar INC32 açıkken, her yazma bir satır
aşağı), SCORE, HIGH, SPEED ve yardım satırı. `clear_field` alanın satırlarını, tur başına 8 yazmalık açılmış bir
döngüyle çime boyar.

### 3. RAM'deki yılan

* `taken[1024]`: duvarın, yılanın altında ya da alanın dışında 1, harita hücresi başına bir bayt. Hepsini 1 yapıp
  alanı temizlemek, alanın kenarını ek bir denetim olmadan duvar yapar.
* `body[1024]`: yılanın hücreleri, kuyruktan başa bir halka olarak. Bir hücre harita dizinidir, `satır * 32 +
  sütun`; böylece bir adım tek bir `DELTA[d]` toplamasıdır (1, 32, -1 ya da -32) ve hücre aynı zamanda harita
  adresidir.

### 4. Baş ve kuyruk sprite'tır

Gövde harita karolarıdır, ama baş ve kuyruk 0. ve 1. sprite'lardır. Yılanı akıcı yapan budur. Bir adım (yılanın bir
hücre ilerlemesi) yalnız iki harita karosunu değiştirir:

* başın terk ettiği hücre bir gövde karosu olur, düz ya da dönüş (`body_entry`). Baş sprite'ı hâlâ onu örter;
* kuyruğun terk ettiği hücre çim olur. Kuyruk sprite'ı hâlâ onu örter.

Ardından adımın kareleri boyunca iki sprite 8'er piksel kayar: baş bir sonraki hücreye, kuyruk ondan sonraki
hücreye. Başın kaydığı hücre başı giderek daha çok gösterir, kuyruğun terk ettiği hücre giderek daha çok çim
gösterir; aradaki her hücre olduğu gibi kalır. Yılan büyürken kuyruk sprite'ı hareket etmez. Sprite'lar altlarındaki
şeyi 11. renk olan çimle örter; böylece kuyruk sprite'ının altındaki gövde karosu saydam köşelerinden görünmez.

### 5. Bir adım

`step`, sırada bekleyen bir dönüş varsa onu alır. Önce kuyruğun hücresini boşaltır, böylece baş kuyruğun terk
ettiği hücreye girebilir; sonra yeni hücreye `taken` içinde bakar. Orada 1 varsa çarpışmadır. Yoksa iki harita
karosunu yazar, yön değiştiyse sprite'ları `dress` ile çevirir (karo ve çevirme bitleri); elmada `grow`'a 2 ekler,
puanı sayar ve bir sonraki elmayı rastgele boş bir hücreye koyar.

### 6. Bir kare

`next_frame` karenin zamanını çevrim sayacında bekler (105 çevrim), düğmeleri okur (`keys` basılı tutulanlar,
`pressed` bu karede yeni basılanlar), sesi ilerletir ve her 10 karede elmanın parlaklık rengini değiştirir; palete tek
bir yazma.

`STEP_FRAMES[speed]` karelik bir adım, 8 pikseli kendi karelerine dağıtır. Bir kare `part`'a 8 ekler ve kare
sayısını ondan çıkarabildiği kadar çıkarır; kaç kez çıkardığı o karenin piksel sayısıdır. Son kareden sonra `part`
yeniden 0'dır ve sprite tam olarak hücrenin üstündedir. Bu, bölme komutu olmadan bir bölmedir ve piksel sayıları
olabildiğince düzgün sıralanır (8 kare: birer piksel; 3 kare: 2, 3, 3).

Bir sprite tek eksende hareket eder, bu yüzden bir kare yalnız o kelimeyi, X'i ya da Y'yi yazar: sprite başına iki
yazma (VADDR, sonra kelime). Sola ya da yukarı giderken pikseller çıkarılır: `(n ^ neg) - neg`; burada `neg` sol ve
yukarı için -1, diğerleri için 0'dır. Bunu `dx * n` diye yazmak her karede kütüphanenin yavaş çarpmasını çağırırdı:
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

Başlık adı, gövde karolarından küçük bir yılanı ve bir elmayı çizer ve A'yı bekler. A'ya basıldığında çevrim sayacı
rastgele tohuma karıştırılır; böylece her oyun elmalarını farklı yerlere koyar. GAME OVER'da yılan 4 kez gri yanıp
söner (1. ve 4. paletlere yazılan üç palet kelimesi), skor daha iyiyse HIGH onu alır ve A yeni bir oyun başlatır.

## Testler

`npm run test:rv32i-games` oyunu derlenmiş çekirdekte oynar (`colorSnake` işi). Başlığı, yeni bir oyunu, temposunu
(her 8 karede bir hücre, 840 çevrim) ve kaymayı (başın iki hücre arasındaki her pikselde görünmesini) denetler.
Ardından bir sürücü, bir oyuncunun yapacağı gibi bir adım önceden yönlendirerek yılanı 5 elmaya götürür: skor,
uzunluk ve hız 2 (hücre başına 7 kare). Duraklatmayı, GAME OVER ve HIGH ile çarpışmayı, yeni bir oyunu, resmi ve
motorun çekirdeğin çip durumunu koruduğunu da denetler. `colorSnakeImage` işi, hazır devrenin ROM'unun örneğin şu
anki derlenmiş hali olduğunu denetler (`COLOR_SNAKE_IMAGE_UPDATE=1`, `src/presets/rv32i/colorSnakeImage.ts`
dosyasını yeniden yazar). Ardından hazır devreyi kendi ROM'undan oynatır ve yönlendirmenin zaman harcamadığını
denetler: her 840 çevrimde bir hücre. `npm run test:gui-perf colorSnake` oyunu masaüstü uygulamasında ölçer.
