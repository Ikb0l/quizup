#!/usr/bin/env python3
"""Download, verify and run this project's isolated Docker installation."""
import argparse,fcntl,gzip,hashlib,io,json,os,pathlib,re,shutil,subprocess,sys,tarfile,urllib.error,urllib.request
ROOT=pathlib.Path(__file__).resolve().parent

def digest(path):
 h=hashlib.sha256()
 with path.open('rb') as stream:
  while block:=stream.read(1024*1024):h.update(block)
 return h.hexdigest()

class PartsReader(io.RawIOBase):
 def __init__(self,paths):self.paths=iter(paths);self.current=None
 def readable(self):return True
 def read(self,size=-1):
  if size<0:raise ValueError('Unbounded archive reads are not supported')
  chunks=[];left=size
  while left:
   if self.current is None:
    try:self.current=next(self.paths).open('rb')
    except StopIteration:break
   data=self.current.read(left)
   if data:chunks.append(data);left-=len(data)
   else:self.current.close();self.current=None
  return b''.join(chunks)
 def close(self):
  if self.current:self.current.close()
  super().close()

def obtain_parts(release,directory,offline):
 directory.mkdir(parents=True,exist_ok=True);paths=[]
 for item in release['parts']:
  if pathlib.PurePosixPath(item['name']).name!=item['name']:raise RuntimeError('Invalid release filename')
  path=directory/item['name'];paths.append(path)
  if path.exists() and path.stat().st_size==item['bytes'] and digest(path)==item['sha256']:continue
  if offline:raise RuntimeError('Missing or invalid offline release part: '+item['name'])
  if path.exists():path.unlink()
  print('Downloading '+item['name'],flush=True)
  if shutil.which('gh') and subprocess.run(['gh','auth','status'],capture_output=True).returncode==0:
   subprocess.run(['gh','release','download',release['tag'],'--repo',release['repository'],'--pattern',item['name'],'--dir',str(directory)],check=True)
  else:
   temporary=path.with_suffix(path.suffix+'.partial')
   try:
    with urllib.request.urlopen(item['url'],timeout=60) as src,temporary.open('wb') as dst:shutil.copyfileobj(src,dst,1024*1024)
   except urllib.error.HTTPError as e:
    raise RuntimeError('Release download returned HTTP '+str(e.code)+'. For a private repository, install GitHub CLI and run gh auth login, or use --parts-dir with downloaded release files.') from None
   temporary.replace(path)
  if path.stat().st_size!=item['bytes'] or digest(path)!=item['sha256']:raise RuntimeError('Release checksum failed: '+item['name'])
 return paths

def safe_path(value):
 path=pathlib.PurePosixPath(value)
 if not isinstance(value,str) or not path.parts or path.is_absolute() or '..' in path.parts or '\\' in value or path.as_posix()!=value:raise RuntimeError('Unsafe package path')
 return path

def copy_verified(stream,target,meta):
 target.parent.mkdir(parents=True,exist_ok=True);h=hashlib.sha256();size=0
 with target.open('xb') as out:
  while block:=stream.read(1024*1024):
   size+=len(block)
   if size>meta['bytes']:raise RuntimeError('File exceeds its declared size')
   out.write(block);h.update(block)
 if size!=meta['bytes'] or h.hexdigest()!=meta['sha256']:raise RuntimeError('File checksum failed: '+target.name)
 target.chmod(meta.get('mode',0o644))

def assemble(release,update_paths,destination,base_dir=None,base_paths=None):
 marker=destination/'.verified-release.json';identity=release['target_manifest_sha256']
 if marker.is_file():
  if json.loads(marker.read_text()).get('target_manifest_sha256')!=identity:raise RuntimeError('Existing installation kit identity differs')
  return destination/'application-kit'
 if destination.exists():raise RuntimeError('Incomplete destination exists: '+str(destination))
 staging=destination.with_name(destination.name+'.extracting')
 if staging.exists():raise RuntimeError('Interrupted extraction exists. Inspect and remove only this temporary directory before retrying: '+str(staging))
 staging.mkdir();kit=staging/'application-kit';kit.mkdir();info=None;seen=set()
 try:
  with PartsReader(update_paths) as joined,gzip.GzipFile(fileobj=joined,mode='rb') as decoded:
   with tarfile.open(fileobj=decoded,mode='r|') as archive:
    for member in archive:
     path=safe_path(member.name)
     if not member.isfile():raise RuntimeError('Update must contain regular files only')
     if info is None:
      if member.name!='update/UPDATE.json' or member.size>256*1024**2:raise RuntimeError('Update metadata must be first')
      payload=archive.extractfile(member).read()
      if hashlib.sha256(payload).hexdigest()!=release['update']['metadata_sha256']:raise RuntimeError('Update metadata checksum failed')
      info=json.loads(payload);manifest=info['target_manifest'];files=manifest['files'];reused=info['reused'];changed=set(info['changed'])
      manifest_bytes=(json.dumps(manifest,indent=2)+'\n').encode()
      if info['format']!=1 or hashlib.sha256(manifest_bytes).hexdigest()!=identity or info['target_manifest_sha256']!=identity:raise RuntimeError('Target identity differs')
      if info['baseline_archive_sha256']!=release['base']['archive_sha256']:raise RuntimeError('Wrong baseline release')
      if changed.intersection(reused) or set(files)!=(changed|set(reused)) or len(changed)!=len(info['changed']):raise RuntimeError('Invalid changed/reused file partition')
      for name,meta in files.items():
       safe_path(name)
       if not isinstance(meta['bytes'],int) or meta['bytes']<0 or not re.fullmatch('[0-9a-f]{64}',meta['sha256']) or meta.get('mode') not in [0o644,0o755]:raise RuntimeError('Invalid file metadata')
      for name in reused.values():safe_path(name)
      continue
     if path.parts[:2]!=('update','files'):raise RuntimeError('Unexpected update member')
     relative=pathlib.PurePosixPath(*path.parts[2:]).as_posix()
     if relative not in changed or relative in seen or member.size!=files[relative]['bytes']:raise RuntimeError('Unexpected or duplicate update file')
     copy_verified(archive.extractfile(member),kit/relative,files[relative]);seen.add(relative)
   while decoded.read(1024*1024):pass
  if info is None or seen!=changed:raise RuntimeError('Incomplete update archive')
  reverse={}
  for target,source in reused.items():reverse.setdefault(source,[]).append(target)
  for targets in reverse.values():
   if len({(files[t]['bytes'],files[t]['sha256']) for t in targets})!=1:raise RuntimeError('Inconsistent reused content')
  def duplicate(first,targets):
   for relative in targets[1:]:
    target=kit/relative;target.parent.mkdir(parents=True,exist_ok=True)
    if files[relative]['mode']==files[targets[0]]['mode']:os.link(first,target)
    else:shutil.copyfile(first,target);target.chmod(files[relative]['mode'])
  if base_dir is not None:
   base_dir=base_dir.expanduser().resolve()
   for source,targets in reverse.items():
    original=base_dir/source
    if not original.resolve().is_relative_to(base_dir) or not original.is_file():raise RuntimeError('Required baseline file missing: '+source)
    target=kit/targets[0]
    with original.open('rb') as stream:copy_verified(stream,target,files[targets[0]])
    duplicate(target,targets);seen.update(targets)
    if len(seen)%20000==0:print('Verified '+str(len(seen))+' assembled files',flush=True)
  else:
   if not base_paths:raise RuntimeError('Provide the original baseline parts or --base-kit')
   consumed=set()
   with PartsReader(base_paths) as joined,gzip.GzipFile(fileobj=joined,mode='rb') as decoded:
    with tarfile.open(fileobj=decoded,mode='r|') as archive:
     for member in archive:
      path=safe_path(member.name.rstrip('/'))
      if path.parts[0]!=release['base']['archive_root']:raise RuntimeError('Unexpected baseline root')
      relative=pathlib.PurePosixPath(*path.parts[1:]).as_posix()
      if relative not in reverse:continue
      if not member.isfile() or relative in consumed:raise RuntimeError('Unsafe or duplicate reused member')
      targets=reverse[relative];target=kit/targets[0]
      if member.size!=files[targets[0]]['bytes']:raise RuntimeError('Baseline file size differs')
      copy_verified(archive.extractfile(member),target,files[targets[0]]);duplicate(target,targets);seen.update(targets);consumed.add(relative)
    while decoded.read(1024*1024):pass
   if consumed!=set(reverse):raise RuntimeError('Baseline does not contain all required files')
  if seen!=set(files):raise RuntimeError('Assembled installation is incomplete')
  (kit/'FILE-MANIFEST.json').write_bytes(manifest_bytes)
  (staging/'.verified-release.json').write_text(json.dumps({'target_manifest_sha256':identity})+'\n');staging.replace(destination)
 except BaseException:
  shutil.rmtree(staging,ignore_errors=True);raise
 return destination/'application-kit'

def main():
 if sys.version_info<(3,11):raise RuntimeError('Python 3.11 or newer is required')
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('action',choices=['prepare','install','start','stop','status','info','backup','restore'])
 parser.add_argument('--instance');parser.add_argument('--port',type=int);parser.add_argument('--origin');parser.add_argument('--admin-email')
 parser.add_argument('--cache-dir',type=pathlib.Path,default=pathlib.Path.home()/'.cache/ikb0l-apps',help='Shared immutable kit/download cache, reused by all five apps')
 parser.add_argument('--base-kit',type=pathlib.Path,help='Reuse an existing extracted 2026-11-17 deployment-kit without downloading its archive')
 parser.add_argument('--parts-dir',type=pathlib.Path,help='Offline directory containing the update parts and, unless --base-kit is set, the original baseline parts')
 parser.add_argument('--backup-dir',type=pathlib.Path);parser.add_argument('--from-backup',type=pathlib.Path)
 args=parser.parse_args();project=json.loads((ROOT/'project.json').read_text());release=json.loads((ROOT/'distribution.json').read_text())
 if release['kind']!='base-plus-update-v1' or project['internal_app'] not in release['apps']:raise RuntimeError('Release does not support this project')
 if not re.fullmatch('[0-9a-f]{64}',release['target_manifest_sha256']):raise RuntimeError('Invalid release identity')
 instance=args.instance or project['slug']+'-local'
 if not re.fullmatch('[a-z][a-z0-9-]{2,50}',instance):raise RuntimeError('Use a lowercase instance name with letters, digits and hyphens')
 state_root=ROOT/'.local/installations';state_file=state_root/instance/'state.json'
 if args.action=='info':
  print('Instance: '+instance+'\nPrivate settings: '+str(state_file.parent/'installation.env')+'\nShared cache: '+str(args.cache_dir.expanduser().resolve()));return
 if args.action in ['start','stop','status','backup'] and not state_file.exists():raise RuntimeError('Install this instance first')
 if args.action!='prepare' and subprocess.run(['docker','info'],capture_output=True).returncode:raise RuntimeError('Docker Engine is unavailable or your user cannot access it')
 if state_file.exists():
  state=json.loads(state_file.read_text())
  if state['app']!=project['internal_app']:raise RuntimeError('Instance belongs to another app')
  kit=pathlib.Path(state['kit_root'])
 else:
  cache=args.cache_dir.expanduser().resolve();cache.mkdir(parents=True,exist_ok=True);lock=(cache/'.assembly.lock').open('a');fcntl.flock(lock,fcntl.LOCK_EX)
  destination=cache/('kit-'+release['target_manifest_sha256'][:16]);marker=destination/'.verified-release.json'
  if marker.is_file():kit=assemble(release,[],destination)
  else:
   needed=release['unpacked_bytes']+1024**3
   if not args.parts_dir:
    downloads=cache/'downloads'
    groups=[release['update']]+([] if args.base_kit is not None else [release['base']])
    needed+=sum(p['bytes'] for group in groups for p in group['parts'] if not (downloads/p['name']).exists())
   if shutil.disk_usage(cache).free<needed:raise RuntimeError('Insufficient free space for the required downloads and assembled installation kit')
   parts=args.parts_dir or cache/'downloads';update_paths=obtain_parts(release['update'],parts,bool(args.parts_dir));base_paths=None
   if args.base_kit is None:base_paths=obtain_parts(release['base'],parts,bool(args.parts_dir))
   kit=assemble(release,update_paths,destination,base_dir=args.base_kit,base_paths=base_paths)
  fcntl.flock(lock,fcntl.LOCK_UN);lock.close()
 if args.action=='prepare':print('Verified shared installation kit: '+str(kit));return
 command=[sys.executable,str(kit/'scripts/manage.py'),'restore-backup' if args.action=='restore' else args.action,'--app',project['internal_app'],'--instance',instance,'--state-root',str(state_root)]
 for flag,value in [('--port',args.port),('--origin',args.origin),('--admin-email',args.admin_email),('--backup-root',args.backup_dir),('--from-backup',args.from_backup)]:
  if value is not None:command.extend([flag,str(value)])
 subprocess.run(command,check=True);print('Private installation settings: '+str(state_file.parent/'installation.env'))
if __name__=='__main__':
 try:main()
 except (RuntimeError,subprocess.CalledProcessError,FileNotFoundError) as error:raise SystemExit(str(error))
