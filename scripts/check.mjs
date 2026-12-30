import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {config,createStore} from '@devpilot/core';
import {checkFlow} from './flow.mjs';

assert.ok(config.mongo && config.redis && config.aiMode==='demo','Requires Docker demo stack');
const store=await createStore(config);
const email=randomUUID()+'@example.invalid';
try {
  await checkFlow('http://127.0.0.1:4000',email);
  console.log('PASS: MongoDB + Redis + worker sample import and review. Open http://localhost:4000');
} finally {
  const user=await store.get('users',{email});
  if(user){
    await store.remove('sessions',{userId:user.id});
    for(const name of ['jobs','findings','reviews','files','repositories'])
      await store.remove(name,{ownerId:user.id});
    await store.remove('users',{id:user.id});
  }
  await store.close();
}
