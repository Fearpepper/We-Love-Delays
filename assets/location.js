/* Starting-point acquisition. Device positions only; no network-area guesses. */
(function(root){
 function create({geolocation,permissions=null,isVisible=()=>true,visibilitySource=null,onResult,onCandidate=()=>{},onError=()=>{},onState=()=>{},now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  let active=null;
  const diagnostics={version:74,state:'idle',permission:'unknown',attempts:[],errors:[]};
  function cancel(){if(active){active.done=true;for(const timer of active.timers)clearTimer(timer.id);for(const cleanup of active.cleanups)cleanup();if(active.watch!==null){try{geolocation?.clearWatch?.(active.watch);}catch{}}active=null;}diagnostics.state='idle';}
  function start(){
   cancel();const run=active={done:false,timers:new Set(),watch:null,candidate:null,precise:false,cached:false,exhausted:false,watchFailed:false,permission:'unknown',checkingPermission:false,cleanups:[],resumeTasks:[]};
   diagnostics.attempts=[];diagnostics.errors=[];diagnostics.permission='unknown';diagnostics.started=now();
   const current=()=>active===run&&!run.done;
   function state(value){diagnostics.state=value;onState(value);}
   function stopTimer(token){clearTimer(token.id);run.timers.delete(token);}
   function timer(fn,ms,wall=false){
    const token={id:null,remaining:ms,last:now(),wall};run.timers.add(token);
    function tick(){
     if(!current())return;
     const time=now();
     if(wall||!run.checkingPermission&&run.permission!=='prompt'&&isVisible())token.remaining-=Math.max(0,time-token.last);
     token.last=time;
     if(token.remaining<=0){run.timers.delete(token);fn();return;}
     token.id=setTimer(tick,Math.min(500,token.remaining));
    }
    token.id=setTimer(tick,Math.min(500,ms));return token;
   }
   function resetBudgetClocks(){for(const token of run.timers)if(!token.wall)token.last=now();}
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
    function failure(error,source='browser'){
     if(!current()||failed)return;
     const code=Number(error?.code)||2;
     if(code!==1&&run.permission==='prompt'){run.resumeTasks.push(()=>failure(error,source));return;}
     failed=true;stopTimer(deadline);
     diagnostics.errors.push({attempt:kind,code,source});
     if(code===1){finish('error','denied');return;}
     if(kind==='standard')request('precise');
     else if(kind==='precise'){if(run.candidate)unavailable();else request('cached');}
     else unavailable();
    }
    const deadline=timer(()=>failure({code:3},'app'),timeout+1000);
    try{geolocation.getCurrentPosition(position=>{
     if(!current())return;
     if(receive(position))return;
     if(cached){if(run.candidate)finish('review',run.candidate);else unavailable();return;}
     if(!precise)request('precise');
    },failure,{enableHighAccuracy:precise,maximumAge:cached?86400000:0,timeout});}catch{failure({code:2},'exception');}
   }
   state('finding');
   if(!geolocation){finish('error','unsupported');return;}
   if(typeof visibilitySource?.addEventListener==='function'){visibilitySource.addEventListener('visibilitychange',resetBudgetClocks);run.cleanups.push(()=>visibilitySource.removeEventListener('visibilitychange',resetBudgetClocks));}
   // Browser acquisition time excludes permission prompts and hidden documents.
   // Keep native calls in this click task, but pause app deadlines while permission is pending.
   if(typeof permissions?.query==='function'){
    run.checkingPermission=true;
    const queryLimit=timer(()=>{run.checkingPermission=false;resetBudgetClocks();},2000,true);
    try{Promise.resolve(permissions.query({name:'geolocation'})).then(status=>{
     if(!current())return;stopTimer(queryLimit);run.checkingPermission=false;resetBudgetClocks();
     function changed(){
      if(!current())return;
      resetBudgetClocks();const previous=run.permission;run.permission=status.state;diagnostics.permission=status.state;
      if(status.state==='denied'){finish('error','denied');return;}
      if(status.state==='prompt'){state('permission');return;}
      if(previous==='prompt'){state('finding');for(const task of run.resumeTasks.splice(0))task();}
     }
     if(typeof status.addEventListener==='function'){
      status.addEventListener('change',changed);run.cleanups.push(()=>status.removeEventListener('change',changed));
     }else{const previous=status.onchange;status.onchange=changed;run.cleanups.push(()=>{if(status.onchange===changed)status.onchange=previous;});}
     changed();
    }).catch(()=>{if(current()){stopTimer(queryLimit);run.checkingPermission=false;resetBudgetClocks();}});}catch{stopTimer(queryLimit);run.checkingPermission=false;resetBudgetClocks();}
   }
   timer(()=>{if(run.permission==='prompt')finish('error','permission-pending');},120000,true);
   timer(()=>{finish(run.candidate?'review':'error',run.candidate||'unavailable');},30000);
   // Listen from the start: Safari may update a watch even when one-shot requests time out.
   if(current()&&typeof geolocation.watchPosition==='function'){
    try{const id=geolocation.watchPosition(receive,error=>{if(current()){run.watchFailed=true;diagnostics.errors.push({attempt:'watch',code:Number(error?.code)||2,source:'browser'});if(run.exhausted)finish(run.candidate?'review':'error',run.candidate||'unavailable');}},{enableHighAccuracy:true,maximumAge:0,timeout:20000});if(current())run.watch=id;else geolocation.clearWatch?.(id);}catch{run.watchFailed=true;diagnostics.errors.push({attempt:'watch',code:2,source:'exception'});}
   }
   if(current())request('standard');
  }
  return {start,cancel,diagnostics};
 }
 const api={create,version:74};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WLDLocation=api;
})(typeof window!=='undefined'?window:this);
