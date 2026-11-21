[English](README.md) | O‘zbekcha

# QuizUP

![QuizUP](docs/banner.svg)

**Savollar kutubxonasi, jonli viktorinalar, turnirlar va o‘quv hamjamiyatini o‘z serveringizda boshqarish uchun platforma.**

O‘qituvchilar, o‘quv markazlari, ta’lim hamjamiyatlari va musobaqa tashkilotchilari uchun. Dastur o‘zingizning serveringizda ishlaydi. Baza, yangi hisoblar
va foydalanuvchilar faoliyati sizning nazoratingizda qoladi. O‘rnatish to‘plami
dastur, baza tuzilmasi va zarur qayta foydalaniladigan materiallarni olib keladi.
U ishlab chiquvchining amaldagi bazasiga ulanmaydi.

[O‘rnatish](#tez-boshlash) · [Haqiqiy ekranlar](#haqiqiy-dastur-ekranlari) · [Sozlash](docs/CONFIGURATION.md) · [Dasturlash](docs/DEVELOPMENT.md)

## Haqiqiy dastur ekranlari

Alohida namuna nusxasidan olingan o‘nta haqiqiy brauzer tasviri. Hisoblar, savdolar va ballar namuna ssenariylariga tegishli; haqiqiy foydalanuvchi ma’lumotlari ko‘rsatilmagan. Ayrim ekranlarda ilovaning avvalgi nomlari saqlangan. Rasmni to‘liq o‘lchamda ko‘rish uchun ustiga bosing.

### Haqiqiy PvP bahsidan lavha

Ikki namuna hisobi o‘rtasidagi haqiqiy bahsdan 24 soniyalik ovozsiz lavhalar: javob tanlash, to‘g‘ri/noto‘g‘ri javoblar, ochko effektlari va olingan mukofot. Lavhada ilovaning o‘z animatsiyalari ko‘rsatilgan.

![Haqiqiy PvP bahsidan lavha](docs/screenshots/pvp-gameplay.gif)

### 1. Ikki o‘yinchi o‘rtasidagi jonli bahs

[![Ikki o‘yinchi o‘rtasidagi jonli bahs](docs/screenshots/pvp-gameplay.png)](docs/screenshots/pvp-gameplay.png)

### 2. Javob tanlash, natija va ochko effektlari

[![Javob tanlash, natija va ochko effektlari](docs/screenshots/pvp-answer-feedback.png)](docs/screenshots/pvp-answer-feedback.png)

### 3. Bahs natijasi va yig‘ilgan XP

[![Bahs natijasi va yig‘ilgan XP](docs/screenshots/pvp-results.png)](docs/screenshots/pvp-results.png)

### 4. Olingan unvon va mukofot animatsiyasi

[![Olingan unvon va mukofot animatsiyasi](docs/screenshots/reward-unlocked.png)](docs/screenshots/reward-unlocked.png)

### 5. Mavzu va o‘yin rejimini tanlash

[![Mavzu va o‘yin rejimini tanlash](docs/screenshots/02-play-options.png)](docs/screenshots/02-play-options.png)

### 6. Rasmli savollar bilan mashq

[![Rasmli savollar bilan mashq](docs/screenshots/03-gameplay.png)](docs/screenshots/03-gameplay.png)

### 7. Javoblar va izohlarni ko‘rib chiqish

[![Javoblar va izohlarni ko‘rib chiqish](docs/screenshots/06-answer-review.png)](docs/screenshots/06-answer-review.png)

### 8. Boshqaruv paneli va tizim holati

[![Boshqaruv paneli va tizim holati](docs/screenshots/09-administration.png)](docs/screenshots/09-administration.png)

### 9. Savollar kutubxonasi va qidiruv

[![Savollar kutubxonasi va qidiruv](docs/screenshots/10-question-bank.png)](docs/screenshots/10-question-bank.png)

### 10. Savol tahriri va o‘yinchi ekranini oldindan ko‘rish

[![Savol tahriri va o‘yinchi ekranini oldindan ko‘rish](docs/screenshots/11-question-editor.png)](docs/screenshots/11-question-editor.png)

## Asosiy imkoniyatlar

- **O‘yin va mashq:** reytingli hamda mashq viktorinalari, savollar tahlili, o‘yin tarixi va ishtirokchi profillari.
- **Musobaqalar:** turnir jadvali, ishtirokni tasdiqlash, qayta ulanish, tashkilotchi tekshiruvlari, mavsumlar va chempionat finallari.
- **Savollar banki:** yopiq banklar, oddiy turnirlar uchun umumiy savollar, foydalanish cheklovlari va siyosatni saqlaydigan eksport/import.
- **Hamjamiyat:** do‘stlar, kuzatish, shaxsiy chat, reaksiyalar, xabarnomalar va moderatsiya.
- **Boshqaruv:** savollar, mavzular, foydalanuvchilar, shikoyatlar va o‘yin sozlamalari uchun alohida administrator paneli.

## Tez boshlash

Tekshirilgan tayyor o‘rnatish uchun **Linux amd64**, **Python 3.11+**, **Docker Engine**
va **Docker Compose v2** kerak. Docker ishga tushgan va foydalanuvchingiz uchun
ochiq bo‘lishi lozim. Tayyor tasvirlardan o‘rnatish uchun Node.js talab qilinmaydi;
u manba kodini o‘zgartirib yig‘ish uchun kerak bo‘ladi.

Repositoriyni yuklab oling yoki klonlang, uning papkasida quyidagilarni bajaring:

```bash
python3 install.py install
python3 install.py status
python3 install.py info
```

O‘rnatuvchi mavjud umumiy arxivdan foydalanadi va faqat o‘zgargan yoki yangi
fayllarni o‘z ichiga olgan yangilanishni qo‘shadi. Har bir qism va yig‘ilgan fayl
SHA-256 orqali tekshiriladi. Ilova alohida Docker loyihasida ishga tushadi.

Birinchi marta umumiy 14.3 GB arxiv va kichikroq yangilanish yuklanadi. Boshqa
ilovalar `~/.cache/ikb0l-apps` keshidan qayta foydalanadi. 2026-11-17 sanali
arxivdan ochilgan `deployment-kit` mavjud bo‘lsa, `--base-kit /path/to/deployment-kit`
parametri bilan uni qayta yuklamasdan ishlatish mumkin.

Repositoriy private bo‘lsa, avval GitHub CLI orqali `gh auth login` bajaring yoki
sizga ruxsat berilgan GitHub sahifasidan barcha release qismlarini yuklab oling.
Ilova va umumiy yuklash repositoriylari public qilinganda autentifikatsiyasiz yuklash mumkin.

```bash
# Avval yuklab olingan fayllar bilan, internetsiz o‘rnatish:
python3 install.py install --parts-dir /path/to/release-files

# Yana bir alohida nusxa uchun boshqa instance nomi va bo‘sh port tanlang:
python3 install.py install --instance quizup-demo --port 9300
```

Oddiy Git source ZIP ichida katta audio va ma’lumot fayllari bo‘lmaydi.
O‘rnatuvchi mos release paketini alohida oladi. Kerakli yuklash va ochilgan
fayllar hajmi `distribution.json` ichida ko‘rsatiladi. Docker tasvirlari va
foydalanuvchi bazasi uchun ham qo‘shimcha disk joyi qoldiring.

## Birinchi ishga tushirish

O‘yinchi: `http://localhost:8085`; administrator: `http://localhost:8185`.

Administrator sahifasida yaratilgan `BOOTSTRAP_ADMIN_ID` va `ADMIN_LOGIN_TOKEN` qiymatlaridan foydalaning. O‘yinchi va administrator interfeyslari alohida portlarda ishlaydi.

1. Administrator paneliga yangi yaratilgan ma’lumotlar bilan kiring.
2. Ro‘yxatdan o‘tishni ochishdan oldin mavzular va savollar banklarini tekshiring.
3. Sinov o‘yinchisini yarating va mashqni yakunlab ko‘ring.
4. Mavsum va turnirlarni sozlang; yangi o‘rnatishda mavsum xizmati ataylab pauzada turadi.
5. Telegram Mini App kerak bo‘lsa, o‘zingizning botingizni ulang.

Umumiy parol README ichida berilmaydi. Yangi maxfiy sozlamalar
`.local/installations/<instance>/installation.env` faylida saqlanadi.
`python3 install.py info` uning aniq joylashuvini ko‘rsatadi. Bu faylni GitHubga
joylamang va ochiq issue yoki skrinshotda ko‘rsatmang.

## Ma’lumotlar va media

78 318 ta saqlangan savol, mavzu va mukofot sozlamalari, rasmlar hamda savollar banki uchun zarur belgilar kiritilgan. Asl serverdagi o‘yinchilar, chatlar, o‘yin tarixi va musobaqalar ko‘chirilmaydi.

Siz yaratadigan hisoblar, natijalar, buyurtmalar, yuklangan fayllar va boshqa
faoliyat sizning Docker volumelaringizda qoladi. Ular avtomatik ravishda Gitga
yoki ishlab chiquvchiga jo‘natilmaydi. Toza boshlang‘ich to‘plamni ishlab turgan
foydalanuvchi bazasi ustiga yozish yangilash usuli emas; yangilash uchun migratsiya
va tekshirilgan shaxsiy zaxira nusxa kerak.


## Kundalik boshqaruv

```bash
python3 install.py stop
python3 install.py start
python3 install.py status
python3 install.py backup --backup-dir /path/to/private-backups
```

To‘xtatish baza volumelarini o‘chirmaydi. Tayyor zaxirani alohida yangi instancega
tiklash mumkin:

```bash
python3 install.py restore --from-backup /path/to/completed-backup --instance quizup-restored
```

Ommaviy foydalanish uchun o‘z domeningiz, HTTPS va zarur tashqi xizmatlaringizni
sozlang. Mahalliy standart sozlamalar public serverni avtomatik tayyorlamaydi.
Tashqi bot, OAuth yoki AI xizmatlari kerak bo‘lsa, o‘zingizning kalitlaringizni
kiriting va ishlatiladigan muhitda tekshiring.

## Manba kodi va hissa qo‘shish

Manba kodi shu repositoriyda. JavaScript qismlari uchun `.nvmrc` dagi Node.js
26.13.1 va mavjud lockfilelardan foydalaning. Ishlab turgan ilovalarning umumiy
keshidagi fayllarni o‘zgartirish o‘rniga, ushbu repositoriydagi manba kodida ishlang.
Avval chiqarilgan migratsiyalarni o‘zgartirmang; yangi forward migratsiya yarating.

Batafsil texnik hujjatlar hozir ingliz tilida:

- [O‘rnatish](docs/INSTALLATION.md)
- [Sozlash](docs/CONFIGURATION.md)
- [Ma’lumot va media](docs/DATA-AND-MEDIA.md)
- [Dasturlash va testlar](docs/DEVELOPMENT.md)
- [Zaxira, yangilash va server boshqaruvi](docs/OPERATIONS.md)
- [Hissa qo‘shish](CONTRIBUTING.md) va [xavfsizlik masalasini bildirish](SECURITY.md)

## Hozirgi chegaralar

- Interfeysning ayrim joylarida eski QuizUp yoki Beneficial Knowledge nomlari saqlangan. QuizUP — ushbu tarqatmaning nomi.
- AI va Telegram imkoniyatlari uchun alohida xizmat sozlamalari kerak.
- Tashqi bazaga bog‘liq ayrim testlar maxsus muhit o‘zgaruvchilarisiz o‘tkazib yuboriladi.
- Tayyor paket Linux amd64da tekshirilgan. Boshqa arxitektura yoki Docker Desktop muhitida alohida tekshiruv kerak.
- Test hisobotidagi o‘tkazib yuborilgan integratsiya testlari tashqi xizmat tekshirildi degani emas.

## Litsenziya

Original dastur kodi [MIT litsenziyasi](LICENSE) bilan beriladi.
Bog‘liqliklar, shriftlar, rasmlar va uchinchi tomon o‘quv materiallarining o‘z
huquqiy bildirishnomalari hamda shartlari saqlanadi. Ular avtomatik ravishda MITga
aylanmaydi. Batafsil: [CONTENT-NOTICES.md](CONTENT-NOTICES.md) va
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
