import gzip,hashlib,importlib.util,io,json,pathlib,tarfile,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('installer',ROOT/'install.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def hashbytes(data):return hashlib.sha256(data).hexdigest()
def archive(items):
 output=io.BytesIO()
 with tarfile.open(fileobj=output,mode='w:gz') as tar:
  for name,body in items:
   info=tarfile.TarInfo(name);info.size=len(body);info.mode=0o644;tar.addfile(info,io.BytesIO(body))
 return output.getvalue()
class Tests(unittest.TestCase):
 def fixtures(self,root,unsafe=False,wrong_payload=False):
  body=b'original audio bytes';new=b'updated application code';base=root/'base';base.mkdir();(base/'media').mkdir();(base/'media/audio.mp3').write_bytes(body)
  files={name:{'bytes':len(data),'sha256':hashbytes(data),'mode':0o644} for name,data in [('audio.mp3',body),('copy/audio.mp3',body),('code.py',new)]};base_bytes=archive([('deployment-kit/media/audio.mp3',body),('deployment-kit/excluded.txt',b'not needed')]);manifest={'files':files};identity=hashbytes((json.dumps(manifest,indent=2)+'\n').encode());info={'format':1,'target_manifest':manifest,'target_manifest_sha256':identity,'baseline_archive_sha256':hashbytes(base_bytes),'reused':{'audio.mp3':'media/audio.mp3','copy/audio.mp3':'media/audio.mp3'},'changed':['code.py']};metadata=(json.dumps(info)+'\n').encode();items=[('update/UPDATE.json',metadata),('update/files/code.py',b'x'*len(new) if wrong_payload else new)]
  if unsafe:items.append(('update/files/../../escape',b'bad'))
  update=archive(items);paths=[]
  for n,start in enumerate(range(0,len(update),43)):
   p=root/f'update-{n}';p.write_bytes(update[start:start+43]);paths.append(p)
  p=root/'base.tar.gz';p.write_bytes(base_bytes)
  return {'target_manifest_sha256':identity,'base':{'archive_sha256':hashbytes(base_bytes),'archive_root':'deployment-kit'},'update':{'metadata_sha256':hashbytes(metadata)}},paths,base,[p]
 def test_assemble_reuse_and_new_files(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,base,_=self.fixtures(root);kit=m.assemble(release,paths,root/'done',base_dir=base);self.assertEqual((kit/'audio.mp3').read_bytes(),(base/'media/audio.mp3').read_bytes());self.assertEqual((kit/'copy/audio.mp3').read_bytes(),(kit/'audio.mp3').read_bytes());self.assertEqual((kit/'code.py').read_text(),'updated application code');self.assertFalse((base/'code.py').exists());self.assertEqual(m.assemble(release,[],root/'done'),kit)
 def test_assemble_from_baseline_archive(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,_,base_paths=self.fixtures(root);kit=m.assemble(release,paths,root/'done',base_paths=base_paths);self.assertEqual((kit/'audio.mp3').read_bytes(),b'original audio bytes');self.assertFalse((kit/'excluded.txt').exists())
 def test_wrong_baseline_rejected(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,base,_=self.fixtures(root);(base/'media/audio.mp3').write_bytes(b'wrong')
   with self.assertRaises(RuntimeError):m.assemble(release,paths,root/'done',base_dir=base)
   self.assertFalse((root/'done.extracting').exists())
 def test_traversal_rejected(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,base,_=self.fixtures(root,unsafe=True)
   with self.assertRaises(RuntimeError):m.assemble(release,paths,root/'done',base_dir=base)
   self.assertFalse((root/'escape').exists())
 def test_corrupt_changed_file_rejected(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,base,_=self.fixtures(root,wrong_payload=True)
   with self.assertRaises(RuntimeError):m.assemble(release,paths,root/'done',base_dir=base)
 def test_wrong_metadata_rejected(self):
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);release,paths,base,_=self.fixtures(root);release['update']['metadata_sha256']='0'*64
   with self.assertRaises(RuntimeError):m.assemble(release,paths,root/'done',base_dir=base)
if __name__=='__main__':unittest.main()
