# v4: kapı düzeyinde ayrıcalıklı RV32I şablonu (özet)

Ayrıntılı İngilizce belge: [v4-gate-priv.md](v4-gate-priv.md). Durum: **bitti** (2026-12-27).

## Ne yapıldı

RV32I şablonunun ayrıcalıklı türü (`privTemplate.ts`: CSR'ler, tuzaklar, kesmeler, makine zamanlayıcısı; LDS-M
profilinin T-devre katmanı) artık her birim entegresi mantık kapılarına ve D flip-floplara kadar açılmış olarak da
var; v3'teki kapı düzeyi şablonun sade şablon için yaptığının aynısı.

- Kapı düzeyi kategorisinde iki önayar (`src/presets/rv32i/gatePrivTemplate.ts`): `rv32i_gate_priv` (tanıtım
  programıyla: 16 zamanlayıcı kesmesi, sonra ECALL) ve `rv32i_gate_priv_uart` (0. yuvada UART Terminal, ROM'da
  "Seri Terminal" örneği).
- Üst düzey ayrıcalıklı şablonun kendisidir: ikisini de `buildRv32iPrivTemplate` kurar; kapı önayarları ona aynı
  uçlu birim entegrelerini (`options.units`) ve dört sözcük çoklayıcısının kapı kitaplığındaki karşılıklarını
  (`options.glue`) verir. Bu seçenekler verilmezse RTL önayar eskisinin aynısıdır.
- On iki birim: sade şablonla paylaşılan yedisi (DEC, IMM, REGS, ALU, BRU, LSU, BUS; v3 kapı birimleri, değişmedi)
  ve türün kendi beşinin kapı düzeyindeki ikizleri (`src/presets/rv32i/gates`):

| Birim | Kapı | D flip-flop | Sayfadaki parça |
| --- | ---: | ---: | ---: |
| PDEC (ayrıcalıklı komut çözücü) | 112 | 0 | 55 |
| TRAP (tuzak denetimi) | 20 | 0 | 38 |
| CSR (CSR dosyası) | 1 634 | 197 | 66 |
| PPCU (tuzaklı program sayacı) | 739 | 32 | 31 |
| TIMER (makine zamanlayıcısı) | 677 | 129 | 26 |

  ROM veri kapısı seçeneğinin (`romDataPort`, [lds-m-profile.tr.md](lds-m-profile.tr.md)) iki yongasının da kapı
  düzeyinde ikizleri var (`gates/romPort.ts`, `romPort.ts` ile aynı uçlar): ROMP (2 kapı, sayfasında 7 parça) ve
  AFAULT (44 kapı, 60 parça). Böylece kapı önayarlarının kurucuları bu seçeneği ve 128 KB ROM seçeneğini alır
  (`rv32iGatePrivTemplate(program, data, { romDataPort, romKb })`; düz kapı şablonu için `rv32iGateTemplate` de
  aynı, ona yalnız ROMP gerekir).
  Bütün çekirdek **8 243 kapı ve 1 350 flip-flop** (v3 kapı şablonu: 5 410 ve 1 024); çekirdek motorunda ikisi de
  düz çalışır.
- Yeni kitaplık blokları: INC32, CNT32, CNT64, NOT32, REG32S (açılışta ve sıfırlamada tüm bitleri 1; MTIMECMP),
  SYSDEC, CSRGRP, CSRADDR, CSRALU, MSTAT, TRAPREG; seçicilerin yeni boyları SEL3x32, SEL4x32, OR2x32.

## Testler

`npm run test:v4-gate-priv`: yeni blokların başvuru işlevlerine karşı sınanması (küçük olanlar eksiksiz, CSRADDR
4 096 CSR numarasının hepsiyle), beş ikizin `privUnits.ts`'teki, ROMP ile AFAULT'un `romPort.ts`'teki RTL yongalarla yan yana karşılaştırılması, ayrıcalıklı
birim testlerinin (`tests/rv32i-priv/units.ts`) ikizler üzerinde çalışması, yerleşim ve düzenleme testleri (71 IC
sayfası, 0 çakışma) ve bütün ayrıcalıklı programların kapı önayarlarında `Rv32imCore` ile adım adım (lockstep)
çalışması; ROM veri kapısı programları (rom-data, rom-store-halt, rom-128k-fault, ROM kapısında exceptions ve irq)
de kapı düzeyinde, seçenekli ve 128 KB ROM'lu şablonda lockstep ile çalışır. `test:v3-gates` ve `test:rv32i-priv` değişmedi, geçiyor.

## Hız

Başsız çekirdekte saniyede yaklaşık 4 500 - 5 000 komut (v3 kapı şablonu aynı koşuda 5 900 - 6 900). Önayarların
saati kendi 2 kHz'inde çalışır; varsayılan simülasyon işçisiyle masaüstü sürümünde gerçek 2,0 kHz ölçüldü.
