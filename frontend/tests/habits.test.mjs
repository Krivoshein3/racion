import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryRows, smoothWeight, forecast, fit } from '../src/habits.js';

test('incomplete food excluded, independent notes and true zero activity kept',()=>{
  const data=summaryRows({
    days:[{date:'2026-01-01',food:12,complete:false},{date:'2026-01-02',complete:true,maintenance:2200,food:1900,burned:0}],
    weights:[{date:'2026-01-01',kg:70}],notes:{'2026-01-01':{sleep:0},'2026-01-03':{energy:3}}
  });
  assert.equal(data[0].food,undefined);
  assert.equal(data[0].sleep,0);
  assert.equal(data[1].balance,300);
  assert.equal(data[2].burned,undefined);
});

test('weight rolling mean uses actual calendar days',()=>{
  const points=smoothWeight([{date:'2026-01-01',kg:90},{date:'2026-01-07',kg:80},{date:'2026-01-08',kg:78}]);
  assert.deepEqual(points.map(p=>p.rolling),[90,85,79]);
});
test('Pearson correlation handles constants and negative direction',()=>{
  assert.equal(fit([[1,2],[2,1],[3,0]]).r,-1);
  assert.equal(fit([[1,2],[2,2]]).r,null);
  assert.equal(fit([[1,2],[1,3]]),null);
});
test('projection requires enough observations and date span',()=>{
  const w=Array.from({length:8},(_,i)=>({date:'2026-02-'+String(10+2*i),kg:80-i/10}));
  assert.equal(forecast(w.slice(1)),null);
  assert.equal(forecast(w).points.at(-1).date,'2026-03-03');
  assert.ok(Math.abs(forecast(w).points.at(-1).mid-78.95)<1e-6);
});
