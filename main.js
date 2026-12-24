'use strict';
const PUBLIC_APP={"clientId":"Iv23li2WVVts5lOIPC0x","appSlug":"gitobs-sync"};
const Core=(()=>{const module={exports:{}};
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


return module.exports;})();
const Device=(()=>{const module={exports:{}};
'use strict';
const CODE_URL='https://github.com/login/device/code',TOKEN_URL='https://github.com/login/oauth/access_token',VERIFY_URL='https://github.com/login/device';
const GRANT='urn:ietf:params:oauth:grant-type:device_code';
function clientOK(v){return typeof v==='string'&&/^[A-Za-z0-9._-]{8,128}$/.test(v);}
function slugOK(v){return typeof v==='string'&&/^[a-z0-9-]{1,100}$/.test(v);}
function finite(v,min,max){return Number.isFinite(v)&&v>=min&&v<=max;}
function parseJSON(r){try{return r.json;}catch{throw Error('GitHub вернул непонятный ответ.');}}
async function form(request,endpoint,fields){
  let r;try{r=await request({url:endpoint,method:'POST',contentType:'application/x-www-form-urlencoded',headers:{Accept:'application/json'},body:new URLSearchParams(fields).toString(),throw:false});}
  catch{throw Error('Не удалось связаться с GitHub. Проверь интернет.');}
  const j=parseJSON(r);if(r.status<200||r.status>=300){if(!j?.error)throw Error('GitHub OAuth HTTP '+r.status+'.');}
  return j;
}
function tokenBundle(t,now=Date.now()){
  const expires=Number(t.expires_in),refreshExpires=Number(t.refresh_token_expires_in);
  if(typeof t.access_token!=='string'||!t.access_token||typeof t.refresh_token!=='string'||!t.refresh_token||!finite(expires,1,365*86400)||!finite(refreshExpires,1,730*86400))throw Error('GitHub App должен выдавать истекающий user access token и refresh token. Проверь настройки приложения.');
  if(t.scope&&t.scope.trim())throw Error('Получен OAuth-токен со scope вместо ограниченного GitHub App token. Отклонено.');
  return {access:t.access_token,refresh:t.refresh_token,expiresAt:now+expires*1000,refreshExpiresAt:now+refreshExpires*1000};
}
async function requestDevice(request,clientId,now=()=>Date.now()){
  if(!clientOK(clientId))throw Error('Укажи публичный Client ID GitHub App.');
  const d=await form(request,CODE_URL,{client_id:clientId});
  if(d?.error)throw Error('GitHub не начал Device Flow. Проверь Client ID и Enable Device Flow.');
  if(typeof d.device_code!=='string'||!d.device_code||d.device_code.length>1024||typeof d.user_code!=='string'||!/^[A-Z0-9-]{4,20}$/.test(d.user_code)||d.verification_uri!==VERIFY_URL||!finite(Number(d.expires_in),1,1800)||!finite(Number(d.interval),1,120))throw Error('Некорректный ответ GitHub Device Flow.');
  const interval=Number(d.interval)*1000,started=now();
  return {clientId,deviceCode:d.device_code,userCode:d.user_code,verificationUri:VERIFY_URL,expiresAt:started+Number(d.expires_in)*1000,interval,nextPollAt:started+interval};
}
async function pollDevice(request,state,now=()=>Date.now()){
  const t=now();if(t>=state.expiresAt)return {kind:'expired'};
  if(t<state.nextPollAt)return {kind:'wait',state};
  // Set next poll before issuing the request, including if networking fails.
  state.nextPollAt=t+state.interval;
  const d=await form(request,TOKEN_URL,{client_id:state.clientId,device_code:state.deviceCode,grant_type:GRANT});
  if(d.error==='authorization_pending'||d.error==='slow_down'){
    if(d.error==='slow_down')state.interval+=5000;
    state.nextPollAt=Math.max(state.nextPollAt,now()+state.interval);return {kind:'wait',state};
  }
  if(d.error==='expired_token')return {kind:'expired'};
  if(d.error==='access_denied')return {kind:'denied'};
  if(d.error)throw Error('GitHub отклонил Device Flow. Начни вход заново.');
  return {kind:'authorized',bundle:tokenBundle(d,now())};
}
async function refresh(request,clientId,bundle,now=()=>Date.now()){
  if(!clientOK(clientId)||!bundle?.refresh||now()>=bundle.refreshExpiresAt)throw Error('Срок обновления сеанса истёк. Войди через GitHub заново.');
  const d=await form(request,TOKEN_URL,{client_id:clientId,grant_type:'refresh_token',refresh_token:bundle.refresh});
  if(d.error)throw Error('GitHub не обновил сеанс. Войди заново.');return tokenBundle(d,now());
}
module.exports={CODE_URL,TOKEN_URL,VERIFY_URL,GRANT,clientOK,slugOK,tokenBundle,requestDevice,pollDevice,refresh};


return module.exports;})();
/* GitHub REST data layer. The application uses user access tokens, never an app private key. */
const C=Core;
const {requestUrl}=require('obsidian');
const API='https://api.github.com';
const API_VERSION='2026-03-10';
const TOKEN_KEY='go-sync-github-session';
let readNonce=0;
const positiveId=n=>Number.isSafeInteger(n)&&n>0;
const repoOK=r=>r?.private===true&&(!r.visibility||r.visibility==='private')&&!r.archived&&!r.disabled&&r.permissions?.push!==false&&positiveId(r.id)&&typeof r.name==='string'&&typeof r.owner?.login==='string'&&typeof r.default_branch==='string'&&r.default_branch.length>0;
function errorText(e){return e instanceof Error?e.message:'Неизвестная ошибка.';}
function url(path,params={}){if(!path.startsWith('/')||path.startsWith('//'))C.fail('Неверный API путь.');const u=new URL(API+path);for(const [k,v] of Object.entries(params))if(v!==undefined)u.searchParams.set(k,String(v));return u.toString();}
function repositoryPath(r){if(!/^[A-Za-z0-9_.-]+$/.test(r.owner.login)||!/^[A-Za-z0-9_.-]+$/.test(r.name))C.fail('Некорректное имя репозитория.');return '/repos/'+encodeURIComponent(r.owner.login)+'/'+encodeURIComponent(r.name);}
function shaOK(sha){if(!C.HASH.test(sha||''))C.fail('GitHub вернул некорректный Git SHA.');return sha;}
function branchPath(branch){if(typeof branch!=='string'||!branch||branch.length>250||branch.includes('..')||branch.includes('@{')||/[\\\u0000-\u0020~^:?*[\]]/.test(branch)||branch.startsWith('/')||branch.endsWith('/'))C.fail('Некорректная ветка.');return 'heads/'+branch.split('/').map(encodeURIComponent).join('/');}
function keyFor(r,branch){return String(r.id)+':'+branch+':'+C.PREFIX;}
class GitHub {
  constructor(p){this.p=p;this.token='';}
  async getToken(){
    const s=this.p.settings,clientId=this.p.effectiveClientId();let b=this.p.bundle();
    if(!b||b.clientId!==clientId)C.fail('Сначала войди через GitHub.');
    if(typeof b.access!=='string'||!b.access||Date.now()+60000>=b.expiresAt){
      // A new refresh token replaces the old token in a single SecretStorage write.
      b={...await Device.refresh(requestUrl,clientId,b),clientId};
      this.p.storeBundle(b);
    }
    return b.access;
  }
  async api(path,method='GET',body,params={}){
    const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':API_VERSION,Authorization:'Bearer '+await this.getToken()};
    if(method==='GET'){headers['Cache-Control']='no-cache, no-store, max-age=0';headers.Pragma='no-cache';params={...params,_go_sync_read:Date.now()+'-'+(++readNonce)};}
    let r;try{r=await requestUrl({url:url(path,params),method,headers,contentType:body===undefined?undefined:'application/json',body:body===undefined?undefined:JSON.stringify(body),throw:false});}
    catch{C.fail('Сетевой сбой GitHub. Неизвестный результат записи: сначала повтори предпросмотр.');}
    if(r.status<200||r.status>=300){
      if(r.status===401)C.fail('GitHub не принял авторизацию. Войди снова.');
      if(r.status===403||r.status===429)C.fail('GitHub ограничил запрос или доступ. Проверь разрешения и повтори позже.');
      if(r.status===409||r.status===422)C.fail('GitHub отклонил изменение: ветка изменилась, репозиторий пуст или защищён. Повтори проверку.');
      if(r.status===404)C.fail('Ресурс GitHub недоступен. Проверь выбранный приватный репозиторий и установку приложения.');
      C.fail('GitHub API HTTP '+r.status+'.');
    }
    try{return r.json;}catch{C.fail('GitHub вернул неподдерживаемый ответ.');}
  }
  async identity(){const u=await this.api('/user');if(!positiveId(u?.id)||typeof u.login!=='string')C.fail('Не удалось определить аккаунт GitHub.');return {id:u.id,login:u.login};}
  async pages(path,field){
    const result=[],ids=new Set();let total;
    for(let page=1;page<=100;page++){
      const d=await this.api(path,'GET',undefined,{per_page:100,page});
      if(!Array.isArray(d?.[field])||!Number.isSafeInteger(d.total_count)||d.total_count<0)C.fail('Список GitHub неполный.');
      if(total===undefined)total=d.total_count;else if(total!==d.total_count)C.fail('Список GitHub изменился во время чтения.');
      for(const row of d[field]){if(!positiveId(row?.id)||ids.has(row.id))C.fail('Неожиданный повтор объекта GitHub.');ids.add(row.id);result.push(row);}
      if(result.length===total)return result;
      if(d[field].length<100||result.length>total)C.fail('GitHub не вернул все объекты.');
    }
    C.fail('Список слишком велик.');
  }
  async listRepos(){
    const user=await this.identity();
    if(this.p.settings.userId&&this.p.settings.userId!==user.id)C.fail('Вошёл другой GitHub-аккаунт. Войди заново и выбери репозиторий.');
    const apps=await this.pages('/user/installations','installations');
    const repos=new Map();let totalAll=0;
    for(const i of apps){
      if(i.suspended_at||i.repository_selection!=='selected'||i.permissions?.contents!=='write'){totalAll++;continue;}
      // User chooses a repository; an all-repositories installation is intentionally not accepted.
      const list=await this.pages('/user/installations/'+i.id+'/repositories','repositories');
      for(const r of list)if(repoOK(r))repos.set(r.id,{...r,installationId:i.id});
    }
    return {user,repos:[...repos.values()].sort((a,b)=>a.full_name.localeCompare(b.full_name)),ignoredInstallations:totalAll};
  }
  async verifyRepo(){
    const s=this.p.settings;if(!positiveId(s.repoId)||typeof s.branch!=='string'||!s.branch)C.fail('Выбери приватный репозиторий и ветку.');
    const list=await this.listRepos(), selected=list.repos.find(r=>r.id===s.repoId);
    if(!selected)C.fail('Репозиторий не найден среди приватных репозиториев с разрешением Contents: read/write. Установи приложение только на выбранный репозиторий.');
    const r=await this.api(repositoryPath(selected));
    if(!repoOK(r)||r.id!==selected.id)C.fail('Репозиторий не является приватным или изменился. Синхронизация отменена.');
    if(r.default_branch!==s.branch)C.fail('Ветка по умолчанию изменилась. Выбери репозиторий повторно.');
    return r;
  }
  async head(r,branch){
    const f=await this.api(repositoryPath(r)+'/git/ref/'+branchPath(branch));
    if(f.ref!=='refs/heads/'+branch||f.object?.type!=='commit')C.fail('Ветка GitHub не инициализирована или недоступна.');
    return shaOK(f.object.sha);
  }
  async snapshot(){
    const r=await this.verifyRepo(),branch=this.p.settings.branch,base=repositoryPath(r);
    const head=await this.head(r,branch),commit=await this.api(base+'/git/commits/'+head),tree=shaOK(commit.tree?.sha);
    const response=await this.api(base+'/git/trees/'+tree,'GET',undefined,{recursive:1});
    if(response.truncated||!Array.isArray(response.tree))C.fail('GitHub вернул неполное дерево. Ничего не синхронизируется.');
    const files=new Map(),blocked=new Set(),structure=new Map(),rootName=C.PREFIX.slice(0,-1);
    let count=0;
    for(const f of response.tree){
      if(typeof f.path!=='string')C.fail('Некорректный путь в GitHub.');
      const first=f.path.split('/')[0];
      if(C.key(first)===C.key(rootName)&&first!==rootName)C.fail('В репозитории есть папка с другим регистром: '+first+'.');
      if(f.path===rootName){if(f.type!=='tree'||f.mode!=='040000')C.fail('Путь Vault занят обычным файлом или ссылкой.');continue;}
      if(!f.path.startsWith(C.PREFIX))continue;
      const path=f.path.slice(C.PREFIX.length);
      if(C.ignored(path))continue;
      if(++count>C.MAX_FILES)C.fail('Лимит 10000 объектов в Vault.');
      C.addPath(structure,path,f.type==='tree'?'folder':'file');
      if(f.type==='tree')continue;
      if(f.type!=='blob'||f.mode!=='100644'||!C.supported(path)||!C.bytesOK(f.size)){blocked.add(path);continue;}
      files.set(path,{hash:shaOK(f.sha),sha:f.sha,size:f.size});
    }
    return {repo:r,branch,scope:keyFor(r,branch),head,tree,files,blocked,structure};
  }
  async download(snapshot,expected,path){
    if(!expected||!C.bytesOK(expected.size))C.fail('Файл недоступен или больше 5 МиБ: '+path);
    const f=await this.api(repositoryPath(snapshot.repo)+'/git/blobs/'+shaOK(expected.sha));
    if(f.encoding!=='base64'||f.sha!==expected.sha||f.size!==expected.size)C.fail('Содержимое GitHub не совпало со снимком: '+path);
    const data=C.fromBase64(f.content);
    if(data.byteLength!==expected.size||await C.gitHash(data)!==expected.hash)C.fail('Проверка содержимого GitHub не совпала: '+path);
    return data;
  }
  async ensureHead(s,expected=s.head){
    const r=await this.verifyRepo();
    if(r.id!==s.repo.id||keyFor(r,this.p.settings.branch)!==s.scope||await this.head(r,s.branch)!==expected)C.fail('Ветка изменилась после проверки. Открой новый план.');
    return r;
  }
  async publish(s,uploads,local){
    if(!uploads.length)return s.head;
    const r=await this.ensureHead(s),base=repositoryPath(r),updates=[];
    // Create Git blobs and one commit; the branch is moved forward only once.
    for(const a of uploads){
      if(a.kind==='delete-remote'){
        if(!C.supported(a.path)||a.local||!a.remote||a.remote.hash!==a.base)C.fail('Небезопасное удаление: '+a.path);
        await local.read(a.path,null);
        const previous=await this.download(s,a.remote,a.path);
        await local.saveBackup(a.path,previous,a.remote.hash,'remote-deleted');
        await local.read(a.path,null);
        updates.push({path:C.PREFIX+a.path,mode:'100644',type:'blob',sha:null});
        continue;
      }
      if(!C.supported(a.path)||!a.local)C.fail('Недопустимый путь записи.');
      const data=await local.read(a.path,a.local);
      if(a.remote){const previous=await this.download(s,a.remote,a.path);await local.saveBackup(a.path,previous,a.remote.hash,'remote-before');}
      await local.read(a.path,a.local);
      const blob=await this.api(base+'/git/blobs','POST',{encoding:'base64',content:C.toBase64(data)});
      if(shaOK(blob.sha)!==a.local.hash)C.fail('Хеш GitHub blob не совпал: '+a.path);
      updates.push({path:C.PREFIX+a.path,mode:'100644',type:'blob',sha:blob.sha});
    }
    // Re-check all local files and privacy/branch before creating the commit.
    for(const a of uploads)await local.read(a.path,a.local);
    await this.ensureHead(s);
    const newTree=await this.api(base+'/git/trees','POST',{base_tree:s.tree,tree:updates});
    const commit=await this.api(base+'/git/commits','POST',{message:'GO Sync: synchronize vault',tree:shaOK(newTree.sha),parents:[s.head]});
    const newHead=shaOK(commit.sha);
    // Ref update is fast-forward only (force:false). Concurrent commits cannot be overwritten.
    for(const a of uploads)await local.read(a.path,a.local);
    await this.ensureHead(s);
    const ref=await this.api(base+'/git/refs/'+branchPath(s.branch),'PATCH',{sha:newHead,force:false});
    if(ref.object?.sha!==newHead)C.fail('GitHub не подтвердил новую вершину ветки.');
    let confirmed=await this.head(r,s.branch);
    // A successful fast-forward PATCH can briefly precede propagation to read replicas.
    // Retry only the known old SHA, never overwrite a competing commit.
    for(let i=0;i<4&&confirmed===s.head;i++){
      await new Promise(resolve=>setTimeout(resolve,300*(i+1)));
      confirmed=await this.head(r,s.branch);
    }
    if(confirmed!==newHead)C.fail('Ветка снова изменилась. Сформируй новый план.');
    return newHead;
  }
}


/* GO Sync GitHub — desktop/mobile Obsidian plugin. */
const {Plugin,PluginSettingTab,Setting,Modal,Notice,TFile,TFolder}=require('obsidian');
const DEFAULT={clientId:'',appSlug:'',userId:0,login:'',repoId:0,repoName:'',branch:'',baselineScope:'',baseline:[],readyScope:'',automatic:false,automaticDeletes:false};
const LABEL={'delete-local':'Удалить на устройстве','delete-remote':'Удалить в GitHub',upload:'Загрузить в GitHub',download:'Скачать на устройство',same:'Без изменений',conflict:'Конфликт',missing:'Конфликт: удаление / изменение',blocked:'Пропущено: неподдерживаемый тип / размер',forget:'Забыть запись о файле'};
class Local {
  constructor(vault){this.v=vault;}
  async snapshot(){
    const files=new Map(),blocked=new Set(),structure=new Map();let count=0;
    for(const x of this.v.getAllLoadedFiles()){
      const path=x.path;if(!path||path==='/'||C.ignored(path))continue;
      if(++count>C.MAX_FILES)C.fail('Слишком много объектов в локальном Vault.');
      if(x instanceof TFolder){C.addPath(structure,path,'folder');continue;}
      if(!(x instanceof TFile))continue;C.addPath(structure,path,'file');
      if(!C.supported(path)||!C.bytesOK(x.stat.size)){blocked.add(path);continue;}
      const data=await this.v.readBinary(x);
      if(!C.bytesOK(data.byteLength)){blocked.add(path);continue;}
      files.set(path,{hash:await C.gitHash(data),size:data.byteLength});
    }
    return {files,blocked,structure};
  }
  async read(path,expected){
    const f=this.v.getAbstractFileByPath(path);
    if(!expected){if(f)C.fail('Локальный файл появился после проверки: '+path);return null;}
    if(!(f instanceof TFile)||!C.bytesOK(f.stat.size))C.fail('Локальный файл изменился: '+path);
    const data=await this.v.readBinary(f);
    if(!C.bytesOK(data.byteLength)||await C.gitHash(data)!==expected.hash)C.fail('Локальный файл изменился: '+path);
    return data;
  }
  async ensureParents(path){
    let current='';
    for(const part of path.split('/').slice(0,-1)){
      current=current?current+'/'+part:part;
      const x=this.v.getAbstractFileByPath(current);
      if(!x)await this.v.createFolder(current);
      else if(!(x instanceof TFolder))C.fail('Путь занят локальным файлом: '+current);
    }
  }
  async saveBackup(path,data,hash,label){
    const dest=C.backupPath(path,hash,label),old=this.v.getAbstractFileByPath(dest);
    if(old){if(!(old instanceof TFile)||await C.gitHash(await this.v.readBinary(old))!==hash)C.fail('Не совпадает резервная копия: '+dest);return dest;}
    await this.ensureParents(dest);await this.v.createBinary(dest,data);
    await this.read(dest,{hash});return dest;
  }
  async remove(path,expected,verifyRemote){
    if(!C.supported(path)||!expected)C.fail('Небезопасное удаление: '+path);
    const before=await this.read(path,expected);
    await this.saveBackup(path,before,expected.hash,'local-deleted');
    await verifyRemote();
    await this.read(path,expected);
    const f=this.v.getAbstractFileByPath(path);
    if(!(f instanceof TFile))C.fail('Файл изменился перед удалением: '+path);
    await this.v.trash(f,false);
    await this.read(path,null);
  }
  async write(path,data,expected){
    if(!C.supported(path)||!C.bytesOK(data.byteLength))C.fail('Небезопасный путь или размер: '+path);
    const before=await this.read(path,expected);
    if(before!==null)await this.saveBackup(path,before,expected.hash,'local-before');
    await this.ensureParents(path);await this.read(path,expected);
    if(expected){const f=this.v.getAbstractFileByPath(path);if(!(f instanceof TFile))C.fail('Локальный файл исчез: '+path);await this.v.modifyBinary(f,data);}
    else await this.v.createBinary(path,data);
    const f=this.v.getAbstractFileByPath(path);
    if(!(f instanceof TFile)||await C.gitHash(await this.v.readBinary(f))!==await C.gitHash(data))C.fail('Локальная проверка не совпала: '+path);
  }
}
class DeviceModal extends Modal {
  constructor(p,state){super(p.app);this.p=p;this.state=state;this.finished=false;}
  onOpen(){
    const el=this.contentEl;el.empty();el.createEl('h2',{text:'Вход в GitHub'});
    el.createEl('p',{text:'Открой официальный сайт GitHub в системном браузере и введи этот одноразовый код. Никому его не отправляй.'});
    el.createDiv({cls:'go-sync-code',text:this.state.userCode});
    el.createEl('p',{text:'GO Sync будет ждать подтверждения, затем предложит выбрать приватный репозиторий. Код действует ограниченное время.'});
    const buttons=el.createDiv({cls:'go-sync-buttons'});
    buttons.createEl('button',{text:'Открыть GitHub',cls:'mod-cta'}).onclick=()=>window.open(Device.VERIFY_URL,'_external');
    buttons.createEl('button',{text:'Скопировать код'}).onclick=async()=>{try{await navigator.clipboard.writeText(this.state.userCode);new Notice('Код скопирован');}catch{new Notice('Скопируй код вручную.');}};
    buttons.createEl('button',{text:'Отмена'}).onclick=()=>this.close();
  }
  onClose(){this.contentEl.empty();if(!this.finished){this.p.deviceModal=null;this.p.cancelLogin(false);}}
}
class RepoModal extends Modal {
  constructor(p,list){super(p.app);this.p=p;this.list=list;}
  onOpen(){
    const el=this.contentEl;el.empty();el.createEl('h2',{text:'Выбери приватный репозиторий'});
    el.createEl('p',{text:'GO Sync хранит только заметки в папке Vault/ выбранного репозитория. Все изменения предварительно показываются. Не делай этот репозиторий публичным.'});
    const list=el.createDiv({cls:'go-sync-plan'});
    for(const r of this.list){const row=list.createDiv({cls:'go-sync-row'});row.createEl('button',{text:r.full_name+' · '+r.default_branch}).onclick=()=>{this.close();void this.p.selectRepo(r.id);};}
    el.createEl('button',{text:'Отмена'}).onclick=()=>this.close();
  }
  onClose(){this.contentEl.empty();}
}
class PlanModal extends Modal {
  constructor(p,snapshot){super(p.app);this.p=p;this.snapshot=snapshot;}
  onOpen(){
    const el=this.contentEl;el.empty();const decisions=new Map(),actions=this.snapshot.actions;
    el.createEl('h2',{text:'GO Sync: предварительный план'});
    el.createEl('p',{text:this.snapshot.remote.repo.full_name+' · '+this.snapshot.remote.branch+' · приватный'});
    const summary={};for(const a of actions)summary[a.kind]=(summary[a.kind]||0)+1;
    el.createEl('p',{text:Object.entries(summary).map(([k,n])=>LABEL[k]+': '+n).join(' · ')||'Нет изменений.'});
    el.createEl('p',{text:'Удаления показаны в плане. Перед удалением сохраняется проверенная резервная копия; локальные файлы перемещаются в .trash, GitHub сохраняет историю. При конфликте изменения и удаления файл не удаляется.',cls:'go-sync-warning'});
    const list=el.createDiv({cls:'go-sync-plan'}),changed=actions.filter(a=>a.kind!=='same');
    for(const a of changed.slice(0,C.MAX_CHANGES)){
      const row=list.createDiv({cls:'go-sync-row',text:LABEL[a.kind]+' — '+a.path});
      if(C.isDeletion(a)){
        const select=row.createEl('select');
        select.createEl('option',{value:'',text:'Удалить по плану'});
        select.createEl('option',{value:'skip',text:'Не удалять сейчас'});
        select.createEl('option',{value:a.kind==='delete-local'?'upload':'download',text:'Восстановить на другой стороне'});
        select.onchange=()=>{if(select.value)decisions.set(a.path,select.value);else decisions.delete(a.path);};
      }else if(a.kind==='conflict'||a.kind==='missing'){
        const select=row.createEl('select');select.createEl('option',{value:'',text:a.kind==='conflict'?'Не перезаписывать, сохранить копию':'Не менять'});
        if(a.local)select.createEl('option',{value:'upload',text:'Локальная версия → GitHub'});
        if(a.remote)select.createEl('option',{value:'download',text:'Версия GitHub → устройство'});
        select.onchange=()=>{if(select.value)decisions.set(a.path,select.value);else decisions.delete(a.path);};
      }
    }
    if(changed.length>C.MAX_CHANGES)el.createEl('p',{text:'Слишком большой план. Используй небольшое тестовое хранилище.'});
    const b=el.createDiv({cls:'go-sync-buttons'});
    b.createEl('button',{text:'Отмена'}).onclick=()=>this.close();
    const commit=b.createEl('button',{text:'Применить план',cls:'mod-cta'});commit.disabled=changed.length>C.MAX_CHANGES;
    commit.onclick=()=>{this.close();void this.p.apply(this.snapshot,decisions);};
  }
  onClose(){this.contentEl.empty();}
}
class Settings extends PluginSettingTab {
  constructor(app,p){super(app,p);this.p=p;}
  display(){
    const el=this.containerEl;el.empty();const p=this.p,s=p.settings;
    el.createEl('h2',{text:'GO Sync GitHub 1.0.0'});
    el.createEl('p',{text:'Локальное хранилище ↔ приватный репозиторий GitHub. Максимум 5 МиБ на файл. Не синхронизируются .obsidian, резервные копии и видео. Не храни пароли в заметках.'});
    const status=p.bundle()?('GitHub: '+(s.login||'сеанс сохранён')):'GitHub: не подключён';
    el.createEl('p',{text:status,cls:'go-sync-status'});
    const extra=el.createEl('details');extra.createEl('summary',{text:'Настройки разработчика GitHub App'});extra.open=!p.effectiveClientId();
    extra.createEl('p',{text:'Одна регистрация приложения для всех пользователей. Публичный Client ID и slug — не секреты. После заполнения public-app.json в сборке обычному пользователю эти поля не нужны.'});
    const edit=async(k,v)=>{
      if(p.busy||p.authState){new Notice('Дождись завершения текущей операции.');return;}
      if(s[k]===v)return;s[k]=v;if(k==='clientId'){p.clearBundle();p.resetRepo();s.userId=0;s.login='';}
      await p.saveSettings();
    };
    new Setting(extra).setName('Client ID приложения').setDesc(PUBLIC_APP.clientId?'В сборке уже задан общий Client ID.':'Вставь публичный Client ID GitHub App, не Client Secret.').addText(t=>t.setValue(s.clientId||PUBLIC_APP.clientId).setDisabled(!!PUBLIC_APP.clientId).onChange(v=>edit('clientId',v.trim())));
    new Setting(extra).setName('Slug GitHub App').setDesc('Последняя часть адреса github.com/apps/имя.').addText(t=>t.setValue(s.appSlug||PUBLIC_APP.appSlug).setDisabled(!!PUBLIC_APP.appSlug).onChange(v=>edit('appSlug',v.trim())));
    if(!PUBLIC_APP.clientId||!PUBLIC_APP.appSlug)new Setting(extra).setName('Обновить настройки').addButton(b=>b.setButtonText('Применить').onClick(()=>this.display()));
    new Setting(el).setName('Авторизация').setDesc('Device Flow: GitHub откроется в обычном браузере, пароль и секрет не нужны плагину.').addButton(b=>b.setButtonText('Войти через GitHub').setCta().onClick(()=>p.beginLogin()));
    if(p.bundle())new Setting(el).setName('Отключить аккаунт').setDesc('Удаляет локальный сеанс и выбор репозитория. Не удаляет заметки.').addButton(b=>b.setButtonText('Выйти').onClick(()=>p.logout()));
    new Setting(el).setName('Создать приватный репозиторий').setDesc('GitHub: Private, добавь README при создании для начального коммита.').addButton(b=>b.setButtonText('Открыть GitHub').onClick(()=>window.open('https://github.com/new','_external')));
    new Setting(el).setName('Установка GitHub App').setDesc('Разреши доступ только к отдельному выбранному репозиторию (Only select repositories).').addButton(b=>b.setButtonText('Установить приложение').setDisabled(!Device.slugOK(p.effectiveSlug())).onClick(()=>window.open('https://github.com/apps/'+p.effectiveSlug()+'/installations/new','_external')));
    new Setting(el).setName('Репозиторий').setDesc(s.repoName?s.repoName+' · '+s.branch:'Не выбран.').addButton(b=>b.setButtonText('Найти и выбрать').setDisabled(!p.bundle()).onClick(()=>p.chooseRepo()));
    new Setting(el).setName('Синхронизация').setDesc('Первый план требуется подтвердить вручную.').addButton(b=>b.setButtonText('Предпросмотр').setCta().onClick(()=>p.preview()));
    new Setting(el).setName('Автосинхронизация').setDesc('При запуске и каждые 5 минут, пока Obsidian активен. При конфликте или опасном плане останавливается.').addToggle(t=>t.setValue(s.automatic).setDisabled(!s.readyScope||!s.repoId).onChange(async v=>{if(p.busy||p.authState)return;s.automatic=v;await p.saveSettings();this.display();}));
    new Setting(el).setName('Автоматическое удаление').setDesc('По умолчанию выключено: удаление требует ручного плана. Если включить, только ранее синхронизированные неизменённые файлы удаляются автоматически, с резервной копией. Массовое удаление всегда требует проверки.').addToggle(t=>t.setValue(s.automaticDeletes===true).setDisabled(!s.automatic||!s.readyScope).onChange(async v=>{if(p.busy||p.authState)return;s.automaticDeletes=v;await p.saveSettings();}));
    el.createEl('p',{text:'Статус: '+p.status,cls:'go-sync-status'});
  }
}
class GoSyncGitHub extends Plugin {
  async onload(){
    this.settings={...DEFAULT,...await this.loadData()};this.busy=false;this.alive=true;this.status='Готов к настройке.';this.authState=null;this.pollTimer=null;this.polling=false;
    this.settingTab=new Settings(this.app,this);this.addSettingTab(this.settingTab);
    this.addRibbonIcon('refresh-cw','GO Sync GitHub: предварительная проверка',()=>this.preview());
    this.addCommand({id:'login-github',name:'Войти через GitHub',callback:()=>this.beginLogin()});
    this.addCommand({id:'choose-repo',name:'Выбрать репозиторий GitHub',callback:()=>this.chooseRepo()});
    this.addCommand({id:'preview-sync',name:'Предварительный план синхронизации',callback:()=>this.preview()});
    const auto=()=>{if(this.alive&&this.settings.automatic&&this.settings.readyScope&&document.visibilityState==='visible'&&!this.authState)void this.auto();};
    this.app.workspace.onLayoutReady(auto);this.registerInterval(window.setInterval(auto,300000));
  }
  onunload(){this.alive=false;this.cancelLogin(false);}
  effectiveClientId(){return PUBLIC_APP.clientId||this.settings.clientId||'';}
  effectiveSlug(){return PUBLIC_APP.appSlug||this.settings.appSlug||'';}
  bundle(){try{const b=JSON.parse(this.app.secretStorage.getSecret(TOKEN_KEY)||'{}');return b?.access&&b.clientId===this.effectiveClientId()?b:null;}catch{return null;}}
  storeBundle(b){this.app.secretStorage.setSecret(TOKEN_KEY,JSON.stringify(b));}
  clearBundle(){this.app.secretStorage.setSecret(TOKEN_KEY,'{}');}
  resetRepo(){Object.assign(this.settings,{repoId:0,repoName:'',branch:'',baseline:[],baselineScope:'',readyScope:'',automatic:false,automaticDeletes:false});}
  async saveSettings(){await this.saveData(this.settings);}
  tell(message){this.status=message;new Notice('GO Sync: '+message,8000);}
  updateUI(){if(this.settingTab?.containerEl?.isConnected)this.settingTab.display();}
  async run(fn){if(this.busy||this.authState){new Notice('Дождись завершения текущей операции или отмени вход.');return;}this.busy=true;try{await fn();}catch(e){this.tell(errorText(e));}finally{this.busy=false;}}
  github(){return new GitHub(this);}
  ensureActive(){if(!this.alive)C.fail('Плагин выключен.');}
  async logout(){await this.run(async()=>{this.clearBundle();this.resetRepo();this.settings.userId=0;this.settings.login='';await this.saveSettings();this.tell('Локальный сеанс отключён. Для отзыва разрешения используй настройки GitHub.');});this.updateUI();}
  async beginLogin(){
    await this.run(async()=>{
      if(!Device.clientOK(this.effectiveClientId()))C.fail('Сначала зарегистрируй GitHub App и укажи публичный Client ID.');
      const state=await Device.requestDevice(requestUrl,this.effectiveClientId());this.ensureActive();this.authState=state;
      this.deviceModal=new DeviceModal(this,state);this.deviceModal.open();
      this.tell('Одноразовый код готов. Подтверди его на github.com/login/device.');
      this.schedulePoll();
    });
  }
  cancelLogin(closeModal=true){
    this.authState=null;if(this.pollTimer){clearTimeout(this.pollTimer);this.pollTimer=null;}
    if(closeModal&&this.deviceModal){const m=this.deviceModal;this.deviceModal=null;m.finished=true;m.close();}
  }
  schedulePoll(){
    if(!this.authState||!this.alive)return;
    const wait=Math.max(50,this.authState.nextPollAt-Date.now());
    if(this.pollTimer)clearTimeout(this.pollTimer);
    this.pollTimer=window.setTimeout(()=>void this.poll(),wait);
  }
  async poll(){
    if(!this.authState||this.polling||!this.alive)return;
    const state=this.authState;this.polling=true;this.pollTimer=null;
    try{
      const result=await Device.pollDevice(requestUrl,state);
      if(this.authState!==state||!this.alive)return;
      if(result.kind==='wait'){this.schedulePoll();return;}
      if(result.kind==='authorized'){
        if(state.clientId!==this.effectiveClientId())C.fail('GitHub App изменился.');
        this.cancelLogin();
        // Keep token only in SecretStorage; identify the account before enabling sync.
        this.storeBundle({...result.bundle,clientId:state.clientId});
        this.settings.automatic=false;this.settings.automaticDeletes=false;this.settings.readyScope='';
        try{
          const u=await this.github().identity();
          if(this.settings.userId!==u.id)this.resetRepo();
          this.settings.userId=u.id;this.settings.login=u.login;await this.saveSettings();
          this.tell('Подключён GitHub: '+u.login+'. Выбери приватный репозиторий.');
        }catch(e){this.resetRepo();this.settings.userId=0;this.settings.login='';this.clearBundle();await this.saveSettings();throw e;}
        this.updateUI();void this.chooseRepo();return;
      }
      this.cancelLogin();this.tell(result.kind==='denied'?'Вход отменён пользователем.':'Срок действия кода истёк. Начни вход заново.');this.updateUI();
    }catch(e){if(this.authState===state)this.cancelLogin();this.tell(errorText(e));this.updateUI();}
    finally{this.polling=false;}
  }
  async chooseRepo(){
    let choices;
    await this.run(async()=>{
      const list=await this.github().listRepos();
      if(!list.repos.length){this.tell('Нет приватных репозиториев с доступом на запись. Создай репозиторий с README и установи GitHub App только на него.');return;}
      choices=list.repos;
    });
    this.updateUI();if(choices)new RepoModal(this,choices).open();
  }
  async selectRepo(id){
    let ok=false;
    await this.run(async()=>{
      const list=await this.github().listRepos(),r=list.repos.find(x=>x.id===id);
      if(!r)C.fail('Репозиторий больше недоступен.');
      if(this.settings.repoId!==r.id||this.settings.branch!==r.default_branch)this.resetRepo();
      Object.assign(this.settings,{userId:list.user.id,login:list.user.login,repoId:r.id,repoName:r.full_name,branch:r.default_branch});
      // verify before saving the selected target, including an initialized branch.
      await this.github().snapshot();await this.saveSettings();ok=true;
    });
    this.updateUI();if(ok)await this.preview();
  }
  async snapshot(){
    this.ensureActive();const remoteClient=this.github(),local=new Local(this.app.vault);
    const [remote,l]=await Promise.all([remoteClient.snapshot(),local.snapshot()]);
    C.assertTreeCompatible(l.structure,remote.structure);
    const base=this.settings.baselineScope===remote.scope?C.baselineFrom(this.settings.baseline):new Map();
    const actions=C.plan(l.files,remote.files,base,new Set([...l.blocked,...remote.blocked]));
    return {remoteClient,remote,local,base,actions,signature:C.signature(actions)};
  }
  async preview(){await this.run(async()=>{this.tell('Проверяю изменения без записи.');const s=await this.snapshot();this.status='План готов.';new PlanModal(this,s).open();});}
  async apply(old,decisions=new Map()){
    await this.run(async()=>{
      const s=await this.snapshot();
      if(s.remote.scope!==old.remote.scope||s.remote.head!==old.remote.head||s.signature!==old.signature)C.fail('Файлы или ветка изменились после предпросмотра. Открой новый план.');
      if(s.actions.filter(a=>a.kind!=='same').length>C.MAX_CHANGES)C.fail('План слишком велик.');
      for(const a of s.actions){const choice=decisions.get(a.path);if(choice&&(a.kind==='conflict'||a.kind==='missing'||C.isDeletion(a))){
        if(choice==='skip'&&C.isDeletion(a)){a.kind='missing';continue;}
        if((choice==='upload'&&a.local)||(choice==='download'&&a.remote))a.kind=choice;else C.fail('Недопустимое направление: '+a.path);
      }}
      await this.execute(s,false);
    });
  }
  async auto(){if(this.busy||this.authState)return;await this.run(async()=>{
    const s=await this.snapshot();
    if(s.remote.scope!==this.settings.readyScope||s.actions.some(a=>['conflict','missing','blocked'].includes(a.kind))||!C.autoDeletionSafe(s.actions,s.base,this.settings.automaticDeletes)||s.actions.filter(a=>a.kind!=='same').length>C.MAX_CHANGES){
      this.settings.automatic=false;await this.saveSettings();this.tell('Автосинхронизация приостановлена: проверь план вручную.');return;
    }
    await this.execute(s,true);
  });}
  async execute(s,automatic){
    let up=0,down=0,conflicts=0,skips=0,deletedRemote=0,deletedLocal=0;
    this.ensureActive();
    const uploads=s.actions.filter(a=>a.kind==='upload'||a.kind==='delete-remote');
    // Uploads and remote file deletions become a single fast-forward commit.
    const head=await s.remoteClient.publish(s.remote,uploads,s.local);
    this.settings.baselineScope=s.remote.scope;this.settings.baseline=[...s.base];
    for(const a of uploads){if(a.kind==='delete-remote'){s.base.delete(a.path);deletedRemote++;}else{s.base.set(a.path,a.local.hash);up++;}}
    this.settings.baseline=[...s.base];await this.saveSettings();
    for(const a of s.actions){
      this.ensureActive();
      if(a.kind==='upload'||a.kind==='delete-remote')continue;
      if(a.kind==='same'){s.base.set(a.path,a.local.hash);continue;}
      if(a.kind==='forget'){s.base.delete(a.path);continue;}
      if(a.kind==='missing'||a.kind==='blocked'){if(a.kind==='missing'&&a.local&&a.remote===null&&a.local.hash!==a.base)conflicts++;else if(a.kind==='missing'&&a.remote&&a.local===null&&a.remote.hash!==a.base)conflicts++;skips++;continue;}
      await s.remoteClient.ensureHead(s.remote,head);
      if(a.kind==='conflict'){
        conflicts++;const bytes=await s.remoteClient.download(s.remote,a.remote,a.path);await s.local.saveBackup(a.path,bytes,a.remote.hash,'remote-conflict');
      }else if(a.kind==='delete-local'){
        if(a.remote||!a.local||a.local.hash!==a.base)C.fail('Небезопасное удаление: '+a.path);
        await s.local.remove(a.path,a.local,()=>s.remoteClient.ensureHead(s.remote,head));s.base.delete(a.path);deletedLocal++;
      }else if(a.kind==='download'){
        const bytes=await s.remoteClient.download(s.remote,a.remote,a.path);await s.local.write(a.path,bytes,a.local);s.base.set(a.path,a.remote.hash);down++;
      }
      this.settings.baseline=[...s.base];await this.saveSettings();
    }
    this.settings.baseline=[...s.base];
    if(!automatic&&!conflicts&&!skips)this.settings.readyScope=s.remote.scope;
    await this.saveSettings();
    this.tell('Отправлено: '+up+', получено: '+down+', удалено в GitHub: '+deletedRemote+', удалено на устройстве: '+deletedLocal+', конфликтов: '+conflicts+', пропусков: '+skips+'.'+(up||deletedRemote?' Создан 1 Git-коммит.':'')+(conflicts||deletedLocal||deletedRemote?' Копии: GO Sync Backups.':''));
  }
}
module.exports=GoSyncGitHub;

