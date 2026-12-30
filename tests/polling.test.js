import { test } from "node:test";
import assert from "node:assert/strict";
import { answerQuestion } from "@devpilot/core";

const cfg={aiMode:"gemini",geminiKey:"test-only"};
const file={id:"a",path:"src/App.jsx",content:"\n".repeat(60)+"const timer=setInterval(fetchDashboardData,3000);\n"+"\n".repeat(28)};
const history=[
  ["user","Explain how setInterval is used in App.jsx."],
  ["assistant","It calls fetchDashboardData every three seconds."],
  ["user","Suggest a better implementation for it with code."],
  ["assistant","A proposed change: "+" ".repeat(640)+"await fetchDashboardData(); setTimeout(fetchWithDelay,3000);"]
].map(([role,content],i)=>({role,content,createdAt:String(i),citations:role==="assistant"?[{fileId:"a",path:file.path,startLine:33,endLine:72}]:[]}));
function intercept(t,check){
  return t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.ok(url.endsWith(":generateContent"));
    const body=JSON.parse(opts.body);
    const data=JSON.parse(body.contents[0].parts[0].text);
    const ids=check(data);
    return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{text:JSON.stringify({answer:"Mock proposal",citations:ids})}]}}]});
  });
}
test("third question supplies both draft past char 600 and original source",async t=>{
  intercept(t,data=>{
    assert.equal(data.history.length,4);
    assert.match(data.history[3].content,/setTimeout/);
    assert.deepEqual(data.baselineIds,["S1"]);
    assert.match(data.context[0].text,/setInterval/);
    assert.doesNotMatch(data.context[0].text,/setTimeout/);
    return ["S1"];
  });
  const result=await answerQuestion(cfg,{},[file],"is there any other way we can improve this code ?",history);
  assert.equal(result.citations[0].startLine,33);
});
test("explicit lines bypass vector retrieval and send only the selected source without memory",async t=>{
  const calls=intercept(t,data=>{
    assert.deepEqual(data.history,[]);
    assert.equal(data.context.length,1);
    assert.equal(data.context[0].text,file.content.split("\n")[60]);
    return ["S1"];
  });
  const result=await answerQuestion(cfg,{semantic:"ready"},[file],"src/App.jsx:61-61 Improve this polling code.");
  assert.equal(result.retrieval,"lines");
  assert.equal(calls.mock.callCount(),1);
  assert.equal(result.citations[0].endLine,61);
});
test("unknown files, invalid bounds and credential-like files fail before provider call",async t=>{
  const calls=intercept(t,()=>[]);
  for (const prefix of ["other.js:1-2","src/App.jsx:72-33","src/App.jsx:1-1000","src/App.jsx:0-1","private.js:1-1"])
    await assert.rejects(answerQuestion(cfg,{},[file,{path:"private.js",content:'const password="example-test-only"'}],prefix+" Explain."),{code:"BAD_RANGE"});
  assert.equal(calls.mock.callCount(),0);
});
test("no invented attribution for missing or hallucinated source IDs",async t=>{
  let ids=[];
  intercept(t,()=>ids);
  for(ids of [[],["S9"]]){
    const r=await answerQuestion(cfg,{},[file],"src/App.jsx:33-72 Improve this code.");
    assert.equal(r.citations.length,0);
    assert.match(r.answer,/No verified source/);
    assert.equal(r.related[0].startLine,33);
    assert.doesNotMatch(r.answer,/Mock proposal/);
  }
});
