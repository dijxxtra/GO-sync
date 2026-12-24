'use strict';
const LIMIT=5*1024*1024,MAX_FILES=10000,MAX_CHANGES=500,BACKUPS='GO Sync Backups',PREFIX='Vault/';
const HASH=/^[a-f0-9]{40}$/;
const ALLOWED=new Set(['md','markdown','txt','canvas','base','png','jpg','jpeg','gif','webp','avif','svg','bmp','ico','pdf','csv','json','excalidraw']);
function segmentOK(s){return typeof s==='string'&&s.length>0&&s.length<=180&&s!=='.'&&s!=='..'&&!/[<>:"/\\|?*\u0000-\u001f]/u.test(s)&&!/[ .]$/u.test(s)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s);}
function key(p){return p.normalize('NFC').toLowerCase();}
function ignored(path){return path.split('/').some(s=>s.startsWith('.')||key(s)===key(BACKUPS)||/^(?:node_modules|desktop\.ini|thumbs\.db)$/i.test(s)||/\.gosync-conflict-/i.test(s));}
function safePath(p){return typeof p==='string'&&p.length<=1000&&p.split('/').every(segmentOK);}
function supported(p){return safePath(p)&&!ignored(p)&&ALLOWED.has(p.split('.').pop().toLowerCase());}
function bytesOK(n){return Number.isSafeInteger(n)&&n>=0&&n<=LIMIT;}
function parentName(p){const i=p.lastIndexOf('/');return i<0?['',p]:[p.slice(0,i),p.slice(i+1)];}
function fail(m){throw new Error(m);}
function addPath(map,p,type){
  if(!safePath(p))fail('Недопустимый путь: '+p);const k=key(p),old=map.get(k);
  if(old)fail('Дублирующийся или несовместимый путь: '+old.path+' / '+p);
  map.set(k,{path:p,type});
}
function assertTreeCompatible(a,b){for(const [k,x] of a){const y=b.get(k);if(y&&(x.path!==y.path||x.type!==y.type))fail('Несовместимые имена или типы: '+x.path+' / '+y.path);}}
function plan(local,remote,base,blocked=new Set()){
  const paths=[...new Set([...local.keys(),...remote.keys(),...base.keys(),...blocked])].sort();
  const names=new Map();
  for(const p of [...local.keys(),...remote.keys()]){if(!safePath(p))fail('Недопустимый путь: '+p);const k=key(p);if(names.has(k)&&names.get(k)!==p)fail('Коллизия регистра или Unicode: '+names.get(k)+' / '+p);names.set(k,p);}
  return paths.map(path=>{
    const l=local.get(path),r=remote.get(path),b=base.get(path);let kind;
    if(blocked.has(path)||!supported(path))kind='blocked';
    else if(!l&&!r)kind='forget';
    else if(!l||!r)kind=!b?(l?'upload':'download'):(l?(l.hash===b?'delete-local':'missing'):(r.hash===b?'delete-remote':'missing'));
    else if(l.hash===r.hash)kind='same';
    else if(!b)kind='conflict';
    else if(l.hash===b)kind='download';
    else if(r.hash===b)kind='upload';
    else kind='conflict';
    return {path,kind,local:l||null,remote:r||null,base:b||null};
  });
}
function isDeletion(a){return a.kind==='delete-local'||a.kind==='delete-remote';}
function autoDeletionSafe(actions,base,enabled){const n=actions.filter(isDeletion).length;return !n||(enabled===true&&n<=10&&(n<=3||n*2<=base.size));}
function baselineFrom(data){const m=new Map();if(Array.isArray(data))for(const e of data)if(Array.isArray(e)&&supported(e[0])&&HASH.test(e[1]))m.set(e[0],e[1]);return m;}
function signature(actions){return JSON.stringify(actions.map(a=>[a.path,a.kind,a.local?.hash??null,a.remote?.hash??null,a.base]));}
async function gitHash(data){
  if(!globalThis.crypto?.subtle)fail('Web Crypto недоступен. Обнови Obsidian.');
  const bytes=new Uint8Array(data),header=new TextEncoder().encode('blob '+bytes.byteLength+'\0'),all=new Uint8Array(header.length+bytes.length);
  all.set(header);all.set(bytes,header.length);
  const digest=await globalThis.crypto.subtle.digest('SHA-1',all);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
function toBase64(data){const bytes=new Uint8Array(data);let str='';for(let i=0;i<bytes.length;i+=16384)str+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(str);}
function fromBase64(s){
  if(typeof s!=='string')fail('Нет Base64-содержимого GitHub.');const clean=s.replace(/[\r\n]/g,'');
  if(clean.length>Math.ceil(LIMIT/3)*4+4||!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)||clean.length%4!==0)fail('Неверные или слишком большие данные Base64.');
  const raw=atob(clean),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);if(!bytesOK(out.length))fail('Файл больше 5 МиБ.');return out.buffer;
}
function backupPath(path,hash,label){const [dir,name]=parentName(path),dot=name.lastIndexOf('.'),stem=(dot>0?name.slice(0,dot):name).slice(0,100),ext=dot>0?name.slice(dot):'';return BACKUPS+'/'+(dir?dir+'/':'')+stem+'.'+label+'-'+hash.slice(0,24)+ext;}
module.exports={LIMIT,MAX_FILES,MAX_CHANGES,BACKUPS,PREFIX,HASH,segmentOK,key,ignored,safePath,supported,bytesOK,parentName,fail,addPath,assertTreeCompatible,plan,isDeletion,autoDeletionSafe,baselineFrom,signature,gitHash,toBase64,fromBase64,backupPath};

