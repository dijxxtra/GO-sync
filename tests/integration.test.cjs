const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const C=require('../src/core');
const text=s=>new TextEncoder().encode(s).buffer,decode=b=>new TextDecoder().decode(b);
class TFile{constructor(path,data){this.path=path;this.data=data.slice(0);this.stat={size:data.byteLength};}}
class TFolder{constructor(path){this.path=path;this.children=[];}}
class FakeVault{
  constructor(){this.map=new Map([['/',new TFolder('/')]]);}
  getName(){return 'Test';}
  getAllLoadedFiles(){return [...this.map.values()];}
  getAbstractFileByPath(p){return this.map.get(p)||null;}
  async createFolder(p){if(this.map.has(p))throw Error('already exists');const f=new TFolder(p);this.map.set(p,f);return f;}
  async createBinary(p,b){if(this.map.has(p))throw Error('already exists');const f=new TFile(p,b);this.map.set(p,f);return f;}
  async readBinary(f){return f.data.slice(0);}
  async trash(f,system){assert.equal(system,false);assert.equal(this.map.get(f.path),f);this.map.delete(f.path);this.map.set('.trash/'+f.path,new TFile('.trash/'+f.path,f.data));}
  async modifyBinary(f,b){f.data=b.slice(0);f.stat.size=b.byteLength;}
}
class FakePlugin{async saveData(x){this.saved=structuredClone(x);}}
class FakeNotice{constructor(m){this.message=m;}}
function world(){
  const repo={id:101,name:'notes',full_name:'owner/notes',owner:{login:'owner'},private:true,visibility:'private',default_branch:'main',permissions:{push:true}};
  const installation={id:20,repository_selection:'selected',permissions:{contents:'write'},suspended_at:null};
  const blobs=new Map(),trees=new Map(),commits=new Map(),calls=[];
  let seq=100,head,initialized=false,commitCount=0,raceOnPatch=false,truncated=false,staleOnPatch=false,staleHead=null;
  const obj=()=>String(++seq).padStart(40,'0');
  async function addBlob(b){const sha=await C.gitHash(b);blobs.set(sha,b.slice(0));return sha;}
  async function init(){
    if(initialized)return;initialized=true;
    const sha=await addBlob(text('README'));
    const tree=obj();trees.set(tree,new Map([['README.md',{sha,size:6,type:'blob',mode:'100644'}]]));head=obj();commits.set(head,{sha:head,tree:{sha:tree},parents:[]});
  }
  const response=(status,json)=>({status,json,headers:{}});
  function treeView(map){
    const out=[],folders=new Set();
    for(const [path,f] of map){
      let dir='';for(const part of path.split('/').slice(0,-1)){dir=dir?dir+'/'+part:part;folders.add(dir);}
      out.push({path,...f});
    }
    for(const p of folders)out.push({path:p,mode:'040000',type:'tree',sha:'1'.repeat(40)});
    return out;
  }
  async function requestUrl(req){
    await init();const u=new URL(req.url),p=decodeURIComponent(u.pathname),method=req.method||'GET';calls.push({p,method,body:req.body,nonce:u.searchParams.get('_go_sync_read')});
    assert.equal(u.hostname,'api.github.com');assert.equal(req.headers.Authorization,'Bearer mock-access');
    if(p==='/user')return response(200,{id:5,login:'owner'});
    if(p==='/user/installations')return response(200,{total_count:1,installations:[installation]});
    if(p==='/user/installations/20/repositories')return response(200,{total_count:1,repositories:[repo]});
    if(p==='/repos/owner/notes')return response(200,repo);
    const sub=p.replace('/repos/owner/notes','');
    if(sub==='/git/ref/heads/main'){const current=staleHead||head;staleHead=null;return response(200,{ref:'refs/heads/main',object:{type:'commit',sha:current}});}
    if(sub.startsWith('/git/commits/')&&method==='GET')return response(200,commits.get(sub.split('/').pop()));
    if(sub.startsWith('/git/trees/')&&method==='GET'){const m=trees.get(sub.split('/').pop());return response(200,{truncated,tree:treeView(m)});}
    if(sub.startsWith('/git/blobs/')&&method==='GET'){const sha=sub.split('/').pop(),b=blobs.get(sha);return response(200,{sha,size:b.byteLength,encoding:'base64',content:C.toBase64(b)});}
    if(sub==='/git/blobs'&&method==='POST'){const j=JSON.parse(req.body);assert.equal(j.encoding,'base64');const sha=await addBlob(C.fromBase64(j.content));return response(201,{sha});}
    if(sub==='/git/trees'&&method==='POST'){
      const j=JSON.parse(req.body),m=new Map(trees.get(j.base_tree));
      for(const row of j.tree){assert.ok(row.path.startsWith('Vault/'));assert.equal(row.mode,'100644');assert.equal(row.type,'blob');if(row.sha===null){assert.ok(m.has(row.path));m.delete(row.path);continue;}assert.ok(blobs.has(row.sha));m.set(row.path,{sha:row.sha,size:blobs.get(row.sha).byteLength,mode:row.mode,type:row.type});}
      const sha=obj();trees.set(sha,m);return response(201,{sha});
    }
    if(sub==='/git/commits'&&method==='POST'){const j=JSON.parse(req.body),sha=obj();assert.ok(trees.has(j.tree));assert.equal(j.parents.length,1);commits.set(sha,{sha,tree:{sha:j.tree},parents:j.parents});return response(201,{sha});}
    if(sub==='/git/refs/heads/main'&&method==='PATCH'){
      const j=JSON.parse(req.body);assert.equal(j.force,false);
      if(raceOnPatch){const competing=obj();commits.set(competing,{sha:competing,tree:commits.get(head).tree,parents:[head]});head=competing;}
      if(commits.get(j.sha)?.parents[0]!==head)return response(422,{message:'not fast-forward'});
      if(staleOnPatch)staleHead=head;head=j.sha;commitCount++;return response(200,{object:{sha:head}});
    }
    throw Error('Unsupported request '+method+' '+p);
  }
  const obsidian={Plugin:FakePlugin,PluginSettingTab:class{},Setting:class{},Modal:class{},Notice:FakeNotice,TFile,TFolder,requestUrl};
  const mod={exports:{}},source=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
  new Function('require','module','exports',source)(x=>{assert.equal(x,'obsidian');return obsidian;},mod,mod.exports);
  async function device(){
    await init();const p=new mod.exports();const values=new Map();
    p.app={vault:new FakeVault(),secretStorage:{getSecret:k=>values.get(k)||null,setSecret:(k,v)=>values.set(k,v)}};
    p.settings={clientId:'Iv1.123456789',appSlug:'mock-app',userId:5,login:'owner',repoId:101,repoName:'owner/notes',branch:'main',baseline:[],baselineScope:'',readyScope:'',automatic:false};
    p.storeBundle({clientId:p.effectiveClientId(),access:'mock-access',refresh:'mock-refresh',expiresAt:Date.now()+3600000,refreshExpiresAt:Date.now()+10000000});
    p.alive=true;p.busy=false;p.authState=null;return p;
  }
  return {device,repo,installation,calls,get commitCount(){return commitCount;},get head(){return head;},get tree(){return trees.get(commits.get(head).tree.sha);},race:()=>{raceOnPatch=true;},stale:()=>{staleOnPatch=true;},truncate:()=>{truncated=true;}};
}
async function sync(p){const s=await p.snapshot();await p.execute(s,false);return s;}
async function file(p,name){return decode(await p.app.vault.readBinary(p.app.vault.getAbstractFileByPath(name)));}
test('two devices, single commit for multiple files, binary, edits, conflict and resolution',async()=>{
  const w=world(),a=await w.device(),b=await w.device();
  await a.app.vault.createFolder('Сети');
  await a.app.vault.createBinary('Сети/IP.md',text('first'));
  await a.app.vault.createBinary('diagram.png',new Uint8Array([0,255,1,128,42]).buffer);
  await sync(a);assert.equal(w.commitCount,1);assert.ok(w.tree.has('README.md'));assert.ok(w.tree.has('Vault/Сети/IP.md'));
  await sync(b);assert.equal(await file(b,'Сети/IP.md'),'first');assert.deepEqual(new Uint8Array(await b.app.vault.readBinary(b.app.vault.getAbstractFileByPath('diagram.png'))),new Uint8Array([0,255,1,128,42]));assert.equal(w.commitCount,1);
  await b.app.vault.modifyBinary(b.app.vault.getAbstractFileByPath('Сети/IP.md'),text('second'));await sync(b);await sync(a);assert.equal(await file(a,'Сети/IP.md'),'second');
  await a.app.vault.modifyBinary(a.app.vault.getAbstractFileByPath('Сети/IP.md'),text('A'));
  await b.app.vault.modifyBinary(b.app.vault.getAbstractFileByPath('Сети/IP.md'),text('B'));
  await sync(a);const prev=w.commitCount,c=await sync(b);assert.equal(c.actions.find(x=>x.path==='Сети/IP.md').kind,'conflict');assert.equal(w.commitCount,prev);assert.equal(await file(b,'Сети/IP.md'),'B');
  const backup=[...b.app.vault.map.keys()].find(x=>x.includes('remote-conflict-'));assert.ok(backup);assert.equal(await file(b,backup),'A');
  const resolve=await b.snapshot();await b.apply(resolve,new Map([['Сети/IP.md','upload']]));await sync(a);assert.equal(await file(a,'Сети/IP.md'),'B');
  b.app.vault.map.delete('Сети/IP.md');const missing=await sync(b);assert.equal(missing.actions.find(x=>x.path==='Сети/IP.md').kind,'delete-remote');assert.equal(b.app.vault.getAbstractFileByPath('Сети/IP.md'),null);assert.equal(w.tree.has('Vault/'+'Сети/IP.md'),false);await sync(a);assert.equal(a.app.vault.getAbstractFileByPath('Сети/IP.md'),null);
  assert.ok(w.calls.filter(x=>x.method==='PATCH').every(x=>JSON.parse(x.body).force===false));
  assert.equal(w.calls.some(x=>x.method==='DELETE'),false);
});
test('public repo and all-repository installation refused before writes',async()=>{
  const w=world(),p=await w.device();await p.app.vault.createBinary('note.md',text('secret'));
  w.repo.private=false;w.repo.visibility='public';await assert.rejects(p.snapshot(),/приватных/);
  w.repo.private=true;w.repo.visibility='private';w.installation.repository_selection='all';await assert.rejects(p.snapshot(),/приватных/);
  assert.equal(w.calls.some(x=>['POST','PATCH','DELETE'].includes(x.method)),false);
});
test('remote tree truncation fails closed',async()=>{
  const w=world(),p=await w.device();w.truncate();await assert.rejects(p.snapshot(),/неполное дерево/);
});
test('branch race rejects ref update; another commit not overwritten and baseline unchanged',async()=>{
  const w=world(),p=await w.device();await p.app.vault.createBinary('note.md',text('a'));const original=w.head;
  w.race();await assert.rejects(sync(p),/GitHub отклонил изменение/);assert.notEqual(w.head,original);assert.equal(w.commitCount,0);assert.equal(w.tree.has('Vault/note.md'),false);assert.deepEqual(p.settings.baseline,[]);
});
test('stale preview rejects local changes and no commit is written',async()=>{
  const w=world(),p=await w.device();await p.app.vault.createBinary('note.md',text('a'));const s=await p.snapshot();await p.app.vault.modifyBinary(p.app.vault.getAbstractFileByPath('note.md'),text('b'));await p.apply(s);assert.match(p.status,/изменились после предпросмотра/);assert.equal(w.commitCount,0);
});
test('repo visibility changes after preview: apply rejected',async()=>{
  const w=world(),p=await w.device();await p.app.vault.createBinary('note.md',text('a'));const s=await p.snapshot();w.repo.private=false;w.repo.visibility='public';await p.apply(s);assert.match(p.status,/приватных/);assert.equal(w.commitCount,0);
});
test('token stored as secret, not in settings',async()=>{
  const w=world(),p=await w.device();await p.saveSettings();assert.equal(JSON.stringify(p.saved).includes('mock-refresh'),false);assert.equal(JSON.stringify(p.saved).includes('mock-access'),false);
});


test('successful ref update tolerates one stale read without another commit',async()=>{const w=world(),p=await w.device();await p.app.vault.createBinary('note.md',text('fresh'));w.stale();await sync(p);assert.equal(w.commitCount,1);assert.equal(await file(p,'note.md'),'fresh');assert.ok(w.tree.has('Vault/note.md'));const reads=w.calls.filter(x=>x.method==='GET');assert.ok(reads.every(x=>x.nonce));assert.equal(new Set(reads.map(x=>x.nonce)).size,reads.length);});

test('deletions propagate both ways with independent recoverable backups and no resurrection',async()=>{
 const w=world(),a=await w.device(),b=await w.device();
 await a.app.vault.createBinary('first.md',text('first'));
 await a.app.vault.createBinary('second.md',text('second'));
 await sync(a);await sync(b);
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('first.md'),false);
 await b.app.vault.trash(b.app.vault.getAbstractFileByPath('second.md'),false);
 await sync(a);const p=await sync(b);assert.equal(p.actions.find(x=>x.path==='first.md').kind,'delete-local');
 await sync(a);assert.equal(w.tree.has('README.md'),true);
 for(const d of [a,b])for(const f of ['first.md','second.md'])assert.equal(d.app.vault.getAbstractFileByPath(f),null);
 assert.equal(w.tree.has('Vault/first.md'),false);assert.equal(w.tree.has('Vault/second.md'),false);
 for(const d of [a,b]){const backups=[...d.app.vault.map.keys()].filter(x=>x.startsWith('GO Sync Backups/')&&x.includes('-deleted-'));assert.equal(backups.length,2);assert.deepEqual((await d.snapshot()).actions,[]);}
 assert.equal(w.calls.filter(x=>x.method==='PATCH').every(x=>JSON.parse(x.body).force===false),true);
});
test('delete-vs-edit never deletes changed survivor, explicit restoration works',async()=>{
 const w=world(),a=await w.device(),b=await w.device();
 await a.app.vault.createBinary('note.md',text('base'));await sync(a);await sync(b);
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 await b.app.vault.modifyBinary(b.app.vault.getAbstractFileByPath('note.md'),text('edited'));await sync(b);
 const plan=await a.snapshot();assert.equal(plan.actions.find(x=>x.path==='note.md').kind,'missing');await a.execute(plan,false);
 assert.equal(a.app.vault.getAbstractFileByPath('note.md'),null);assert.ok(w.tree.has('Vault/note.md'));
 await a.apply(await a.snapshot(),new Map([['note.md','download']]));assert.equal(await file(a,'note.md'),'edited');
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);await sync(a);
 await b.app.vault.modifyBinary(b.app.vault.getAbstractFileByPath('note.md'),text('new local'));
 const reverse=await b.snapshot();assert.equal(reverse.actions.find(x=>x.path==='note.md').kind,'missing');await b.execute(reverse,false);
 assert.equal(await file(b,'note.md'),'new local');assert.equal(w.tree.has('Vault/note.md'),false);
});
test('skip, restore and stale deletion previews preserve content',async()=>{
 const w=world(),a=await w.device(),b=await w.device();
 await a.app.vault.createBinary('note.md',text('a'));await sync(a);await sync(b);
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 await a.apply(await a.snapshot(),new Map([['note.md','skip']]));assert.ok(w.tree.has('Vault/note.md'));
 await a.apply(await a.snapshot(),new Map([['note.md','download']]));assert.equal(await file(a,'note.md'),'a');
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 const old=await a.snapshot();await a.app.vault.createBinary('note.md',text('recreated'));
 await a.apply(old);assert.ok(w.tree.has('Vault/note.md'));assert.equal(await file(a,'note.md'),'recreated');
});
test('auto deletion opt-in only, remote race keeps baseline and backup',async()=>{
 const w=world(),a=await w.device();await a.app.vault.createBinary('note.md',text('a'));await sync(a);
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 a.settings.automatic=true;await a.auto();assert.ok(w.tree.has('Vault/note.md'));assert.equal(a.settings.automatic,false);
 a.settings.automatic=true;a.settings.automaticDeletes=true;w.race();await a.auto();
 assert.ok(w.tree.has('Vault/note.md'));assert.equal(a.settings.baseline.length,1);
 assert.equal([...a.app.vault.map.keys()].some(x=>x.includes('remote-deleted-')),true);
});

test('verified backup is mandatory before either deletion',async()=>{
 const w=world(),a=await w.device(),b=await w.device();
 await a.app.vault.createBinary('note.md',text('a'));await sync(a);await sync(b);
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 const old=a.app.vault.createBinary.bind(a.app.vault);
 a.app.vault.createBinary=async(p,x)=>{if(p.startsWith('GO Sync Backups/'))throw Error('backup failed');return old(p,x);};
 await assert.rejects(sync(a),/backup failed/);assert.ok(w.tree.has('Vault/note.md'));assert.equal(a.settings.baseline.length,1);
 a.app.vault.createBinary=old;await sync(a);
 const bOld=b.app.vault.createBinary.bind(b.app.vault);
 b.app.vault.createBinary=async(p,x)=>bOld(p,p.startsWith('GO Sync Backups/')?text('corrupt'):x);
 await assert.rejects(sync(b));assert.equal(await file(b,'note.md'),'a');assert.equal(b.settings.baseline.length,1);
});
test('opt-in automatic deletion succeeds, leaving backup and clean next plan',async()=>{
 const w=world(),a=await w.device(),b=await w.device();
 await a.app.vault.createBinary('note.md',text('a'));await sync(a);await sync(b);
 a.settings.automatic=true;a.settings.automaticDeletes=true;b.settings.automatic=true;b.settings.automaticDeletes=true;
 await a.app.vault.trash(a.app.vault.getAbstractFileByPath('note.md'),false);
 await a.auto();assert.equal(w.tree.has('Vault/note.md'),false);assert.equal(a.settings.automatic,true);
 await b.auto();assert.equal(b.app.vault.getAbstractFileByPath('note.md'),null);assert.equal(b.settings.automatic,true);
 assert.deepEqual((await b.snapshot()).actions,[]);
});
test('a different device with a fresh empty vault downloads rather than deletes',async()=>{
 const w=world(),a=await w.device(),fresh=await w.device();
 await a.app.vault.createBinary('note.md',text('a'));await sync(a);
 const s=await fresh.snapshot();assert.equal(s.actions[0].kind,'download');await fresh.execute(s,false);assert.equal(await file(fresh,'note.md'),'a');
});
