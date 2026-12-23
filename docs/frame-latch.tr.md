# Yırtılma ve kare mandalı (vsync)

Ekrandaki bir resim piksel piksel çizilir, ama biz onu bütün olarak görmek isteriz. Bu rehber, ekran bir resmi
daha çizilirken gösterdiğinde ne bozulduğunu (**yırtılma**, İngilizcesiyle *tearing*) ve **RGB Video** parçasının
**Kare mandalı** özelliğinin bunu bir FR (kare) işaretiyle, gerçek donanımdaki vsync gibi nasıl giderdiğini
gösterir. İki devre de örneklerde (Müzik ve grafik) yer alır ve yalnızca standart parçalardan kurulmuştur:

- **Kare Mandalı 1: RGB Video'da Yırtılma** (`frame_latch_tearing`)
- **Kare Mandalı 2: FR (vsync) ile Yırtılmasız Ekran** (`frame_latch_vsync`)

`npm run test:vga` ikisini de çalıştırır; birincinin yırtıldığını, ikincinin ise hiçbir zaman iki kareden karışık
bir kare göstermediğini denetler.

## 1. Resim: hareket eden bir çubuk

Ekran, 8 renk kipinde 32 x 32 piksellik bir RGB Video'dur (DATA 3 bittir: R, G, B). WE = 1 iken saatin her yükselen
kenarı (X, Y) noktasındaki pikseli DATA renginde boyar. Devre siyah üzerine 4 piksel genişliğinde beyaz bir çubuk
boyar ve her kareden sonra çubuğu 4 piksel sola kaydırır:

- **X sayacı** (5 bit) bir satırın piksellerini 0..31 sayar ve kendiliğinden başa döner.
- **Y sayacı** (5 bit) satırları sayar: CT (sayma izni) girişi X'in taşmasıdır; taşma X en büyük değerindeyken 1
  olduğu için Y her satırda bir kez sayar.
- **son piksel** = X'in taşması VE Y'nin taşması: (X, Y) = (31, 31) iken 1'dir.
- **P sayacı** (3 bit) kare numarasıdır: CT girişi *son piksel*dir, yani her karede bir kez sayar, 0..7.
- **Çubuk**: bir karşılaştırıcı X[4:2]'yi (bir ayırıcı X'in 4..2 bitlerini alır) DEĞİL P ile karşılaştırır. "="
  çıkışı 2 girişli bir çoklayıcı üzerinden beyazı ya da siyahı seçer; DATA budur.

Bir kare 32 x 32 = 1024 saattir. Piksel saati 4096 Hz'de çalışır, yani ekrana saniyede yaklaşık dört yeni kare gelir
ve bir karenin çizilmesi çeyrek saniye sürer: izlenebilecek kadar yavaş.

## 2. Yırtılma

**Kare Mandalı 1**'i açıp çalıştırın. Ekranın kare mandalı kapalıdır, yani ekran pikselleri her an o anki halleriyle
gösterir. n + 1. kare çizilirken taramanın üstündeki satırlar çubuğu yeni yerinde, altındaki satırlar ise hâlâ n.
karedeki yerinde gösterir. Çubuk çizilmekte olan satır boyunca kırılır ve bu kırık ekranda aşağı doğru ilerler.
Yırtılma budur.

Bu, sayaçların ya da renk mantığının hatası değildir: her piksel tam doğru rengi alır. Sorun yalnızca *ne zaman*
baktığımızdadır. Gerçek sistemlerde de program (ya da bir GPU) resim belleğine, ekran onu okurken yazdığında aynı
sorun çıkar: hızlı hareket eden bir nesne ikiye bölünür.

## 3. Çözüm: yalnızca bitmiş kareleri göstermek

Çare iki resim tutmaktır: boyanan ve gösterilen. Boyanan resim, yalnızca bir kare tamamlandığında gösterilene
kopyalanır. Gerçek bir ekran denetleyicisinde bu, takasın dikey eşzamanlamada (vsync), yani iki kare arasındaki anda
yapıldığı çift tamponlamadır (*double buffering*).

RGB Video parçası bunu **Kare mandalı** özelliğiyle yapar:

1. Ekranı seçin ve özellik panelinde **Kare mandalı**'nı **Açık** yapın. Alt kenarda WE ile X arasında yeni bir giriş,
   **FR**, belirir.
2. Pikseller eskisi gibi CLK ve WE ile, boyanan resme boyanmaya devam eder.
3. Ekran artık FR'nin son yükselen kenarında (0'dan 1'e) kopyalanan resmi gösterir. İlk kenara kadar, eskisi gibi
   boyanan resmi gösterir.

Demek ki FR'nin her karede bir kez, karenin son pikseli boyandıktan hemen sonra yükselmesi gerekir.

## 4. Kare sonu işaretini kurmak

*son piksel* zaten elimizde: tarama (31, 31)'deyken 1'dir. Ama o anda (31, 31) pikseli henüz boyanmamıştır: onu
boyayan saat kenarı, *son piksel*i bitiren kenardır. Bu yüzden FR, *son piksel*in bir saat gecikmiş hali olmalıdır.
Bunu bir D flip-flop yapar:

1. Bir **D Flip-Flop** ekleyin ve etiketini FR yapın.
2. *son piksel*i (iki taşmanın VE'si) D girişine, piksel saatini saat girişine bağlayın.
3. Q çıkışını ekranın FR girişine bağlayın.

(31, 31) pikselini boyayan saat kenarında flip-flop D = 1'i alır ve Q yazmadan hemen sonra yükselir. Ekran kopyayı
aynı çalışmadaki yazmadan sonra aldığı için kopya karenin tamamını içerir. Bir sonraki kenarda Q yeniden 0 olur: FR
her karede bir saatlik bir darbedir, bir vsync darbesi. Flip-flop 0'dan başlar, bu yüzden ilk kenar birinci karenin
sonunda gelir.

**Kare Mandalı 2**'yi çalıştırın: çubuk artık saniyede dört kez yerden yere temiz bir şekilde atlar ve hiç kırılmaz.

## 5. Deneyin

- Kare Mandalı 2'de FR'yi flip-flop'un Q'su yerine doğrudan *son piksel*e bağlayın. Kopya bu durumda bir saat erken,
  (31, 31) pikseli boyanmadan alınır: çubuk sağ kenardayken sağ alt piksele dikkatle bakın.
- Kare Mandalı 1'de saati 32 kHz'e çıkarın. Kırık daha hızlı ilerler ama yine oradadır: yırtılma hızla ilgili
  değildir, bir kareyi bitmeden göstermekle ilgilidir.
- Flip-flop yerine karenin başını çözün: FR = (X = 0) VE (Y = 0); bunun için sınırlarının ikisi de 0 olan iki
  **Aralık Denetleyici** kullanın. Bu da son pikselden sonraki saatte 1'dir (ve açılışta, henüz hiçbir şey
  boyanmamışken).
