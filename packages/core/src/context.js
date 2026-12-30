import {possibleSecret} from './security.js';

// Keep a strict four-message privacy boundary, even on repeated failures.
function windowFor(messages) {
  return [...messages].sort((a,b)=>a.createdAt.localeCompare(b.createdAt))
    .slice(-4).filter(m=>['user','assistant'].includes(m.role)
      && !possibleSecret(m.content)
      && !(m.role==='assistant' && /^(I could not establish enough repository evidence|Gemini returned no source references|The response could not be grounded|No matching source evidence|No verified source)/.test(m.content)));
}

export function recentTurns(messages) {
  return windowFor(messages).map(({role,content})=>({
    role, content:content.slice(0,role==="assistant"?3500:1000)
  }));
}

// Add exact code anchors when semantic search covers only one stage of a data flow.
export function flowEvidence(question,chunks,ranked){
  const rules=[
    [/refresh|interval|frequen|automatic|poll/i,/\bsetInterval\s*\(/],
    [/fetch|request|load|data flow/i,/\b(?:axios\.get|fetch)\s*\(/],
    [/table|render|display|rows/i,/<(?:td|tbody|tr)\b|\.map\s*\(/i]
  ];
  const anchors=[];
  for(const [intent,pattern] of rules){
    if(!intent.test(question))continue;
    let best;
    for(const c of chunks){
      if(!/\.[jt]sx?$/.test(c.path))continue;
      const lines=c.text.split('\n');
      const i=lines.findIndex(l=>pattern.test(l));
      if(i<0)continue;
      const score=(ranked.some(r=>r.fileId===c.fileId)?3:0)+
        (/<t[dbr]/i.test(c.text)?2:0)+(question.includes(c.path.split('/').pop())?4:0);
      if(!best||score>best.score)best={score,c,lines,i};
    }
    if(!best)continue;
    const {c,lines,i}=best;
    const from=Math.max(i-2,0), to=Math.min(i+9,lines.length);
    anchors.push({...c,id:'anchor-'+anchors.length,startLine:c.startLine+from,
      endLine:c.startLine+to-1,text:lines.slice(from,to).join('\n')});
  }
  return anchors;
}

// Resolve previous references against the currently authorized snapshot only.
export function followUp(question, messages, chunks) {
  const history = recentTurns(messages);
  const linked = /\b(it|this|that|they|those|them|there|its|these|same|instead|above|another|alternative|further)\b/i.test(question);
  if (!linked || !history.length) return {history, query:question, pinned:[]};
  const prior = windowFor(messages).reverse().find(m=>m.role==="assistant" && m.citations?.length);
  const pinned = [];
  for (const ref of prior?.citations || []) {
    const match=chunks.find(c=>c.fileId===ref.fileId && c.path===ref.path &&
      c.startLine<=ref.startLine && c.endLine>=ref.endLine && ref.startLine<=ref.endLine);
    if(match && !pinned.includes(match)) pinned.push(match);
    if(pinned.length===3) break;
  }
  const prompts=history.filter(m=>m.role==="user").map(m=>m.content);
  const symbols=pinned.flatMap(c=>c.text.match(/\b[A-Za-z_$][\w$]{3,}(?=\s*\()/g)||[]).slice(0,10);
  const query=[...new Set([...prompts,...pinned.map(c=>c.path),...symbols,question])].join("\n");
  return {history,query,pinned};
}

// Only look up the already authorized snapshot. Never resolve a user path on disk.
export function explicitRange(question,files){
  const match=question.trim().match(/^([^:\s]+):L?(\d+)[–-]L?(\d+)(?=\s|$)/i);
  if(!match)return undefined;
  const file=files.find(f=>f.path===match[1]);
  const startLine=Number(match[2]), endLine=Number(match[3]);
  if(!file || possibleSecret(file.content) || possibleSecret(file.path))return null;
  const lines=file.content.split("\n");
  if(startLine<1||endLine<startLine||endLine>lines.length||endLine-startLine>=100)return null;
  const text=lines.slice(startLine-1,endLine).join("\n");
  if(!text.trim()||text.length>8000)return null;
  return {id:"S1",fileId:file.id,path:file.path,startLine,endLine,text};
}
