"""Locally authored practical maths scenarios with exact rational answer checks.

Each scenario has five numerical cases per format, rather than inflating a
handful of arithmetic templates. No model, network, or external question bank.
"""
from pathlib import Path
from fractions import Fraction
import ast
import json
import operator

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "server/content/real-world-uz-20260926"
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
       ast.Div: operator.truediv, ast.Pow: operator.pow}

def calculate(expression, variables):
    def visit(node):
        if isinstance(node, ast.Expression): return visit(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, int): return Fraction(node.value)
        if isinstance(node, ast.Name): return Fraction(variables[node.id])
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            return OPS[type(node.op)](visit(node.left), visit(node.right))
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub): return -visit(node.operand)
        raise ValueError("Unsupported calculation")
    return visit(ast.parse(expression, mode="eval"))

def number(value):
    value = Fraction(value)
    if value.denominator == 1:
        return f"{value.numerator:,}".replace(",", " ")
    denominator = value.denominator
    for prime in (2, 5):
        while denominator % prime == 0: denominator //= prime
    if denominator != 1: return f"{value.numerator}/{value.denominator}"
    sign = "−" if value < 0 else ""
    n, d = abs(value.numerator), value.denominator
    whole, remainder = divmod(n, d)
    digits = ""
    while remainder:
        digit, remainder = divmod(remainder * 10, d)
        digits += str(digit)
    return sign + f"{whole:,}".replace(",", " ") + "," + digits

# topic, difficulty, MCQ prompt, TF assertion, exact expression, unit.
SCENARIOS = [
("xarid va pul", "easy", "{price} so‘mlik mahsulotga {p}% chegirma berildi. Yangi narx qancha?", "{price} so‘mlik mahsulot {p}% chegirmadan keyin {claim} turadi.", "price*(100-p)/100", "so‘m"),
("xarid va pul", "easy", "{price} so‘mlik xaridga {p}% chegirma berildi. Necha so‘m tejaldi?", "{price} so‘mlik xaridning {p}% chegirmasi {claim} bo‘ladi.", "price*p/100", "so‘m"),
("xarid va pul", "easy", "{price} so‘mlik mahsulot narxi {p}% oshdi. Yangi narx qancha?", "{price} so‘mlik mahsulot {p}% qimmatlashsa, narxi {claim} bo‘ladi.", "price*(100+p)/100", "so‘m"),
("xarid va pul", "medium", "Mahsulot {p}% chegirmadan keyin {sale} so‘m turdi. Oldingi narxi qancha?", "{p}% chegirmada {sale} so‘m bo‘lgan mahsulotning oldingi narxi {claim} edi.", "sale*100/(100-p)", "so‘m"),
("xarid va pul", "medium", "{price} so‘mlik buyum avval {p}%, keyin yangi narxidan 10% arzonlashdi. Yakuniy narx qancha?", "{price} so‘mlik buyumga ketma-ket {p}% va 10% chegirma berilsa, yakuniy narx {claim} bo‘ladi.", "price*(100-p)*90/10000", "so‘m"),
("xarid va pul", "easy", "Har biri {unit_price} so‘mlik {a} ta daftar qancha turadi?", "Har biri {unit_price} so‘mlik {a} ta daftar jami {claim} turadi.", "unit_price*a", "so‘m"),
("xarid va pul", "easy", "{a} ta daftar {total} so‘m turadi. Bir daftar narxi qancha?", "Bir xil {a} ta daftar {total} so‘m bo‘lsa, bittasining narxi {claim} bo‘ladi.", "total/a", "so‘m"),
("xarid va pul", "easy", "Xarid {bill} so‘m. {cash} so‘m bersangiz, qaytim qancha?", "{bill} so‘mlik xarid uchun {cash} so‘m berilsa, qaytim {claim} bo‘ladi.", "cash-bill", "so‘m"),
("xarid va pul", "medium", "{a} kg olma kilosiga {unit_price} so‘m, paket {bag} so‘m. Jami qancha to‘laysiz?", "{a} kg olma kilosiga {unit_price} so‘m va {bag} so‘mlik paket uchun jami {claim} kerak.", "a*unit_price+bag", "so‘m"),
("xarid va pul", "medium", "Kitob {price} so‘m, yetkazish {delivery} so‘m. Kitobga {p}% chegirma berilsa, jami qancha?", "{price} so‘mlik kitobga {p}% chegirma va {delivery} so‘m yetkazish bilan jami {claim} to‘lanadi.", "price*(100-p)/100+delivery", "so‘m"),
("xarid va pul", "medium", "{price} so‘mlik buyum {bill} so‘mga sotildi. Foyda necha so‘m?", "{price} so‘mga olingan buyum {bill} so‘mga sotilsa, foyda {claim} bo‘ladi.", "bill-price", "so‘m"),
("budjet va jamg‘arma", "easy", "Har hafta {unit_price} so‘m jamg‘arsangiz, {a} haftada qancha yig‘iladi?", "Haftasiga {unit_price} so‘mdan {a} haftada {claim} yig‘iladi.", "unit_price*a", "so‘m"),
("budjet va jamg‘arma", "medium", "{goal} so‘m yig‘moqchisiz. {saved} so‘m bor. Yana qancha kerak?", "{goal} so‘mlik maqsad uchun {saved} so‘m yig‘ilgan bo‘lsa, yana {claim} kerak.", "goal-saved", "so‘m"),
("budjet va jamg‘arma", "medium", "{income} so‘mlik daromadning {p}% ini jamg‘arsangiz, qancha qoladi?", "{income} so‘mlik daromadning {p}% i jamg‘arilsa, ishlatish uchun {claim} qoladi.", "income*(100-p)/100", "so‘m"),
("budjet va jamg‘arma", "easy", "{a} kishi {total} so‘mlik hisobni teng bo‘lishdi. Har biri qancha to‘laydi?", "{total} so‘mlik hisobni {a} kishi teng bo‘lishsa, har biri {claim} to‘laydi.", "total/a", "so‘m"),
("budjet va jamg‘arma", "medium", "{goal} so‘m jamg‘armani oyiga {unit_price} so‘mdan yig‘ish uchun necha oy kerak?", "Oyiga {unit_price} so‘mdan {goal} so‘m yig‘ish uchun {claim} kerak.", "goal/unit_price", "oy"),
("budjet va jamg‘arma", "medium", "{price} so‘mga bir yilga {p}% oddiy foiz qo‘shildi. Jami summa qancha?", "{price} so‘mga bir yil uchun {p}% oddiy foiz qo‘shilsa, jami {claim} bo‘ladi.", "price*(100+p)/100", "so‘m"),
("budjet va jamg‘arma", "medium", "{income} so‘m daromad, {rent} so‘m ijara, {food} so‘m oziq-ovqat. Qancha qoladi?", "{income} so‘m daromaddan {rent} so‘m ijara va {food} so‘m oziq-ovqat ayrilsa, {claim} qoladi.", "income-rent-food", "so‘m"),
("foiz va ulush", "easy", "{total_people} kishining {p}% i piyoda kelgan. Necha kishi piyoda kelgan?", "{total_people} kishining {p}% i piyoda kelsa, ular {claim} bo‘ladi.", "total_people*p/100", "kishi"),
("foiz va ulush", "medium", "{total_people} kishidan {part_people} tasi kitob o‘qigan. Bu necha foiz?", "{total_people} kishidan {part_people} tasi kitob o‘qisa, bu {claim} ga teng.", "part_people*100/total_people", "%"),
("foiz va ulush", "medium", "{p}% zaryadli telefon yana 10 foiz punkt quvvatlandi. Zaryad necha foiz bo‘ldi?", "{p}% zaryad 10 foiz punkt oshsa, natija {claim} bo‘ladi.", "p+10", "%"),
("foiz va ulush", "medium", "{p}% zaryadli telefon zaryadining yarmi sarflandi. Necha foiz qoldi?", "{p}% zaryadning yarmi sarflansa, batareyada {claim} qoladi.", "p/2", "%"),
("foiz va ulush", "easy", "{total_people} tomoshabinning choragi bolalar. Nechta bola bor?", "{total_people} tomoshabinning choragi {claim} bo‘ladi.", "total_people/4", "bola"),
("foiz va ulush", "easy", "{total_people} kishining yarmi ketdi. Necha kishi qoldi?", "{total_people} kishining yarmi ketsa, {claim} qoladi.", "total_people/2", "kishi"),
("foiz va ulush", "medium", "{length} m arqonning uchdan biri kesildi. Necha metr qoldi?", "{length} m arqonning uchdan biri kesilsa, {claim} qoladi.", "length*2/3", "m"),
("foiz va ulush", "medium", "{volume} litr sharbatning beshdan ikki qismi ichildi. Qancha ichildi?", "{volume} litr sharbatning beshdan ikki qismi {claim} bo‘ladi.", "volume*2/5", "litr"),
("foiz va ulush", "medium", "{mass} kg guruchning to‘rtdan uch qismi ishlatildi. Necha kilogramm qoldi?", "{mass} kg guruchning to‘rtdan uch qismi ishlatilsa, {claim} qoladi.", "mass/4", "kg"),
("nisbat va retsept", "easy", "Retseptga {a} kishiga {flour} g un kerak. {twice_a} kishiga qancha un kerak?", "{a} kishiga {flour} g un kerak bo‘lsa, shu retseptda {twice_a} kishiga {claim} kerak.", "flour*2", "g"),
("nisbat va retsept", "medium", "{a} kishiga {flour} g un kerak. {half_a} kishiga qancha un kerak?", "{a} kishiga {flour} g un kerak bo‘lsa, shu retseptda {half_a} kishiga {claim} kerak.", "flour/2", "g"),
("nisbat va retsept", "medium", "Ichimlikda sirop va suv nisbati 1:4. {syrup} ml siropga qancha suv kerak?", "Sirop va suv nisbati 1:4 bo‘lsa, {syrup} ml siropga {claim} suv kerak.", "syrup*4", "ml"),
("nisbat va retsept", "medium", "Sirop va suv nisbati 1:3. Jami {mix} ml ichimlikda qancha sirop bor?", "1:3 nisbatdagi {mix} ml sirop-suv aralashmasida {claim} sirop bor.", "mix/4", "ml"),
("nisbat va retsept", "medium", "{a} kishi uchun {eggs} ta tuxum kerak. {twice_a} kishi uchun nechta kerak?", "{a} kishiga {eggs} ta tuxum kerak bo‘lsa, shu retseptda {twice_a} kishiga {claim} kerak.", "eggs*2", "ta"),
("nisbat va retsept", "medium", "{length} m mato {a} ta bir xil sumkaga yetadi. {b} ta sumkaga qancha mato kerak?", "{a} ta sumkaga {length} m mato ketsa, bir xil {b} ta sumkaga {claim} kerak.", "length*b/a", "m"),
("nisbat va retsept", "medium", "Bir qism bo‘yoqqa ikki qism suv qo‘shiladi. {paint} ml bo‘yoqdan jami qancha aralashma chiqadi?", "Bo‘yoq va suv nisbati 1:2 bo‘lsa, {paint} ml bo‘yoqdan jami {claim} aralashma chiqadi.", "paint*3", "ml"),
("vaqt", "easy", "Mashg‘ulot {start_hour}:00 da boshlanib, {a} soat davom etdi. Soat nechada tugadi?", "{start_hour}:00 da boshlangan {a} soatlik mashg‘ulot soat {clock_claim} da tugaydi.", "start_hour+a", "soat"),
("vaqt", "easy", "Bir video {minutes} daqiqa. {a} ta shunday video jami necha daqiqa?", "Har biri {minutes} daqiqalik {a} ta video jami {claim} davom etadi.", "minutes*a", "daqiqa"),
("vaqt", "medium", "{hours} soat va {minutes} daqiqa jami necha daqiqa?", "{hours} soat va {minutes} daqiqa jami {claim} ga teng.", "hours*60+minutes", "daqiqa"),
("vaqt", "easy", "{minutes} daqiqa necha soniyaga teng?", "{minutes} daqiqa {claim} ga teng.", "minutes*60", "soniya"),
("vaqt", "medium", "{hours} soatlik safarda {minutes} daqiqa tanaffus qilindi. Harakat vaqti necha daqiqa?", "{hours} soatlik safardan {minutes} daqiqa tanaffus ayrilsa, harakat vaqti {claim} bo‘ladi.", "hours*60-minutes", "daqiqa"),
("vaqt", "medium", "{a} ta dars {minutes} daqiqadan. Darslar orasidagi {break_minutes} daqiqalik tanaffuslar bilan jami vaqt qancha?", "{a} ta {minutes} daqiqalik dars orasida {break_minutes} daqiqalik tanaffuslar bo‘lsa, jami {claim} ketadi.", "a*minutes+(a-1)*break_minutes", "daqiqa"),
("vaqt", "easy", "Har kuni {minutes} daqiqa kitob o‘qisangiz, 7 kunda necha daqiqa o‘qiysiz?", "Kuniga {minutes} daqiqadan 7 kunda jami {claim} kitob o‘qiladi.", "minutes*7", "daqiqa"),
("vaqt", "medium", "{days} kunlik safar necha soat davom etadi?", "To‘liq {days} kun {claim} ga teng.", "days*24", "soat"),
("vaqt", "medium", "Film {minutes_long} daqiqa. {watched} daqiqasi ko‘rildi. Necha daqiqa qoldi?", "{minutes_long} daqiqalik filmning {watched} daqiqasi ko‘rilsa, {claim} qoladi.", "minutes_long-watched", "daqiqa"),
("yo‘l va tezlik", "easy", "Velosipedchi soatiga {speed} km yurdi. {hours} soatda qancha yo‘l bosadi?", "Soatiga {speed} km tezlikda {hours} soat yurilsa, yo‘l {claim} bo‘ladi.", "speed*hours", "km"),
("yo‘l va tezlik", "medium", "Avtomobil {distance} km yo‘lni {hours} soatda bosdi. O‘rtacha tezligi qancha?", "{distance} km yo‘l {hours} soatda bosilsa, o‘rtacha tezlik {claim} bo‘ladi.", "distance/hours", "km/soat"),
("yo‘l va tezlik", "medium", "{distance} km yo‘lni soatiga {speed} km tezlikda bosish uchun qancha vaqt kerak?", "{distance} km yo‘lni {speed} km/soat tezlikda bosish {claim} oladi.", "distance/speed", "soat"),
("yo‘l va tezlik", "medium", "Piyoda {walk_speed} km/soat tezlikda 30 daqiqa yurdi. Qancha yo‘l bosdi?", "{walk_speed} km/soat tezlikda 30 daqiqa yurilgan yo‘l {claim} bo‘ladi.", "walk_speed/2", "km"),
("yo‘l va tezlik", "medium", "Ikki piyoda bir-biriga qarab {walk_speed} va {b} km/soat tezlikda yurmoqda. Bir soatda masofa qancha qisqaradi?", "Qarama-qarshi yurayotgan {walk_speed} va {b} km/soatli piyodalar oralig‘i bir soatda {claim} qisqaradi.", "walk_speed+b", "km"),
("yo‘l va tezlik", "medium", "{speed} km/soatli velosipedchi oldindagi {slow_speed} km/soatli velosipedchiga yetmoqda. Yaqinlashish tezligi qancha?", "Orqadagi velosipedchi {speed}, oldindagisi {slow_speed} km/soat yursa, yaqinlashish tezligi {claim} bo‘ladi.", "speed-slow_speed", "km/soat"),
("yo‘l va tezlik", "medium", "Bir tomonga {distance} km borib, shu yo‘ldan qaytildi. Jami yo‘l qancha?", "{distance} km borib, shu yo‘ldan qaytilsa, jami yo‘l {claim} bo‘ladi.", "distance*2", "km"),
("yo‘l va tezlik", "medium", "Xaritada 1 cm — {scale} km. {a} cm masofa amalda necha kilometr?", "Xaritada 1 cm {scale} km bo‘lsa, {a} cm masofa amalda {claim} bo‘ladi.", "scale*a", "km"),
("o‘lchovlar", "easy", "{length} metr mato necha santimetrga teng?", "{length} m mato {claim} ga teng.", "length*100", "cm"),
("o‘lchovlar", "easy", "{kilometres} kilometr yo‘l necha metrga teng?", "{kilometres} km yo‘l {claim} ga teng.", "kilometres*1000", "m"),
("o‘lchovlar", "easy", "{mass} kilogramm guruch necha grammga teng?", "{mass} kg guruch {claim} ga teng.", "mass*1000", "g"),
("o‘lchovlar", "easy", "{volume} litr suv necha millilitrga teng?", "{volume} litr suv {claim} ga teng.", "volume*1000", "ml"),
("o‘lchovlar", "medium", "{grams} g mahsulot necha kilogrammga teng?", "{grams} g mahsulot {claim} ga teng.", "grams/1000", "kg"),
("o‘lchovlar", "medium", "{millilitres} ml suv necha litrga teng?", "{millilitres} ml suv {claim} ga teng.", "millilitres/1000", "litr"),
("o‘lchovlar", "medium", "{a} kg va {grams} g yuk jami necha kilogramm?", "{a} kg va {grams} g yuk jami {claim} bo‘ladi.", "a+grams/1000", "kg"),
("o‘lchovlar", "medium", "{a} litr va {millilitres} ml suv jami necha litr?", "{a} litr va {millilitres} ml suv jami {claim} bo‘ladi.", "a+millilitres/1000", "litr"),
("o‘lchovlar", "easy", "{a} ta yarim litrlik idishda jami qancha suv bor?", "{a} ta 0,5 litrlik idishda jami {claim} suv bor.", "a/2", "litr"),
("o‘lchovlar", "medium", "{volume} litr suvni 250 ml lik idishlarga quyish uchun nechta idish kerak?", "{volume} litr suv 250 ml lik {claim} idishni to‘ldiradi.", "volume*4", "ta"),
("o‘lchovlar", "medium", "{mass} kg mahsulot 500 g dan qadoqlandi. Nechta qadoq chiqadi?", "{mass} kg mahsulotni 500 g dan qadoqlashda {claim} qadoq chiqadi.", "mass*2", "ta"),
("yuza va perimetr", "easy", "Tomonlari {a} m va {b} m bo‘lgan to‘g‘ri to‘rtburchak gilam yuzasi qancha?", "{a} m va {b} m tomonli to‘g‘ri to‘rtburchak gilam yuzasi {claim} bo‘ladi.", "a*b", "m²"),
("yuza va perimetr", "medium", "Tomonlari {a} m va {b} m bo‘lgan to‘g‘ri to‘rtburchak bog‘ perimetri qancha?", "{a} m va {b} m tomonli to‘g‘ri to‘rtburchak bog‘ perimetri {claim} bo‘ladi.", "2*(a+b)", "m"),
("yuza va perimetr", "easy", "Tomoni {a} m bo‘lgan kvadrat xonaning yuzasi qancha?", "Tomoni {a} m bo‘lgan kvadrat xonaning yuzasi {claim} bo‘ladi.", "a*a", "m²"),
("yuza va perimetr", "easy", "Tomoni {a} m bo‘lgan kvadrat maydon perimetri qancha?", "Tomoni {a} m bo‘lgan kvadrat maydon perimetri {claim} bo‘ladi.", "a*4", "m"),
("yuza va perimetr", "medium", "Yuzasi {area} m² bo‘lgan to‘g‘ri to‘rtburchakning eni {b} m. Uzunligi qancha?", "Yuzasi {area} m² va eni {b} m bo‘lgan to‘g‘ri to‘rtburchakning uzunligi {claim} bo‘ladi.", "area/b", "m"),
("yuza va perimetr", "medium", "{area} m² polga har biri 1 m² bo‘lgan nechta plitka kerak?", "{area} m² polga har biri 1 m² bo‘lgan {claim} plitka kerak.", "area", "ta"),
("yuza va perimetr", "medium", "{area} m² devorning har 1 m² iga {paint_rate} ml bo‘yoq kerak. Jami qancha kerak?", "Har 1 m² iga {paint_rate} ml sarflansa, {area} m² devorga {claim} bo‘yoq kerak.", "area*paint_rate", "ml"),
("yuza va perimetr", "medium", "Bog‘ chegarasi jami {length} m. Uning {gate} m darvoza joyi ochiq qoladi. Necha metr panjara kerak?", "{length} m chegaraning {gate} m qismi darvoza bo‘lsa, panjara uzunligi {claim} bo‘ladi.", "length-gate", "m"),
("hajm va sig‘im", "medium", "Tomonlari {a}, {b} va 2 cm bo‘lgan to‘g‘ri burchakli quti hajmi qancha?", "O‘lchamlari {a} × {b} × 2 cm bo‘lgan qutining hajmi {claim} bo‘ladi.", "a*b*2", "cm³"),
("hajm va sig‘im", "medium", "Qirrasi {a} cm bo‘lgan kub qutining hajmi qancha?", "Qirrasi {a} cm bo‘lgan kub hajmi {claim} bo‘ladi.", "a*a*a", "cm³"),
("hajm va sig‘im", "medium", "{volume} litrli idishning yarmi to‘la. Unda qancha suv bor?", "{volume} litrli idish yarmi to‘la bo‘lsa, unda {claim} suv bor.", "volume/2", "litr"),
("hajm va sig‘im", "medium", "{volume} litrli idishning choragi bo‘sh. Unda qancha suyuqlik bor?", "{volume} litrli idishning choragi bo‘sh bo‘lsa, unda {claim} suyuqlik bor.", "volume*3/4", "litr"),
("hajm va sig‘im", "medium", "Idishda {volume} litr suv bor. Har safar {pour} litr olinsa, necha marta olish mumkin?", "{volume} litr suvni {pour} litrdan olishda {claim} olish mumkin.", "volume/pour", "marta"),
("hajm va sig‘im", "medium", "Bir jo‘mrak daqiqasiga {flow} litr suv beradi. {minutes} daqiqada qancha suv oqadi?", "Daqiqasiga {flow} litr oqadigan jo‘mrakdan {minutes} daqiqada {claim} suv chiqadi.", "flow*minutes", "litr"),
("ish va unumdorlik", "medium", "Printer daqiqasiga {rate} sahifa chiqaradi. {minutes} daqiqada nechta sahifa?", "Printer daqiqasiga {rate} sahifadan {minutes} daqiqada {claim} chiqaradi.", "rate*minutes", "sahifa"),
("ish va unumdorlik", "medium", "{pages} sahifani daqiqasiga {rate} sahifa chiqaradigan printer qancha vaqtda chiqaradi?", "Daqiqasiga {rate} sahifa chiqaradigan printer {pages} sahifani {claim} ichida chiqaradi.", "pages/rate", "daqiqa"),
("ish va unumdorlik", "medium", "Birinchi printer daqiqasiga {rate}, ikkinchisi {b} sahifa chiqaradi. Birgalikda bir daqiqada nechta?", "Daqiqasiga {rate} va {b} sahifa chiqaradigan printerlar birgalikda {claim} chiqaradi.", "rate+b", "sahifa"),
("ish va unumdorlik", "medium", "Bir ishchi soatiga {a} quti, boshqasi {b} quti yig‘adi. {hours} soatda jami nechta?", "Soatiga {a} va {b} quti yig‘adigan ikki ishchi {hours} soatda jami {claim} yig‘adi.", "(a+b)*hours", "quti"),
("ish va unumdorlik", "medium", "{a} ishchi kuniga {b} tadan buyum yasaydi. Bir kunda jami nechta buyum?", "Har biri kuniga {b} ta buyum yasaydigan {a} ishchi bir kunda jami {claim} yasaydi.", "a*b", "buyum"),
("ish va unumdorlik", "medium", "{pages} sahifalik kitobdan kuniga {rate} sahifa o‘qilsa, necha kunda tugaydi?", "Kuniga {rate} sahifa o‘qilsa, {pages} sahifalik kitob {claim} ichida tugaydi.", "pages/rate", "kun"),
("o‘rtacha va ma’lumot", "medium", "Uch kundagi yo‘l {a}, {b} va {c} km. Bir kunga o‘rtacha qancha?", "{a}, {b} va {c} km yo‘lning kunlik o‘rtachasi {claim} bo‘ladi.", "(a+b+c)/3", "km"),
("o‘rtacha va ma’lumot", "medium", "Ikki xarid narxi {price} va {bill} so‘m. O‘rtacha narx qancha?", "{price} va {bill} so‘mlik ikki xaridning o‘rtacha narxi {claim} bo‘ladi.", "(price+bill)/2", "so‘m"),
("o‘rtacha va ma’lumot", "medium", "Uch kundagi sotuv {a}, {c} va {b} dona. O‘rtadagi qiymat, ya’ni mediana qancha?", "{a}, {c} va {b} donalik sotuvlarning medianasi {claim} bo‘ladi.", "a", "dona"),
("o‘rtacha va ma’lumot", "medium", "Kunlik haroratlar {cold}, {warm} va {hot} °C. Eng katta farq qancha?", "{cold}, {warm} va {hot} °C haroratlar orasidagi eng katta farq {claim} bo‘ladi.", "hot-cold", "°C"),
("o‘rtacha va ma’lumot", "medium", "{a} kunda jami {total} dona mahsulot sotildi. Kuniga o‘rtacha nechta?", "{a} kunda {total} dona mahsulot sotilsa, kunlik o‘rtacha {claim} bo‘ladi.", "total/a", "dona"),
("ehtimollik", "medium", "Xaltada {red} qizil va {blue} ko‘k shar bor. Tasodifiy olingan shar qizil bo‘lish ehtimoli qancha?", "{red} qizil va {blue} ko‘k shardan tasodifiy olingan bittasi qizil bo‘lish ehtimoli {claim} bo‘ladi.", "red/(red+blue)", ""),
("ehtimollik", "medium", "{tickets} ta teng imkoniyatli chiptaning {wins} tasi yutuqli. Yutish ehtimoli qancha?", "{tickets} chiptadan {wins} tasi yutuqli bo‘lsa, tasodifiy bitta chipta yutish ehtimoli {claim} bo‘ladi.", "wins/tickets", ""),
("ehtimollik", "medium", "{tickets} ta teng imkoniyatli chiptaning {wins} tasi yutuqli. Yutmaslik ehtimoli qancha?", "{tickets} chiptadan {wins} tasi yutuqli bo‘lsa, tasodifiy bitta chipta yutmaslik ehtimoli {claim} bo‘ladi.", "(tickets-wins)/tickets", ""),
("ehtimollik", "medium", "{total_people} kishidan {part_people} tasi shlyapali. Tasodifiy tanlangan kishi shlyapali bo‘lish ehtimoli qancha?", "{total_people} kishidan {part_people} tasi shlyapali bo‘lsa, tasodifiy tanlangan kishi shlyapali bo‘lish ehtimoli {claim} bo‘ladi.", "part_people/total_people", ""),
("sanash va joylash", "medium", "{a} qatorda {b} tadan o‘rindiq bor. Jami nechta o‘rindiq?", "{a} qatorda {b} tadan joy bo‘lsa, jami {claim} bo‘ladi.", "a*b", "joy"),
("sanash va joylash", "medium", "{a} xil ko‘ylak va {b} xil shimdan nechta turli juftlik tanlash mumkin?", "{a} xil ko‘ylak va {b} xil shimdan {claim} turli juftlik tuzish mumkin.", "a*b", "ta"),
("sanash va joylash", "medium", "{a} kishining har biri qolganlar bilan bir martadan qo‘l berishdi. Jami nechta qo‘l berish bo‘ldi?", "{a} kishi o‘zaro bir martadan qo‘l berishsa, jami {claim} qo‘l berish bo‘ladi.", "a*(a-1)/2", "ta"),
("sanash va joylash", "medium", "{a} jamoaning har biri boshqalari bilan bir martadan o‘ynaydi. Jami nechta o‘yin?", "{a} jamoa o‘zaro bir martadan o‘ynasa, jami {claim} o‘yin bo‘ladi.", "a*(a-1)/2", "ta"),
("sanash va joylash", "medium", "{a} metr panjara bo‘ylab har 1 metrda ustun, ikki uchida ham ustun bor. Nechta ustun?", "{a} m panjaraning har 1 metrida va ikkala uchida ustun bo‘lsa, {claim} ustun kerak.", "a+1", "ta"),
("sanash va joylash", "medium", "Rafga {a} ta kitob qo‘yildi, keyin {b} tasi olindi va {c} tasi qo‘shildi. Nechta kitob bo‘ldi?", "Rafdagi {a} kitobdan {b} tasi olinib, {c} tasi qo‘shilsa, jami {claim} bo‘ladi.", "a-b+c", "kitob"),
("harorat va o‘zgarish", "easy", "Harorat {cold} °C dan {warm} °C ga ko‘tarildi. Necha darajaga oshdi?", "Harorat {cold} °C dan {warm} °C ga ko‘tarilsa, o‘sish {claim} bo‘ladi.", "warm-cold", "°C"),
("harorat va o‘zgarish", "easy", "Hisobda {price} so‘m bor edi. {unit_price} so‘m sarflanib, {delivery} so‘m qo‘shildi. Qancha bo‘ldi?", "{price} so‘mdan {unit_price} so‘m sarflanib, {delivery} so‘m qo‘shilsa, hisob {claim} bo‘ladi.", "price-unit_price+delivery", "so‘m"),
("harorat va o‘zgarish", "medium", "Lift {a}-qavatdan {b} qavat yuqoriga, keyin 2 qavat pastga yurdi. Qaysi qavatga keldi?", "Lift {a}-qavatdan {b} qavat yuqoriga va 2 qavat pastga yursa, {claim} ga keladi.", "a+b-2", "qavat"),
]

def variables(i):
    a, b = 4 + i * 2, 3 + i * 2
    c = a + 2
    p = (10, 20, 25, 40, 50)[i]
    return dict(a=a, b=b, c=c, p=p, price=(i+2)*40000, sale=(i+2)*40000*(100-p)//100,
        unit_price=(i+2)*2000, total=a*(i+2)*2000, other_total=b*(i+3)*2000,
        bill=(i+2)*45000, cash=(i+2)*100000, bag=1000+i*500, delivery=5000+i*1000,
        income=(i+2)*1000000, rent=(i+2)*200000, food=(i+2)*150000,
        goal=(i+2)*2000*a, saved=(i+2)*2000, total_people=(i+2)*40,
        part_people=(i+2)*10, length=(i+2)*12, mass=(i+2)*4, volume=(i+2)*10,
        flour=(i+2)*200, twice_a=a*2, half_a=a//2, syrup=(i+2)*50,
        mix=(i+2)*200, eggs=(i+2)*2, paint=(i+2)*50, start_hour=7+i,
        minutes=10+i*5, hours=2+i, days=2+i, break_minutes=5+i,
        minutes_long=90+i*10, watched=20+i*5, speed=20+i*10,
        slow_speed=10+i*5, walk_speed=4+i*2, distance=(20+i*10)*(2+i),
        scale=2+i, kilometres=2+i, grams=250+i*250, millilitres=250+i*250,
        area=a*b, paint_rate=100+i*50, gate=2+i, pour=2+i,
        flow=2+i, rate=4+i*2, pages=(4+i*2)*(2+i), cold=-5+i,
        warm=5+i*2, hot=15+i*3, red=2+i, blue=3+i,
        tickets=10+i*5, wins=2+i)

def choices(answer, unit, skill, i):
    answer = Fraction(answer)
    if unit == "":
        candidates = [Fraction(0), Fraction(1), Fraction(1,2), 1-answer, answer/2,
                      (answer+1)/2, answer+Fraction(1,10), answer-Fraction(1,10)]
        candidates = [v for v in candidates if 0 <= v <= 1]
    else:
        step = Fraction(1000) if unit == "so‘m" else Fraction(1,2) if answer.denominator > 1 else Fraction(1)
        candidates = [answer+step, answer-step, answer+2*step, answer*2, answer/2, answer+3*step]
        candidates = [v for v in candidates if v >= 0]
    options = [answer]
    for candidate in candidates:
        if candidate not in options: options.append(candidate)
        if len(options) == 4: break
    assert len(options) == 4, (skill, i)
    return options

def labeled(value, unit):
    return number(value) + (unit if unit == "%" else " " + unit if unit else "")

def main():
    rows, proofs = [], []
    for skill, (topic, difficulty, question, statement, expression, unit) in enumerate(SCENARIOS):
        values_for_skill = set()
        for i in range(5):
            v = variables(i)
            answer = calculate(expression, v)
            options = choices(answer, unit, skill, i)
            text_vars = {key:number(value) for key,value in v.items()}
            prompt = question.format(**text_vars)
            assert prompt not in values_for_skill, (skill, i)
            values_for_skill.add(prompt)
            substituted = ast.unparse(ast.parse(expression, mode="eval"))
            for name in sorted(v, key=len, reverse=True):
                import re
                substituted = re.sub(r"\b"+name+r"\b", str(v[name]), substituted)
            assert calculate(substituted, {}) == answer
            explanation = "Hisob: " + substituted.replace("*", " × ").replace("/", " ÷ ") + " = " + labeled(answer, unit) + "."
            clock = "{start_hour}:00" in question
            option_labels = [number(o % 24)+":00" if clock else labeled(o,unit) for o in options]
            if clock:
                explanation = f"Boshlanish vaqti {text_vars['start_hour']}:00 ga {text_vars['a']} soat qo‘shilsa, soat {option_labels[0]} bo‘ladi."
            rows.extend([f"@mcq|{topic}|{difficulty}", "|".join([prompt]+option_labels+[explanation])])
            truth = (skill+i) % 2 == 0
            claim = answer if truth else options[1+(skill+i)%3]
            assertion_vars = dict(text_vars, claim=labeled(claim,unit), clock_claim=number(claim % 24)+":00")
            assertion = statement.format(**assertion_vars)
            rows.extend([f"@tf|{topic}|{difficulty}", "|".join([assertion,"T" if truth else "F",explanation])])
            proofs.extend([
                {"question_text":prompt,"expression":substituted,"answer_fraction":str(answer),"answer_text":option_labels[0]},
                {"question_text":assertion,"expression":substituted,"answer_fraction":str(answer),"claim_fraction":str(claim),"truth":truth},
            ])
    (PACK / "matem-01.txt").write_text("\n".join(rows)+"\n", encoding="utf-8")
    (PACK / "math-proofs.json").write_text(json.dumps(proofs,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"scenario_families":len(SCENARIOS),"questions":len(proofs),"exact_calculations_checked":len(proofs)}))

if __name__ == "__main__": main()
