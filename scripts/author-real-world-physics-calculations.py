"""Original practical physics calculations, verified offline with fractions."""
import importlib.util
from pathlib import Path
import ast
import json
import re
from fractions import Fraction

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("math_author", HERE / "author-real-world-math.py")
math_author = importlib.util.module_from_spec(spec)
spec.loader.exec_module(math_author)

# Each scenario describes its conditions explicitly; constants are not guessed.
SCENARIOS = [
("energiya sarfi", "easy", "{power} W chiroq {time} soat yonadi. Necha Wh energiya sarflaydi?", "{power} W chiroq {time} soatda {claim} energiya sarflaydi.", "power*time", "Wh"),
("energiya sarfi", "medium", "{power} W chiroq {time} soat yonadi. Necha kWh energiya sarflaydi?", "{power} W chiroq {time} soat yonsa, {claim} energiya sarflaydi.", "power*time/1000", "kWh"),
("energiya sarfi", "easy", "Har biri {power} W bo‘lgan {n} ta chiroqning jami quvvati qancha?", "{n} ta {power} W chiroqning jami quvvati {claim} bo‘ladi.", "power*n", "W"),
("energiya sarfi", "medium", "{old_power} W chiroq o‘rniga {power} W chiroq qo‘yildi. Quvvat qancha kamaydi?", "{old_power} W o‘rniga {power} W chiroq qo‘yilsa, quvvat {claim} kamayadi.", "old_power-power", "W"),
("energiya sarfi", "medium", "{old_power} W va {power} W chiroqlar {time} soatdan ishladi. Sarflangan energiya farqi qancha?", "{old_power} W va {power} W chiroq {time} soatdan yonsa, sarf farqi {claim} bo‘ladi.", "(old_power-power)*time", "Wh"),
("energiya sarfi", "medium", "Doimiy {device_power} W quvvatli qurilma 30 daqiqada necha Wh energiya sarflaydi?", "{device_power} W qurilma 30 daqiqada {claim} energiya sarflaydi.", "device_power/2", "Wh"),
("energiya sarfi", "medium", "{energy} Wh energiya {time} soatda sarflandi. O‘rtacha quvvat qancha?", "{energy} Wh energiya {time} soatda sarflansa, o‘rtacha quvvat {claim} bo‘ladi.", "energy/time", "W"),
("energiya sarfi", "medium", "Doimiy {power} W qurilma {energy} Wh energiya sarfladi. Necha soat ishladi?", "{power} W qurilma {energy} Wh sarflashi uchun {claim} ishlaydi.", "energy/power", "soat"),
("energiya sarfi", "medium", "{power} W chiroq kuniga {time} soatdan {days} kun yondi. Jami sarf qancha?", "{power} W chiroq kuniga {time} soatdan {days} kun yonsa, jami {claim} sarflaydi.", "power*time*days", "Wh"),
("energiya sarfi", "medium", "Elektr hisoblagichi {start} kWh dan {end} kWh ga o‘zgardi. Sarf qancha?", "Hisoblagich {start} kWh dan {end} kWh ga o‘zgarsa, sarf {claim} bo‘ladi.", "end-start", "kWh"),
("elektr o‘lchovlari", "easy", "Doimiy tokda {voltage} V kuchlanish va {current} A tokli qurilmaning elektr quvvati qancha?", "Doimiy tokda {voltage} V va {current} A da ishlayotgan qurilmaning quvvati {claim} bo‘ladi.", "voltage*current", "W"),
("elektr o‘lchovlari", "medium", "Doimiy tokda {voltage} V kuchlanishda {electric_power} W quvvat oladigan qurilmadan qancha tok o‘tadi?", "Doimiy tokda {voltage} V da {electric_power} W oladigan qurilmaning tok kuchi {claim} bo‘ladi.", "electric_power/voltage", "A"),
("elektr o‘lchovlari", "medium", "Doimiy tokda {electric_power} W quvvatli qurilmadan {current} A tok o‘tmoqda. Kuchlanish qancha?", "Doimiy tokda {electric_power} W quvvat va {current} A tokka mos kuchlanish {claim} bo‘ladi.", "electric_power/current", "V"),
("elektr o‘lchovlari", "medium", "{resistance} Ω qarshilikdan {current} A tok o‘tmoqda. Kuchlanish qancha?", "{resistance} Ω qarshilikdan {current} A tok o‘tsa, kuchlanish {claim} bo‘ladi.", "resistance*current", "V"),
("elektr o‘lchovlari", "medium", "Rezistorda {voltage} V kuchlanish va {current} A tok bor. Qarshilik qancha?", "{voltage} V kuchlanishda {current} A tok o‘tsa, qarshilik {claim} bo‘ladi.", "voltage/current", "Ω"),
("elektr o‘lchovlari", "easy", "{voltage} V lik ikki ideal batareya mos yo‘nalishda ketma-ket ulandi. Jami kuchlanish qancha?", "{voltage} V lik ikki ideal batareya ketma-ket mos ulanganida kuchlanish {claim} bo‘ladi.", "voltage*2", "V"),
("elektr o‘lchovlari", "medium", "{resistance} Ω lik ikki rezistor ketma-ket ulandi. Jami qarshilik qancha?", "{resistance} Ω lik ikki rezistorning ketma-ket qarshiligi {claim} bo‘ladi.", "resistance*2", "Ω"),
("elektr o‘lchovlari", "medium", "Har biri {current} A tok oladigan ikkita parallel tarmoqning jami toki qancha?", "Har biri {current} A oladigan ikki parallel tarmoqning jami toki {claim} bo‘ladi.", "current*2", "A"),
("o‘lchash va birliklar", "easy", "{kw} kW quvvat necha vattga teng?", "{kw} kW quvvat {claim} ga teng.", "kw*1000", "W"),
("o‘lchash va birliklar", "easy", "{watts} W quvvat necha kilovattga teng?", "{watts} W quvvat {claim} ga teng.", "watts/1000", "kW"),
("o‘lchash va birliklar", "medium", "{minutes} daqiqa ishlagan motor necha soniya ishlagan?", "Motorning {minutes} daqiqa ishlashi {claim} ga teng.", "minutes*60", "s"),
("harorat", "easy", "Suv {cold} °C dan {hot} °C gacha qizidi. Harorat necha darajaga oshdi?", "Suv {cold} °C dan {hot} °C gacha qizisa, o‘sish {claim} bo‘ladi.", "hot-cold", "°C"),
("harorat", "easy", "Havo {hot} °C edi. Harorat {drop} °C ga pasaydi. Yangi harorat qancha?", "{hot} °C havo harorati {drop} °C ga pasaysa, yangi harorat {claim} bo‘ladi.", "hot-drop", "°C"),
("harakat", "easy", "O‘yinchoq mashina o‘zgarmas {speed} m/s tezlikda {seconds} s yurdi. Masofa qancha?", "O‘zgarmas {speed} m/s tezlikda {seconds} s yurilgan masofa {claim} bo‘ladi.", "speed*seconds", "m"),
("harakat", "medium", "Robot {distance} m yo‘lni {seconds} s da bosdi. O‘rtacha tezligi qancha?", "{distance} m yo‘lni {seconds} s da bosgan robotning o‘rtacha tezligi {claim} bo‘ladi.", "distance/seconds", "m/s"),
("harakat", "medium", "O‘yinchoq o‘zgarmas {speed} m/s tezlikda {distance} m yurdi. Vaqt qancha?", "O‘zgarmas {speed} m/s tezlikda {distance} m yurish {claim} vaqt oladi.", "distance/speed", "s"),
("harakat", "medium", "Sportchi {speed} m/s tezlikda yugurmoqda. Bu necha km/soat?", "{speed} m/s tezlik {claim} ga teng.", "speed*18/5", "km/soat"),
("harakat", "medium", "Skuter {km_speed} km/soat tezlikda ketmoqda. Bu necha m/s?", "{km_speed} km/soat tezlik {claim} ga teng.", "km_speed*5/18", "m/s"),
("tovush", "medium", "Tovush tezligi 340 m/s deb olinsin. {seconds} s da qancha yo‘l bosadi?", "Tovush 340 m/s tezlikda {seconds} s da {claim} yo‘l bosadi.", "340*seconds", "m"),
("tovush", "medium", "Aks-sado {seconds} s dan keyin eshitildi. Tovush tezligi 340 m/s bo‘lsa, to‘siqqacha masofa qancha?", "340 m/s tezlikdagi tovush aks-sadosi {seconds} s da qaytsa, to‘siq {claim} uzoqlikda bo‘ladi.", "340*seconds/2", "m"),
("tebranish", "medium", "Bir qurilma {seconds} s da {vibrations} marta tebrandi. Chastotasi qancha?", "{seconds} s da {vibrations} tebranish bo‘lsa, chastota {claim} bo‘ladi.", "vibrations/seconds", "Hz"),
("tebranish", "medium", "Chastotasi {frequency} Hz bo‘lgan tebranish {seconds} s da necha marta takrorlanadi?", "{frequency} Hz chastotali tebranish {seconds} s da {claim} takrorlanadi.", "frequency*seconds", "marta"),
("mexanika", "medium", "Aravaga gorizontal oldinga {push} N, orqaga {drag} N kuch ta’sir qiladi. Gorizontal natijaviy kuch qancha?", "Aravaga oldinga {push} N va orqaga {drag} N ta’sir qilsa, gorizontal natijaviy kuch oldinga {claim} bo‘ladi.", "push-drag", "N"),
("mexanika", "medium", "Bir jismga bir yo‘nalishda {push} N va {drag} N kuchlar ta’sir qiladi. Jami kuch qancha?", "Bir jismga bir yo‘nalishdagi {push} N va {drag} N kuchlar ta’sir qilsa, ularning yig‘indisi {claim} bo‘ladi.", "push+drag", "N"),
("mexanika", "medium", "Arava yo‘nalishida doimiy {push} N kuch uni {metres} m surdi. Kuch bajargan ish qancha?", "Harakat yo‘nalishidagi {push} N kuch {metres} m yo‘lda {claim} ish bajaradi.", "push*metres", "J"),
("mexanika", "medium", "Motor {work} J ishni {seconds} s da bajardi. O‘rtacha quvvati qancha?", "{work} J ish {seconds} s da bajarilsa, o‘rtacha quvvat {claim} bo‘ladi.", "work/seconds", "W"),
("bosim", "medium", "Sirtga tik {push} N kuch {surface} cm² yuzaga teng taqsimlandi. Bosim qancha?", "Sirtga tik {push} N kuch {surface} cm² yuzaga teng taqsimlansa, bosim {claim} bo‘ladi.", "push/surface", "N/cm²"),
("yorug‘lik", "medium", "Siz tekis ko‘zgudan {metres} m uzoqdasiz. Siz bilan tasviringiz orasidagi masofa qancha?", "Tekis ko‘zgudan {metres} m turgan odam bilan uning tasviri orasida {claim} masofa bor.", "metres*2", "m"),
("suyuqlik va zichlik", "medium", "Idishda {litres} litr bir jinsli suyuqlik bor. Uning massasi {liquid_mass} kg. Bir litrining massasi qancha?", "{litres} litr bir jinsli suyuqlik {liquid_mass} kg bo‘lsa, bir litrining massasi {claim} bo‘ladi.", "liquid_mass/litres", "kg"),
("mexanika", "medium", "Aylanasi {circumference} m g‘ildirak sirpanmay {turns} marta aylandi. Qancha yo‘l bosdi?", "Aylanasi {circumference} m g‘ildirak sirpanmay {turns} marta aylansa, yo‘l {claim} bo‘ladi.", "circumference*turns", "m"),
]

def variables(i):
    power=10+i*5; time=2+i; voltage=6+i*6; current=1+i
    seconds=2+i
    return dict(power=power,time=time,n=2+i,old_power=power*4,device_power=200+i*100,
        energy=power*time*2,days=3+i,start=100+i*20,end=120+i*25,
        voltage=voltage,current=current,electric_power=voltage*current*2,
        resistance=6+i*2,kw=2+i,watts=250+i*250,minutes=2+i,
        cold=5+i*5,hot=30+i*10,drop=5+i,speed=2+i,distance=(2+i)*seconds*2,
        seconds=seconds,km_speed=18+i*18,vibrations=(4+i)*seconds,
        frequency=4+i,push=20+i*10,drag=5+i*2,metres=2+i,
        work=(20+i*10)*seconds,surface=2+i,litres=2+i,
        liquid_mass=(2+i)*(3+i)//2,circumference=2+i,turns=3+i)

# Each wrong result represents an authored operation or unit-conversion mistake.
# Reuse the exact arithmetic evaluator, not the maths pack's distractor policy.
DISTRACTOR_EXPRESSIONS = [
    ('power', 'power/time', 'power*time*60'),
    ('power*time', 'power*time/100', 'power*time/10000'),
    ('power+n', 'power', 'power*(n-1)', 'power*(n+1)'),
    ('old_power+power', 'old_power', 'power'),
    ('old_power-power', '(old_power+power)*time', '(old_power-power)/time'),
    ('device_power*30', 'device_power/30', 'device_power'),
    ('energy', 'energy*time', 'energy/(time*2)'),
    ('power/energy', 'energy', 'energy/(power*2)'),
    ('power*time', 'power*days', 'power*(time+days)'),
    ('end+start', 'end', 'start'),
    ('voltage/current', 'voltage+current', 'voltage*current*2', 'voltage/2'),
    ('electric_power*voltage', 'voltage/electric_power', 'electric_power/current'),
    ('electric_power*current', 'current/electric_power', 'voltage', 'electric_power*2'),
    ('resistance/current', 'resistance+current', 'resistance*current*2', 'resistance/2'),
    ('voltage*current', 'current/voltage', 'voltage+current', 'voltage/2'),
    ('voltage', 'voltage/2', 'voltage*4'),
    ('resistance', 'resistance/2', 'resistance*4'),
    ('current', 'current/2', 'current*4'),
    ('kw*100', 'kw*10', 'kw*10000'),
    ('watts/100', 'watts/10', 'watts'),
    ('minutes*100', 'minutes', 'minutes/60'),
    ('hot+cold', 'hot', 'cold'),
    ('hot+drop', 'hot', 'drop'),
    ('speed/seconds', 'speed+seconds', 'distance', 'speed'),
    ('distance*seconds', 'seconds/distance', 'distance', 'distance/2'),
    ('distance*speed', 'speed/distance', 'distance', 'speed'),
    ('speed', 'speed*5/18', 'speed*36'),
    ('km_speed', 'km_speed*18/5', 'km_speed/18'),
    ('340', '340/seconds', '340*seconds/2', '340*seconds*2'),
    ('340*seconds', '340*seconds/4', '340/seconds', '340*seconds*2'),
    ('vibrations*seconds', 'seconds/vibrations', 'vibrations', 'vibrations/2'),
    ('frequency/seconds', 'frequency+seconds', 'frequency', 'frequency*seconds*2'),
    ('push+drag', 'push', 'drag'),
    ('push-drag', 'push', 'drag'),
    ('push/metres', 'push+metres', 'push', 'push*metres/2'),
    ('work*seconds', 'work', 'seconds/work'),
    ('push*surface', 'surface/push', 'push', 'push/(surface*2)'),
    ('metres', 'metres/2', 'metres*4'),
    ('liquid_mass*litres', 'liquid_mass', 'litres/liquid_mass', 'liquid_mass/litres/2'),
    ('circumference+turns', 'circumference/turns', 'turns', 'circumference'),
]

def calculation_choices(answer, skill, values):
    options = [Fraction(answer)]
    for expression in DISTRACTOR_EXPRESSIONS[skill]:
        candidate = math_author.calculate(expression, values)
        if candidate >= 0 and candidate not in options:
            options.append(candidate)
        if len(options) == 4:
            break
    assert len(options) == 4, (skill, values, options)
    return options

def main():
    rows=[]; proofs=[]
    assert len(SCENARIOS)==40
    for skill,(topic,difficulty,question,statement,expression,unit) in enumerate(SCENARIOS):
        for i in range(5):
            v=variables(i)
            answer=math_author.calculate(expression,v)
            alternatives=calculation_choices(answer,skill,v)
            tv={k:math_author.number(x) for k,x in v.items()}
            prompt=question.format(**tv)
            substituted=ast.unparse(ast.parse(expression,mode="eval"))
            for name in sorted(v,key=len,reverse=True):
                substituted=re.sub(r"\b"+name+r"\b",str(v[name]),substituted)
            assert math_author.calculate(substituted,{})==answer
            answer_label=math_author.labeled(answer,unit)
            explanation="Hisob: "+substituted.replace("*"," × ").replace("/"," ÷ ")+" = "+answer_label+"."
            rows.extend([f"@mcq|{topic}|{difficulty}","|".join([prompt]+[math_author.labeled(x,unit) for x in alternatives]+[explanation])])
            truth=(skill+i)%2==0
            claim=answer if truth else alternatives[1+(skill+i)%3]
            assertion=statement.format(**tv,claim=math_author.labeled(claim,unit))
            rows.extend([f"@tf|{topic}|{difficulty}","|".join([assertion,"T" if truth else "F",explanation])])
            proofs.extend([
                dict(question_text=prompt,expression=substituted,answer_fraction=str(answer),answer_text=answer_label),
                dict(question_text=assertion,expression=substituted,answer_fraction=str(answer),claim_fraction=str(claim),truth=truth),
            ])
    (math_author.PACK/"fizika-02-calculations.txt").write_text("\n".join(rows)+"\n",encoding="utf-8")
    (math_author.PACK/"physics-proofs.json").write_text(json.dumps(proofs,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(dict(scenario_families=len(SCENARIOS),questions=len(proofs))))

if __name__=="__main__":main()
