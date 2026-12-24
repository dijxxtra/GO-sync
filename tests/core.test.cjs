const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/core');
const D=require('../src/device');
const m=(...x)=>new Map(x),e=hash=>({hash});
const pick=(l,r,b,blocked)=>C.plan(l,r,b,blocked).find(x=>x.path==='note.md').kind;
test('new files and one-sided changes',()=>{
  assert.equal(pick(m(['note.md',e('a')]),m(),m()),'upload');
  assert.equal(pick(m(),m(['note.md',e('b')]),m()),'download');
  assert.equal(pick(m(['note.md',e('new')]),m(['note.md',e('old')]),m(['note.md','old'])),'upload');
  assert.equal(pick(m(['note.md',e('old')]),m(['note.md',e('new')]),m(['note.md','old'])),'download');
});
test('conflicts not silently overwritten',()=>{
  assert.equal(pick(m(['note.md',e('a')]),m(['note.md',e('b')]),m()),'conflict');
  assert.equal(pick(m(['note.md',e('a')]),m(['note.md',e('b')]),m(['note.md','old'])),'conflict');
  assert.equal(pick(m(['note.md',e('a')]),m(['note.md',e('a')]),m()),'same');
});
test('safe bidirectional deletion and delete-vs-edit conflict',()=>{
  assert.equal(pick(m(),m(['note.md',e('b')]),m(['note.md','b'])),'delete-remote');
  assert.equal(pick(m(['note.md',e('b')]),m(),m(['note.md','old'])),'missing');
  assert.equal(pick(m(['note.md',e('b')]),m(),m(['note.md','b'])),'delete-local');
  assert.equal(pick(m(),m(['note.md',e('b')]),m(['note.md','old'])),'missing');
  assert.equal(pick(m(),m(),m(['note.md','old'])),'forget');
});
test('large/unsupported collision blocked',()=>assert.equal(pick(m(['note.md',e('a')]),m(),m(),new Set(['note.md'])),'blocked'));
test('unsafe file names, secrets and collision rejection',()=>{
  for(const x of ['../x.md','/x.md','a/../x.md','NUL.md','a\\b.md','a?b.md','a. /b.md'])assert.equal(C.safePath(x),false,x);
  for(const x of ['.obsidian/data.json','.git/x.md','GO Sync Backups/a.md','video.mp4'])assert.equal(C.supported(x),false,x);
  assert.throws(()=>C.plan(m(['A.md',e('a')]),m(['a.md',e('a')]),m()),/Unicode/);
  const a=new Map(),b=new Map();C.addPath(a,'A.md','folder');C.addPath(b,'A.md','file');assert.throws(()=>C.assertTreeCompatible(a,b),/Несовместимые/);
});
test('Git object hash matches official Git blob example, and base64 binary roundtrip',async()=>{
  const bytes=new TextEncoder().encode('hello world\n').buffer;assert.equal(await C.gitHash(bytes),'3b18e512dba79e4c8300dd08aeb37f8e728b8dad');
  const data=new Uint8Array([0,255,1,128,13,10,65]);assert.deepEqual(new Uint8Array(C.fromBase64(C.toBase64(data.buffer))),data);
  assert.throws(()=>C.fromBase64('bad!'),/Base64/);
});
test('baseline and backup safe',()=>{
 const b=C.baselineFrom([['a.md','a'.repeat(40)],['../bad.md','a'.repeat(40)],['z.md','bad']]);assert.equal(b.size,1);
 const name=C.backupPath('Сети/IP.md','b'.repeat(40),'remote-before');assert.equal(C.supported(name),false);
});
test('device flow requests no client secret and obeys polling delay and slow_down',async()=>{
  let t=1000,calls=[],responses=[{device_code:'device',user_code:'ABCD-EFGH',verification_uri:D.VERIFY_URL,expires_in:900,interval:5},{error:'authorization_pending'},{error:'slow_down'},{access_token:'access',refresh_token:'refresh',expires_in:28800,refresh_token_expires_in:15724800,scope:''}];
  const req=async x=>{calls.push(x);return {status:200,json:responses.shift()};};
  const s=await D.requestDevice(req,'Iv1.123456789',()=>t);assert.equal(calls.length,1);assert.equal(new URLSearchParams(calls[0].body).has('client_secret'),false);
  assert.equal((await D.pollDevice(req,s,()=>t)).kind,'wait');assert.equal(calls.length,1);
  t=6000;assert.equal((await D.pollDevice(req,s,()=>t)).kind,'wait');
  t=11000;assert.equal((await D.pollDevice(req,s,()=>t)).kind,'wait');assert.equal(s.interval,10000);
  t=18000;assert.equal((await D.pollDevice(req,s,()=>t)).kind,'wait');assert.equal(calls.length,3);
  t=21000;const ready=await D.pollDevice(req,s,()=>t);assert.equal(ready.kind,'authorized');assert.equal(ready.bundle.refresh,'refresh');
  assert.equal(new URLSearchParams(calls[3].body).get('grant_type'),D.GRANT);assert.equal(new URLSearchParams(calls[3].body).has('client_secret'),false);
});
test('device expires, errors, bad verification url and broad scope refused',async()=>{
  const req=async()=>({status:200,json:{device_code:'x',user_code:'ABCD-EFGH',verification_uri:'https://evil.example/login/device',expires_in:900,interval:5}});
  await assert.rejects(D.requestDevice(req,'Iv1.123456789'),/Некорректный/);
  const s={expiresAt:10,nextPollAt:0,interval:5,clientId:'Iv1.123456789',deviceCode:'d'};
  assert.equal((await D.pollDevice(req,s,()=>11)).kind,'expired');
  assert.throws(()=>D.tokenBundle({access_token:'a',refresh_token:'b',expires_in:100,refresh_token_expires_in:200,scope:'repo'}),/scope/);
});
test('refresh rotates without client secret',async()=>{
  const old={refresh:'old',refreshExpiresAt:5000};
  const req=async x=>{const fields=new URLSearchParams(x.body);assert.equal(fields.get('refresh_token'),'old');assert.equal(fields.has('client_secret'),false);return {status:200,json:{access_token:'new-access',refresh_token:'new-refresh',expires_in:28800,refresh_token_expires_in:15724800,scope:''}};};
  const b=await D.refresh(req,'Iv1.123456789',old,()=>1000);assert.equal(b.refresh,'new-refresh');
  await assert.rejects(D.refresh(req,'Iv1.123456789',old,()=>6000),/истёк/);
});


test('automatic deletion must be opted in and bulk deletes require preview',()=>{
 const del=n=>Array.from({length:n},()=>({kind:'delete-local'}));
 assert.equal(C.autoDeletionSafe(del(1),{size:20},false),false);
 assert.equal(C.autoDeletionSafe(del(1),{size:20},true),true);
 assert.equal(C.autoDeletionSafe(del(11),{size:100},true),false);
 assert.equal(C.autoDeletionSafe(del(5),{size:6},true),false);
 assert.equal(C.autoDeletionSafe([],new Map(),false),true);
});
