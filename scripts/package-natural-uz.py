"""Export already reviewed content and its literal edit history for download."""
from pathlib import Path
import csv
import hashlib
import io
import json
import zipfile

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'logs/math-editorial-uz-20260927'
manifest=json.loads((OUT/'publication-manifest.json').read_text())
verification=json.loads((OUT/'publication-verification.json').read_text())
assert verification['passed'] and verification['operationId']==manifest['operationId']
rows=json.loads((OUT/'all-reviewed.json').read_text())['questions']
csv_file=io.StringIO(newline='')
writer=csv.writer(csv_file)
writer.writerow(['ID','Fan','Tur','Savol','A','B','C','D','To‘g‘ri javob','Izoh'])
labels={'matem':'Matematika','biologiya':'Biologiya','fizika':'Fizika','kimyo':'Kimyo'}
for q in rows:
    options=q['options'] if q['question_type']=='mcq' else ['To‘g‘ri','Noto‘g‘ri']
    writer.writerow([q['id'],labels[q['category']],q['question_type'],q['question_text'],*(options+['']*(4-len(options))),options[q['correct_index']],q['explanation']])
(OUT/'questions-uz.csv').write_text('\ufeff'+csv_file.getvalue(),encoding='utf-8')
readme='''# QuizUp — tabiiy o‘zbekcha savollar tahriri

5 000 ta faol savol: Matematika 2 000; Biologiya, Fizika va Kimyo 1 000 tadan.
Har bir savol, barcha variantlari, to‘g‘ri javobi va izohi agent tomonidan alohida o‘qildi.
O‘zgartirilgan savollar yakuniy ko‘rinishda qayta o‘qildi. Tahrirlar qo‘lda yozildi;
kod faqat ularni qayd qilish, formatni tekshirish va nashr qilish uchun ishlatildi.

all-reviewed.json — yakuniy savollar va saqlangan metadata.
questions-uz.csv — ko‘rib chiqish uchun savollar, variantlar, javob va izohlar.
all-patches.json — faqat o‘zgargan qatorlarning oldingi/yangi matni va tahrir sababi.
publication-verification.json — jonli bazadan 5 000 savolning hammasini solishtirish natijasi.
review-logs/ — individual o‘qish va ikkinchi ko‘rib chiqish qaydlari.

Asl 20260926 va math-everyday-uz-20260927 paketlari tarixiy manba sifatida saqlangan.
Joriy o‘yindagi matnlar uchun shu yakuniy tahrir paketidan foydalaning.
Bu agentlarning editorial tekshiruvi; tashqi o‘qituvchi yoki professional muharrir sertifikati emas.
'''
(OUT/'README.md').write_text(readme)
zip_path=OUT/'quizup-natural-uz-5000-reviewed.zip'
with zipfile.ZipFile(zip_path,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for name in ['all-reviewed.json','questions-uz.csv','all-patches.json','publication-manifest.json','publication-verification.json','schema-audit.json','README.md']:
        z.write(OUT/name,name)
    for subject in ['math','biology','physics','chemistry']:
        folder=ROOT/'server/content'/f'{subject}-editorial-uz-20260927'
        for p in folder.iterdir():
            if p.is_file() and (p.suffix=='.md' or p.name in ['review-report.json','validation-report.json','row-review-ledger.json'] or p.name.startswith('cross-review') and p.suffix=='.json' and 'snapshot' not in p.name):
                z.write(p,'review-logs/'+subject+'/'+p.name)
print(json.dumps(dict(path=str(zip_path),bytes=zip_path.stat().st_size,sha256=hashlib.file_digest(zip_path.open('rb'),'sha256').hexdigest(),rows=len(rows),changed=manifest['totalChanged'])))
