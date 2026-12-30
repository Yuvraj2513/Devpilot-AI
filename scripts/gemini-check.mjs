import {config} from '@devpilot/core';
import {generateGemini} from '../packages/core/src/gemini.js';
try{
 if(config.aiMode!=='gemini') throw Error('Set AI_MODE=gemini and rebuild.');
 const reply=await generateGemini(config,'Return JSON with a single key ok set to boolean true.',{task:'Connection test'});
 if(reply.ok!==true) throw Error('Unexpected provider output');
 console.log('PASS: Gemini responded. No repository files sent.');
}catch(e){
 console.error(e.status || e.message.startsWith('Set AI_MODE') ? e.message : 'Connection test failed. Check network or model response.');
 process.exitCode=1;
}
