import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalStore,runJob,answerQuestion,removeSemantic,buildSemantic} from '@devpilot/core';
const cfg={aiMode:'gemini',geminiKey:'test',qdrant:'http://local.test'};
test('semantic worker, scoped retrieval without keyword overlap, citations and cleanup',async t=>{
 const store=new LocalStore(null);
 const scope={ownerId:'user',commitSha:'abc'};
 const repo=await store.insert('repositories',{...scope,status:'building'});
 const file=await store.insert('files',{...scope,repoId:repo.id,path:'a.js',content:'const delay = 3000;'});
 const job=await store.insert('jobs',{...scope,repoId:repo.id,type:'semantic',consent:true});
 let points=[],deletes=0,query;
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const body=opts.body&&JSON.parse(opts.body);
  if(url.endsWith(':batchEmbedContents')){
   assert.equal(body.requests[0].outputDimensionality,768);
   return Response.json({embeddings:body.requests.map(()=>({values:Array(768).fill(0.01)}))});
  }
  if(url.includes('/points/delete')){deletes++;return Response.json({result:{}})}
  if(url.includes('/points?')){points=body.points;return Response.json({result:{}})}
  if(url.endsWith('/points/query')){
   query=body;
   const p=points[0].payload;
   return Response.json({result:{points:[{payload:{...p,ownerId:'foreign'}},{payload:{...p,commitSha:'stale'}},{payload:p}]}});
  }
  if(url.endsWith(':generateContent')){
    const ctx=JSON.parse(body.contents[0].parts[0].text).context;
    assert.equal(ctx.length,1);
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({answer:'3000',citations:[ctx[0].id]})}]}}]});
  }
  return Response.json({result:{}});
 });
 await runJob(store,cfg,job.id);
 const r=await store.get('repositories',{id:repo.id});
 assert.equal(r.semantic,'ready');
 assert.equal(points[0].payload.text,undefined);
 const result=await answerQuestion(cfg,r,[file],'How frequently is polling scheduled?');
 assert.deepEqual(query.filter.must.map(x=>x.match.value),['user',repo.id,'abc']);
 assert.equal(result.citations[0].fileId,file.id);
 points[0].payload.ownerId='foreign';
 await assert.rejects(answerQuestion(cfg,r,[file],'Anything?'),/No matching vectors/);
 await removeSemantic(cfg,r);
 assert.equal(deletes,2);
});
test('oversized embedding tasks stop before network', async()=>{
 await assert.rejects(buildSemantic(cfg,{},[{path:'x',text:'a'.repeat(7001)}]),/smaller snapshot/);
});

test('semantic endpoint requires owner and explicit consent, rejects duplicate starts',async t=>{
 const {createApp}=await import('../apps/api/src/app.js');
 const store=new LocalStore(null);
 const queued=[];
 const app=createApp({store,cfg:{...cfg,jwtSecret:'test-only-temporary-secret'},enqueue:async id=>queued.push(id)});
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>server.close());
 let cookie='';
 async function send(path,body){
   return fetch('http://127.0.0.1:'+server.address().port+'/api/v1/'+path,{method:'POST',headers:{cookie,'Content-Type':'application/json','X-DevPilot-Request':'1'},body:JSON.stringify(body)});
 }
 const reg=await send('auth/register',{email:'rag@example.invalid',password:'temporary-test-pass'});
 cookie=reg.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const {id}=await reg.json();
 const r=await store.insert('repositories',{ownerId:id,status:'ready',commitSha:'test'});
 const other=await store.insert('repositories',{ownerId:'other',status:'ready'});
 const run=(repo,consent)=>send('repositories/'+repo.id+'/semantic',{consent});
 assert.equal((await run(other,true)).status,404);
 assert.equal((await run(r,false)).status,400);
 assert.equal((await run(r,true)).status,202);
 assert.equal((await run(r,true)).status,409);
 assert.equal(queued.length,1);
});
