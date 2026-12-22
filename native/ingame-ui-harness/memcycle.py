# memcycle.py <folder> <label> <seconds> KEY=VALUE... : starts the DLSS window there and samples THIS process:
# graphics memory (dedicated, shared), private bytes, handles, every 2 s. Developer only.
# NOFUSION=1 leaves Fusion Engine out; EXE=<name>; LOADER=winmm.dll and FRAMES=<n> for the Vulkan window; INI_<Section>_<Key>=value goes to Fusion.ini
import sys,os,subprocess,time,ctypes as C,ctypes.wintypes as W,glob
folder,label,secs=sys.argv[1],sys.argv[2],int(sys.argv[3]); kv=dict(a.split('=',1) for a in sys.argv[4:])
t=subprocess.run(['tasklist','/FO','CSV','/NH'],capture_output=True,text=True).stdout
if any(x in t for x in('X-Plane.exe','FlightSimulator','DCS.exe')): sys.exit('game running')
os.chdir(folder)
for p in glob.glob('*.dmp')+glob.glob('OptiShade/*.dmp')+glob.glob('OptiShade/*.log'): os.remove(p)
ini={'Plugins':{'LoadReShade':'false','LoadAsiPlugins':'false','Path':r'OptiShade\Plugins'},'Menu':{'ShortcutKey':'-1','DisableSplash':'true'},'Log':{'LogToFile':'true','LogLevel':'2','LogFileName':r'OptiShade\Fusion.log'},'FrameGen':{'Enabled':'false','FGInput':'nofg','FGOutput':'nofg'},'DlssNr':{'Enabled':'false','CoolTarget':'0','Passes':'1','WhitePointSource':'3','FeedStandsBy':'true','MemoryGuard':'false'},'Hotfix':{'CheckForUpdate':'false'},'Libraries':{'NvngxFeaturePath':r'OptiShade\NVIDIA','XeSSPath':r'OptiShade\Upscalers','XeFGPath':r'OptiShade\Upscalers','XeLLPath':r'OptiShade\Upscalers'}}
env=dict(os.environ)
for k,v in kv.items():
    if k.startswith('INI_'): _,s,n=k.split('_',2); ini.setdefault(s,{})[n]=v
    elif k not in('NOFUSION','EXE','FUSION','LOADER','FRAMES'): env['OPTISHADE_TEST_'+k]=v
open('OptiShade/Fusion.ini','w').write(''.join(f'[{s}]\n'+''.join(f'{a}={b}\n' for a,b in d.items()) for s,d in ini.items()))
loader=kv.get('LOADER','dxgi.dll')
for f in('dxgi.dll','winmm.dll'):
    if os.path.exists(f): os.remove(f)
if 'NOFUSION' not in kv:
    src=kv.get('FUSION','../../runtime-builds/upscaling-runtime/64/OptiShadeFusion.dll'); open(loader,'wb').write(open(src,'rb').read())
env.setdefault('OPTISHADE_TEST_SIZE','2560x1440'); env.setdefault('OPTISHADE_TEST_LOAD','20'); env.setdefault('OPTISHADE_TEST_FPS','60'); env.setdefault('OPTISHADE_TEST_TEARING','1'); env.setdefault('OPTISHADE_TEST_PAN','4'); env['OPTISHADE_TEST_SECONDS']=str(secs)
out=open(f'mc-{label}.txt','w'); p=subprocess.Popen([os.path.abspath(kv.get('EXE','OptiShadeFusionTest12Dlss.exe')),kv.get('FRAMES','1000000')]+([] if 'Test11' in kv.get('EXE','') else ['-']),stdout=out,stderr=out,env=env)
pdh=C.WinDLL('pdh'); q=C.c_void_p(); pdh.PdhOpenQueryW(None,0,C.byref(q))
class V(C.Structure): _fields_=[('st',W.DWORD),('pad',W.DWORD),('v',C.c_longlong)]
class IT(C.Structure): _fields_=[('n',W.LPWSTR),('v',V)]
cs=[]
time.sleep(3)
for n in('Dedicated Usage','Shared Usage'):
    c=C.c_void_p(); pdh.PdhAddEnglishCounterW(q,f'\\GPU Process Memory(pid_{p.pid}_*)\\{n}',0,C.byref(c)); cs.append(c)
def cnt(c):
    sz=W.DWORD(0);num=W.DWORD(0); pdh.PdhGetFormattedCounterArrayW(c,0x400,C.byref(sz),C.byref(num),None)
    if not sz.value: return -1
    b=C.create_string_buffer(sz.value)
    if pdh.PdhGetFormattedCounterArrayW(c,0x400,C.byref(sz),C.byref(num),b): return -1
    return sum(x.v.v for x in C.cast(b,C.POINTER(IT*num.value)).contents)>>20
class PM(C.Structure): _fields_=[('cb',W.DWORD),('pf',W.DWORD)]+[(f'x{i}',C.c_size_t) for i in range(8)]+[('priv',C.c_size_t)]
k=C.WinDLL('kernel32'); h=k.OpenProcess; h.restype=W.HANDLE; H=h(0x1410,False,p.pid); k.K32GetProcessMemoryInfo.argtypes=[W.HANDLE,C.c_void_p,W.DWORD]; k.GetProcessHandleCount.argtypes=[W.HANDLE,C.POINTER(W.DWORD)]
rows=[]; t0=time.time()
while p.poll() is None and time.time()-t0<secs+25:
    pdh.PdhCollectQueryData(q); m=PM(); m.cb=C.sizeof(m); k.K32GetProcessMemoryInfo(H,C.byref(m),m.cb); n=W.DWORD(); k.GetProcessHandleCount(H,C.byref(n))
    r=(round(time.time()-t0+3),cnt(cs[0]),cnt(cs[1]),m.priv>>20,n.value)
    if r[1]>0 and r[3]>0: rows.append(r)
    time.sleep(2)
if p.poll() is None: p.kill(); print(label,'HUNG, stopped')
rows=[r for r in rows if r[0]<secs]
def sl(i):
    x=[r for r in rows if r[0]>=secs*.35]; n=len(x)
    if n<4: return 0
    mx=sum(r[0] for r in x)/n; my=sum(r[i] for r in x)/n
    return sum((r[0]-mx)*(r[i]-my) for r in x)/max(1e-9,sum((r[0]-mx)**2 for r in x))*60
dm=glob.glob('*.dmp')+glob.glob('OptiShade/*.dmp')
print(f"{label:22} exit {p.returncode} | per minute: VRAM {sl(1):+7.0f} MB shared {sl(2):+6.0f} RAM {sl(3):+6.0f} MB handles {sl(4):+6.0f} | VRAM {' '.join(str(r[1]) for r in rows[::max(1,len(rows)//14)])} | RAM {' '.join(str(r[3]) for r in rows[::max(1,len(rows)//10)])} | h {' '.join(str(r[4]) for r in rows[::9])} {'DUMP '+str(dm) if dm else ''}")
