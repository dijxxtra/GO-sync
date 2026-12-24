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

