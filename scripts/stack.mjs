import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';

function docker(...args) {
  const result = spawnSync('docker',args,{stdio:'inherit'});
  if(result.status!==0){
    console.error('Check Docker Desktop is running with Linux containers. For startup errors try docker compose logs --tail 40 api worker');
    process.exit(1);
  }
}
docker('compose','version');
docker('info','--format','{{.ServerVersion}}');
if(!existsSync('.env')){
  const template=readFileSync('.env.example','utf8');
  writeFileSync('.env',template.replace(/^JWT_SECRET=.*$/m,'JWT_SECRET='+randomBytes(48).toString('hex')),{flag:'wx',mode:0o600});
}
docker('compose','config','--quiet');
docker('compose','up','--build','-d');
docker('compose','exec','-T','api','node','scripts/check.mjs');
