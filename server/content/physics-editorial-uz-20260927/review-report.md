# Fizika: yakuniy tahrir natijasi

1000 savolning har biri savol matni, barcha variantlari, indeksdagi to‘g‘ri javobi va izohi bilan ketma-ket o‘qildi. 280 qator qo‘lda tahrirlandi; 720 qator o‘qilgandan keyin saqlandi. Tahrirlangan 280 qatorning hammasi yakuniy ko‘rinishda yana to‘liq o‘qildi. Keyingi 25 kichik tuzatish ham qayta o‘qildi. Uzun variantli 22 savol yana to‘liq tekshirildi; ulardan tanlangan tahrirlar va ikkita uzun savol bilan jami 10 yakuniy qisqartirish ham to‘liq qayta o‘qildi.

Savollar tabiiy o‘zbekcha yozildi; kundalik buyum va hodisalar aniq nomlandi. Yetishmayotgan fizik shartlar kerak bo‘lgan joylarda ochildi: o‘zgarmas quvvat/qarshilik, to‘g‘ri chiziqli harakat, tinch suzish, ko‘tarilgan balandlik, havo va suyuqlik bosimi, batareya qutblari, to‘siqqacha borib qaytgan tovush, ideal richag/blok/linza, tayanch yuzasiga tik proyeksiya. Variant va izohlar ham savolning jumla shakliga moslashtirildi. Har bir tahrirning sababi `patches.json`da bor.

602, 712, 721, 876 va 908-savollardagi birikma, talqin yoki ilmiy izohlar alohida tuzatildi; batafsil qayd `review-progress.md`da. To‘g‘ri javoblarning indekslari saqlandi. Lupaga oid shart [OpenStaxning o‘z darsligidan](https://openstax.org/books/university-physics-volume-3/pages/2-7-the-simple-magnifier) tekshirildi. Savol matnlari hech qanday onlayn savol bankidan olinmadi.

`before.json` va `reviewed.json` fayllari `questions` ro‘yxatini saqlovchi obyektlar. `manual-edits-01.json`–`manual-edits-10.json` qo‘lda yozilgan o‘zgarishlar; `manual-edits.json` ularning yig‘ma nusxasi. `patches.json` faqat o‘zgargan 280 qatorni before/after maydonlari va `manualReview: true` bilan saqlaydi.

`python3 server/content/physics-editorial-uz-20260927/build-review.py` o‘tdi. Unda 1000 qator, 542 MCQ, 458 True/False, variantlar soni va indekslar, takrorlanmagan IDlar, canonical True/False variantlari hamda barcha boshqa metadata saqlanishi tekshirildi. Bu struktur tekshiruv tilning tabiiyligi yoki fizik kontekstni avtomatik tekshirganini anglatmaydi: ular qo‘lda o‘qildi. Asl paket va jonli ma’lumotlar bazasi o‘zgartirilmadi.

Yakuniy reviewed SHA256: `7956bfe2a94e29ffbc0b29e4c13a6cf51b808b9351cbf4cbe1442553036dfa06`; patches SHA256: `c52f73199d0493e97bba3b89506d24167069ea6ac86bb39565656c4c11d50c93`.
