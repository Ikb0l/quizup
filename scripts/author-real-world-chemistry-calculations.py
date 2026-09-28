"""Self-authored mixture, label and conservation questions; no network."""
import importlib.util
from pathlib import Path
import ast
import json
import re
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("math_author",HERE/"author-real-world-math.py")
author=importlib.util.module_from_spec(spec)
spec.loader.exec_module(author)

SCENARIOS=[
("eritma tarkibi","easy","{total} g eritmaning {p}% i tuz. Necha gramm tuz bor?","{total} g eritmaning {p}% i tuz bo‘lsa, unda {claim} tuz bor.","total*p/100","g"),
("eritma tarkibi","medium","{total} g tuzli eritmada {salt} g tuz bor. Tuzning massa ulushi necha foiz?","{total} g eritmadagi {salt} g tuzning massa ulushi {claim} bo‘ladi.","salt*100/total","%"),
("eritma tarkibi","easy","{total} g eritmada {salt} g tuz bor. Faqat suv va tuz bo‘lsa, suv qancha?","Faqat suv va tuzdan iborat {total} g eritmada {salt} g tuz bo‘lsa, suv {claim} bo‘ladi.","total-salt","g"),
("eritma tarkibi","medium","{salt} g tuz {water} g suvda eritildi. Eritmaning jami massasi qancha?","{salt} g tuz {water} g suvda eritilsa, jami eritma massasi {claim} bo‘ladi.","salt+water","g"),
("eritma tarkibi","medium","{total} g eritmadagi shakar ulushi {p}%. Shakarsiz qismning massa ulushi qancha?","{p}% shakarli eritmaning qolgan qismining massa ulushi {claim} bo‘ladi.","100-p","%"),
("eritma tarkibi","medium","{total} g bir jinsli {p}% tuzli eritmaning yarmi olindi. Unda necha gramm tuz bor?","{total} g bir jinsli {p}% tuzli eritmaning yarmida {claim} tuz bor.","total*p/200","g"),
("suyultirish","medium","{total} g, {p}% shakarli eritmaga {total} g suv qo‘shildi. Shakar ulushi qancha bo‘ladi?","{total} g, {p}% shakarli eritmaga shuncha suv qo‘shilsa, shakar ulushi {claim} bo‘ladi.","p/2","%"),
("suyultirish","medium","{total} g eritmaga {added} g suv qo‘shildi. Yakuniy massa qancha?","{total} g eritmaga {added} g suv qo‘shilsa, yakuniy massa {claim} bo‘ladi.","total+added","g"),
("suyultirish","medium","Eritmada {salt} g tuz bor. {added} g toza suv qo‘shilsa, tuz massasi qancha bo‘ladi?","{salt} g tuz bor eritmaga faqat toza suv qo‘shilsa, tuz massasi {claim} bo‘ladi.","salt","g"),
("suyultirish","medium","{total} g shakarli eritmaga {added} g suv qo‘shildi. Eritma massasi qancha ortdi?","Eritmaga {added} g toza suv qo‘shilishi umumiy massani {claim} oshiradi.","added","g"),
("suyultirish","medium","Bir xil eritmaning 100 g va {total} g qismlari qo‘shildi. Jami massa qancha?","Bir xil eritmaning 100 g va {total} g qismlari qo‘shilsa, jami {claim} bo‘ladi.","100+total","g"),
("suyultirish","medium","{total} g, {p}% tuzli eritmaga yana shunday {total} g eritma qo‘shildi. Tuz ulushi qancha?","Bir xil massa ulushli {p}% tuzli eritmalar qo‘shilsa, yakuniy tuz ulushi {claim} bo‘ladi.","p","%"),
("bug‘lanish va qoldiq","medium","{total} g shakarli eritmadan {evap} g suv bug‘landi. Shakar chiqmasa, massa qancha qoldi?","{total} g eritmadan {evap} g suv bug‘lansa, idishda {claim} eritma qoladi.","total-evap","g"),
("bug‘lanish va qoldiq","medium","Eritmada {salt} g tuz bor. Faqat suv bug‘lansa, tuz massasi qancha qoladi?","Eritmada {salt} g tuz bor. Faqat suv bug‘lansa, tuz massasi {claim} qoladi.","salt","g"),
("bug‘lanish va qoldiq","medium","{water} g sof suvdan {evap} g bug‘ chiqdi. Necha gramm suyuq suv qoldi?","{water} g sof suvdan {evap} g bug‘ chiqsa, suyuq qoldiq {claim} bo‘ladi.","water-evap","g"),
("bug‘lanish va qoldiq","medium","{total} g eritma {remaining} g gacha kamaydi. Faqat suv yo‘qolgan bo‘lsa, qancha suv bug‘langan?","{total} g eritma {remaining} g bo‘lib qolsa va faqat suv chiqsa, {claim} suv bug‘langan.","total-remaining","g"),
("bug‘lanish va qoldiq","medium","{total} g eritmada {salt} g tuz bor. Suv to‘liq chiqarilib, tuz saqlansa, qoldiq qancha?","{total} g eritmadagi {salt} g tuz saqlanib, suv chiqarilsa, qattiq qoldiq {claim} bo‘ladi.","salt","g"),
("bug‘lanish va qoldiq","medium","{total} g, {p}% shakarli eritmaning massasi yarmiga kamaydi. Faqat suv chiqsa, shakar ulushi qancha?","{p}% shakarli eritma massasi faqat suv bug‘lanib yarmiga tushsa, shakar ulushi {claim} bo‘ladi.","p*2","%"),
("aralashmani ajratish","easy","Aralashmada {iron} g temir va {sand} g qum bor. Jami massa qancha?","{iron} g temir bilan {sand} g qum aralashmasi {claim} massaga ega.","iron+sand","g"),
("aralashmani ajratish","easy","{iron} g temir va {sand} g qumdan temir to‘liq ajratildi. Qum massasi qancha?","{iron} g temir va {sand} g qumdan temir to‘liq olinsa, {claim} qum qoladi.","sand","g"),
("aralashmani ajratish","medium","Aralashma {solid_mix} g, unda {iron} g temir bor. Qolgan qismi necha gramm?","{solid_mix} g aralashmaning {iron} g qismi temir bo‘lsa, qolgan qismi {claim} bo‘ladi.","solid_mix-iron","g"),
("aralashmani ajratish","medium","{solid_mix} g aralashmada {iron} g temir bor. Temirning massa ulushi qancha?","{solid_mix} g aralashmadagi {iron} g temirning massa ulushi {claim} bo‘ladi.","iron*100/solid_mix","%"),
("yorliq va konsentratsiya","easy","Bir litr ichimlikda {sugar} g shakar bor. Ikki litrida qancha shakar bor?","Bir litrida {sugar} g shakar bo‘lgan ichimlikning ikki litrida {claim} shakar bor.","sugar*2","g"),
("yorliq va konsentratsiya","medium","100 g mahsulotda {p} g shakar bor. {total} g mahsulotda qancha shakar?","100 g ida {p} g shakar bor mahsulotning {total} g ida {claim} shakar bor.","total*p/100","g"),
("yorliq va konsentratsiya","medium","100 g mahsulotda {salt_label} g tuz bor. 200 g mahsulotda qancha tuz?","100 g ida {salt_label} g tuz bor mahsulotning 200 g ida {claim} tuz bo‘ladi.","salt_label*2","g"),
("yorliq va konsentratsiya","medium","Eritmaning har bir litrida {sugar} g modda bor. {litres} litrida qancha modda?","Har litrida {sugar} g modda bor eritmaning {litres} litrida {claim} modda bor.","sugar*litres","g"),
("formulani o‘qish","easy","H₂O formulasiga ko‘ra, {molecules} ta suv molekulasida nechta vodorod atomi bor?","{molecules} ta H₂O molekulasida {claim} vodorod atomi bor.","molecules*2","ta"),
("formulani o‘qish","easy","CO₂ formulasiga ko‘ra, {molecules} ta molekulada nechta kislorod atomi bor?","{molecules} ta CO₂ molekulasida {claim} kislorod atomi bor.","molecules*2","ta"),
("formulani o‘qish","easy","CH₄ formulasiga ko‘ra, {molecules} ta metan molekulasida nechta vodorod atomi bor?","{molecules} ta CH₄ molekulasida {claim} vodorod atomi bor.","molecules*4","ta"),
("modda saqlanishi","medium","Yopiq tizimda moddalarning jami massasi {total} g edi. Oddiy kimyoviy reaksiyadan keyin qancha?","Oddiy kimyoviy reaksiyada {total} g moddaning yopiq tizimdagi jami massasi {claim} qoladi.","total","g"),
]

def variables(i):
    total=400+i*200; p=5+i*5; salt=total*p//100
    return dict(total=total,p=p,salt=salt,water=total-salt,added=100+i*50,
        evap=100+i*50,remaining=total-100-i*50,iron=20+i*10,sand=80+i*40,
        solid_mix=100+i*50,sugar=10+i*5,salt_label=1+i,
        litres=2+i,molecules=2+i)

def chemistry_choices(answer, skill, v):
    """Directly authored distractors for common chemical quantity mistakes."""
    from fractions import Fraction
    total,p,salt,water,added,evap,remaining,iron,sand,mix,sugar,label,litres,molecules=(
        Fraction(v[k]) for k in ('total','p','salt','water','added','evap','remaining',
            'iron','sand','solid_mix','sugar','salt_label','litres','molecules'))
    candidates=[
        [total,p,total*(100-p)/100], [p/100,100-p,total/salt],
        [total,salt,total+salt], [water,salt,water-salt],
        [p,100,p/2], [total*p/100,total/2,p],
        [p,p*2,p/4], [total-added,total,added],
        [salt+added,salt*2,salt/2], [total+added,total,added/2],
        [total,total-100,total*2], [p*2,p/2,100-p],
        [total,total+evap,evap], [salt/2,salt*2,salt+evap],
        [water,evap,water+evap], [remaining,total,total+remaining],
        [total,total-salt,salt*2], [p,p/2,100-p],
        [sand,iron,sand-iron], [iron,iron+sand,sand-iron],
        [mix,iron,mix+iron], [mix/iron,100-iron*100/mix,iron/mix],
        [sugar,sugar/2,sugar*4], [p,total,p*2],
        [label,label/2,label*4], [sugar,litres,sugar/litres],
        [molecules,molecules*3,molecules*4],
        [molecules,molecules*3,molecules*4],
        [molecules,molecules*2,molecules*5], [total*2,total/2,total-100],
    ][skill]
    result=[answer]
    for value in candidates+[answer*3,answer/3,answer+10]:
        if value>=0 and value not in result:
            result.append(value)
        if len(result)==4:
            return result
    raise AssertionError((skill,result))

def main():
    assert len(SCENARIOS)==30
    rows=[]; proofs=[]
    for skill,(topic,difficulty,question,statement,expression,unit) in enumerate(SCENARIOS):
        for i in range(5):
            v=variables(i); answer=author.calculate(expression,v)
            alternatives=chemistry_choices(answer,skill,v)
            tv={k:author.number(x) for k,x in v.items()}
            prompt=question.format(**tv)
            substituted=ast.unparse(ast.parse(expression,mode="eval"))
            for name in sorted(v,key=len,reverse=True):substituted=re.sub(r"\b"+name+r"\b",str(v[name]),substituted)
            assert author.calculate(substituted,{})==answer
            answer_label=author.labeled(answer,unit)
            explanation="Hisob: "+substituted.replace("*"," × ").replace("/"," ÷ ")+" = "+answer_label+"."
            rows.extend([f"@mcq|{topic}|{difficulty}","|".join([prompt]+[author.labeled(x,unit) for x in alternatives]+[explanation])])
            truth=(skill+i)%2==0
            claim=answer if truth else alternatives[1+(skill+i)%3]
            assertion=statement.format(**tv,claim=author.labeled(claim,unit))
            rows.extend([f"@tf|{topic}|{difficulty}","|".join([assertion,"T" if truth else "F",explanation])])
            proofs.extend([
                dict(question_text=prompt,expression=substituted,answer_fraction=str(answer),answer_text=answer_label),
                dict(question_text=assertion,expression=substituted,answer_fraction=str(answer),claim_fraction=str(claim),truth=truth),
            ])
    (author.PACK/"kimyo-03-calculations.txt").write_text("\n".join(rows)+"\n",encoding="utf-8")
    (author.PACK/"chemistry-proofs.json").write_text(json.dumps(proofs,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(dict(scenario_families=len(SCENARIOS),questions=len(proofs))))

if __name__=="__main__":main()
