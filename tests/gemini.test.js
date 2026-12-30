import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewFile,answerQuestion} from '@devpilot/core';
const cfg={aiMode:'gemini',geminiKey:'fake-test-key'};
const file={id:'x',path:'app.jsx',content:'const data = axios.get(url)'};
test('Gemini review and scoped chat use server header and original evidence',async t=>{
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
   assert.ok(url.endsWith('flash-lite:generateContent'));
   assert.equal(opts.headers['x-goog-api-key'],cfg.geminiKey);
   assert.ok(!opts.body.includes(cfg.geminiKey));
   const input=JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text);
   const result=input.context?{answer:'Uses axios',citations:[input.context[0].id]}:
     {findings:[{severity:'low',title:'Example',explanation:'Verify',suggestion:'Test',startLine:1,endLine:1}]};
   return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(result)}]}}]});
 });
 assert.equal((await reviewFile(cfg,file))[0].evidence,file.content);
 assert.equal((await answerQuestion(cfg,{},[file],'Where is axios?')).citations[0].path,file.path);
});
test('Gemini quota errors stop after one request',async t=>{
 const call=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}));
 await assert.rejects(reviewFile(cfg,file),/quota/);
 assert.equal(call.mock.callCount(),1);
});
