import { randomUUID } from "node:crypto";
import { ApiError,possibleSecret } from "./security.js";

const model="gemini-embedding-2";
const collection="devpilot_gemini2_768_v1";
const scope=r=>({ownerId:r.ownerId,repoId:r.id,commitSha:r.commitSha});
const filter=r=>({must:Object.entries(scope(r)).map(([key,value])=>({key,match:{value}}))});
const key=c=>JSON.stringify([c.fileId,c.startLine,c.endLine]);

async function embed(cfg,texts){
  if(!cfg.geminiKey) throw new ApiError(503,"KEY","Missing Gemini key.");
  const res=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":batchEmbedContents",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(45000),
    headers:{"x-goog-api-key":cfg.geminiKey,"Content-Type":"application/json"},
    body:JSON.stringify({requests:texts.map(text=>({model:"models/"+model,outputDimensionality:768,content:{parts:[{text}]}}))})
  });
  if(!res.ok) throw new ApiError(res.status===429?429:502,"EMBED","Gemini embeddings HTTP "+res.status+". Check free quota and model access before retrying.");
  const vectors=(await res.json()).embeddings?.map(e=>e.values);
  if(vectors?.length!==texts.length||vectors.some(v=>!Array.isArray(v)||v.length!==768||!v.every(Number.isFinite)))
    throw new ApiError(502,"VECTOR","Unexpected embedding dimensions.");
  return vectors;
}

async function db(cfg,path,method,body,allowed=[]){
  const response=await fetch(cfg.qdrant+"/collections/"+collection+path,{
    method,signal:AbortSignal.timeout(15000),redirect:"error",
    headers:{"Content-Type":"application/json",...(cfg.qdrantKey?{"api-key":cfg.qdrantKey}:{})},
    body:JSON.stringify(body)
  });
  if(allowed.includes(response.status))return null;
  if(!response.ok)throw new ApiError(502,"QDRANT","Qdrant HTTP "+response.status+". Check the qdrant container.");
  return (await response.json()).result;
}

export async function removeSemantic(cfg,r){
  await db(cfg,"/points/delete?wait=true","POST",{filter:filter(r)},[404]);
}

export async function buildSemantic(cfg,r,chunks,progress){
  const eligible=chunks.filter(c=>!possibleSecret(c.path+"\n"+c.text));
  if(!eligible.length||eligible.length>160||eligible.some(c=>Buffer.byteLength(c.text)>7000))
    throw new ApiError(422,"LIMIT","Use a smaller snapshot (1–160 excerpts, each up to 7000 bytes).");
  if(!await db(cfg,"","GET",undefined,[404]))
    await db(cfg,"","PUT",{vectors:{size:768,distance:"Cosine"}},[409]);
  await removeSemantic(cfg,r);
  for(let i=0;i<eligible.length;i+=8){
    const batch=eligible.slice(i,i+8);
    const vectors=await embed(cfg,batch.map(c=>"title: "+c.path+" | text: "+c.text));
    await db(cfg,"/points?wait=true","PUT",{points:batch.map((c,j)=>({
      id:randomUUID(),vector:vectors[j],payload:{...scope(r),chunk:key(c)}
    }))});
    await progress(Math.floor(95*(i+batch.length)/eligible.length));
  }
  return eligible.length;
}

export async function hybrid(cfg,r,chunks,question,lexical){
  if(possibleSecret(question))throw new ApiError(400,"PRIVATE_INPUT","Remove possible credentials.");
  const [vector]=await embed(cfg,["task: search result | query: "+question]);
  const hits=await db(cfg,"/points/query","POST",{query:vector,filter:filter(r),limit:8,with_payload:true});
  const local=new Map(chunks.map(c=>[key(c),c]));
  const semantic=hits.points.filter(h=>Object.entries(scope(r)).every(([k,v])=>h.payload?.[k]===v))
    .map(h=>local.get(h.payload.chunk)).filter(Boolean);
  if(!semantic.length)throw new ApiError(409,"EMPTY_INDEX","No matching vectors. Rebuild the semantic index.");
  const scores=new Map();
  for(const list of [semantic,lexical])list.forEach((c,i)=>scores.set(c,(scores.get(c)||0)+1/(20+i)));
  return [...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a)).slice(0,6);
}
