"""Direct editorial revisions: replace weak choices with plausible misconceptions."""
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/real-world-uz-20260926'
# Source line | correct choice | distractors. No generation service is used.
REVISIONS = {
'02': '''
2|Oqsil|Kraxmal|Osh tuzi|Oziq tolasi
7|Yog‘|Oqsil|Selluloza|Osh tuzi
8|Oddiy shakarlargacha|Aminokislotalargacha|Yog‘ kislotalarigacha|Mineral tuzlargacha
9|Aminokislotalargacha|Oddiy shakarlargacha|Yog‘ kislotalarigacha|Mineral tuzlargacha
12|Ichak vorsinkalari|Ichak mushaklari|Oshqozon klapanlari|Qizilo‘ngach devori
13|Suvni qayta so‘rish|O‘t ishlab chiqarish|Kraxmal hazmini boshlash|Oqsilni og‘izda maydalash
18|Qonning bir yo‘nalishda oqishini|Qonning ikki tomonga oqishini|Qonning tomirda sekinlashishini|Qonning yurakda to‘planishini
20|Kislorodga|Karbonat angidridga|Hazm fermentlariga|O‘t pigmentlariga
22|Pastga tushadi|Yuqoriga ko‘tariladi|O‘zgarmay qoladi|Yon tomonga siljiydi
23|Mushakda kislorod talabi ortadi|O‘pkada gaz almashinuvi to‘xtaydi|Qondagi barcha kislorod ortadi|Mushakda energiya talabi kamayadi
27|Refleksga|Ongli rejalashga|Uzoq muddatli xotiraga|Gormonal o‘sishga
31|Kengayadi|Torayadi|O‘zgarmay qoladi|Avval torayib qoladi
32|Torayadi|Kengayadi|O‘zgarmay qoladi|Avval kengayib qoladi
33|Nurni fokuslash|Yorug‘lik miqdorini boshqarish|Nurni nerv signaliga aylantirish|Ko‘z yoshini ishlab chiqarish
37|Immun himoya qilish|Asosiy kislorod tashish|Qon ivishini boshlash|Oziqni ichakda parchalash
38|Qo‘zg‘atuvchini tanishga|Qon ivishini kuchaytirishga|Barcha bakteriyani yo‘qotishga|Tana haroratini doim tushirishga
39|Ko‘z yuzasini namlash|Gavhar shaklini boshqarish|Qorachiqni toraytirish|Tasvirni nervga uzatish
40|Zarralarni ushlashga|Qonni filtrlashga|Kislorod yaratishga|Alveolani kengaytirishga
41|Gipotalamus|Miyacha|Ko‘rish nervi|Orqa miya
43|Qon orqali|Nerv tolasi orqali|Hazm yo‘li orqali|Teri yuzasi orqali
47|Ishqalanishni kamaytirishga|Suyaklarni qattiq biriktirishga|Mushakni suyakka ulashga|Qon hujayrasini ishlab chiqarishga
51|Yog‘ni mayda tomchilarga ajratadi|Yog‘ni aminokislotaga parchalaydi|Yog‘ni glyukozaga parchalaydi|Yog‘ni ichakka kiritmaydi
''',
'03': '''
5|Barglarni tutib turish|Changni qabul qilish|Mineralni tuproqdan so‘rish|Urug‘ po‘stini hosil qilish
11|Tegishga|Yorug‘likka|Tortishish kuchiga|Namlik farqiga
21|Yengil qanotcha|Qalin po‘stloq|Yopishqoq ilgak|Suv o‘tkazmas qobiq
22|Urug‘ni himoyalash|Changni qabul qilish|Minerallarni so‘rish|Bargni tutib turish
24|Suv yo‘qotishni kamaytiradi|Suv yo‘qotishni oshiradi|Yorug‘lik yutishni oshiradi|Changlanishni tezlashtiradi
26|Havo bilan almashinuvga|Suvni ildizsiz so‘rishga|Urug‘ni yuzada tutishga|Mevani tez pishirishga
27|Suvni tejashga|Suv sarfini oshirishga|Changni ko‘proq tutishga|Urug‘ni himoyalashga
36|Issiqlik saqlashga|Suv bug‘latishga|Hid tarqatishga|Harakatni tezlashtirishga
38|Suzishga|Yer qazishga|Daraxtga yopishishga|Shoxni mahkam ushlashga
39|Suv qarshiligini|Jabra yuzasini|Suzish tezligini|Kislorod talabini
40|Sakrashga|Yugurishga|Suzishga|Tirmashishga
41|Uchishga|Yer qazishga|Oziq chaynashga|Qon ivishiga
42|Go‘shtni uzishga|Urug‘larni chaqishga|Nektarni so‘rishga|Suvdan oziq filtrlashga
43|Oziqni maydalashga|O‘ljani tishlab tutishga|Gul nektarini so‘rishga|Suyuqlikni filtrlashga
44|Signal berishga|Har doim oziq zaxiralashga|Faqat terini yangilashga|Faqat ichakni ishlatishga
45|Ko‘zga tashlanmaslikka|Ko‘proq tovush chiqarishga|Har doim issiqlik chiqarishga|Oziqni tez hazm qilishga
47|Energiyani|Tanadagi suvni chiqarishni|Harakat tezligini oshirishni|Oziqlanishni kuchaytirishni
53|Suzishga|Uchishga|Yer qazishga|Shoxga tirmashishga
''',
'04': '''
4|Hujayra devori|Membrana retseptori|Ribosoma|Yadro qobig‘i
6|Sitoplazma|Hujayra devori|Membrana|Xromosoma
7|Suv va erigan moddalarni|Faqat irsiy ma’lumotni|Faqat oqsil yig‘ish dasturini|Faqat fotosintez nurini
11|Yadrosi yo‘q|Yadrosi ikkita|Sellulozali devori bor|Yashil pigmenti bor
15|Xromosoma|Ribosoma|Vakuola|Membrana
20|Irsiyat va muhit|Faqat yosh va tana rangi|Faqat oziq va suv harorati|Faqat uyqu va qon guruhi
22|Genetik xilma-xillik|Bir xil irsiy nusxalar|Faqat mavsumiy o‘zgarish|Faqat oziq xilma-xilligi
24|Ikkiga bo‘linib|Kurtaklanib|Urug‘ hosil qilib|Gametalar birikib
25|Sitoplazmadagi hududda|Membranali yadroda|Hujayra devori ichida|Ribosoma ichida
26|Tirik hujayra|Faqat oziqli suv|Faqat nam havo|Faqat iliq eritma
29|Zamburug‘lar|Bakteriyalar|Suvo‘tlar|Viruslar
30|Sekinlashadi|Doimo tezlashadi|Doimo to‘liq to‘xtaydi|O‘zgarmay qoladi
31|Cheklashi mumkin|Doimo tezlashtiradi|Har doim o‘zgartirmaydi|Hammasini darhol o‘ldiradi
32|Mikroblar o‘sishini sekinlashtiradi|Barcha mikroblarni yo‘q qiladi|Mikroblar o‘sishini tezlashtiradi|Oziqdagi barcha suvni chiqaradi
35|Tayyor organik moddalardan|Fotosintez orqali|Faqat mineral tuzlardan|Faqat havodagi azotdan
38|Spora hosil qilishga|Fotosintez qilishga|Suvni tuproqdan so‘rishga|Mineralni ildizda zaxiralashga
39|Zamburug‘ va suvo‘t|Zamburug‘ va o‘simlik ildizi|Bakteriya va o‘simlik bargi|Ikki xil hasharot
42|Geterotrof|Avtotrof|Fotosintezchi|Kimyosintezchi
43|Parazitizm|Mutualizm|Raqobat|Kommensalizm
46|Raqobat|Mutualizm|Parazitlik|Kommensalizm
47|Yirtqichlik|Mutualizm|Parazitlik|Kommensalizm
49|Populyatsiya|Hamjamiyat|Ekotizim|Biosfera
50|Hamjamiyat|Bitta populyatsiya|Bitta organizm|Bitta tur
51|Ko‘p oziq yo‘llarini ko‘rsatadi|Faqat bitta oziq yo‘lini ko‘rsatadi|Faqat o‘simliklar sonini ko‘rsatadi|Faqat bitta hayvonni ko‘rsatadi
53|Mineral elementlarni|Faqat atmosfera azotini|Faqat gul changini|Faqat kislorod gazini
55|Yashash muhitini asrashga|Barcha raqobatni tugatishga|Barcha turlarni birlashtirishga|Barcha yirtqichlarni chiqarishga
''',
'05': '''
13|Havo oladi|Jabrasidan suv o‘tkazadi|Oziqni faqat yuzada chaynaydi|Tanasidan tuz chiqaradi
14|Nafas olish uchun|Hid sezish uchun|Tovush eshitish uchun|Suv ichish uchun
15|Harakat va muvozanatga|Gaz almashinuviga|Oziqni maydalashga|Tuz chiqarishga
16|Suvdagi suzuvchanlikni|Faqat yurak tezligini|Faqat oziq hazmini|Faqat qon guruhini
18|O‘ljani tutish va himoya|Oziqni chaynash va ezish|Faqat gaz almashinuvi|Faqat suzish yo‘nalishi
19|Tog‘aydan|Asosan qattiq suyakdan|Asosan xitin qobiqdan|Faqat ohakli chig‘anoqdan
20|Suv tebranishlarini|Faqat oziqning hidini|Faqat yorug‘lik rangini|Faqat gaz tarkibini
21|Patga suv kirishini cheklaydi|Patga suv kirishini oshiradi|Patlarni to‘liq birlashtiradi|Patning barcha havosini chiqaradi
22|O‘pka va teri orqali|Faqat jabra orqali|Faqat o‘pka orqali|Hasharot traxeyasi orqali
26|Bosh, ko‘krak, qorin|Boshko‘krak va qorin|Bosh, tana, dum|Ko‘krak, qorin, dum
28|Sezishga|Gaz almashinuviga|Oziq hazmiga|Qon haydashga
29|Po‘st tashlash bilan|Qoplamani doim cho‘zib|Qoplamasiz o‘sib|Suyakni uzaytirib
32|Oqsil tolalardan|Selluloza tolalardan|Mineral kristallardan|Faqat yog‘ qatlamidan
33|Nektar ichishga|Bargni kesishga|Urug‘ni chaqishga|Oziqni qattiq chaynashga
36|Tegishni sezishga|Hidni nafas bilan olishga|Ko‘rish nurini yig‘ishga|Oziqni maydalashga
37|Onaning xaltasida|Qattiq qobiqli tuxumda|Onaning bachadonida tug‘ilgungacha|Tashqi g‘umbakda
38|Sut bezlari|Tuxum qo‘yish|Umurtqa pog‘onasi|O‘pka bilan nafas
39|Yugurishga|Suzishga|Tirmashishga|Uchishga
40|Oziq turiga|Faqat pat rangiga|Faqat tuxum rangiga|Faqat yoshiga
41|Urug‘larni chaqishga|Nektarni so‘rishga|Suvdan oziq filtrlashga|Go‘shtni katta uzishga
42|O‘ljani tutishga|Oziqni qattiq chaynashga|Gaz almashinuviga|Tana issiqligini saqlashga
43|Rivojlanish uchun issiqlik|Faqat qobiqni mustahkamlash|Faqat tuxum rangini o‘zgartirish|Faqat qobiqni tozalash
44|Gaz almashinuviga|Faqat suyuq oziq kirishiga|Embrion chiqishidan oldin o‘sishga|Faqat suvni to‘liq ushlashga
46|Oziq tanqisligida yashashga|Faqat ko‘proq hudud egallashga|Faqat dushmanni jalb qilishga|Faqat teri rangini saqlashga
48|Keng oziq tishlar|Faqat qoziq tishlar|Faqat oldingi kurak tishlar|Faqat tish ildizlari
49|Masofani baholashga|Ko‘rish maydonini to‘liq aylantirishga|Hidni aniqroq sezishga|Quloq bilan yo‘l topishga
50|Kengroq atrofni ko‘rishga|Faqat masofani aniq o‘lchashga|Faqat ranglarni ko‘paytirishga|Faqat qorong‘ida nur chiqarishga
51|O‘rganish|Tug‘ma refleks|Tabiiy tanlanish|Tana o‘sishi
52|Ko‘nikishga|Shartli signalga kuchli javobga|Faol qochishni kuchaytirishga|Irsiy mutatsiyaga
53|Oziq imkoniyati kamayadi|Oziq imkoniyati ortadi|Ov ehtiyoji to‘liq yo‘qoladi|Ko‘payish doimo kuchayadi
54|Resursni himoyalashga|Oziqni bevosita hazm qilishga|Tana haroratini pasaytirishga|Suyakni mustahkamlashga
55|Aloqa va juft jalb qilish|Faqat oziqning hazm bo‘lishi|Faqat tuxumni isitish|Faqat patning yangilanishi
''',
'06': '''
2|To‘qimalarni qurish uchun|Asosiy tez energiya uchun|Faqat suv chiqarish uchun|Faqat oziq tolasi uchun
6|Ichak harakatiga yordam beradi|Ingichka ichakda to‘liq hazm bo‘ladi|Gemoglobinga bevosita aylanadi|Safroning o‘rnini bosadi
7|Oziq yuzasini kattalashtiradi|Oqsilni aminokislotagacha parchalaydi|Barcha mikroblarni yo‘qotadi|Oziqdagi barcha suvni kamaytiradi
8|Ovqatni namlaydi|Oqsilni to‘liq parchalaydi|Oziqni qonga o‘tkazadi|Oziqni ichakka haydaydi
9|Oqsil hazmiga|Kraxmal hazmini boshlashga|Yog‘ni emulsiyalashga|Oziqni qonga so‘rishga
10|So‘rilish yuzasini oshiradi|Ovqatni og‘izga qaytaradi|O‘t ishlab chiqaradi|Ovqatni qattiq chaynaydi
11|Suv|Oqsil|Kraxmal|Yog‘
20|Dukkaklilarda|Tozalangan shakarda|Sof o‘simlik yog‘ida|Sof sariyog‘da
22|Issiqlik sifatida|Faqat tovush sifatida|Faqat yorug‘lik sifatida|Faqat elektr yoyi sifatida
24|Tashqi ta’sirlarga|Qonning oqishiga|Nervning javobiga|Mushak harakatiga
25|Ter bug‘lanishi orqali|Faqat ter oqishi orqali|Qonning doimo kamayishi bilan|Suyakning sovishi orqali
26|Issiqlik yo‘qotish|Qonning jami hajmi|Hujayralarning jami soni|Suyakning haqiqiy uzunligi
29|Bosim va haroratni|Faqat yorug‘likni|Faqat tovushni|Faqat oziq ta’mini
30|Qon ketishini cheklashga|Qonni kislorod bilan boyitishga|Qondagi glyukozani oshirishga|Qonning doimo tez oqishiga
32|Namlaydi va tozalaydi|Gavhar shaklini boshqaradi|Qorachiqni toraytiradi|Ko‘rish nervini almashtiradi
33|Zarrachalarni ushlashga|Kislorodni yaratishga|Qonni kislorod bilan boyitishga|Ko‘krakni kengaytirishga
35|Ularni yuvib ketkazadi|Qo‘lni to‘liq steril qiladi|Terini doimo qalinlashtiradi|Barcha virusni kuydiradi
37|Ko‘payishni sekinlatadi|Hammasini darhol yo‘qotadi|Ko‘payishni doimo tezlatadi|Hamma sporani faollashtiradi
38|Iliq va nam muhit|Quruq va sovuq muhit|Faqat yorug‘ muhit|Faqat qorong‘i muhit
40|Sut kislotali bakteriyalar|Faqat xamirturushlar|Faqat mog‘or zamburug‘lari|Faqat ichak viruslari
41|Bijg‘ishda|Fotosintezda|Changlanishda|Tuz kristallanishida
42|Zamburug‘ iplaridan|Bargning mayda ildizidan|Faqat bakteriya qavatidan|Faqat tuz kristallaridan
43|Hujayraning ikkiga bo‘linishi|Gametalar birikishi|Urug‘ hosil bo‘lishi|Har doim kurtaklanish
46|Xotira mustahkamlanishiga|Faqat suyakning cho‘zilishiga|Nafasning to‘liq to‘xtashiga|Tishning yangilanishiga
47|Biologik soat bilan|Faqat suyak massasi bilan|Faqat qon guruhi bilan|Faqat tana bo‘yi bilan
48|Qonni haydashiga|Ovqatni hazm qilishiga|Havoni filtrlashiga|Safro ajratishiga
49|Kislorod talabi ortishi|O‘pkada gaz almashinuvi yo‘qolishi|Mushakdagi energiya talabi kamayishi|Qondagi kislorod doimo ortishi
50|Tayanch-harakat tizimini|Faqat eshitish tizimini|Faqat ko‘rish tizimini|Faqat ta’m bilish tizimini
54|Tiklanish jarayonlariga|Qon guruhini o‘zgartirishga|Barcha mushakni bo‘shatishga|Faollik ehtiyojini butunlay tugatishga
''',
'07': '''
17|Mos retseptor|Faqat hujayra rangi|Faqat hujayra kattaligi|Faqat suyuqlik hajmi
37|Qavariqroq bo‘ladi|Tekisroq bo‘ladi|O‘zgarmay qoladi|Faqat kattaligi kamayadi
7|Siydikni vaqtincha saqlash|Siydikni qondan hosil qilish|Siydikni buyrakka qaytarish|O‘tni vaqtincha saqlash
18|Qonga|Og‘iz bo‘shlig‘iga|Teri yuzasiga|Ichak ichiga
20|Nerv signali ko‘pincha tezroq|Gormon signali doimo tezroq|Ikkalasi faqat qonda yuradi|Ikkalasi faqat nervda yuradi
26|Qisqaradi|Faol cho‘ziladi|Doimo o‘zgarmaydi|Suyakdan ajraladi
27|Bukish va yozish uchun|Faqat qon aylantirish uchun|Faqat suyak o‘stirish uchun|Faqat bo‘g‘imni qotirish uchun
28|Ixtiyorsiz ishlashi|Faqat ixtiyoriy ishlashi|Faqat kunduz qisqarishi|Faqat harakatda ishlashi
29|Ovqatni siljituvchi harakat|Ovqatni og‘izda chaynash|Yurakning ritmik urishi|Ko‘krak qafasining kengayishi
31|Zarbani yumshatadi|Qon hujayrasini hosil qiladi|Mushakni suyakka ulaydi|Umurtqani qattiq yopishtiradi
32|Ixtiyoriy|Faqat ixtiyorsiz|Faqat gormonal|Faqat avtomatik
33|Ishqalanishni kamaytiradi|Suyak yuzalarini qotiradi|Mushakni suyakka biriktiradi|Bo‘g‘imni faqat isitadi
39|Tebranadi|Faqat kengayadi|Faqat qotadi|Faqat namlanadi
40|Mexanik tebranishlarni|Bevosita nerv impulslarini|Havo oqimini to‘liq|Kimyoviy ta’m signallarini
42|Hid sezish kamayadi|Til retseptorlari yo‘qoladi|So‘lakning barchasi quriydi|Tishlarning vazifasi to‘xtaydi
44|Nerv impulslari|Havo to‘lqinlari|Suv tebranishlari|Qonning tovushi
48|Mitoxondriya|Hujayra devori|Markaziy vakuola|Yashil xloroplast
50|Substrat mos kelmay qoladi|DNK har doim ko‘payadi|Membrana doimo qalinlashadi|Suvning barchasi yo‘qoladi
52|Yangi hujayralarga nusxa berish|Faqat membranani qalinlashtirish|Faqat energiya zaxirasini oshirish|Faqat suv miqdorini saqlash
53|Hujayra bo‘linishi|Faqat hujayra namlanishi|Faqat hujayra cho‘zilishi|Faqat hujayra parchalanishi
54|To‘qima|A’zo|Organlar tizimi|Organizm
55|Turli to‘qimalardan|Faqat mushak to‘qimasidan|Faqat nerv to‘qimasidan|Faqat qon hujayralaridan
''',
'08': '''
3|Ildizga havo yetishi uchun|Faqat suvni ko‘proq tutish uchun|Faqat ildizni sovitish uchun|Faqat gulni changlatish uchun
4|Tanani tik ushlab turadi|Changni tumshuqchaga ko‘chiradi|Meva po‘stini yumshatadi|Ildiz suv so‘rishini to‘xtatadi
5|Yorug‘lik yo‘nalishiga|Suv oqimiga|Tuproq bosimiga|Havo haroratiga
6|Gravitatsiya|Yorug‘lik yo‘nalishi|Shamol yo‘nalishi|Tovush chastotasi
7|Suv yo‘qotishni kamaytiradi|Suv yo‘qotishni oshiradi|Ildiz so‘rishini to‘xtatadi|Barcha gaz almashinuvini tugatadi
8|Suv bug‘lanishi|Ildiz hujayralari soni|Mevadagi urug‘lar soni|Poya yog‘ochining massasi
9|Mineral elementlarni|Tayyor uglevodlarni|Tayyor oqsil hujayralarini|Quyosh energiyasini
10|Quyosh nuri|Ildiz bosimi|Tuproq harorati|Shamol kuchi
16|Vegetativ|Jinsiy|Spora bilan|Chang orqali
17|Qalamcha olingan o‘simlikka|Faqat yonidagi o‘simlikka|Faqat chang bergan o‘simlikka|Har doim boshqa turga
18|Vegetativ ko‘payishni|Gul changlanishini|Urug‘ tarqalishini|Spora tarqalishini
19|Nav belgilarini saqlash uchun|Barcha genni to‘liq birlashtirish uchun|Yangi turga darhol aylantirish uchun|Urug‘ hosilini doimo tugatish uchun
22|Vegetativ ko‘payishga|Spora bilan ko‘payishga|Urug‘ bilan ko‘payishga|Gul changlanishiga
24|Changlanishga|Urug‘ning unishiga|Barg nafasiga|Poya o‘sishiga
28|Himoya va tarqalishga|Minerallarni so‘rishga|Changni qabul qilishga|Nurni to‘g‘ridan yutishga
29|Shamolda tarqalishga|Suv tubiga cho‘kishga|Hayvon juniga ilinishga|Yerga chuqur kirishga
30|Tarqalishga|Fotosintezga|Nafas olishga|Suv so‘rishga
31|O‘simlik tarqalishiga|Faqat gulning changlanishiga|Faqat ildizning o‘sishiga|Faqat bargning bug‘lanishiga
32|Yangi o‘simlik embrionini|Faqat tayyor gul changini|Faqat pishgan meva etini|Faqat eski barg to‘qimasini
33|Himoya qiladi|Chang hosil qiladi|Fotosintez qiladi|Suvni ildizdan haydaydi
35|Suvni|Yog‘ni|Oqsilni|Kraxmalni
36|O‘z zaxirasidan|Faqat tuproq shakaridan|Faqat havodagi azotdan|Faqat gul nektaridan
37|Mahkamlanish va suv olishga|Chang hosil qilishga|Urug‘ tarqatishga|Bargni to‘kib tashlashga
38|Bo‘yi|Tuvak rangi|Deraza kengligi|Idish shakli
39|Resurs uchun raqobatni|Fotosintez zaruratini|Ildizlarning barcha sonini|Urug‘dagi irsiy ma’lumotni
41|Fotosintez qilish|Faqat suvni tuproqdan so‘rish|Gul changini tayyorlash|Urug‘ embrionini yasash
42|Suv yo‘qotishni|Ildizning barcha nafasini|Poyaning barcha massasini|Urug‘ning barcha zaxirasini
44|Havodagi karbonat angidrid|Faqat tuproqdagi tayyor shakar|Sug‘orishdagi sof suv|Faqat o‘g‘itdagi mineral tuz
47|Ta’sir manbai noaniq bo‘ladi|Faqat o‘g‘it ta’siri aniq bo‘ladi|Faqat suv ta’siri aniq bo‘ladi|Guruhlar albatta teng o‘sadi
48|Tasodifiy farqni kamaytiradi|Barcha genni bir xil qiladi|O‘lchovga ehtiyojni yo‘qotadi|Har qanday xulosani tasdiqlaydi
49|Natijalar taqqoslanishi uchun|Faqat yoshni bir xil qilish uchun|Faqat gul rangini saqlash uchun|Faqat suv sarfini kamaytirish uchun
51|Yorug‘lik miqdori|Faqat o‘g‘it miqdori|Faqat suv miqdori|Faqat namuna nomi
52|Yosh ta’sirini cheklaydi|Barcha genni bir xil qiladi|Gul ochishni kafolatlaydi|Sug‘orish ehtiyojini tugatadi
53|Yupqa namuna|Butun piyozbosh|Qalin barg taxlami|Qalin qobiq bo‘lagi
54|Tasvirning ko‘rinish o‘lchamini|Hujayraning haqiqiy bo‘yini|Hujayradagi genlar sonini|Namunaning biologik yoshini
55|Natija barqarorligini tekshiradi|Birinchi natijani bekor qiladi|Barcha natijani tenglashtiradi|O‘lchash xatosini doimo yo‘qotadi
''',
'09': '''
2|Populyatsiya|Hamjamiyat|Ekotizim|Biosfera
3|Biologik jamoa|Bitta populyatsiya|Bitta organizm|Bitta tur
4|Kislorod miqdori|Faqat hovuz maydonining nomi|Faqat suvning ko‘rinish rangi|Faqat baliq tangachasi rangi
5|Yorug‘lik|Havodagi geliy|Faqat gul changi|Faqat suvning rangi
6|Suv|Havodagi azot|Quyosh nuri|Tuproqdagi barcha tosh
7|Resursning|Fermentning|Pigmentning|Gormonning
8|Abiotik omilga|Biotik omilga|Genetik belgiga|Oziq zanjiriga
9|Biotik omilga|Abiotik omilga|Iqlim omiliga|Mineral omiliga
10|Raqobat|Mutualizm|Gullash|Transpiratsiya
11|Moslashuv va bardoshlilikka|Faqat tashqi rangga|Faqat tana hajmiga|Faqat individlar soniga
13|O‘zaro manfaatga|Parazitlikka|Yirtqichlikka|Raqobatga
14|Parazit|Avtotrof|Changlatuvchi|Parchalovchi
15|Raqobat|Mutualizm|Urug‘lanish|Parazitlik
17|Zarar yetkazishi|Har doim foyda berishi|Har doim changlatishi|Har doim minerallar berishi
18|Fotosintez yuzasi|Faqat ildiz uzunligi|Faqat poyaning yoshi|Faqat urug‘lar genlari soni
19|O‘zaro manfaatli|Faqat yirtqich-o‘lja|Faqat parazit-xo‘jayin|Faqat bevosita raqib
21|O‘lja soniga|Faqat tuproq rangiga|Faqat havo namligiga|Faqat suv sho‘rligiga
22|Boshpana sifatida|Faqat hazm fermenti sifatida|Faqat asosiy mineral sifatida|Faqat nafas gazi sifatida
25|Fotosintez|Transpiratsiya|Changlanish|Urug‘ sochilishi
26|Oziqdan|Faqat sof suvdan|Faqat quyoshdan|Faqat havo azotidan
27|Mineral moddalarni|Faqat gul changini|Faqat tayyor shakarni|Faqat urug‘ embrionini
28|Havo azotini birikmaga aylantiradi|Kislorodni bevosita azotga aylantiradi|Faqat organik moddani yoqadi|Faqat fotosintez orqali shakar yaratadi
29|Azot bog‘lovchi bakteriya bilan|Faqat mog‘or sporasi bilan|Faqat gul changi bilan|Faqat hasharot lichinkasi bilan
31|Parchalovchi organizmlar|Fotosintezchi organizmlar|Faqat changlatuvchi hasharotlar|Faqat o‘simlikxo‘r qushlar
32|Organik qoldiqlardan|Faqat qum kristallaridan|Faqat sof suvdan|Faqat yangi mineral toshlardan
33|Tuproqni yumshatadi|Tuproqni faqat qotiradi|Barcha bakteriyani yo‘q qiladi|Barcha azotni havoga chiqaradi
35|Oziq manbaini ko‘paytiradi|Barcha yirtqichni yo‘q qiladi|Barcha raqobatni tugatadi|Har bir hasharotni changlatadi
36|Boshpana|Ferment|Pigment|Gormon
37|Hududlar orasida yurishni|Faqat pat to‘kishni|Faqat oziqni chaynashni|Faqat rangni o‘zgartirishni
38|Organizmlarning ko‘chishiga|Populyatsiyalar ajralishiga|Barcha raqobatning tugashiga|Barcha turlarning birlashishiga
39|Suvo‘tlarning tez ko‘payishi|Suvning doimo tiniqlashishi|Barcha baliqning darhol ko‘payishi|Barcha mikroblarning yo‘qolishi
40|Kislorod|Karbonat angidrid|Atmosfera azoti|Suv bug‘i
41|Bitta zararga qaramlik kamayadi|Barcha kasalliklar yo‘qoladi|Barcha hosil bir xil bo‘ladi|Suv va o‘g‘it kerak bo‘lmaydi
42|Boshqa turlarga ham ta’sir etadi|Faqat shu turga ta’sir etadi|Hech qachon o‘zgarish bo‘lmaydi|Barcha boshqa tur doimo ko‘payadi
43|Yemirilishni cheklaydi|Barcha tuzni yo‘q qiladi|Faqat tuproqni qizdiradi|Barcha mikroblarni o‘ldiradi
44|Yashash va ko‘payish imkoniyati|Faqat hujayra membranasi soni|Faqat tana harorati chegarasi|Faqat irsiy ma’lumot hajmi
47|Issiqlikni saqlaydi|Issiqlik sarfini oshiradi|Qonning barcha hajmini kamaytiradi|Suvga ehtiyojni yo‘qotadi
48|Modda almashinuvi|Xromosomalar soni|Suyaklar uzunligi|Ichki a’zolar soni
49|Oziq zaxiralashga|Faqat oziqni tashlab ketishga|Faqat teri rangini o‘zgartirishga|Faqat suv ichishni ko‘paytirishga
50|Suv yo‘qotishni|Ildizning barcha nafasini|Poyaning barcha o‘sishini|Urug‘dagi genlar sonini
51|Kunduzgi issiqdan qochadi|Barcha yirtqichni yo‘q qiladi|Suv ehtiyojini to‘liq tugatadi|Oziqni o‘zi hosil qiladi
52|Yashirinishga|Oziqni hazm qilishga|Gaz almashinuviga|Qon ivishiga
53|O‘txo‘rlarni cheklaydi|Changlatuvchini doimo ko‘paytiradi|Barcha suv chiqishini to‘xtatadi|Barcha mikroblarni yo‘q qiladi
54|Oziq va iqlim o‘zgarishi|Faqat pat rangining o‘zgarishi|Faqat individning kattaligi|Faqat har kunlik uyqu
55|Tabiiy tanlanishga|Faqat orttirilgan ko‘nikmaga|Faqat qisqa muddatli o‘sishga|Faqat kunlik modda almashinuviga
''',
'10': '''
2|Genlarning turlicha birlashishi|Barcha genning bir xil bo‘lishi|Faqat tana bo‘yining o‘zgarishi|Faqat tug‘ilish vaqtining tengligi
3|Mashq ta’siri keyin orttiriladi|Mashq doimo irsiy genni almashtiradi|Tug‘ma belgi faqat mashqdan keladi|Mushak faqat irsiyatsiz rivojlanadi
8|Juftlar holida|Juftlashmagan holda|Faqat membranada|Faqat ribosomada
10|Muhitning belgiga ta’sirini|Barcha genning almashganini|Har biri boshqa tur ekanini|Genlarning umuman yo‘qligini
13|Irsiy ma’lumot birlashishidan|Faqat suv so‘rilishidan|Faqat tana kattalashishidan|Faqat oziq zaxiralashdan
14|Tuxumdagi zaxiradan|Faqat tashqi havodan|Faqat onaning patidan|Faqat tuproqdan
15|Oziq va suyuqlikni|Faqat nafas havosini|Faqat barcha minerallarni|Faqat tashqi himoyani
16|Ko‘p tuxum omon qolmaydi|Har bir tuxumning massasi katta|Har bir tuxumda ko‘p embrion bor|Barcha tuxum faqat quruqlikda qoladi
17|Yoshning yashab qolishiga|Faqat pat rangining tengligiga|Faqat tuxum sonining ortishiga|Faqat jo‘janing irsiy o‘zgarishiga
18|Oziqlanish va o‘sishga|Uchish va juft topishga|Tuxum qo‘yish va ko‘chishga|Gul changlatish va sayrashga
19|Tana tuzilishi qayta shakllanadi|Faqat tashqi rang o‘zgaradi|Faqat tana suv yutadi|Rivojlanish to‘liq to‘xtaydi
20|Dastlab jabra bilan nafas oladi|Dastlab faqat o‘pka ishlaydi|Dastlab quruqlikda yashaydi|Dastlab kattadek oyoqlari bor
21|Jinssiz|Jinsiy|Urug‘lanishli|Gametali
22|Yosh avlodning omon qolishiga|Har bir tuxumning teng rangiga|Barcha yirtqichning yo‘qolishiga|Oziqqa ehtiyojning tugashiga
24|Kamroq ko‘zga tashlanadi|Har doim ko‘proq issiqlik oladi|Oziqni o‘zi yaratadi|Doimo barcha yirtqichni haydaydi
26|Foydasiz yoki zararli|Doimo xuddi shunday foydali|Doimo butunlay yo‘qolgan|Har doim barcha genga teng
28|Suvni itarishga|Havoda qanot qoqishga|Yerda chuqur qazishga|Shoxlarni mahkam tutishga
29|Suv qarshiligini kamaytiradi|Suv qarshiligini oshiradi|Jabra yuzasini doimo kamaytiradi|Harakatni doimo sekinlashtiradi
30|Evolyutsiya|Kunlik o‘sish|Modda almashinuvi|Orttirilgan ko‘nikma
31|Sun’iy tanlash|Faqat tabiiy tanlanish|Faqat mavsumiy ko‘chish|Faqat tasodifiy kuzatuv
32|O‘zgarishlarga javoblar turlicha|Barcha individ teng javob beradi|Barcha kasallik avtomatik yo‘qoladi|Oziq ehtiyoji butunlay tugaydi
33|Oldingi hayot shakllariga|Kelajakdagi barcha turlarga|Hozirgi barcha genlarga|Faqat suvdagi mineralga
38|Urug‘lari meva ichida emas|Umuman urug‘i bo‘lmaydi|Faqat spora bilan ko‘payadi|Urug‘i olmanikidek mevada
39|Spora bilan ko‘payishi|Fotosintez qilmasligi|Urug‘i meva ichida bo‘lishi|Hamma hujayrasida yadro yo‘qligi
40|Tayyor organik modda oladi|Fotosintez orqali shakar yaratadi|Faqat mineral bilan oziqlanadi|Faqat havodagi azotni oladi
46|Kuzatuv vaqti|Faqat qalam rangi|Faqat daftar nomi|Faqat kuzatuvchi yoshi
47|Namuna cheklangan|Barcha hayvon bir xil|Bir kuzatuv doimo yolg‘on|O‘lchash imkonsiz
48|Bir xil maydonga hosil|Faqat jami hosil|Faqat jami meva soni|Faqat dala uzunligi
49|Sonni ortiqcha baholashga|Sonni kam baholashga|Turni avtomatik aniqlashga|Har qanday xatoni yo‘qotishga
50|Qo‘shimcha sharoit ma’lumoti|Faqat bitta rang nomi|Faqat bitta barg uzunligi|Faqat tuvak shakli
52|O‘g‘itsiz o‘xshash guruh bilan|Faqat boshqa turdagi ekin bilan|Faqat o‘tgan yil narxi bilan|Faqat katta maydon bilan
53|Kuzatilgan natijalarni|Faqat oldindan kutilgan javobni|Faqat namunaning nomini|Faqat kuzatuvchi taxminini
54|Bir nechta xos belgi|Faqat katta-kichikligi|Faqat kuzatilgan kun|Faqat yashagan joyi
55|Takrorlanuvchanlikni|Faqat namunalar yoshini|Faqat daftar tozaligini|Faqat guruh nomini
113|Xlorofill|Karotinoid|Antosian|Melanin
114|Yoshini|Genlar sonini|Barglar sonini|Har kungi gul sonini
115|Erigan kislorod kamayishiga|Kislorod eruvchanligi ortishiga|Jabra havo bilan nafas olishiga|Barcha oziqning yo‘qolishiga
''',
}

def main():
    changes = []
    for suffix, records in REVISIONS.items():
        path = PACK / f'biologiya-{suffix}.txt'
        lines = path.read_text(encoding='utf-8').splitlines()
        for record in records.strip().splitlines():
            line_number, *options = record.split('|')
            i = int(line_number) - 1
            original = lines[i].split('|')
            assert len(original) == 6 and len(options) == 4, (path, line_number)
            revised = [original[0], *options, original[-1]]
            if revised != original:
                changes.append(dict(file=path.name,line=i+1,question=original[0],before=original[1:5],after=options))
                lines[i] = '|'.join(revised)
        path.write_text('\n'.join(lines)+'\n', encoding='utf-8')
    report = ROOT / 'logs/real-world-uz-20260926/biology-option-revisions.json'
    report.parent.mkdir(parents=True, exist_ok=True)
    if changes:
        previous = json.loads(report.read_text()) if report.exists() else []
        report.write_text(json.dumps(previous+changes,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(revised_option_sets=len(changes))))

if __name__ == '__main__': main()
