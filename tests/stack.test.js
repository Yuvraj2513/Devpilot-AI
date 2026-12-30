import test from 'node:test';
import {once} from 'node:events';
import {LocalStore,runJob} from '@devpilot/core';
import {createApp} from '../apps/api/src/app.js';
import {checkFlow} from '../scripts/flow.mjs';

test('stack check HTTP sequence using simulated service flags and local job runner',async t=>{
  const store=new LocalStore(null);
  await store.init();
  const cfg={mongo:'simulated',redis:'simulated',aiMode:'demo',jwtSecret:'temporary-only-for-test'};
  const app=createApp({store,cfg,enqueue:id=>runJob(store,cfg,id)});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  await checkFlow('http://127.0.0.1:'+server.address().port,'stack@example.invalid');
});
