# Quiz Up: kundalik bilim savollari

Quiz Up serveriga joylandi: Biologiya, Fizika, Kimyo va Matematika uchun jami 4 000 ta savol, har birida 1 000 tadan. Barcha savollar o‘zbek lotin yozuvida; faqat to‘rtta variantli MCQ hamda To‘g‘ri/Noto‘g‘ri savollari. Tasvirli savollar kiritilmagan.

| Kategoriya | MCQ | To‘g‘ri/Noto‘g‘ri | Jami |
|---|---:|---:|---:|
| Biologiya | 496 | 504 | 1 000 |
| Fizika | 542 | 458 | 1 000 |
| Kimyo | 500 | 500 | 1 000 |
| Matematika | 500 | 500 | 1 000 |

Savollar mustaqil yozilgan. Tayyor onlayn savollar banki yoki savol yaratish API xizmatidan foydalanilmagan. Kundalik hayot, kuzatish, o‘lchash, xarid, tabiat va oddiy ilmiy tushunchalar qamrab olingan. Har bir javobga qisqa izoh berilgan.

`questions.json` to‘liq bankni, kategoriya JSON fayllari alohida banklarni saqlaydi. `questions-review.csv` jadval ko‘rinishida savol, variantlar, to‘g‘ri javob va izohlarni beradi. `.txt` fayllar mualliflik manbalari. `*-proofs.json` hisob-kitoblarni tekshirish dalillari.

Texnik formatda To‘g‘ri/Noto‘g‘ri variantlari `['True', 'False']` tartibida saqlanadi; ilova o‘zbek tilida ularni `To‘g‘ri` va `Noto‘g‘ri` deb ko‘rsatadi. JSON javob indeksi noldan, CSV esa javob matnidan foydalanadi.

## Tekshiruv

- 4 000 savolning soni, tili, turi, variantlari, javob indekslari va takroriy matnlari tekshirildi.
- 1 700 hisoblash savolining bosilgan javoblari mustaqil aniq kasrli hisoblash usuli bilan qayta hisoblandi: Matematika 1 000, Fizika 400, Kimyo 300.
- MCQ javob o‘rinlari muvozanatlangan. To‘g‘ri/Noto‘g‘ri javoblari ham deyarli teng taqsimlangan.
- Eng uzun savol 134, eng uzun variant 46 belgidan iborat.
- Fanlar bo‘yicha ichki mazmun va til tahriri bajarilgan; Biologiya qo‘shimcha mustaqil ko‘rib chiqilgan.

Hisoblash mavzularida sonli variantlar mavjud; 1 000 savol 1 000 alohida ilmiy tushuncha degani emas. Ichki tahrir tashqi fan o‘qituvchisi yoki til muharririning sertifikati emas. Savollarning amaldagi o‘yin qiyinligi hali o‘yin statistikasi bilan o‘lchanmagan.

Bank SHA-256: `fd943ab08d2884b36d0dcb06ad983ed1b441f418436272a7807ae9229f001b43`
