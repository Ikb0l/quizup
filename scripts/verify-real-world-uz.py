"""Verify final authored packs and independently re-evaluate printed calculations.

The arithmetic oracle uses a token/stack evaluator, independently of the
authoring scripts' AST walker. It checks exported answers and every TF claim.
Conceptual correctness is covered by the separate editorial review records.
"""
from pathlib import Path
from fractions import Fraction
from collections import Counter
import hashlib
import json
import re

ROOT=Path(__file__).resolve().parents[1]
PACK=ROOT/'server/content/real-world-uz-20260926'
REPORT=ROOT/'logs/real-world-uz-20260926'

def arithmetic(expression):
    tokens=re.findall(r'\d+|\*\*|[()+*/-]',expression)
    assert ''.join(tokens)==re.sub(r'\s+','',expression),expression
    values=[]; operators=[]
    precedence={'+':1,'-':1,'*':2,'/':2,'**':3,'neg':4}
    def apply():
        operation=operators.pop()
        right=values.pop()
        if operation=='neg':values.append(-right);return
        left=values.pop()
        if operation=='+':result=left+right
        elif operation=='-':result=left-right
        elif operation=='*':result=left*right
        elif operation=='/':result=left/right
        else:
            assert right.denominator==1
            result=left**int(right)
        values.append(result)
    previous=None
    for token in tokens:
        if token.isdigit():values.append(Fraction(int(token)))
        elif token=='(':operators.append(token)
        elif token==')':
            while operators[-1]!='(':apply()
            operators.pop()
        else:
            if token=='-' and (previous is None or previous in ('(','+','-','*','/','**')):token='neg'
            while operators and operators[-1]!='(' and (
                precedence[operators[-1]]>precedence[token]
                or precedence[operators[-1]]==precedence[token] and token not in ('**','neg')
            ):apply()
            operators.append(token)
        previous=token
    while operators:apply()
    assert len(values)==1,expression
    return values[0]

def printed_number(label):
    # Independently parse Uzbek grouping/decimals and clock labels.
    token=re.match(r'^(-?\d[\d ]*(?:,\d+)?(?:/\d+)?)(?::00)?',label)
    assert token,label
    return Fraction(token[1].replace(' ','').replace(',','.'))

def main():
    rows=json.loads((PACK/'questions.json').read_text())['questions']
    assert len(rows)==4000
    by_category=Counter(q['category'] for q in rows)
    assert by_category==Counter(dict.fromkeys(('biologiya','fizika','kimyo','matem'),1000)),by_category
    assert len({q['id'] for q in rows})==4000
    assert len({q['seed_source_key'] for q in rows})==4000
    assert len({q['import_fingerprint'] for q in rows})==4000
    indexed={}
    for q in rows:
        assert q['language']=='uz' and q['is_active'] is True
        assert q['difficulty'] in ('easy','medium')
        assert q['question_type'] in ('mcq','true_false')
        assert not q.get('image') and not q.get('image_id') and not q.get('passage_text')
        assert len(q['options'])==(4 if q['question_type']=='mcq' else 2)
        assert 0<=q['correct_index']<len(q['options'])
        assert len(set(o.casefold().strip() for o in q['options']))==len(q['options'])
        assert 8<=len(q['question_text'])<=185 and len(q['question_text'].split())<=28
        assert all(len(o)<=48 and len(o.split())<=7 for o in q['options'])
        assert 8<=len(q['explanation'])<=300
        if q['question_type']=='true_false':assert q['options']==['True','False']
        identity='|'.join((q['category'],q['question_type'],q['question_text']))
        assert hashlib.sha256(identity.encode()).hexdigest()==q['import_fingerprint']
        key=(q['category'],q['question_text']);assert key not in indexed;indexed[key]=q
    proof_counts={}
    for category,filename,expected in [('matem','math-proofs.json',1000),('fizika','physics-proofs.json',400),('kimyo','chemistry-proofs.json',300)]:
        proofs=json.loads((PACK/filename).read_text());assert len(proofs)==expected
        seen=set()
        for proof in proofs:
            key=(category,proof['question_text']);assert key not in seen;seen.add(key)
            q=indexed[key]
            result=arithmetic(proof['expression'])
            assert result==Fraction(proof['answer_fraction']),(key,result)
            if q['question_type']=='mcq':
                answer=q['options'][q['correct_index']]
                assert answer==proof['answer_text'],(key,answer)
                assert printed_number(answer)==result%24 if ':00' in answer else printed_number(answer)==result
                assert sum(printed_number(o)==printed_number(answer) for o in q['options'])==1,(key,q['options'])
            else:
                claim=Fraction(proof['claim_fraction'])
                truth=result==claim
                assert truth==proof['truth'] and q['correct_index']==int(not truth),(key,claim,result)
        proof_counts[category]=len(proofs)
    distributions={}
    for category in by_category:
        questions=[q for q in rows if q['category']==category]
        mcq=Counter(q['correct_index'] for q in questions if q['question_type']=='mcq')
        assert max(mcq.values())-min(mcq.values())<=1
        tf=Counter(q['correct_index'] for q in questions if q['question_type']=='true_false')
        assert abs(tf[0]-tf[1])<=15
        distributions[category]={'count':len(questions),'types':dict(Counter(q['question_type'] for q in questions)),
            'mcqAnswerPositions':dict(mcq),'tfAnswerCounts':dict(tf)}
    report={'passed':True,'totalQuestions':len(rows),'categories':distributions,
        'independentlyRecalculatedQuestions':sum(proof_counts.values()),'calculationProofCounts':proof_counts,
        'maxQuestionCharacters':max(len(q['question_text']) for q in rows),
        'maxOptionCharacters':max(len(o) for q in rows for o in q['options']),
        'packSha256':hashlib.sha256((PACK/'questions.json').read_bytes()).hexdigest(),
        'arithmeticMethod':'independent token/stack evaluator with exact rational numbers',
        'conceptualReview':'See subject editorial review records; structural checks are not a factual oracle.'}
    REPORT.mkdir(parents=True,exist_ok=True)
    (REPORT/'verification-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(report,ensure_ascii=False))

if __name__=='__main__':main()
