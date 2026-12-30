import test from 'node:test';
import assert from 'node:assert/strict';
import {flowEvidence,recentTurns} from '../packages/core/src/context.js';
import {chunkFile} from '@devpilot/core';
test('refresh and table evidence survive a retrieval result covering only the timer',()=>{
 const lines=Array(402).fill('');
 lines[39]='axios.get(url)';lines[50]='setInterval(load, 3000)';lines[360]='<td>{log.path}</td>';
 const chunks=chunkFile({id:'f',path:'src/App.jsx',content:lines.join('\n')});
 const anchors=flowEvidence('How frequently do we fetch data and display it in the table?',chunks,[chunks[0]]);
 for(const line of [40,51,361]) assert.ok(anchors.some(c=>c.startLine<=line&&c.endLine>=line&&c.text.includes(lines[line-1])));
});
test('history is bounded and skips obvious credentials',()=>{
 const data=Array.from({length:6},(_,i)=>({createdAt:String(i),role:'user',content:String(i)}));
 data[4].content='password="fake-test-only-value"';
 assert.deepEqual(recentTurns(data).map(m=>m.content),['2','3','5']);
});

import {followUp} from '../packages/core/src/context.js';
import {answerQuestion} from '@devpilot/core';
const source={id:'app',path:'src/App.jsx',content:'\n'.repeat(40)+'setInterval(fetchDashboardData,3000);\n'+'\n'.repeat(40)};
const question='Suggest a better implementation for it with code.';
const messages=[
 {role:'user',content:'What are the performance problems with this approach?'},
 {role:'assistant',content:'Refresh every three seconds.',citations:[{fileId:'app',path:source.path,startLine:33,endLine:72}]},
 {role:'user',content:question},
 {role:'assistant',content:'I could not establish enough repository evidence to answer that question.'}
].map((m,i)=>({...m,createdAt:String(i)}));
test('retry after empty citations reuses the last scoped App.jsx passage',async t=>{
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const body=JSON.parse(options.body);
  const {context}=JSON.parse(body.contents[0].parts[0].text);
  assert.equal(context[0].startLine,33);
  assert.match(context[0].text,/setInterval/);
  assert.match(body.systemInstruction.parts[0].text,/proposed replacement/);
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({answer:'Proposed change',citations:[context[0].id]})}]}}]});
 });
 const reply=await answerQuestion({aiMode:'gemini',geminiKey:'test'},{},[source],question,messages);
 assert.equal(reply.citations[0].startLine,33);
});
test('wrong file ID, unrelated topic and disabled history cannot pin old source',()=>{
 const chunks=chunkFile(source);
 assert.deepEqual(followUp(question,messages,chunkFile({...source,id:'other'})).pinned,[]);
 assert.deepEqual(followUp('Where are styles defined?',messages,chunks).pinned,[]);
 assert.deepEqual(followUp(question,[],chunks).pinned,[]);
});
