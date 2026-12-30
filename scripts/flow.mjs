import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function checkFlow(base,email){
  let cookie='';
  async function api(path,body){
    const res=await fetch(base+'/api/v1'+path,{
      signal:AbortSignal.timeout(5000),
      method:body?'POST':'GET',
      headers:{Cookie:cookie,'Content-Type':'application/json','X-DevPilot-Request':'1'},
      body:JSON.stringify(body)
    });
    const data=await res.json();
    if(!res.ok) throw Error(path+' '+res.status+' '+data.message);
    if(res.headers.has('set-cookie'))
      cookie=res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    return data;
  }
  async function waitJob(id){
    for(let i=0;i<45;i++){
      const job=await api('/jobs/'+id);
      if(job.status==='completed')return;
      if(job.status==='failed')throw Error(job.error);
      await sleep(1000);
    }
    throw Error('Worker timeout. Check docker compose logs worker');
  }
  let meta;
  for(let i=0;i<30;i++){
    try{meta=await api('/meta');break}
    catch(err){if(i===29)throw err;await sleep(1000)}
  }
  assert.equal(meta.storage,'mongodb');
  assert.equal(meta.queue,'redis');
  assert.equal(meta.mode,'demo');
  await api('/auth/register',{email,password:randomUUID()});
  const {repository,jobId}=await api('/repositories',{demo:true,consent:true});
  await waitJob(jobId);
  const path='/repositories/'+repository.id;
  const file=(await api(path+'/files')).find(f=>f.path==='server.js');
  assert.ok(file,'Sample source missing');
  const result=await api(path+'/reviews',{fileId:file.id});
  await waitJob(result.jobId);
  const report=await api('/reviews/'+result.review.id);
  assert.ok(report.findings.some(f=>f.startLine===18),'Expected fixture finding missing');
}
