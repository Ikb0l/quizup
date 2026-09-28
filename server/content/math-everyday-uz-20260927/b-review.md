# B mualliflik savollari — 2026-09-27

B-01…B-05 fayllarida bevosita yozilgan 500 yangi savol bor. Har fayl 80 MCQ va 20 TF dan iborat; jami 400 MCQ, 100 TF, TF javoblari 50 T / 50 F. Internet savol banki, tashqi generatsiya API, UI o‘zgarishi va jonli import ishlatilmadi.

## Mavzular

- B-01: yonilg‘i, taksi, avtoturargoh, yo‘l/tezlik, kelish vaqti, jadval, taqvim, transportdagi bo‘sh o‘rinlar.
- B-02: retsept, porsiya, ingredient nisbatlari, ketma-ket va bir paytda pishirish, tozalashdagi massa, idish sig‘imi.
- B-03: suv/elektr/gaz hisoblagichlari, berilgan tariflar, trafik, fayl xotirasi, batareya zaryadi, sarf tezligi, ekran va qo‘ng‘iroq vaqti.
- B-04: xonaning bo‘sh yuzasi, kafel, gilam, mebel oralig‘i, parda, chet bezagi, yuk va quti massasi, hajm, bo‘yoq, pog‘ona, kabel.
- B-05: inventar, qadoqlash, yetarli quti/qatnov hisobida yuqoriga yaxlitlash, to‘liq qadoq hisobida pastga yaxlitlash, ballar, o‘rtacha, teskari hisob, topshiriq, navbat.

200 alohida family yorlig‘i ishlatildi. Qiyinlik yorliqlari: 168 easy, 332 medium. Savollar qisqa kundalik hisob uchun yozilgan; ~30 soniyada ishlash maqsad, vaqt foydalanuvchilar bilan o‘lchanmagan.

## Mustaqil tekshiruv

Python AST va Fraction bilan barcha 500 ifoda aniq kasr hisobida qayta hisoblandi. MCQ da birinchi variant natijaga teng va to‘rt variant son jihatdan turlicha. Vaqt variantlari yarim tundan boshlab daqiqalarga o‘tkazildi; tungi kelish 24 soatga o‘raldi. TF da natija/da’vo tengligi hamda matndagi oxirgi sonning alohida claim maydoniga mosligi tekshirildi.

`ceil`, `floor`, `max` zarur joylardagina ishlatilgan; ular asosiy kompilyatorda qo‘llab-quvvatlanadi. Qadoqlash tushuntirishlarida kichik quti soni nega yetmasligi ham ko‘rsatilgan. Hisobning o‘rniga tayyor javobni qaytaradigan yaxlitlash dalili yo‘q.

- Har faylning savollar soni: 100.
- Eng uzun prompt: 133 belgi; eng ko‘p so‘zli prompt: 22 so‘z.
- Eng uzun variant: 13 belgi; eng ko‘p so‘zli variant: 3 so‘z.
- Takrorlangan aniq prompt: 0.
- Sonlar almashtirilgan prompt skeletining eng ko‘p takrori: 1.
- Mavjud `real-world-uz-20260926/matem.json` bilan aynan teng prompt: 0.
- Eski bank bilan sonlari almashtirilgan teng prompt skeleti: 0.
- `python3 scripts/build-math-everyday-uz.py --partial`: yakuniy 1000 savol uchun muvaffaqiyatli (800 MCQ / 200 TF).

## Tahririy ko‘rik

Mavjud 1000 savolning sonlar almashtirilgan mavzu shakllari yozishdan oldin ko‘rildi. B savollari bir qolipga faqat son almashtirish bilan yaratilmagan. Noto‘g‘ri variantlar o‘tkazib yuborilgan sarf/haq, noto‘g‘ri bo‘lish, ikki tomon yoki ikki qatlamni unutish, qo‘shish/ayirishni adashtirish, floor/ceil farqi kabi xatolarni ifodalaydi.

Tahrirda sut qutisi va suv shishalarining avval to‘laligi, to‘g‘ri to‘rtburchak xona va quti shakli, bo‘sh quti massasi, bo‘yoqning har qatlam uchun sarfi aniqlashtirildi. Batareyada mA·soat uchun «zaryad» ishlatildi; powerbank misolida bir xil kuchlanish va yo‘qotishsiz uzatish sharti berildi. Foiz punkt hamda GB = 1000 MB shartlari matnda ochiq yozilgan. Pul summalari o‘qishga qulay uch xonali guruhlarga ajratildi.

## A blokining mustaqil ko‘rigi

A-01…A-05 dagi barcha 500 savol ma’no, hisob, vaziyat sharti va tabiiy ifoda bo‘yicha o‘qildi. Sonli javobni o‘zgartiradigan xato topilmadi. A fayllari o‘zgartirilmadi; quyidagi tahrirlar asosiy agentga yuborildi:

- A-01: taksi TF da «uch yo‘lovchi bo‘lsa» o‘rniga «uch yo‘lovchi teng bo‘lishsa»; pitsa MCQ da «Bo‘laklar teng bo‘lishsa» o‘rniga «Bo‘laklar teng bo‘lsa».
- A-02: ikkinchi sumka tushuntirishida «Ikkinchi narxning yarmi» o‘rniga «Yorliq narxining yarmi»; A/B kitob narxini tanlashda literal `65000` o‘rniga `min(60000+10000,65000)`.
- A-03: telefonning olti to‘lovidan ikkita to‘lov berilgan misolda barcha to‘lovlar tengligini; tikuv mashinasi qolgan uch oylik misolda uch teng to‘lovligini ko‘rsatish.
- A-04: «Chontak» imlosini «Cho‘ntak» qilish.

A-05 ning 100 savoli alohida o‘qildi: tortma mahsulot narxlari, berilgan faraziy kurslar, qat’iy xizmat haqlari va qaytim hisoblari ma’nosiga mos. Sonli javobni o‘zgartiradigan xato yoki qo‘shimcha zarur tahrir topilmadi. A-01…A-04 tahrirlarini asosiy agent A muallifiga yubordi; ularni A fayllariga qo‘llash shu agent nazoratida. B blokida hal qilinmagan hisob yoki format muammosi topilmadi.
