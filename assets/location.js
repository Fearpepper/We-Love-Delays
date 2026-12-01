/* Starting-point acquisition. Device positions only; no network-area guesses. */
(function(root){
 function create({geolocation,onResult,onCandidate=()=>{},onError=()=>{},onState=()=>{},now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  let active=null;
  const diagnostics={state:'idle',attempts:[],errors:[]};
  function cancel(){if(active){active.done=true;for(const timer of active.timers)clearTimer(timer);if(active.watch!==null){try{geolocation?.clearWatch?.(active.watch);}catch{}}active=null;}diagnostics.state='idle';}
  function start(){
   cancel();const run=active={done:false,timers:new Set(),watch:null,candidate:null,precise:false,cached:false,exhausted:false,watchFailed:false};
   diagnostics.attempts=[];diagnostics.errors=[];diagnostics.started=now();
   const current=()=>active===run&&!run.done;
   function state(value){diagnostics.state=value;onState(value);}
   function timer(fn,ms){const id=setTimer(()=>{run.timers.delete(id);if(current())fn();},ms);run.timers.add(id);return id;}
   function finish(kind,value){if(!current())return;cancel();diagnostics.state=kind;diagnostics.elapsed=now()-diagnostics.started;if(kind==='success')onResult(value);else if(kind==='review')onCandidate(value,true);else onError(value);}
   function receive(position){
    if(!current())return;
    const c=position?.coords,stamp=position?.timestamp;
    if(!c||![c.latitude,c.longitude,c.accuracy,stamp].every(Number.isFinite)||Math.abs(c.latitude)>90||Math.abs(c.longitude)>180||c.accuracy<0||stamp>now()+5000)return false;
    const fix={lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,timestamp:stamp},age=now()-stamp;
    if(age<=120000&&fix.accuracy<=2000){finish('success',fix);return true;}
    if(age<=86400000&&fix.accuracy<=50000){if(!run.candidate||stamp>run.candidate.timestamp||stamp===run.candidate.timestamp&&fix.accuracy<run.candidate.accuracy){run.candidate=fix;onCandidate(fix,false);}return false;}
    return false;
   }
   function unavailable(){
    if(run.watch!==null&&!run.watchFailed){run.exhausted=true;state('waiting');return;}
    finish(run.candidate?'review':'error',run.candidate||'unavailable');
   }
   function request(kind){
    if(!current())return;
    if(kind==='precise'){if(run.precise)return;run.precise=true;state('improving');}
    if(kind==='cached'){if(run.cached)return;run.cached=true;state('cached');}
    const precise=kind==='precise',cached=kind==='cached',timeout=cached?5000:precise?12000:6000;
    diagnostics.attempts.push(kind);
    let failed=false;
    function failure(error){
     if(!current()||failed)return;failed=true;clearTimer(deadline);run.timers.delete(deadline);
     const code=Number(error?.code)||2;diagnostics.errors.push({attempt:kind,code});
     if(code===1){finish('error','denied');return;}
     if(kind==='standard')request('precise');
     else if(kind==='precise'){if(run.candidate)unavailable();else request('cached');}
     else unavailable();
    }
    const deadline=timer(()=>failure({code:3}),timeout+1000);
    try{geolocation.getCurrentPosition(position=>{
     if(!current())return;
     if(receive(position))return;
     if(cached){if(run.candidate)finish('review',run.candidate);else unavailable();return;}
     if(!precise)request('precise');
    },failure,{enableHighAccuracy:precise,maximumAge:cached?86400000:0,timeout});}catch{failure({code:2});}
   }
   state('finding');
   if(!geolocation){finish('error','unsupported');return;}
   timer(()=>{finish(run.candidate?'review':'error',run.candidate||'unavailable');},30000);
   // Listen from the start: Safari may update a watch even when one-shot requests time out.
   if(current()&&typeof geolocation.watchPosition==='function'){
    try{const id=geolocation.watchPosition(receive,error=>{if(current()){run.watchFailed=true;diagnostics.errors.push({attempt:'watch',code:Number(error?.code)||2});if(run.exhausted)finish(run.candidate?'review':'error',run.candidate||'unavailable');}},{enableHighAccuracy:true,maximumAge:0,timeout:20000});if(current())run.watch=id;else geolocation.clearWatch?.(id);}catch{}
   }
   if(current())request('standard');
  }
  return {start,cancel,diagnostics};
 }
 const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WLDLocation=api;
})(typeof window!=='undefined'?window:this);
