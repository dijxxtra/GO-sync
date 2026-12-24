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

