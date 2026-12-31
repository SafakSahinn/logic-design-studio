# 6.x sürümü: kendi işlemcinde işletim sistemi (LDS-16) (özet)

Durum: S1 - S7 bitti (2026-12-31): model, devre, assembler, C derleyicisi, iki çekirdek ve penceredeki örnek
seçici, hepsi testli; S8: kılavuz bölümü (en + tr) ve yol haritası bitti, sürüm notları açık. Ayrıntılar İngilizce belgede:
[v6x-own-isa-os.md](v6x-own-isa-os.md).

- **Ne:** Öğrenci LDS-16 hazır devresini açar, kendi komut mimarisi penceresinde "çekirdek" örneğini seçip derler ve
  iki ya da daha fazla görevin, yazmaçlarına ve çoğullayıcılarına kadar görebildiği tek bir işlemciyi paylaşmasını
  izler: zamanlayıcı kesmesi gelir, işlemci PC'yi saklar, işleyiciye atlar, çekirdek bir görevin yazmaçlarını saklayıp
  ötekininkileri yükler ve geri döner.
- **Yalnız LDS-16.** ISA tanım biçimi ve C eşlemesi genel kalır, ama yeni özellikler LDS-16 üzerinde eklenip sınanır.
  RV32I kendi yolunda kalır (Zephyr kapı düzeyinde, Linux OS makinesinde).
- **İki düzey birlikte ilerler:** komut düzeyi model (`sample/cpu.ts`) ve devre (`sample/circuit.ts`) aynı adımda
  aynı özellikleri alır; `test:own-isa-circuit` ikisini adım adım karşılaştırmayı sürdürür.
- **Eski programlar çalışmayı sürdürür:** RESET'ten sonra kesmeler kapalıdır.
- **Kapsam dışı:** bellek koruması / MMU, dosya sistemi, hazır bir RTOS'un, Linux'un ya da Zephyr'in LDS-16'ya
  taşınması, LDS-16'nın kapılara açılması.

## Öneri kısaca

- **Kesme modeli:** tek giriş noktası. Yeni makine yazmaçları EPC, STATUS (IE, PIE), CAUSE, IVEC. Kesme bir saat
  çevriminde alınır (EPC = PC, PIE = IE, IE = 0, PC = IVEC); `eret` ile dönülür.
- **Yeni komutlar:** 12 numaralı işlem kodu sistem grubu (`eret`, `ei`, `di`, `trap`), 13 numara `mfc` / `mtc`; 14
  boş kalır.
- **Zamanlayıcı:** MMIO, 0xFF04 PERIOD, 0xFF05 COUNT, 0xFF06 CTRL (etkin, bekleyen, temizle); MMIO çözümü 2 bitten 3
  bite genişler, eski adresler değişmez.
- **Trap'ler:** CAUSE 1 zamanlayıcı, 2 `trap` komutu, 3 geçersiz komut (kesmeler kapalıyken işlemciyi durdurur).
- **C derleyicisi:** `__interrupt` işlevleri, `__ei()` / `__di()` / `__trap()` / `__mfc()` / `__mtc()` yerleşikleri,
  C ile assembly sekmesinin birlikte derlenmesi (bağlam değiştirme birkaç satır assembly).
- **Çekirdek:** en çok 4 görev, önce iş birlikçi (`yield`), sonra zamanlayıcıyla kesintili (preemptive) sıralı dönüş;
  `task_create`, `yield`, `sleep`.
- **Örnekler:** onaltılık göstergede sayan, OUT'ta yanıp sönen ve TTY'ye yazan üç görev; rehber için küçük bir
  assembly zamanlayıcı kesmesi örneği.

## Kararlar

2026-12-31'de karara bağlandı: önerilerin hepsi yazıldığı gibi alındı.

- **K1** Kesme modeli: **tek giriş + CAUSE ve IVEC**. Vektör tablosu seçilmedi (iki üç kaynak için sonraki-PC
  yolunda gereksiz donanım).
- **K2** Zamanlayıcı: **MMIO yazmaçları**. Makine yazmacı (`mfc`/`mtc`) seçilmedi.
- **K3** Ayrıcalık düzeyi: **yok**, her görev her şeye erişebilir. Kullanıcı / çekirdek şimdilik yok.
- **K4** C derleyicisi: **`__interrupt` + yerleşikler + C ve assembly birlikte**. Satır içi `__asm("...")` ve
  sp yerleşikleriyle yalnız C seçilmedi.
- **K5** Çekirdek: **kesintili round robin**, iki aşamada, önce iş birlikçi.
- **K6** Düzey: **model ve devre birlikte**, devre modelle adım adım karşılaştırılarak.
- **K7** Örnekler: **yukarıdaki gibi** (iki görev + TTY çekirdek örneği, assembly "zamanlayıcı kesmesi saniye sayar").

## Adımlar

S1 tasarım ve kararlar; S2 model; S3 devre; S4 ISA metni + assembly örneği; S5 C derleyicisi; S6 iş birlikçi
çekirdek; S7 kesintili çekirdek + örnekler; S8 rehber (en + tr), yol haritası, sürüm notları.
