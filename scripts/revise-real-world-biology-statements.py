"""Original statement revisions and Uzbek terminology corrections."""
from pathlib import Path
import json
ROOT=Path(__file__).resolve().parents[1]
PACK=ROOT/'server/content/real-world-uz-20260926'
REVISIONS = {
"Yurak tanadagi kislorodni o‘zi ishlab chiqaradi.": "Yurakning o‘ng tomoni odatda kislorodga boy qonni tanaga haydaydi.|F|O‘ng tomon kislorodi kam qonni o‘pkaga, chap tomon esa kislorodli qonni tanaga haydaydi.",
"Qon faqat ovqatlangandan keyin tomirlarda aylanadi.": "Dam olishda yurak to‘xtab, qonni faqat harakat boshlanganda haydaydi.|F|Tinch holatda ham yurak qon aylanishini davom ettiradi.",
"Ko‘zdagi rangdor parda ko‘ruv nervining o‘rnini bosadi.": "Ko‘zdagi rangdor parda yorug‘likni nerv signaliga aylantiradi.|F|Bu ishni to‘r parda sezgi hujayralari bajaradi; rangdor parda yorug‘lik miqdorini boshqaradi.",
"Hidni sezuvchi retseptorlar asosan tashqi quloqda joylashgan.": "Hidni sezuvchi retseptorlar asosan til yuzasida joylashgan.|F|Hid retseptorlari burun bo‘shlig‘ida, ta’m retseptorlari esa ta’m kurtaklarida bo‘ladi.",
"Ta’m kurtaklari tish emalining ichida joylashgan.": "Ta’m kurtaklari faqat tilning eng uchida joylashgan.|F|Ular tilning turli qismlari va ayrim boshqa og‘iz tuzilmalarida mavjud.",
"Burundagi shilliq qavatning asosiy vazifasi kislorod ishlab chiqarishdir.": "Burundagi shilliq qavatning havoni namlashda roli yo‘q.|F|Burun shilliq qavati havoni namlash va zarrachalarni tutishga yordam beradi.",
"Uyquda tana a’zolarining barchasi ishlashni to‘xtatadi.": "Uyquda yurak urishi faqat uyg‘ongandagi harakat bilan qayta boshlanadi.|F|Yurak uyqu davomida ham qonni haydaydi.",
"Daraxtdagi yillik halqalar asosan urug‘ ichida hosil bo‘ladi.": "Daraxtning yillik halqalarini odatda bargning yuqori yuzasida sanash mumkin.|F|Halqalar yog‘ochning mavsumiy o‘sishida hosil bo‘lib, poya kesimida ko‘rinadi.",
"Urug‘kurtak urug‘langach odatda bargga aylanadi.": "Urug‘kurtak odatda bevosita meva devoriga aylanadi.|F|Urug‘kurtak urug‘ga, tuguncha esa odatda mevaga aylanadi.",
"Yirtqich qushlarning qayrilgan tumshug‘i asosan urug‘ni ekishga moslashgan.": "Yirtqich qushlarning qayrilgan tumshug‘i asosan nektarni so‘rishga moslashgan.|F|Qayrilgan tumshuq go‘shtni uzib olishga qulay.",
"Tashqi muhit issiqligiga tayanadigan hayvonlar hech qanday tana haroratiga ega emas.": "Kaltakesakning tana harorati tashqi harorat o‘zgarsa ham doimo bir xil qoladi.|F|Kaltakesakning tana harorati tashqi muhitga sezilarli darajada bog‘liq.",
"Mitoxondriyaning asosiy vazifasi gul changini ishlab chiqarishdir.": "Mitoxondriyaning asosiy vazifasi irsiy ma’lumotning katta qismini saqlashdir.|F|Mitoxondriya energiya almashinuvida muhim; yadroli hujayrada asosiy DNK yadroda bo‘ladi.",
"Gen ovqatni chaynaydigan tana a’zosidir.": "Gen oqsilni aminokislotaga parchalaydigan fermentning boshqa nomidir.|F|Gen irsiy ma’lumot bilan bog‘liq DNK bo‘lagi, ferment esa reaksiya tezlashtiruvchi moddadir.",
"Mitseliy odamning qon tomirlari tarmog‘idir.": "Mitseliy zamburug‘ning faqat bitta sporasi hisoblanadi.|F|Mitseliy gifalardan tashkil topgan tarmoqdir.",
"Meduzaning chaquvchi hujayralari faqat suvni isitadi.": "Meduzaning chaquvchi hujayralari asosan gaz almashinuvi uchun xizmat qiladi.|F|Ular o‘ljani tutish va himoyada ishlatiladi.",
"Kitning nafas olishi suvni o‘pkada kislorodga aylantirishga asoslangan.": "Kit suvdagi erigan kislorodni o‘pkasi bilan to‘g‘ridan ajratib oladi.|F|Kit suv yuzasiga chiqib tashqi havodan nafas oladi.",
"Hasharotning asosiy tana bo‘limlari bosh va dumdan iborat.": "Hasharotning asosiy tana bo‘limlari boshko‘krak va qorindir.|F|Hasharotlarda bosh, ko‘krak va qorin; o‘rgimchaklarda esa boshko‘krak va qorin mavjud.",
"Chumoli kimyoviy signal o‘rniga faqat pat rangi bilan aloqa qiladi.": "Chumolilar oziq yo‘lini faqat tovush signali bilan belgilaydi.|F|Chumolilar ko‘pincha feromon izlari va boshqa signallardan foydalanadi.",
"Kapalak xartumi asosan qattiq suyakni chaynaydi.": "Kapalak xartumi asosan barglarni tishlab maydalashga moslashgan.|F|Ko‘plab kapalaklarning xartumi suyuq oziq olishga moslashgan.",
"Qush tuxumini bosib yotish faqat uning rangini o‘zgartiradi.": "Qush tuxumini bosib yotish faqat qobiq mustahkamligi uchun kerak.|F|Asosiy vazifa embrion rivojlanishi uchun mos issiqlikni ta’minlashdir.",
"Qushlarning sayrashi faqat ovoz chiqarish mushaklarini bekor band qilishdir.": "Juft topish davridagi qush sayrashi faqat oziqning hazm bo‘lishiga yordam beradi.|F|Sayrash aloqa, juft jalb qilish va hudud signalida qatnashadi.",
"Glikogen o‘simlik bargidagi asosiy yashil pigmentdir.": "Glikogen o‘simliklarning asosiy zaxira uglevodi hisoblanadi.|F|O‘simliklarda asosiy zaxira uglevod kraxmal, hayvonlarda esa glikogendir.",
"Jismoniy mashqda faqat suyaklar ishlaydi, mushaklar ishlamaydi.": "Skelet mushaklari suyakni tortish bilan birga faol itarib ham harakatlantiradi.|F|Mushak faol qisqarib tortadi; teskari harakatni boshqa mushaklar ta’minlaydi.",
"Gomeostaz ichki sharoitlarning doimo o‘zgarib ketishini anglatadi.": "Gomeostaz tana haroratining tashqi muhitga doimo teng bo‘lishidir.|F|Gomeostaz ichki ko‘rsatkichlarni ma’lum chegaralarda saqlashdir.",
"Nefron nerv tizimining asosiy hujayrasidir.": "Nefronning asosiy vazifasi yurak ritmini boshqarishdir.|F|Nefron buyrakda filtrlash va siydik hosil qilishda qatnashadi.",
"Buyrakusti bezi siydikni saqlashning asosiy a’zosidir.": "Buyrakusti bezi siydik hosil qiladigan buyrak qismining boshqa nomidir.|F|Buyrakusti bezi buyrak yonida joylashgan alohida gormon ishlab chiqaruvchi bezdir.",
"Qovuq siydikni vaqtincha saqlaydi.": "Qovuqning asosiy vazifasi tayyor siydikni vaqtincha yig‘ishdir.|T|Siydik buyrakda hosil bo‘lib, qovuqda to‘planadi.",
"Yarim doira kanallari ta’m sezishning asosiy tuzilmasidir.": "Yarim doira kanallari ichki quloqda asosan tovush balandligini ajratadi.|F|Ular boshning aylanish harakatini sezish va muvozanat bilan bog‘liq.",
"Ta’m retseptorlari asosan quruq tovush tebranishini sezadi.": "Ta’m retseptorlari oziqdagi moddalar erimasdan turib ishlaydi.|F|Ta’m moddalari so‘lakda erib retseptorlarga ta’sir qiladi.",
"Eshitish nervi havo oqimini bevosita miyaga olib boradi.": "Eshitish nervi quloq pardasining mexanik tebranishini o‘zgarishsiz miyaga uzatadi.|F|Ichki quloqda tebranish nerv signaliga aylantiriladi, nerv shu signalni uzatadi.",
"DNKning asosiy vazifasi tanani mexanik tortishdir.": "DNK hujayraning asosiy qisqa muddatli energiya tashuvchisidir.|F|Bu vazifa ATP bilan bog‘liq, DNK esa irsiy ma’lumot saqlaydi.",
"To‘qima faqat bitta alohida molekuladan iborat.": "To‘qima doimo faqat bitta alohida hujayradan iborat.|F|To‘qima birgalikda ishlaydigan hujayralar va hujayralararo moddalardan tuziladi.",
"Yorug‘likka qarab egilish ildizning ovqat chaynashidir.": "Poyaning yorug‘lik tomonga egilib o‘sishi transpiratsiya deyiladi.|F|Bu fototropizm, transpiratsiya esa suv bug‘ining chiqishidir.",
"Ildizlar odatda gravitasiya yo‘nalishida o‘sadi.": "Ildizlar odatda gravitatsiya yo‘nalishida o‘sadi.|T|Bu gravitatsiyaga javobli o‘sishdir.",
"Dukkakli ildiz tugunaklari odatda hasharot tuxumlaridan tuzilgan.": "Dukkakli ildiz tugunaklaridagi bakteriyalar odatda azotni faqat havoga chiqaradi.|F|Azot bog‘lovchi bakteriyalar havo azotini birikmalarga aylantiradi.",
"Migratsiya faqat hayvon nomining o‘zgarishidir.": "Migratsiya faqat bitta joyda qishki uyquga ketishni bildiradi.|F|Migratsiya organizmlarning hududlar orasida ko‘chishidir.",
"Sutemizuvchining sut berishi faqat nafas gazini ta’minlaydi.": "Sutemizuvchining suti yosh bola uchun faqat suv bo‘lib xizmat qiladi.|F|Sutda suv bilan birga oqsil, yog‘, uglevod va boshqa oziq moddalar bor.",
"Itbaliq dastlab qush kabi pat bilan nafas oladi.": "Itbaliq odatda tug‘ilgan zahoti faqat o‘pka bilan nafas oladi.|F|Itbaliqning dastlabki nafas olishida jabralar qatnashadi.",
"Kaktusdagi suv zaxirasi faqat gul changini ko‘paytirish uchun xizmat qiladi.": "Kaktusning qalin poyasi suvni asosan tashqariga tez chiqarish uchun moslashgan.|F|Poya quruq davr uchun suv zaxiralashi mumkin.",
}

def main():
    changed=[]
    for path in sorted(PACK.glob('biologiya-*.txt')):
        lines=path.read_text(encoding='utf-8').splitlines()
        for i,line in enumerate(lines):
            stem=line.split('|',1)[0]
            if stem in REVISIONS:
                assert len(line.split('|'))==3
                replacement=REVISIONS[stem]
                lines[i]=replacement
                changed.append(dict(file=path.name,line=i+1,before=line,after=replacement))
            lines[i]=lines[i].replace('yoruqligi','yorug‘ligi').replace('yadrolik odam','yadroli odam').replace('suv yuqtirishni','patga suv kirishini')
        path.write_text('\n'.join(lines)+'\n',encoding='utf-8')
    if changed:
        path=ROOT/'logs/real-world-uz-20260926/biology-statement-revisions.json'
        old=json.loads(path.read_text()) if path.exists() else []
        path.write_text(json.dumps(old+changed,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(dict(revised_statements=len(changed))))

if __name__=='__main__': main()
