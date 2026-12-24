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

