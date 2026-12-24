const fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const wrap=(name,body)=>'const '+name+'=(()=>{const module={exports:{}};\n'+body+'\nreturn module.exports;})();\n';
const config=JSON.parse(read('public-app.json'));
if(config.clientId&&!/^[A-Za-z0-9._-]{8,128}$/.test(config.clientId))throw Error('Invalid public client id');
if(config.appSlug&&!/^[a-z0-9-]{1,100}$/.test(config.appSlug))throw Error('Invalid public app slug');
const output="'use strict';\n"+'const PUBLIC_APP='+JSON.stringify({clientId:config.clientId||'',appSlug:config.appSlug||''})+';\n'+wrap('Core',read('src/core.js'))+wrap('Device',read('src/device.js'))+read('src/github.js')+'\n'+read('src/plugin.js');
fs.writeFileSync(path.join(__dirname,'main.js'),output,'utf8');console.log('Built main.js');

