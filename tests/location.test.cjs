const {test}=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../assets/location.js');
function harness(options={}){
 let time=100000000,id=0;const timers=new Map(),calls=[],watches=[],cleared=[],results=[],candidates=[],errors=[];
 const geo={getCurrentPosition(ok,fail,options){calls.push({ok,fail,options});},watchPosition(ok,fail,options){watches.push({ok,fail,options});return watches.length;},clearWatch(id){cleared.push(id);}};
 const locator=create({...options,geolocation:geo,now:()=>time,setTimer:(fn,ms)=>{timers.set(++id,{fn,at:time+ms});return id;},clearTimer:id=>timers.delete(id),onResult:x=>results.push(x),onCandidate:(x,done)=>candidates.push({x,done}),onError:x=>errors.push(x)});
 const fix=(age=0,accuracy=20)=>({coords:{latitude:35.36,longitude:-118.91,accuracy},timestamp:time-age});
 function advance(ms){const end=time+ms;while(true){let next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;time=Math.max(time,next[1].at);timers.delete(next[0]);next[1].fn();}time=end;}
 return {locator,calls,watches,cleared,results,candidates,errors,fix,advance,timers,jump:ms=>{time+=ms;}};
}
test('starts a watch while a one-shot request is still pending',()=>{const h=harness();h.locator.start();assert.equal(h.calls.length,1);assert.equal(h.watches.length,1);h.watches[0].ok(h.fix());assert.equal(h.results.length,1);assert.deepEqual(h.cleared,[1]);assert.equal(h.timers.size,0);});
test('a hung provider is bounded and cannot leave locating stuck forever',()=>{const h=harness();h.locator.start();h.advance(40000);assert.deepEqual(h.errors,['unavailable']);assert.equal(h.timers.size,0);assert.deepEqual(h.cleared,[1]);});
test('retry advances on browser errors and uses fresh precise coordinates',()=>{const h=harness();h.locator.start();h.calls[0].fail({code:3});assert.equal(h.calls[1].options.enableHighAccuracy,true);h.calls[1].ok(h.fix());assert.equal(h.results.length,1);});
test('stale positions require review and a fresh watch can replace them',()=>{const h=harness();h.locator.start();h.calls[0].ok(h.fix(600000));assert.equal(h.results.length,0);assert.equal(h.candidates.length,1);h.watches[0].ok(h.fix());assert.equal(h.results.length,1);});
test('cached position after timeouts still requires confirmation',()=>{const h=harness();h.locator.start();h.calls[0].fail({code:3});h.calls[1].fail({code:3});assert.equal(h.calls[2].options.maximumAge,86400000);h.calls[2].ok(h.fix(600000));assert.equal(h.results.length,0);assert.equal(h.candidates.at(-1).done,true);assert.equal(h.timers.size,0);});
test('permission refusal does not loop through more prompts',()=>{const h=harness();h.locator.start();h.calls[0].fail({code:1});assert.deepEqual(h.errors,['denied']);assert.equal(h.calls.length,1);assert.deepEqual(h.cleared,[1]);});
test('cancel rejects late callbacks from both one-shot and watch',()=>{const h=harness();h.locator.start();h.locator.cancel();h.calls[0].ok(h.fix());h.watches[0].ok(h.fix());h.advance(40000);assert.equal(h.results.length,0);assert.equal(h.errors.length,0);assert.equal(h.timers.size,0);});
test('retry ignores callbacks belonging to the previous request',()=>{const h=harness();h.locator.start();h.locator.start();h.calls[0].ok(h.fix());assert.equal(h.results.length,0);h.calls[1].ok(h.fix());assert.equal(h.results.length,1);});
test('invalid coordinates never become an origin',()=>{const h=harness();h.locator.start();const bad=h.fix();bad.coords.latitude=120;h.calls[0].ok(bad);assert.equal(h.results.length,0);h.advance(40000);assert.deepEqual(h.errors,['unavailable']);});
test('recent approximate device coordinates work for planning',()=>{const h=harness();h.locator.start();h.calls[0].ok(h.fix(20000,900));assert.equal(h.results[0].accuracy,900);});
test('failed one-shot and cache requests do not cancel a watch that can still return a fix',()=>{const h=harness();h.locator.start();h.calls[0].fail({code:3});h.calls[1].fail({code:3});h.calls[2].fail({code:3});assert.equal(h.errors.length,0);assert.equal(h.cleared.length,0);h.advance(18000);h.watches[0].ok(h.fix());assert.equal(h.results.length,1);assert.deepEqual(h.cleared,[1]);});
test('watch and one-shot failures together release the UI without waiting for the watchdog',()=>{const h=harness();h.locator.start();h.watches[0].fail({code:3});h.calls[0].fail({code:3});h.calls[1].fail({code:3});h.calls[2].fail({code:3});assert.deepEqual(h.errors,['unavailable']);assert.equal(h.timers.size,0);});
function permission(state='prompt'){
 const listeners=new Set();const status={state,addEventListener(type,fn){listeners.add(fn);},removeEventListener(type,fn){listeners.delete(fn);}};
 return {status,listeners,query:()=>Promise.resolve(status),set(state){status.state=state;for(const fn of [...listeners])fn();}};
}
test('waiting for permission does not consume the position acquisition budget',async()=>{
 const p=permission(),h=harness({permissions:p});h.locator.start();await Promise.resolve();h.advance(45000);
 assert.equal(h.errors.length,0);assert.equal(h.calls.length,1);assert.equal(h.locator.diagnostics.permission,'prompt');
 p.set('granted');h.watches[0].ok(h.fix());assert.equal(h.results.length,1);assert.equal(p.listeners.size,0);assert.equal(h.timers.size,0);
});
test('a permission grant gets the full acquisition deadline after a long prompt',async()=>{
 const p=permission(),h=harness({permissions:p});h.locator.start();await Promise.resolve();h.advance(45000);p.set('granted');h.advance(29000);assert.equal(h.errors.length,0);h.advance(1000);assert.deepEqual(h.errors,['unavailable']);
});
test('permission denial cancels native listeners and permission subscriptions',async()=>{
 const p=permission(),h=harness({permissions:p});h.locator.start();await Promise.resolve();p.set('denied');assert.deepEqual(h.errors,['denied']);assert.deepEqual(h.cleared,[1]);assert.equal(p.listeners.size,0);assert.equal(h.calls.length,1);
});
test('a hidden document does not turn a pending request into a false timeout',()=>{
 let visible=false;const h=harness({isVisible:()=>visible});h.locator.start();h.advance(45000);assert.equal(h.errors.length,0);assert.equal(h.calls.length,1);visible=true;h.watches[0].ok(h.fix());assert.equal(h.results.length,1);
});
test('unanswered permission stays bounded with a permission-specific message',async()=>{
 const p=permission(),h=harness({permissions:p});h.locator.start();await Promise.resolve();h.advance(120000);assert.deepEqual(h.errors,['permission-pending']);assert.equal(h.locator.diagnostics.errors.length,0);assert.equal(p.listeners.size,0);
});
test('app deadlines and actual browser timeout callbacks are reported separately',()=>{
 const h=harness();h.locator.start();h.advance(7000);assert.equal(h.locator.diagnostics.errors[0].source,'app');h.calls[1].fail({code:3});assert.equal(h.locator.diagnostics.errors[1].source,'browser');h.locator.cancel();
});
test('a stalled permission query cannot block location forever',async()=>{
 const h=harness({permissions:{query:()=>new Promise(()=>{})}});h.locator.start();h.advance(40000);assert.deepEqual(h.errors,['unavailable']);assert.equal(h.timers.size,0);
});
test('background timer throttling does not count hidden time after visibility resumes',()=>{
 let visible=false,changed;const source={addEventListener(type,fn){changed=fn;},removeEventListener(){changed=null;}};
 const h=harness({isVisible:()=>visible,visibilitySource:source});h.locator.start();h.jump(45000);visible=true;changed();h.advance(500);assert.equal(h.errors.length,0);assert.equal(h.calls.length,1);h.watches[0].ok(h.fix());assert.equal(h.results.length,1);assert.equal(changed,null);
});
