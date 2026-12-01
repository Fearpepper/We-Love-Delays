
const $=id=>document.getElementById(id);
/* Native mobile scroll: Map tab jumps to the real map; Routes jumps to the planner. */
function scrollMobileView(view){
 if(window.innerWidth>790)return false;
 if(typeof window.wldSelectTab==='function'){window.wldSelectTab(view);return true}
 document.body.classList.remove('app-map-mode');
 const target=view==='map'?$('map'):view==='guide'?($('navigationPanel').classList.contains('hidden')?$('map'):$('navigationPanel')):$('originSearch');
 if(target)requestAnimationFrame(()=>target.scrollIntoView({behavior:'smooth',block:view==='map'?'center':'start'}));
 for(const [id,on] of [['appTrips',view==='routes'],['appMap',view==='map'],['appGuide',view==='guide']]){$(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on))}
 return true;
}
function setAppView(view){
 if(view==='guide'&&typeof window.wldSelectTab==='function'){window.wldSelectTab('guide');return;}
 if(scrollMobileView(view))return;
 const map=view==='map'||view==='guide';
 document.body.classList.toggle('app-map-mode',map);
 for(const [id,active] of [['appTrips',!map],['appMap',view==='map'],['appGuide',view==='guide']]){
  const el=$(id);el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));
 }
 if(view==='guide'&&activeNavigation){
  $('appSheetTitle').textContent=$('navTitle').textContent;
  $('appSheetText').textContent=$('navNext').textContent+' · '+$('navStatus').textContent;
 }else if(view==='guide'){
  $('appSheetTitle').textContent='No route selected';$('appSheetText').textContent='Select a recommended route from Routes to see directions.';
 }else{
  $('appSheetTitle').textContent=activeNavigation?$('navTitle').textContent:'Explore the map';
  $('appSheetText').textContent=activeNavigation?$('navNext').textContent:'Choose a route to display its bus stops.';
 }
 if(routeMap)setTimeout(()=>routeMap.invalidateSize(),260);
}
$('appTrips').onclick=()=>setAppView('routes');
$('appMap').onclick=()=>setAppView('map');
$('appGuide').onclick=()=>setAppView('guide');
window.addEventListener('resize',()=>{if(routeMap)routeMap.invalidateSize()});
let network=null,patterns=[],selected=null,locationPoint=null,journey=null,delayDemo=0,demo=false,arrivalDelay=null;let demoPoints=0;let points=0;try{points=Number(localStorage.getItem('wld-berkeley-points')||0)||0}catch(e){}$('points').textContent=points;
const REWARD_HISTORY_KEY='wld-berkeley-reward-history';
let rewardHistory=[];try{const saved=JSON.parse(localStorage.getItem(REWARD_HISTORY_KEY)||'[]');if(Array.isArray(saved))rewardHistory=saved.filter(x=>x&&typeof x==='object').slice(0,20)}catch(e){}
function renderRewardHistory(){
 const el=$('rewardHistory');el.innerHTML='';
 if(!rewardHistory.length){el.textContent='No rewards collected yet. Your points stay saved on this browser.';return}
 for(const item of rewardHistory.slice(0,8)){
  const line=document.createElement('p');line.className='hint';line.style.margin='8px 0';
  line.textContent='+'+item.earned+' pts · '+item.minutes+' min · '+item.route+' · '+new Date(item.time).toLocaleDateString();
  el.append(line);
 }
}
// 511 provides both scheduled and predicted times. Never call a prediction live
// unless the vehicle's own report is recent and the expected time is plausible.
function freshArrivalPrediction(visit,now=Date.now()){
 const recorded=Date.parse(visit?.recorded||'');
 const expected=Date.parse(visit?.expected||'');
 const aimed=Date.parse(visit?.aimed||'');
 if(![recorded,expected,aimed].every(Number.isFinite))return null;
 if(recorded>now+60000||now-recorded>300000)return null;
 if(expected<now-120000||expected>now+14400000)return null;
 return {recorded,expected,aimed,delayMinutes:Math.max(0,Math.round((expected-aimed)/60000))};
}
function isFreshJourneyPrediction(j,now=Date.now()){
 return !!(j&&!j.demo&&Number.isFinite(j.delay)&&Number.isFinite(j.sampled)&&now-j.sampled<150000&&Number.isFinite(j.recorded)&&j.recorded<=now+60000&&now-j.recorded<=300000);
}
// The Guide shows all useful live-trip information; there is no separate dashboard.
function updateLiveDashboard(){
 const active=!!journey;
 const panel=$('guidePrediction');
 if(panel)panel.hidden=!active;
 const fresh=isFreshJourneyPrediction(journey);
 const delay=active?(journey.demo?delayDemo:(fresh?journey.delay:null)):null;
 $('liveRouteText').textContent=active?journey.route+(journey.demo?' · Simulation':journey.untracked?' · Route guide':journey.transfer?' · Final bus destination prediction':' · 511 destination prediction'):'No active trip';
 $('liveTrackingState').textContent=!active?'No active trip':journey.demo?'Simulation active':journey.untracked?'Trip in progress · delay rewards unavailable':fresh?'Fresh 511 vehicle prediction':'Awaiting a fresh 511 prediction';
 $('liveDelayValue').textContent=delay===null?'—':String(delay);
 $('livePointsValue').textContent=delay===null?'0':String(Math.max(0,delay)*10);
 $('liveDataNote').textContent=!active?'Start a trip in Guide to monitor its predicted delay.':journey.demo?'Demo points only. No live transit data or saved rewards.':journey.untracked?'Follow the route directions. This trip can be completed, but delay rewards are not supported for it.':fresh?(journey.transfer?'Transfer points use the final bus prediction only. Earlier-leg delays are not added. This is not an observed arrival.':'Provisional points based on a recent 511 prediction, not an observed arrival.'):'No fresh matching 511 prediction. Provisional points are unavailable.';
 $('liveLastUpdate').textContent=journey?.recorded&&fresh?'Vehicle last reported '+fmt(new Date(journey.recorded).toISOString())+'. Predictions may change.':journey?.demo?'Simulation only; no vehicle report.':journey?.untracked?'Delay prediction tracking is not supported for this route.':'511 predictions update while the trip remains open.';
 const arrival=$('guideArrivalSummary');
 if(arrival){const expected=Date.parse(journey?.expected),valid=fresh&&Number.isFinite(expected);const remaining=valid?Math.ceil((expected-Date.now())/60000):null;
  arrival.textContent=remaining===null?'Destination arrival prediction unavailable':remaining<0?'Predicted destination arrival time has passed · refresh for an update':'Final bus stop'+' ETA · '+remaining+' min · ~'+fmt(new Date(expected).toISOString());
 }
 $('liveRefresh').disabled=!active||journey.demo||journey.untracked;
}
function updateDelayPreview(){
 const el=$('delayPreview');
 if(!journey){el.textContent='Start a selected trip to track delay rewards.';updateLiveDashboard();return}
 if(journey.demo){el.textContent='Simulation: '+delayDemo+' min · '+delayDemo*10+' fictional demo points.';updateLiveDashboard();return}
 el.textContent=!isFreshJourneyPrediction(journey)?'511 delay data is not confirmed for this trip. The prototype will not invent a delay or award unverified points.':'511 destination prediction: scheduled '+fmt(journey.aimed)+' · predicted '+fmt(journey.expected)+' · '+journey.delay+' min late · '+journey.delay*10+' provisional prototype points. Vehicle reported '+fmt(new Date(journey.recorded).toISOString())+'. Not an observed arrival.';updateLiveDashboard();
}
async function sampleJourneyDelay(){
 const j=journey;if(!j||j.demo||j.untracked||j.busy||document.hidden||!navigator.onLine)return;
 if(j.transfer){
  const boardIndex=activeNavigation?.steps.findIndex(x=>x.kind==='board'&&x.legIndex===j.finalLegIndex)??-1;
  if(boardIndex<0||activeNavigation.progress<=boardIndex){j.delay=null;j.sampled=null;j.recorded=null;$('journeyStatus').textContent='Trip started. Mark boarding the final bus complete to track its destination delay. Earlier-leg delays are not added.';updateDelayPreview();return;}
 }
 j.busy=true;
 try{
  const response=await api('/api/arrivals?code='+encodeURIComponent(j.exitCode));
  if(j!==journey||!navigator.onLine)return;
  const norm=x=>String(x||'').split(':').pop().replace(/[^a-z0-9]/gi,'').toLowerCase();
  const routeMatches=(response.arrivals||[]).filter(x=>norm(x.route)===norm(j.routeId));
  const fresh=routeMatches.filter(x=>freshArrivalPrediction(x));
  const visit=j.vehicle?fresh.find(x=>x.vehicle&&String(x.vehicle)===String(j.vehicle)):(fresh.length===1?fresh[0]:null);
  const prediction=freshArrivalPrediction(visit);
  if(!prediction){
   j.delay=null;j.sampled=null;j.recorded=null;j.aimed=null;j.expected=null;
   $('journeyStatus').textContent=routeMatches.length===0?'511 has no destination prediction for this route. No points can be verified.':fresh.length===0?'511 destination predictions are missing or stale. No points awarded.':fresh.length>1&&!j.vehicle?'511 reports multiple buses on this route; the prototype cannot identify your bus. No points awarded.':'No recent prediction for the previously matched vehicle. No points awarded.';
   return;
  }
  // A missing vehicle identifier cannot be safely carried over to another bus.
  if(!visit.vehicle){
   j.delay=null;j.sampled=null;j.recorded=null;
   $('journeyStatus').textContent='511 did not identify the vehicle. Trip delay cannot be attributed; no points awarded.';
   return;
  }
  j.vehicle=String(visit.vehicle);
  j.delay=prediction.delayMinutes;j.sampled=Date.now();j.recorded=prediction.recorded;
  j.aimed=visit.aimed;j.expected=visit.expected;
  $('journeyStatus').textContent='511 destination: scheduled '+fmt(visit.aimed)+', predicted '+fmt(visit.expected)+' ('+j.delay+' min late). Vehicle last reported '+fmt(visit.recorded)+'.';
 }catch(e){if(j===journey){j.delay=null;j.sampled=null;j.recorded=null;$('journeyStatus').textContent='Live tracking unavailable: '+e.message}}
 finally{j.busy=false;if(j===journey)updateDelayPreview()}
}
function stopDelayMonitor(){if(window.wldDelayTimer){clearInterval(window.wldDelayTimer);window.wldDelayTimer=null}}

renderRewardHistory();
$('exportRewards').onclick=()=>{
 const backup={app:'we-love-delays',version:1,exportedAt:new Date().toISOString(),points,rewardHistory};
 const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='we-love-delays-rewards.json';document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
 $('backupStatus').textContent='Rewards backup created. Keep the file somewhere safe.';
};
$('importRewards').onclick=()=>$('rewardsFile').click();
$('rewardsFile').onchange=async e=>{
 const file=e.target.files?.[0];if(!file)return;
 try{
  if(file.size>200000)throw Error('Backup file is too large.');
  const data=JSON.parse(await file.text());
  if(data?.app!=='we-love-delays'||data.version!==1||!Number.isSafeInteger(data.points)||data.points<0||!Array.isArray(data.rewardHistory))throw Error('Not a valid We Love Delays rewards backup.');
  if(data.rewardHistory.length>20)throw Error('Backup has too many history entries.');
  const history=data.rewardHistory.map(x=>{
   if(!x||!Number.isSafeInteger(x.earned)||x.earned<0||!Number.isSafeInteger(x.minutes)||x.minutes<0||typeof x.route!=='string'||x.route.length>150||typeof x.time!=='string'||!Number.isFinite(Date.parse(x.time)))throw Error('Backup contains invalid trip history.');
   return {earned:x.earned,minutes:x.minutes,route:x.route,time:x.time};
  });
  if(!window.confirm('Imported prototype points are unverified and cannot be redeemed. Replace your current '+points+' points and '+rewardHistory.length+' saved trips with '+data.points+' points and '+history.length+' trips from this backup?'))return;
  try{
   localStorage.setItem('wld-berkeley-points',String(data.points));
   localStorage.setItem(REWARD_HISTORY_KEY,JSON.stringify(history));
  }catch(err){throw Error('Browser storage is unavailable; import was not completed.')}
  points=data.points;rewardHistory=history;$('points').textContent=points;renderRewardHistory();
  $('backupStatus').textContent='✓ Rewards restored: '+points+' points and '+history.length+' saved trips.';
 }catch(err){$('backupStatus').textContent='Could not import rewards: '+err.message}
 finally{e.target.value=''}
};
function say(s){$('message').textContent=s}function option(sel,label,value){const o=document.createElement('option');o.value=value;o.textContent=label;sel.append(o)}function reset(sel,label){sel.innerHTML='';option(sel,label,'');sel.disabled=true}function fmt(x){if(!x)return '—';const d=new Date(x);return isNaN(d)?'—':d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}function distance(a,b,c,d){const r=Math.PI/180,x=(c-a)*r,y=(d-b)*r*Math.cos((a+c)/2*r);return Math.hypot(x,y)*6371}async function api(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),url.startsWith('/api/network')?120000:45000);
 try{
  const r=await fetch(url,{signal:controller.signal});
  const data=await r.json().catch(()=>{throw Error('Transit service returned an unreadable response. Please retry.');});
  if(!r.ok)throw Error(data.error||'Transit service is temporarily unavailable. Please retry.');
  return data;
 }catch(e){if(e.name==='AbortError')throw Error('Transit service took too long to respond. Check your connection and retry.');throw e}
 finally{clearTimeout(timer)}
}function show(){ $('welcome').classList.add('off');$('welcome').style.pointerEvents='none';$('welcome').style.visibility='hidden';window.scrollTo({top:0,behavior:'smooth'})} $('startNow').onclick=show;$('home').onclick=()=>{$('welcome').classList.remove('off');$('welcome').style.pointerEvents='auto';$('welcome').style.visibility='visible';};
async function load(){try{const st=await api('/api/status');window.wldTransitConfigured=Boolean(st.transit_configured);$('feedStatus').textContent=st.transit_configured?'● Transit connected':st.configured?'● AC Transit · 511 connected':'● API token not configured';if(!st.configured){say('511 API token is missing in Render environment settings. Live routes cannot load. Demo is available only if you explicitly choose it.');$('feedStatus').textContent='● 511 token missing';return}say('Downloading AC Transit routes and stop patterns from 511. First load may take a moment…');const loaded=await api('/api/network');network={...loaded,stops:{...loaded.stops,...Object.fromEntries(Object.entries(network?.stops||{}).filter(([,stop])=>stop.transitOnly))}};demo=false;populateRoutes();populateStopSuggestions();if(locationPoint&&pendingLocationOrigin)applyStartingCoordinates(locationPoint.lat,locationPoint.lon,locationPoint.confirmedLast?'Confirmed last location':'Your location',locationPoint.accuracy,locationPoint.timestamp);say('AC Transit data loaded. Enter two stops to find direct or one-transfer bus options.')}catch(e){say('Live data unavailable: '+e.message+' · The app will not substitute simulated routes. You may choose demo mode manually.');$('feedStatus').textContent='● Live data unavailable';reset($('route'),'Live routes unavailable');reset($('pattern'),'Select a route first');reset($('board'),'Select a direction first');reset($('exit'),'Select a boarding stop first')}finally{window.wldNetworkReady=true;window.dispatchEvent(new Event('wld:network-ready'))}}
function populateRoutes(){const r=$('route'),filter=$('routeFilter').value.trim().toLowerCase(),previous=r.value;reset(r,'Select an AC Transit bus route');const routes=(network.routes||[]).filter(x=>(x.name+' '+(x.description||'')).toLowerCase().includes(filter));routes.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true})).forEach(x=>option(r,x.name+(x.description?' · '+x.description:''),x.id));r.disabled=!routes.length;if(routes.some(x=>x.id===previous))r.value=previous;else {reset($('pattern'),'Select a route first');reset($('board'),'Select a direction first');reset($('exit'),'Select a boarding stop first');$('preview').disabled=true;$('startJourney').disabled=true}if(!routes.length)say('No routes match this filter. Clear the filter or try a different route number.')} $('routeFilter').oninput=()=>{if(network)populateRoutes()};

function populateStopSuggestions(){
 // Refresh text entered while the route network was still loading.
 for(const id of ['originSearch','place']){
  if($(id).value.trim()&&!selectedStopIds[id]&&!selectedPlaces[id])$(id).dispatchEvent(new Event('input',{bubbles:true}));
 }
}
function matchStops(q){q=(q||'').trim().toLowerCase();if(!q||!network)return [];const ctx=placeSearchContext();if((ctx.area&&!/berkeley|oakland|emeryville|east bay/i.test(ctx.area))||(ctx.focus&&distance(ctx.focus.lat,ctx.focus.lon,37.8715,-122.2585)>80))return [];const all=Object.values(network.stops).filter(s=>!s.transitOnly);const exact=all.filter(s=>s.name.toLowerCase()===q||String(s.code||'').toLowerCase()===q);return (exact.length?exact:q.length>=3?all.filter(s=>s.name.toLowerCase().includes(q)):[]).slice(0,100)}
const selectedPlaces={originSearch:null,place:null};const selectedStopIds={originSearch:null,place:null};
const placeRequests=new Map(),searchPins=new Map();
function placeSearchContext(){
 const area=String(window.wldSearchArea||'').trim();
 const fix=locationPoint&&Number.isFinite(locationPoint.lat)&&Number.isFinite(locationPoint.lon)&&Number.isFinite(locationPoint.timestamp)&&Date.now()-locationPoint.timestamp<120000?locationPoint:null;
 const focus=area?null:fix||(routeMap?{lat:routeMap.getCenter().lat,lon:routeMap.getCenter().lng}:null);
 return {area,focus};
}
function lookupPlaces(value){
 const q=value.trim().toLowerCase(),context=placeSearchContext(),params=new URLSearchParams({q});
 if(context.area)params.set('area',context.area);
 if(context.focus){params.set('lat',context.focus.lat.toFixed(3));params.set('lon',context.focus.lon.toFixed(3));}
 const key=params.toString(),hit=placeRequests.get(key);
 if(hit&&Date.now()-hit.time<900000)return hit.promise;
 const promise=api('/api/places?'+params).catch(e=>{placeRequests.delete(key);throw e});
 placeRequests.set(key,{time:Date.now(),promise});
 if(placeRequests.size>50)placeRequests.delete(placeRequests.keys().next().value);
 return promise;
}
window.wldRefreshPlaceSuggestions=()=>{placeRequests.clear();for(const id of ['originSearch','place'])$(id).dispatchEvent(new Event('wld:search-context'));};
function selectSearchPlace(id,item){
 if(id==='originSearch'){cancelStartingLocationRequest();if($('locationHelp'))$('locationHelp').hidden=true;}
 selectedPlaces[id]=item;selectedStopIds[id]=null;$(id).value=item.name;
 $(id==='originSearch'?'originSuggestions':'destinationSuggestions').replaceChildren();
 if(ensureMap()){
  const old=searchPins.get(id);if(old)routeMap.removeLayer(old);
  searchPins.set(id,L.marker([item.lat,item.lon]).bindPopup(item.name).addTo(routeMap));
  const pins=[...searchPins.values()].map(marker=>marker.getLatLng());
  if(pins.length>1){const covered=$('map').parentElement.id==='planMapHost'&&innerWidth>790?Math.min(480,$('map').clientWidth*.45):55;routeMap.fitBounds(L.latLngBounds(pins),{paddingTopLeft:[covered,55],paddingBottomRight:[55,55],maxZoom:15});}else routeMap.setView(pins[0],15);
 }
}
let searchMapClick=null;
window.wldPickSearchLocation=id=>{
 if(id==='originSearch')cancelStartingLocationRequest();
 mapFollowing=false;if(routeMap)routeMap.stop();updateMapFollowControl();
 if(!['originSearch','place'].includes(id))return;
 window.wldSelectTab?.('map');
 if(!ensureMap()){say('Map unavailable. Search by address or bus stop and retry.');return;}
 $('mapText').textContent='Tap the map to set your '+(id==='originSearch'?'starting point':'destination')+'.';
 if(searchMapClick)routeMap.off('click',searchMapClick);
 searchMapClick=e=>{
  const {lat,lng:lon}=e.latlng;if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
  routeMap.off('click',searchMapClick);searchMapClick=null;$('networkAreaHint')?.remove();
  selectSearchPlace(id,{name:id==='originSearch'?'Map-selected starting point':'Map-selected destination',lat,lon,source:'Your map pin'});
  window.wldSelectTab?.('routes');say('Map location selected. Find routes to compare nearby boarding and destination stops.');
 };
 routeMap.on('click',searchMapClick);setTimeout(()=>routeMap.invalidateSize(),100);
};
function nearbyStops(point,radius=0.5,limit=18){
 if(!point||!Number.isFinite(point.lat)||!Number.isFinite(point.lon))return [];
 return Object.values(network?.stops||{}).filter(s=>Number.isFinite(s.lat)&&Number.isFinite(s.lon))
  .map(s=>({s,d:distance(point.lat,point.lon,s.lat,s.lon)})).filter(x=>x.d<=radius).sort((a,b)=>a.d-b.d).slice(0,limit).map(x=>x.s);
}
function attachAutocomplete(inputId,listId){
 const field=$(inputId),list=$(listId);let request=0,timer=null;
 field.addEventListener('wld:search-context',()=>{
  request++;clearTimeout(timer);list.replaceChildren();
  if(field.value.trim()&&!selectedPlaces[inputId]&&!selectedStopIds[inputId])field.dispatchEvent(new Event('input',{bubbles:true}));
 });
 field.addEventListener('input',()=>{
  if(inputId==='originSearch'){cancelStartingLocationRequest();if($('locationHelp'))$('locationHelp').hidden=true;}
  mapFollowing=false;if(routeMap)routeMap.stop();updateMapFollowControl();
  selectedPlaces[inputId]=null;selectedStopIds[inputId]=null;const current=++request;clearTimeout(timer);list.innerHTML='';
  const q=field.value.trim().toLowerCase();if(q.length<2)return;
  const seen=new Set(),matches=[];
  for(const stop of matchStops(q)){const name=stop.name||'';if(name.toLowerCase().includes(q)&&!seen.has(name)){seen.add(name);matches.push({name,type:'stop',id:stop.id})}}
  matches.sort((a,b)=>(a.name.toLowerCase().startsWith(q)?0:1)-(b.name.toLowerCase().startsWith(q)?0:1)||a.name.localeCompare(b.name));
  const draw=(places=[])=>{if(current!==request)return;list.innerHTML='';
   const choices=[...matches.slice(0,5),...places.slice(0,5).map(p=>({...p,type:'place'}))];
   for(const item of choices){const btn=document.createElement('button');btn.type='button';btn.textContent=(item.type==='place'?'📍 ':'🚌 ')+item.name+(item.detail?' · '+item.detail:'');btn.onclick=()=>{if(inputId==='originSearch')cancelStartingLocationRequest();request++;clearTimeout(timer);field.value=item.name;selectedPlaces[inputId]=item.type==='place'?item:null;selectedStopIds[inputId]=item.type==='stop'?item.id:null;list.innerHTML='';field.focus();if(item.type==='place')selectSearchPlace(inputId,item);};list.append(btn)}
  };
  draw();if(q.length>=3){timer=setTimeout(async()=>{try{const data=await lookupPlaces(q);if(current!==request)return;draw(data.places||[]);if(!(data.places||[]).length&&!matches.length){list.textContent='No matches nearby. Try a name or address.'}}catch(e){if(current===request){const note=document.createElement('div');note.className='hint';note.style.padding='10px';note.textContent='Search unavailable. Choose a point on the map.';const pin=document.createElement('button');pin.type='button';pin.textContent='Choose on map';pin.onclick=()=>{request++;clearTimeout(timer);list.replaceChildren();window.wldPickSearchLocation(inputId);};list.append(note,pin)}}},900)}
 });
 field.addEventListener('keydown',e=>{if(e.key==='Escape')list.innerHTML='';if(e.key==='ArrowDown'&&list.firstElementChild){e.preventDefault();list.firstElementChild.focus()}});
 list.addEventListener('keydown',e=>{if(e.key==='ArrowDown'&&document.activeElement.nextElementSibling){e.preventDefault();document.activeElement.nextElementSibling.focus()}if(e.key==='Escape'){list.innerHTML='';field.focus()}});
 document.addEventListener('click',e=>{if(e.target!==field&&!list.contains(e.target))list.innerHTML=''});
}
function stopsForInput(id){
 if(selectedStopIds[id]&&network.stops[selectedStopIds[id]])return [network.stops[selectedStopIds[id]]];
 const place=selectedPlaces[id];if(!place)return matchStops($(id).value);
 const candidates=Object.values(network.stops).filter(s=>!s.transitOnly&&Number.isFinite(s.lat)&&Number.isFinite(s.lon))
  .map(s=>({s,d:distance(Number(place.lat),Number(place.lon),s.lat,s.lon)}))
  .filter(x=>Number.isFinite(x.d)).sort((a,b)=>a.d-b.d);
 // Search up to a 1.2 km walk-radius for stops. Keep the closest 25 candidates
 // so a nearby but unserved stop doesn't hide a usable bus corridor.
 return candidates.filter(x=>x.d<=1.2).slice(0,25).map(x=>x.s);
}
attachAutocomplete('originSearch','originSuggestions');attachAutocomplete('place','destinationSuggestions');
function transportLabel(p){return (p.transportLabel||'Bus')+' '+routeName(p);}
function routeName(p){if(p.displayName)return p.displayName;return network.routes.find(r=>r.id===p.route)?.name||p.route}
function showTransferMap(first,second){
 if(!ensureMap()){$('mapText').textContent='Interactive map unavailable. See the transfer instructions above.';return}
 if(routeLayer)routeMap.removeLayer(routeLayer);
 routeLayer=L.featureGroup().addTo(routeMap);
 const bounds=[];
 for(const [leg,color] of [[first,'#d93838'],[second,'#2463b6']]){
  const points=leg.p.stops.slice(leg.start,leg.end+1).map(id=>network.stops[id]).filter(x=>x&&Number.isFinite(x.lat)&&Number.isFinite(x.lon)).map(x=>[x.lat,x.lon]);
  if(points.length>=2){L.polyline(points,{color,weight:5,opacity:.9}).addTo(routeLayer);bounds.push(...points)}
 }
 const stopA=network.stops[first.p.stops[first.start]],stopX=network.stops[first.p.stops[first.end]],stopY=network.stops[second.p.stops[second.start]],stopB=network.stops[second.p.stops[second.end]];
 for(const [stop,label,color] of [[stopA,'Board','#16803b'],[stopX,'Get off to transfer','#d93838'],[stopY,'Board second bus','#2463b6'],[stopB,'Destination','#16803b']]){
  if(stop&&Number.isFinite(stop.lat)&&Number.isFinite(stop.lon)){L.circleMarker([stop.lat,stop.lon],{radius:8,color,fillColor:'#fff',fillOpacity:1,weight:3}).bindPopup(label+': '+stop.name).addTo(routeLayer);bounds.push([stop.lat,stop.lon])}
 }
 
 if(bounds.length)routeMap.fitBounds(L.latLngBounds(bounds).pad(.18),{maxZoom:15});
 setTimeout(()=>routeMap.invalidateSize(),100);
 $('mapText').textContent='Red: first bus. Blue: second bus. Orange dashed: pedestrian paths where available. Bus lines connect published stop coordinates, not road geometry. Check crossings, accessibility and schedules.';
}
let activeNavigation=null,gpsWatchId=null,mapFollowing=false,mapFollowNeedsZoom=false,lastNavigationFix=null,navWatchGeneration=0;
// Fit only the stops on the selected journey. A stale GPS point must not
// force a Berkeley trip into a world-scale view.
function focusSelectedTripMap(){
 if(typeof L==='undefined'||!routeMap||!activeNavigation?.legs?.length)return false;
 if(gpsWatchId!==null&&!mapFollowing)return true;
 const mapElement=$('map'),rect=mapElement?.getBoundingClientRect();
 if(!rect||rect.width<100||rect.height<100)return false;
 if(mapFollowing&&lastNavigationFix&&Date.now()-lastNavigationFix.timestamp<=30000&&lastNavigationFix.accuracy<=200){routeMap.invalidateSize({pan:false});routeMap.panTo([lastNavigationFix.lat,lastNavigationFix.lon],{animate:false});return true;}
 const points=[];
 for(const leg of activeNavigation.legs){
  for(const id of leg.p.stops.slice(leg.start,leg.end+1)){
   const stop=network?.stops?.[id];
   if(stop&&Number.isFinite(stop.lat)&&Number.isFinite(stop.lon))points.push([stop.lat,stop.lon]);
  }
 }
 if(!points.length)return false;
 routeMap.invalidateSize({pan:false});
 routeMap.fitBounds(L.latLngBounds(points),{padding:[32,32],maxZoom:16,animate:false});
 return true;
}
window.wldFocusSelectedTripMap=focusSelectedTripMap;
function navStopTracking(){
 navWatchGeneration++;mapFollowing=false;mapFollowNeedsZoom=false;lastNavigationFix=null;if(routeMap)routeMap.stop();
 if(gpsWatchId!==null&&navigator.geolocation){navigator.geolocation.clearWatch(gpsWatchId);gpsWatchId=null;if(locationPoint)$('mapText').textContent='Tracking stopped. Blue dot shows your last location.';}
 $('navStart').disabled=false;$('navStop').disabled=true;updateMapFollowControl();
}
// Freeze resolved endpoints too: typed stop names can match both sides of a street.
function captureNavigationSearch(){
 const state=window.wldCaptureSearch?.();if(!state)return null;
 for(const [id,key] of [['originSearch','origin'],['place','destination']]){
  if(state.stopIds[id]||state.places[id])continue;
  const point=walkingEndpoint(id);if(!point)continue;
  if(point.id)state.stopIds[id]=point.id;
  else if(Number.isFinite(point.lat)&&Number.isFinite(point.lon))state.places[id]={lat:point.lat,lon:point.lon,name:state[key]};
 }
 return state;
}
function setNavigation(legs,transitPlan=null){
 navStopTracking();
 const timing=estimateTripTiming(legs),steps=[];
 const walk=(a,b)=>a&&b&&Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Number.isFinite(b.lat)&&Number.isFinite(b.lon)?Math.ceil(distance(a.lat,a.lon,b.lat,b.lon)*1000/75):null;
 const firstStop=network.stops[legs[0].p.stops[legs[0].start]];
 if(timing.walkStart!==null&&timing.walkStart>0)steps.push({stop:firstStop,kind:'walk-start',label:'Walk to '+(firstStop?.name||'first bus stop'),estimate:'Checking pedestrian walking route…'});
 else steps.push({stop:firstStop,kind:'walk-start',label:'Reach '+(firstStop?.name||'first bus stop'),estimate:timing.walkStart===0?'At or very near the stop':'Walking route unavailable until a starting place or GPS location is provided'});
 for(let k=0;k<legs.length;k++){
  const leg=legs[k],from=network.stops[leg.p.stops[leg.start]],to=network.stops[leg.p.stops[leg.end]];
  const count=Math.max(1,leg.end-leg.start),low=Math.max(2,Math.round(count*1.5)),high=Math.max(low+2,Math.round(count*3));
  steps.push({stop:from,kind:'board',legIndex:k,label:'Wait for and board '+transportLabel(leg.p)+' at '+(from?.name||'boarding stop'),estimate:'Scheduled departure loading below · waiting time depends on actual service'});
  steps.push({stop:to,kind:'ride',legIndex:k,label:'Ride '+transportLabel(leg.p)+' and get off at '+(to?.name||'destination stop'),estimate:'Scheduled riding time loading below · '+count+' stops'});
  if(k<legs.length-1){
   const next=network.stops[legs[k+1].p.stops[legs[k+1].start]];
   if(next?.id!==to?.id){const minutes=walk(to,next);steps.push({stop:next,kind:'walk-transfer',legIndex:k,label:'Walk to '+(next?.name||'next boarding stop')+' for the transfer',estimate:'Checking pedestrian transfer route…'});}
  }
 }
 const last=network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]];
 if(timing.walkEnd!==null&&timing.walkEnd>0)steps.push({stop:selectedPlaces.place||null,kind:'walk-end',label:'Walk from '+(last?.name||'last stop')+' to your destination',estimate:'Checking pedestrian walking route…'});
 else if(timing.walkEnd===null)steps.push({stop:null,label:'Continue from the last stop to your destination',estimate:'Walking route unavailable until a destination place is provided'});
 stopDelayMonitor();journey=null;$('finishJourney').disabled=true;updateDelayPreview();
 activeNavigation={legs,steps,progress:0,plan:{...currentPlan},search:captureNavigationSearch(),reminded:new Set(),provider:transitPlan?'Transit':'511'};
 if(transitPlan)applyTransitNavigation(activeNavigation,transitPlan);
 window.dispatchEvent(new Event('wld:route-selected'));
 $('startJourney').disabled=false;
 // Guide moves the Leaflet element into its own container after route selection.
 // Refit only once that container has measured dimensions.
 const currentTrip=activeNavigation;
 setTimeout(()=>{if(activeNavigation===currentTrip)focusSelectedTripMap()},250);
 $('navigationPanel').classList.remove('hidden');
 $('navTitle').textContent=legs.length===1?(legs[0].p.transportMode&&legs[0].p.transportMode!=='bus'?'Trip steps':'Direct bus directions'):'Transfer directions';
 $('navStatus').textContent='Checking real walking paths against published AC Transit departures. GPS is not street-by-street navigation.';
 renderNavigation();
 if(!transitPlan&&legs.some(l=>l.p.transportMode&&l.p.transportMode!=='bus')){activeNavigation.provider='Transit';$('navStatus').textContent='Saved steps. Check times before travel.';renderNavigation();return;}
 if(transitPlan){$('navStatus').textContent='Follow the steps. Check for service changes.';renderNavigation();return;}
 const current=activeNavigation;
 Promise.all([applyPedestrianTimes(legs,steps),getPublishedLegTimes(legs,activeNavigation.plan),getWalkingJourney(legs,activeNavigation.plan)]).then(([,schedules,walks])=>{
  if(activeNavigation!==current)return;
  const match=accessCompatible(legs,current.plan)?chooseScheduledConnection(schedules,walks,null,current.plan):null;
  current.connection=match?.chain?match:null;current.walks=walks;updateCommuteGuidance();
  for(let k=0;k<legs.length;k++){
   const trip=match&&!Array.isArray(match)?match.chain[k]:null;
   const boardStep=current.steps.find(x=>x.legIndex===k&&x.kind==='board');
   const rideStep=current.steps.find(x=>x.legIndex===k&&x.kind==='ride');
   if(boardStep)boardStep.estimate=trip?'Catchable published departure: '+new Date(trip.departure).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'No catchable published departure verified';
   if(rideStep)rideStep.estimate=trip?'Published ride: '+trip.ride_minutes+' min · scheduled arrival '+new Date(trip.arrival).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'Scheduled ride time unavailable';
  }
  $('navStatus').textContent=match&&!Array.isArray(match)?'Published schedule connection checked with real pedestrian routes and walking buffers. Leave by '+new Date(match.leave).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'. Not live bus predictions.':'No catchable connection verified with available walking routes and published schedules. Check another route or time.';
  renderNavigation();
 }).catch(e=>{if(activeNavigation===current){$('navStatus').textContent='Journey timing unavailable: '+e.message+'. No catchable connection verified.';renderNavigation()}});

}
function transitPath(encoded){
 const points=[];let i=0,lat=0,lon=0;
 try{while(i<encoded.length&&points.length<10000){const values=[];for(let c=0;c<2;c++){let value=0,shift=0,b;do{if(i>=encoded.length||shift>30)return [];b=encoded.charCodeAt(i++)-63;if(b<0||b>63)return [];value|=(b&31)<<shift;shift+=5;}while(b>=32);values.push(value&1?~(value>>1):value>>1);}lat+=values[0];lon+=values[1];if(Math.abs(lat/1e5)>90||Math.abs(lon/1e5)>180)return [];points.push([lat/1e5,lon/1e5]);}}catch{return [];}return points;
}
let transitStopKeys=[];
window.wldUseTransitPlan=plan=>{
 for(const id of transitStopKeys)delete network.stops[id];transitStopKeys=[];
 const buses=plan.legs.filter(l=>l.mode!=='walk'),legs=buses.map((bus,k)=>{
  const localStops=bus.stops.every(stop=>{const canonical=network.stops[stop.raw_id];return canonical&&!canonical.transitOnly&&distance(stop.lat,stop.lon,canonical.lat,canonical.lon)<.02;});
  const mappedRoute=bus.mode==='bus'&&localStops?(network.routes.find(r=>r.id===bus.route_id)||network.routes.find(r=>r.name===bus.route)):null;
  const ids=bus.stops.map((stop,i)=>{const id='transit-plan:'+k+':'+i,canonical=network.stops[stop.raw_id],matched=canonical&&distance(stop.lat,stop.lon,canonical.lat,canonical.lon)<.02;network.stops[id]={...stop,id,code:matched&&mappedRoute?canonical.code||'':'',transitOnly:true};transitStopKeys.push(id);return id;});
  return {p:{route:mappedRoute?.id||bus.route_id||bus.route,displayName:bus.route,transportMode:bus.mode,transportLabel:bus.mode_label||({metro:'Metro',train:'Train',tram:'Tram',ferry:'Ferry'}[bus.mode]||'Bus'),headsign:bus.headsign,stops:ids,rewardTrackingVerified:Boolean(mappedRoute)},start:0,end:ids.length-1};
 });
 setNavigation(legs,plan);
 if(ensureMap()){
  if(routeLayer)routeMap.removeLayer(routeLayer);routeLayer=L.featureGroup().addTo(routeMap);
  for(const leg of plan.legs){let path=transitPath(leg.polyline||'');if(path.length<2&&leg.mode!=='walk')path=leg.stops.map(s=>[s.lat,s.lon]);if(path.length>1)L.polyline(path,{color:leg.mode==='walk'?'#b57a15':'#003262',weight:leg.mode==='walk'?4:6,dashArray:leg.mode==='walk'?'8 8':null}).addTo(routeLayer);}
  $('mapText').textContent='Blue: transit. Dashed: walking.';
 }
 setAppView('guide');window.wldUpdateGuide?.();
};
function applyTransitNavigation(nav,plan){
 const steps=[],chain=[],walks=[];let busIndex=0;
 const clock=sec=>new Date(sec*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
 for(const leg of plan.legs){
  if(leg.mode==='walk'){
   const nextBus=plan.legs.slice(plan.legs.indexOf(leg)+1).find(l=>l.mode!=='walk');
   const point=nextBus?.stops[0]||selectedPlaces.place||walkingEndpoint('place');
   steps.push({stop:point,kind:busIndex===0?'walk-start':nextBus?'walk-transfer':'walk-end',legIndex:Math.max(0,busIndex-1),label:nextBus?'Walk to '+nextBus.stops[0].name:'Walk to your destination',estimate:Math.ceil(leg.duration/60)+' min · '+Math.round(leg.distance)+' m · '+(leg.directions.join(' · ')||'Transit pedestrian path')});
   walks.push({minutes:leg.duration/60,meters:leg.distance,source:'Transit'});
  }else{
   const from=network.stops[nav.legs[busIndex].p.stops[0]],to=network.stops[nav.legs[busIndex].p.stops.at(-1)];
   steps.push({stop:from,kind:'board',legIndex:busIndex,label:'Board '+transportLabel(nav.legs[busIndex].p)+' toward '+leg.headsign+' at '+from.name,estimate:(leg.realtime?'Live estimate: ':'Scheduled: ')+clock(leg.start_time)});
   steps.push({stop:to,kind:'ride',legIndex:busIndex,label:'Ride '+transportLabel(nav.legs[busIndex].p)+' to '+to.name,estimate:Math.ceil(leg.duration/60)+' min · '+(leg.realtime?'estimated':'scheduled')+' arrival '+clock(leg.end_time)});
   chain.push({departure:new Date(leg.start_time*1000).toISOString(),arrival:new Date(leg.end_time*1000).toISOString(),ride_minutes:leg.duration/60});busIndex++;
  }
 }
 nav.steps=steps;nav.connection={chain,arrival:plan.end_time*1000,leave:plan.start_time*1000};nav.walks=walks;nav.transitPlan=plan;
}
function renderNavigation(){
 if(!activeNavigation)return;
 const list=$('navSteps');list.innerHTML='';
 activeNavigation.steps.forEach((step,i)=>{
  const el=document.createElement('div');el.className='nav-step'+(i===activeNavigation.progress?' active':i<activeNavigation.progress?' done':'');
  const label=document.createElement('strong');label.textContent=(i+1)+'. '+step.label;
  const estimate=document.createElement('small');estimate.textContent=step.estimate||'';
  estimate.style.display='block';estimate.style.marginTop='4px';
  const symbol=document.createElement('span');symbol.className='nav-step-symbol';symbol.setAttribute('aria-hidden','true');symbol.textContent=step.kind==='board'?'▣':step.kind==='ride'?'➜':step.kind?.startsWith('walk')?'↗':'●';
  el.prepend(symbol);el.append(label,estimate);list.append(el)
 });
 const step=activeNavigation.steps[activeNavigation.progress];
 $('navNext').textContent=step?'Next: '+step.label:'All listed steps completed';
 const nextButton=$('navAdvance');
 const leg=step?.legIndex===undefined?null:activeNavigation.legs[step.legIndex];
 nextButton.textContent=!step?'Trip complete':activeNavigation.progress===activeNavigation.steps.length-1?"I've arrived · Finish trip":step.kind==='board'?"I'm on "+transportLabel(leg.p):step.kind==='ride'?"I'm off":step.kind==='walk-transfer'?"I'm at the next stop":step.kind==='walk-end'?"I've arrived":"I'm at the stop";
 if($('getOffAlert')&&activeNavigation.steps[activeNavigation.progress]?.kind!=='ride')$('getOffAlert').hidden=true;
 updateCommuteGuidance();
 window.dispatchEvent(new Event('wld:progress'));
}
$('navAdvance').onclick=()=>{
 if(!activeNavigation)return;
 if(activeNavigation.progress<activeNavigation.steps.length)activeNavigation.progress++;
 renderNavigation();
 if(journey?.transfer)sampleJourneyDelay();
 if(activeNavigation.progress===activeNavigation.steps.length){
  if(!journey)$('startJourney').click();
  $('finishJourney').click();
  return;
 }
 $('navStatus').textContent='Step marked complete manually. Confirm boarding, alighting and pedestrian access yourself; GPS cannot verify these actions.';
};
function updateNavigationPosition(lat,lon,accuracy,timestamp=Date.now()){
 if(![lat,lon,accuracy,timestamp].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||accuracy<0||Date.now()-timestamp>30000||timestamp>Date.now()+5000){$('navStatus').textContent='Location outdated or unavailable. Follow the steps.';return;}
 window.dispatchEvent(new CustomEvent('wld:gps-fix',{detail:{accuracy,timestamp}}));
 lastNavigationFix={lat,lon,accuracy,timestamp};locationPoint={lat,lon,accuracy,timestamp};showLocationOnMap({center:mapFollowing,accuracy});
 if(!activeNavigation)return;
 maybeRemindStop(lat,lon,accuracy);
 const steps=activeNavigation.steps;
 // Only advance sequentially when physically near the next waypoint.
 while(activeNavigation.progress<steps.length){
  const step=steps[activeNavigation.progress],p=step.stop;
  if(step.kind==='board'||step.kind==='ride'||!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||!Number.isFinite(accuracy)||accuracy>60||distance(lat,lon,p.lat,p.lon)>0.06)break;
  activeNavigation.progress++;
 }
 renderNavigation();
 const next=steps[activeNavigation.progress],p=next?.stop;
 const km=p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)?distance(lat,lon,p.lat,p.lon):null;
 $('navStatus').textContent=next?(km===null?'GPS active · Next stop location unavailable':'GPS active · '+Math.round(km*1000)+' m straight-line to next listed stop · accuracy ±'+Math.round(accuracy||0)+' m'):'You are near the final listed stop. Confirm your destination yourself.';
 if(locationMarker)locationMarker.bringToFront();
}
$('navStart').onclick=()=>{
 if(!activeNavigation)return;
 if(!window.isSecureContext||!navigator.geolocation){$('navStatus').textContent='Live tracking requires HTTPS and a browser with location access.';return}
 navStopTracking();
 $('navStatus').textContent='Getting your location… Keep the app open.';
 $('navStart').disabled=true;$('navStop').disabled=false;
 mapFollowing=true;mapFollowNeedsZoom=true;updateMapFollowControl();
 const generation=navWatchGeneration;
 try{
  const watch=navigator.geolocation.watchPosition(
   p=>{if(generation===navWatchGeneration)updateNavigationPosition(p.coords.latitude,p.coords.longitude,p.coords.accuracy,p.timestamp)},
   e=>{if(generation!==navWatchGeneration)return;navStopTracking();$('navStatus').textContent='Location tracking stopped: '+(e.message||'check browser location permissions')+'. You can still follow the written directions.'},
   {enableHighAccuracy:true,maximumAge:5000,timeout:20000}
  );
  if(generation===navWatchGeneration)gpsWatchId=watch;else navigator.geolocation.clearWatch(watch);
 }catch(e){if(generation===navWatchGeneration){navStopTracking();$('navStatus').textContent='Location unavailable. Follow the steps.';}}

};
$('navStop').onclick=()=>{navStopTracking();$('navStatus').textContent='Location paused. Follow the steps.'};
window.addEventListener('pagehide',navStopTracking);
function routeChoice(out,title,detail,choose){
 const btn=document.createElement('button');btn.type='button';btn.className='route-choice route-result-card';btn.setAttribute('aria-pressed','false');
 const badge=document.createElement('span');badge.className='route-result-badge';badge.textContent=/transfer|→/i.test(title)?'1 transfer':'Direct bus';btn.append(badge);
 const label=document.createElement('strong');label.textContent=title;btn.append(label);
 const sub=document.createElement('small');sub.textContent=detail+' · Tap to select';btn.append(sub);
 const foot=document.createElement('span');foot.className='route-result-foot';foot.textContent='View directions  ↗';btn.append(foot);
 btn.onclick=()=>{
  out.querySelectorAll('.route-choice').forEach(x=>{x.setAttribute('aria-pressed','false');x.querySelector('small').textContent=x.querySelector('small').textContent.replace(' · Selected','')});
  btn.setAttribute('aria-pressed','true');sub.textContent=detail+' · Selected';
  if(journey)window.wldCancelTrip?.();
  choose();
 };
 out.append(btn);return btn;
}
// Search settings are snapshotted for every request; preferences never imply verified access.
let currentPlan=(()=>{
 const plan={mode:'now',at:null,maxWalk:15,stepFree:false,reminders:true};
 try{const prefs=JSON.parse(localStorage.getItem('wld-commute-prefs')||'{}');if([5,10,15,20,30].includes(Number(prefs.maxWalking)))plan.maxWalk=Number(prefs.maxWalking);if(typeof prefs.stepFree==='boolean')plan.stepFree=prefs.stepFree;if(typeof prefs.getOffReminders==='boolean')plan.reminders=prefs.getOffReminders;}catch{}
 return plan;
})();
function readTripPlan(){
 const mode=$('tripWhen')?.value||'now',value=$('tripDateTime')?.value,at=mode==='now'?null:new Date(value).getTime();
 if(mode!=='now'&&(!Number.isFinite(at)||at<Date.now()-60000||at>Date.now()+7*86400000))throw Error('Choose a future departure or arrival within the next 7 days. Times use your device timezone.');
 return {mode,at,maxWalk:Number($('maxWalking')?.value||15),stepFree:Boolean($('stepFree')?.checked),reminders:$('getOffReminders')?.checked!==false};
}
function planStart(plan=currentPlan){return plan.mode==='leave'?plan.at:Date.now();}
function accessCompatible(legs,plan=currentPlan){return !plan.stepFree||legs.every(l=>[l.p.stops[l.start],l.p.stops[l.end]].every(id=>String(network.stops[id]?.wheelchair_boarding||'0')!=='2'));}
function addAccessNote(card,chain,legs,plan=currentPlan){
 if(!plan.stepFree)return;const note=document.createElement('p');note.className='hint access-note';
 const stops=legs.flatMap(l=>[network.stops[l.p.stops[l.start]],network.stops[l.p.stops[l.end]]]);
 const known=chain?.length&&chain.every(t=>String(t.wheelchair_accessible)==='1')&&stops.every(s=>String(s?.wheelchair_boarding)==='1');
 note.textContent=stops.some(s=>String(s?.wheelchair_boarding)==='2')?'A selected stop is reported as inaccessible. This option does not meet your step-free request.':known?'GTFS reports accessible boarding stops and buses. Wheelchair paths requested; verify current ramps, crossings and conditions.':'Step-free access is not fully reported for this option. Confirm stop, vehicle and path access with AC Transit before traveling.';card.append(note);
}
function appendJourneyComparison(card,arrival,chain,walks){
 const summary=document.createElement('div');summary.className='journey-comparison';summary.setAttribute('aria-label','Door-to-door journey comparison');
 const known=Number.isFinite(arrival)&&chain?.length&&walks?.every(w=>Number.isFinite(w?.minutes));
 if(!known){summary.textContent='Total time unavailable · check departures before traveling';card.append(summary);return;}
 const start=currentPlan.mode==='arrive'?Date.parse(chain[0].departure)-(walks[0].minutes+5)*60000:planStart();
 const total=Math.max(0,(arrival-start)/60000),walk=walks.reduce((n,w)=>n+w.minutes,0),ride=chain.reduce((n,t)=>n+(Date.parse(t.arrival)-Date.parse(t.departure))/60000,0),wait=Math.max(0,total-walk-ride);
 for(const [label,value] of [['Total',Math.ceil(total)+' min'],['Walk',Math.ceil(walk)+' min'],['Wait',Math.ceil(wait)+' min'],['Ride',Math.ceil(ride)+' min'],['Transfers',String(chain.length-1)]]){const item=document.createElement('span'),name=document.createElement('small'),amount=document.createElement('strong');name.textContent=label;amount.textContent=value;item.append(name,amount);summary.append(item);}
 const note=document.createElement('small');note.className='comparison-source';note.textContent=(currentPlan.mode==='now'?'From now':currentPlan.mode==='leave'?'From requested departure':'From latest feasible departure')+' · published schedules + walking estimates';summary.append(note);card.append(summary);
}
async function rankTransferOptions(out,heading,options){
 const results=[];
 let cursor=0;
 async function worker(){
  while(cursor<options.length){
   const item=options[cursor++];
   try{
    const [schedules,walks]=await Promise.all([getPublishedLegTimes(item.legs),getWalkingJourney(item.legs)]);
    const match=accessCompatible(item.legs)?chooseScheduledConnection(schedules,walks,null):null;
    addAccessNote(item.card,match?.chain,item.legs);
    item.match=match;
    appendJourneyComparison(item.card,match?.arrival,match?.chain,walks);
    if(Number.isFinite(match?.arrival))item.card.dataset.arrival=String(match.arrival);
    const status=document.createElement('span');status.className='route-timing hint';
    status.textContent=match?.chain?'Scheduled arrival '+fmt(new Date(match.arrival).toISOString())+' · leave by '+fmt(new Date(match.leave).toISOString())+' · includes walking and transfer buffer':Array.isArray(match)?'No feasible upcoming connection found in the returned schedules. Check another option.':'Connection unverified within your walking/access preferences. Check paths and agency times.';
    item.card.append(status);
   }catch(e){const status=document.createElement('span');status.className='route-timing hint';status.textContent='Connection timing unavailable. Check agency times before traveling.';item.card.append(status)}
   results.push(item);
  }
 }
 await Promise.all([worker(),worker()]);
 if(!heading.isConnected||options.some(x=>!x.card.isConnected))return;
 results.sort((a,b)=>currentPlan.mode==='arrive'?(b.match?.leave??-Infinity)-(a.match?.leave??-Infinity):(a.match?.arrival??Infinity)-(b.match?.arrival??Infinity)||options.indexOf(a)-options.indexOf(b));
 const anchor=document.createComment('transfer results');options[0]?.card.before(anchor);
 for(const item of results)anchor.before(item.card);
 anchor.remove();
 heading.textContent='One-transfer options · checked published schedules and available walking paths. Timed connections appear first by '+(currentPlan.mode==='arrive'?'latest feasible departure':'scheduled arrival')+'; predictions and disruptions may change them.';
}
// Compare door-to-door bus arrivals with walking directly from the chosen endpoints.
const walkingComparisons=new WeakMap();
async function showWalkingComparison(out,context){
 const walk=await context.route;
 if(walkingComparisons.get(out)!==context||!walk||out.querySelector('.walking-option'))return;
 const arrivals=[...out.querySelectorAll('[data-arrival]')].map(c=>Number(c.dataset.arrival)).filter(Number.isFinite);
 const bus=arrivals.length?Math.min(...arrivals):null;
 const walkingMinutes=Math.ceil(walk.minutes),busMinutes=bus===null||context.plan?.mode!=='now'?null:Math.ceil((bus-context.started)/60000);
 const withinLimit=walkingMinutes<=Math.min(context.plan?.maxWalk??15,20);
 const faster=withinLimit&&context.plan?.mode==='now'&&busMinutes!==null&&walkingMinutes<busMinutes;
 const card=document.createElement('section');card.className='walking-option notice';
 const title=document.createElement('h3');title.textContent=faster?'Walking looks faster':withinLimit?'Walk directly':'Long walk · optional';card.append(title);
 const timing=document.createElement('p');timing.textContent=walkingMinutes+' min walking · '+(walk.meters<1000?Math.round(walk.meters)+' m':(walk.meters/1000).toFixed(1)+' km')+(context.plan?.mode!=='now'?' · Compare against your selected travel time.':busMinutes===null?' · Trip time unavailable.':' · Fastest trip: '+busMinutes+' min including waiting, walking and transfers.');card.append(timing);
 if(faster){const note=document.createElement('p');note.textContent='Save about '+(busMinutes-walkingMinutes)+' min by walking. Other trips are below.';card.append(note);for(const c of out.querySelectorAll('.route-choice'))c.classList.add('slower-than-walking');}
 const actions=document.createElement('div');actions.className='actions';
 const map=document.createElement('button');map.type='button';map.className='btn alt';map.textContent='See walking route';
 map.onclick=()=>{
  if(window.wldSelectTab)window.wldSelectTab('map');else setAppView('map');if(!ensureMap())return;
  if(routeLayer)routeLayer.remove();routeLayer=L.featureGroup().addTo(routeMap);
  const points=walk.geometry?.coordinates?.filter(p=>Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(Number.isFinite)).map(p=>[p[1],p[0]])||[];
  if(points.length>1){L.polyline(points,{color:'#206a48',weight:6}).addTo(routeLayer);setTimeout(()=>{routeMap.invalidateSize();routeMap.fitBounds(points,{padding:[35,35],maxZoom:17});},180);}
  $('mapText').textContent='Direct pedestrian route · '+walkingMinutes+' min. Open walking directions for turn-by-turn guidance.';
 };
 const link=document.createElement('a');link.className='btn';link.textContent='Open walking directions ↗';link.target='_blank';link.rel='noopener noreferrer';
 link.href='https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1',origin:context.origin.lat+','+context.origin.lon,destination:context.destination.lat+','+context.destination.lon,travelmode:'walking'});
 actions.append(map,link);card.append(actions);
 const source=document.createElement('p');source.className='hint';source.textContent=out.querySelector('.transit-route-choice')?'Walking estimate: OpenRouteService. Bus comparison: Transit plan snapshot; live and scheduled times are labeled. Check conditions before traveling.':'Walking estimate: OpenRouteService. Bus comparison: published schedules, not live arrivals. Check pedestrian access and conditions; accessibility is not verified.';card.append(source);
 if(!withinLimit){const details=document.createElement('details');details.className='long-walk-option';const summary=document.createElement('summary');summary.textContent='Optional '+walkingMinutes+'-minute walk · longer than the recommended walking limit';details.append(summary,card);out.append(details);}else if(faster)out.prepend(card);else out.append(card);
 if(faster){const heading=out.querySelector('[data-route-heading]');if(heading)heading.textContent='Walking is faster';}
}
function estimateTripTiming(legs){
 const first=network.stops[legs[0].p.stops[legs[0].start]],last=network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]];
 const origin=walkingEndpoint('originSearch'),destination=walkingEndpoint('place');
 const walk=(a,b)=>a&&b&&Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Number.isFinite(b.lat)&&Number.isFinite(b.lon)?Math.ceil(distance(a.lat,a.lon,b.lat,b.lon)*1000/75):null;
 const walkStart=walk(origin,first),walkEnd=walk(last,destination);
 let walkTransfer=0,transferKnown=true;
 for(let i=0;i<legs.length-1;i++){const a=network.stops[legs[i].p.stops[legs[i].end]],b=network.stops[legs[i+1].p.stops[legs[i+1].start]],v=walk(a,b);if(v===null)transferKnown=false;else walkTransfer+=v}
 return {walkStart,walkEnd,walkTransfer:transferKnown?walkTransfer:null};
}
// A deliberate place/stop selection always wins over a previously acquired GPS point.
function walkingEndpoint(inputId){
 const stopId=selectedStopIds[inputId];
 return selectedPlaces[inputId]
  ||(stopId&&network?.stops?.[stopId])
  ||stopsForInput(inputId)[0]
  ||(inputId==='originSearch'?locationPoint:null);
}
async function getPedestrianLeg(a,b,plan=currentPlan){
 if(!a||!b||![a.lat,a.lon,b.lat,b.lon].every(Number.isFinite))return null;
 if((a.id&&b.id&&a.id===b.id)||(Math.abs(a.lat-b.lat)<0.00001&&Math.abs(a.lon-b.lon)<0.00001))
  return {available:true,minutes:0,meters:0,geometry:null,source:'Same stop'};
 const params=new URLSearchParams({from_lat:String(a.lat),from_lon:String(a.lon),to_lat:String(b.lat),to_lon:String(b.lon),profile:plan.stepFree?'wheelchair':'foot-walking'});
 const data=await api('/api/walk-route?'+params.toString());
 if(!data.available||!Number.isFinite(data.minutes)||!Number.isFinite(data.meters)||data.minutes<0||data.meters<0)return null;
 return data;
}
async function applyPedestrianTimes(legs,steps){
 const tasks=[];
 const first=network.stops[legs[0].p.stops[legs[0].start]];
 const last=network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]];
 tasks.push({step:steps.find(x=>x.kind==='walk-start'),a:walkingEndpoint('originSearch'),b:first});
 for(let k=0;k<legs.length-1;k++){
  tasks.push({step:steps.find(x=>x.kind==='walk-transfer'&&x.legIndex===k),a:network.stops[legs[k].p.stops[legs[k].end]],b:network.stops[legs[k+1].p.stops[legs[k+1].start]]});
 }
 tasks.push({step:steps.find(x=>x.kind==='walk-end'),a:last,b:walkingEndpoint('place')});
 await Promise.all(tasks.filter(x=>x.step).map(async x=>{
  try{const data=await getPedestrianLeg(x.a,x.b);x.step.estimate=data?(data.source==='Same stop'?'Already at this stop · no walk required':'Pedestrian route: '+data.minutes+' min · '+data.meters+' m (OpenRouteService; accessibility not verified)'):'Walking route unavailable · distance and duration not verified'}
  catch(e){x.step.estimate='Walking route unavailable · '+e.message}
 }));
}
async function getPublishedLegTimes(legs,plan=currentPlan){
 const results=[];
 for(const leg of legs){
  const query=new URLSearchParams({trip:leg.p.sample_trip,board:String(leg.start),exit:String(leg.end)});
  if(plan.mode!=='now'){query.set('at',new Date(plan.at).toISOString());query.set('mode',plan.mode==='arrive'?'arrive':'depart');}
  const response=await api('/api/scheduled-journey?'+query.toString());
  results.push(response.trips||[]);
 }
 return results;
}
async function getWalkingJourney(legs,plan=currentPlan){
 const first=network.stops[legs[0].p.stops[legs[0].start]];
 const last=network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]];
 const origin=walkingEndpoint('originSearch'),destination=walkingEndpoint('place');
 const tasks=[
  {a:origin,b:first},
  ...legs.slice(0,-1).map((leg,k)=>({a:network.stops[leg.p.stops[leg.end]],b:network.stops[legs[k+1].p.stops[legs[k+1].start]]})),
  {a:last,b:destination}
 ];
 return Promise.all(tasks.map(async ({a,b})=>{
  if(!a||!b)return null;
  if((a.id&&b.id&&a.id===b.id)||(a.lat===b.lat&&a.lon===b.lon))return {available:true,minutes:0,meters:0,geometry:null,source:'Same stop'};
  try{return await getPedestrianLeg(a,b,plan)}catch(e){return {error:String(e.message||e).slice(0,180)}}
 }));
}
async function drawPedestrianPaths(legs){
 if(!routeMap||!routeLayer||typeof L==='undefined')return;
 const layer=routeLayer;
 const first=network.stops[legs[0].p.stops[legs[0].start]],last=network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]];
 const origin=walkingEndpoint('originSearch'),destination=walkingEndpoint('place');
 const pairs=[{a:origin,b:first},...legs.slice(0,-1).map((leg,k)=>({a:network.stops[leg.p.stops[leg.end]],b:network.stops[legs[k+1].p.stops[legs[k+1].start]]})),{a:last,b:destination}];
 await Promise.all(pairs.map(async ({a,b})=>{
  if(!a||!b||(a.lat===b.lat&&a.lon===b.lon))return;
  try{
   const data=await getPedestrianLeg(a,b);
   if(layer!==routeLayer||!data||data.geometry?.type!=='LineString')return;
   const points=(data.geometry.coordinates||[]).filter(p=>Array.isArray(p)&&p.length>=2&&p.every(Number.isFinite)).map(p=>[p[1],p[0]]);
   if(points.length<2)return;
   L.polyline(points,{color:'#e49a16',weight:5,dashArray:'7 7',opacity:.95}).bindPopup('Pedestrian path: '+data.minutes+' min · '+data.meters+' m. Accessibility not verified.').addTo(layer);
  }catch(e){/* Leave the bus map visible if pedestrian routing fails. */}
 }));
}
function chooseScheduledConnection(schedules,walks,arrivalDeadline,plan=currentPlan){
 const now=planStart(plan),buffer=5*60000,connectionBuffer=3*60000;
 if(!walks||walks.some(x=>!x||!Number.isFinite(x.minutes))||walks.reduce((n,w)=>n+w.minutes,0)>plan.maxWalk)return null;
 if(arrivalDeadline===null&&plan.mode==='arrive')arrivalDeadline=plan.at;
 const valid=schedules.map(list=>(list||[]).filter(t=>(!plan.stepFree||String(t.wheelchair_accessible||'0')!=='2')&&Number.isFinite(Date.parse(t.departure))&&Number.isFinite(Date.parse(t.arrival))&&Date.parse(t.arrival)>=Date.parse(t.departure)).sort((a,b)=>Date.parse(a.departure)-Date.parse(b.departure)));
 if(valid.some(list=>!list.length))return [];
 const candidates=[];
 for(const first of valid[0]){
  const leave=Date.parse(first.departure)-(walks[0].minutes+5)*60000;
  if(leave<now)continue;
  let paths=[{chain:[first],arrival:Date.parse(first.arrival)}];
  for(let k=1;k<valid.length;k++){
   const nextPaths=[];
   for(const path of paths){
    for(const trip of valid[k]){
     if(Date.parse(trip.departure)<path.arrival+walks[k].minutes*60000+connectionBuffer)continue;
     nextPaths.push({chain:[...path.chain,trip],arrival:Date.parse(trip.arrival)});
    }
   }
   paths=nextPaths.sort((a,b)=>a.arrival-b.arrival).slice(0,100);
   if(!paths.length)break;
  }
  for(const path of paths){
   if(path.chain.length!==valid.length)continue;
   const arrival=path.arrival+walks[walks.length-1].minutes*60000;
   if(arrivalDeadline!==null&&arrival>arrivalDeadline)continue;
   candidates.push({chain:path.chain,leave,arrival});
  }
 }
 if(!candidates.length)return [];
 if(arrivalDeadline===null)candidates.sort((a,b)=>a.arrival-b.arrival||a.leave-b.leave);
 else candidates.sort((a,b)=>b.leave-a.leave||a.arrival-b.arrival);
 return candidates[0];
}
function appendTripTiming(panel,legs){
 if(!legs?.length)return;
 const block=document.createElement('div');block.className='notice';
 const heading=document.createElement('strong');heading.textContent='Journey timing · published schedules + pedestrian routes';block.append(heading);
 const status=document.createElement('p');status.textContent='Checking published bus times and pedestrian paths…';block.append(status);
 const line=document.createElement('p');line.textContent='Calculating actual walking routes…';block.append(line);
 const plan={...currentPlan};
 if(plan.mode!=='now'){const when=document.createElement('p');when.textContent=(plan.mode==='arrive'?'Arrive by ':'Leave at ')+new Date(plan.at).toLocaleString()+'. Times below use your device timezone.';block.append(when);}
 const result=document.createElement('p');result.className='hint';block.append(result);panel.append(block);
 let schedules=null,walks=null;
 const format=ms=>new Date(ms).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
 const render=()=>{
  if(!schedules||!walks)return;
  if(walks.some(x=>!x||!Number.isFinite(x.minutes))){
   result.textContent='A pedestrian leg could not be verified. Departure feasibility and leave-by time are unavailable; choose both locations and retry.';return;
  }
  const deadline=plan.mode==='arrive'?plan.at:null;
  const match=accessCompatible(legs,plan)?chooseScheduledConnection(schedules,walks,deadline,plan):null;
  if(!match){result.textContent='Unable to verify walking time for this trip.';return}
  if(Array.isArray(match)){result.textContent='No catchable scheduled journey was found in the returned departure window'+(deadline?' for that arrival time':'')+'. Try a different route or time. This is not a live bus prediction.';return}
  const legsText=match.chain.map((trip,i)=>'Bus '+(i+1)+': '+format(Date.parse(trip.departure))+'–'+format(Date.parse(trip.arrival))).join(' · ');
  result.textContent='Leave by approximately '+format(match.leave)+' (5-minute boarding buffer). '+legsText+'. Reach destination around '+format(match.arrival)+'. Transfers include real pedestrian walking time and a 3-minute connection buffer. Published schedules only; actual delays may change feasibility.';
 };

 Promise.all([getPublishedLegTimes(legs,plan),getWalkingJourney(legs,plan)]).then(([s,w])=>{
  if(!block.isConnected)return;
  schedules=s;walks=w;
  const descriptions=w.map((x,i)=>i===0?'First walk: ':i===w.length-1?'Final walk: ':'Transfer '+i+': ');
  line.textContent=w.map((x,i)=>descriptions[i]+(Number.isFinite(x?.minutes)&&Number.isFinite(x?.meters)?x.minutes+' min / '+x.meters+' m': 'unavailable')).join(' · ')+'. Walking times use ORS where a walk is required; accessibility not independently verified.';
  status.textContent='Published 511 AC Transit schedules checked; connections require reaching each stop before departure.';
  render();
 }).catch(e=>{if(block.isConnected)status.textContent='Journey schedule unavailable: '+e.message+'. No leave-by time will be estimated.'});
}
function showSelectedRoute(out,title,steps,legs){
 let panel=$('selectedRoutePanel');
 if(!panel){panel=document.createElement('div');panel.id='selectedRoutePanel';panel.className='selected-route';out.insertBefore(panel,out.children[1]||null)}
 panel.innerHTML='';
 const heading=document.createElement('strong');heading.textContent='✓ Selected route: '+title;panel.append(heading);
 for(const step of steps){const p=document.createElement('p');p.textContent=step;panel.append(p)}
 appendTripTiming(panel,legs);
 const note=document.createElement('p');note.className='hint';note.textContent='Candidate stop-order route. The timing panel checks published schedules and pedestrian paths; it does not verify live arrivals, accessibility, or on-time operation.';panel.append(note);
 const mapBtn=document.createElement('button');mapBtn.type='button';mapBtn.className='btn';mapBtn.textContent='View route on map';mapBtn.onclick=()=>{if(window.innerWidth<=790&&typeof window.wldSelectTab==='function')window.wldSelectTab('map');else $('map').scrollIntoView({behavior:'smooth',block:'center'});if(routeMap)setTimeout(()=>routeMap.invalidateSize(),150)};panel.append(mapBtn);
}
async function resolveTypedLocation(id){
 const value=$(id).value.trim();
 if(!value||selectedStopIds[id]||selectedPlaces[id]||matchStops(value).length)return null;
 try{
  const data=await lookupPlaces(value);
  const places=(data.places||[]).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));
  const normalize=x=>String(x||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
  const needle=normalize(value),exact=places.filter(p=>normalize(p.name)===needle);
  const close=places.filter(p=>normalize(p.name).includes(needle)||needle.includes(normalize(p.name))&&normalize(p.name).length>=5);
  const chosen=exact.length===1?exact[0]:!exact.length&&close.length===1?close[0]:places.length===1?places[0]:null;
  if($(id).value.trim()!==value)return {changed:true};
  if(chosen){selectSearchPlace(id,chosen);return null;}
  return {id,places,error:places.length?'Choose the correct location below.':'Could not match this location. Add a street or choose a map pin.'};
 }catch(e){return {id,places:[],error:'Could not match this location while business search is unavailable. Choose a map pin to keep planning.'};}
}
let findingTrip=false,pendingTripSearch=null;
async function findDirectTrips(options={}){
 if(findingTrip){pendingTripSearch=options;return;}
 findingTrip=true;const button=$('autoFind');button.disabled=true;
 let walkingContext=null;
 const out=options.target||$('autoResults');out.textContent='Finding local bus routes…';
 try{
 try{currentPlan=options.plan||readTripPlan();}catch(e){out.textContent=e.message;return;}
 if(!network){if(window.wldTransitConfigured)network={routes:[],stops:{},patterns:[]};else{out.textContent='Routes have not loaded yet. Check the live-data status.';return}}
 const resolved=await Promise.all([resolveTypedLocation('originSearch'),resolveTypedLocation('place')]);
 const unresolved=resolved.find(x=>x);if(unresolved){
  out.replaceChildren();const note=document.createElement('p');note.className='notice';note.textContent=unresolved.changed?'Location changed. Search again.':unresolved.error;out.append(note);
  for(const item of unresolved.places||[]){const pick=document.createElement('button');pick.type='button';pick.className='place-resolution';pick.textContent=item.name+' · '+(item.detail||'Local place');pick.onclick=()=>{selectSearchPlace(unresolved.id,item);findDirectTrips(options);};out.append(pick);}
  if(unresolved.id){const pin=document.createElement('button');pin.type='button';pin.className='btn alt';pin.textContent='Choose location on map';pin.onclick=()=>window.wldPickSearchLocation(unresolved.id);out.append(pin);}return;
 }
 const origin=walkingEndpoint('originSearch'),destination=walkingEndpoint('place');
 const outsideLocal=[origin,destination].some(p=>p&&!(p.lat>=37.3&&p.lat<=38.3&&p.lon>=-123&&p.lon<=-121.5));
 if(origin&&destination){walkingContext={origin:{...origin},destination:{...destination},started:planStart(),plan:{...currentPlan},route:getPedestrianLeg(origin,destination).catch(()=>null)};walkingComparisons.set(out,walkingContext);}
 if(!options.skipTransit&&!options.avoid&&await window.wldTransitPlanner?.(out,origin,destination,currentPlan))return;
 if(outsideLocal){out.replaceChildren();const note=document.createElement('p');note.textContent=window.wldTransitFallbackNote||'No trip found with these settings.';out.append(note);window.wldTransitFallbackNote=null;const summary=document.createElement('p');summary.className='hint';summary.textContent=$('originSearch').value+' → '+$('place').value+' · Walk up to '+currentPlan.maxWalk+' min'+(currentPlan.stepFree?' · Step-free requested':'');out.append(summary);const changeTime=document.createElement('button');changeTime.type='button';changeTime.className='btn alt';changeTime.textContent='Change time';changeTime.onclick=()=>{$('tripWhen').focus();$('tripWhen').scrollIntoView({block:'center'});};out.append(changeTime);if(currentPlan.maxWalk<30){const walking=document.createElement('button');walking.type='button';walking.className='btn alt';walking.textContent='Try up to 30 min walking';walking.onclick=()=>{$('maxWalking').value='30';$('maxWalking').dispatchEvent(new Event('change',{bubbles:true}));findDirectTrips();};out.append(walking);}if(origin&&destination){const link=document.createElement('a');link.className='btn alt';link.textContent='Open Google Maps';link.href='https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1',origin:origin.lat+','+origin.lon,destination:destination.lat+','+destination.lon,travelmode:'transit'});link.target='_blank';link.rel='noopener noreferrer';out.append(link);}return;}
 let a=stopsForInput('originSearch'),b=stopsForInput('place');
 if(options.nearby){a=[...new Map([...a,...nearbyStops(walkingEndpoint('originSearch'))].map(s=>[s.id,s])).values()];b=[...new Map([...b,...nearbyStops(walkingEndpoint('place'))].map(s=>[s.id,s])).values()];}

 if(!a.length||!b.length){
  const missing=[!a.length?'starting location':null,!b.length?'destination':null].filter(Boolean).join(' and ');
  out.textContent='Could not match your '+missing+' to an AC Transit stop or nearby place. Choose a stop suggestion, pick a destination on the map, or use Choose a bus route below.';
  return
 }
 out.innerHTML='';
 if(options.nearby){const note=document.createElement('p');note.className='notice';note.textContent='Checking nearby stops, including the opposite side of the street. Your selected starting point and destination are kept; walking paths are checked separately.';out.append(note);}
 const from=new Set(a.map(s=>s.id)),to=new Set(b.map(s=>s.id));
 const direct=[],firstLegs=[],lastLegs=[],seen=new Set();
 const patternsWithStops=network.patterns.filter(p=>p.stops?.length>1&&(!options.avoid||!options.avoid.some(a=>alertAffectsLeg(a,{p,start:0,end:p.stops.length-1}))));
 for(const p of patternsWithStops){
  let start=-1;
  for(let i=0;i<p.stops.length;i++){
   if(start<0&&from.has(p.stops[i]))start=i;
   if(start>=0&&i>start&&to.has(p.stops[i])){const key=p.route+'|'+p.stops[start]+'|'+p.stops[i];if(!seen.has(key)){seen.add(key);direct.push({p,start,end:i})}break}
  }
  if(start>=0)firstLegs.push({p,start});
  let end=-1;for(let i=p.stops.length-1;i>=0;i--){if(to.has(p.stops[i])){end=i;break}}
  if(end>0)lastLegs.push({p,end});
 }
 // Rank candidate direct routes by practical convenience, not just stop count.
// Distances here are straight-line approximations, not verified walking paths.
const tripOrigin=walkingEndpoint('originSearch');
const tripDestination=walkingEndpoint('place');
const safeWalk=(point,stop)=>point&&stop&&Number.isFinite(Number(point.lat))&&Number.isFinite(Number(point.lon))&&Number.isFinite(Number(stop.lat))&&Number.isFinite(Number(stop.lon))?distance(Number(point.lat),Number(point.lon),Number(stop.lat),Number(stop.lon))*1000:null;
function directRank(x){
 const first=network.stops[x.p.stops[x.start]],last=network.stops[x.p.stops[x.end]];
 const startMeters=safeWalk(tripOrigin,first),endMeters=safeWalk(tripDestination,last);
 const stops=x.end-x.start;
 // A modest penalty per stop is a convenience heuristic, NOT a time estimate.
 return {startMeters,endMeters,stops,score:stops*95+(startMeters??0)+(endMeters??0)};
}
direct.sort((x,y)=>directRank(x).score-directRank(y).score||directRank(x).stops-directRank(y).stops);
 const heading=document.createElement('p');heading.className='notice';heading.dataset.routeHeading='true';
 if(direct.length){
  heading.textContent='Recommended direct buses · ranked by estimated walking convenience and number of stops. Not verified fastest arrivals.';out.append(heading);
  const candidateCards=[];
  for(const x of direct.slice(0,8)){
   const ranking=directRank(x);const walking=[ranking.startMeters===null?null:'~'+Math.round(ranking.startMeters)+' m to board',ranking.endMeters===null?null:'~'+Math.round(ranking.endMeters)+' m after exit'].filter(Boolean).join(' · ');
   const card=routeChoice(out,'Bus '+routeName(x.p)+' · Direct', (x.p.headsign||'Bus direction')+' · '+ranking.stops+' stops'+(walking?' · '+walking+' (straight-line)':''),()=>{
    $('routeFilter').value='';populateRoutes();$('route').value=x.p.route;$('route').onchange();
    const index=patterns.indexOf(x.p);if(index<0)return;
    $('stopFilter').value='';$('pattern').value=String(index);$('pattern').onchange();
    $('board').value=String(x.start);boardChanged();$('exit').value=String(x.end);$('exit').onchange();drawRoute();refreshArrivals();
    const fromStop=network.stops[x.p.stops[x.start]],toStop=network.stops[x.p.stops[x.end]];
    drawPedestrianPaths([x]);setNavigation([x]);setAppView('guide');
    showSelectedRoute(out,'Bus '+routeName(x.p),['Board at '+(fromStop?.name||'starting stop'),'Get off at '+(toStop?.name||'destination stop')],[x]);
   });
   candidateCards.push({x,card,ranking});
  }
  // ORS walking time + 511 published schedules determine feasible door-to-door arrival.
  // Leave unsupported candidates visible, but never label them as verified fastest.
  const rankingNotice=document.createElement('p');rankingNotice.className='hint';
  rankingNotice.textContent='Checking real pedestrian walking routes and published bus departures…';
  heading.after(rankingNotice);
  const results=await Promise.all(candidateCards.map(async item=>{
   try{
    const [walks,schedules]=await Promise.all([getWalkingJourney([item.x]),getPublishedLegTimes([item.x])]);
    if(!walks||walks.some(w=>!w||!Number.isFinite(w.minutes)))return {...item,reason:walks?.find(w=>w?.error)?.error||'Pedestrian route unavailable for this pair of stops'};
    const match=accessCompatible([item.x])?chooseScheduledConnection(schedules,walks,null):null;
    addAccessNote(item.card,match?.chain,[item.x]);
    if(!match?.chain)return {...item,reason:'No verified journey within the requested time and walking/access preferences'};
    return {...item,arrival:match.arrival,leave:match.leave,walks,chain:match.chain};
   }catch(e){return {...item,reason:String(e.message||e).slice(0,130)}}
  }));
  // Search may have been replaced by a newer query while remote services responded.
  if(!rankingNotice.isConnected||!heading.isConnected)return;
  results.sort((a,b)=>currentPlan.mode==='arrive'?(b.leave??-Infinity)-(a.leave??-Infinity):(a.arrival??Infinity)-(b.arrival??Infinity)||a.ranking.score-b.ranking.score);
  const verified=results.filter(r=>Number.isFinite(r.arrival)).length;
  heading.textContent=verified?(currentPlan.mode==='arrive'?'Recommended buses · latest feasible departure first':'Recommended buses · earliest feasible scheduled arrival first'):'Direct bus options · estimated convenience order';
  rankingNotice.textContent=verified?verified+' of '+results.length+' options have a feasible 511 schedule and ORS walking route. Scheduled times are not live predictions.':'Could not confirm a catchable scheduled journey for these options. You can still explore each route; check the details for walking and departure availability.';
  const fmt=ms=>new Date(ms).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  for(const r of results){
   if(!r.card.isConnected)continue;
   const extra=document.createElement('span');extra.className='route-result-timing';
   extra.textContent=Number.isFinite(r.arrival)?'Scheduled arrival ~'+fmt(r.arrival)+' · Leave by ~'+fmt(r.leave)+' · Walk '+Math.round(r.walks.reduce((n,w)=>n+w.minutes,0))+' min (ORS)':'Time unverified · '+r.reason;
   if(Number.isFinite(r.arrival))r.card.dataset.arrival=String(r.arrival);
   appendJourneyComparison(r.card,r.arrival,r.chain,r.walks);
   r.card.append(extra);
   out.append(r.card);
  }
  return;
 }
 heading.textContent='No direct bus found. Checking routes with one transfer…';out.append(heading);
 const transfers=[],transferSeen=new Set();
 // Match stops served by the two legs; limit candidates to keep large GTFS feeds responsive.
 const lastByStop=new Map();
 for(const leg of lastLegs)for(let j=0;j<leg.end;j++){const id=leg.p.stops[j];if(!lastByStop.has(id))lastByStop.set(id,[]);const list=lastByStop.get(id);if(list.length<12)list.push({p:leg.p,start:j,end:leg.end})}
 for(const first of firstLegs){
  for(let i=first.start+1;i<first.p.stops.length;i++){
   const transferId=first.p.stops[i],secondLegs=lastByStop.get(transferId)||[];
   for(const second of secondLegs){
    if(first.p.route===second.p.route)continue;
    const key=first.p.route+'|'+second.p.route+'|'+transferId;
    if(transferSeen.has(key))continue;transferSeen.add(key);
    transfers.push({first:{p:first.p,start:first.start,end:i},second,transferId,score:(i-first.start)+(second.end-second.start)});
   }
  }
 }
 transfers.sort((x,y)=>x.score-y.score);
 if(!transfers.length){
  heading.textContent='No same-stop transfer found. Looking for nearby walking transfers…';
  const nearby=[],nearbySeen=new Set(),maxWalkKm=0.35;
  const candidateLast=new Map();
  for(const leg of lastLegs)for(let j=0;j<leg.end;j++){
   const id=leg.p.stops[j],stop=network.stops[id];
   if(!stop||!Number.isFinite(stop.lat)||!Number.isFinite(stop.lon))continue;
   if(!candidateLast.has(id))candidateLast.set(id,[]);
   if(candidateLast.get(id).length<8)candidateLast.get(id).push({p:leg.p,start:j,end:leg.end});
  }
  const transferStops=[...candidateLast.keys()].map(id=>({id,s:network.stops[id]}));
  for(const first of firstLegs.slice(0,250)){
   for(let i=first.start+1;i<first.p.stops.length;i++){
    const fromId=first.p.stops[i],fromStop=network.stops[fromId];
    if(!fromStop||!Number.isFinite(fromStop.lat)||!Number.isFinite(fromStop.lon))continue;
    for(const dest of transferStops){
     if(dest.id===fromId)continue;
     const km=distance(fromStop.lat,fromStop.lon,dest.s.lat,dest.s.lon);
     if(km>maxWalkKm)continue;
     for(const second of candidateLast.get(dest.id)){
      if(first.p.route===second.p.route)continue;
      const key=first.p.route+'|'+second.p.route+'|'+fromId+'|'+dest.id;
      if(nearbySeen.has(key))continue;nearbySeen.add(key);
      nearby.push({first:{p:first.p,start:first.start,end:i},second,walkKm:km,score:(i-first.start)+(second.end-second.start)+km*50});
     }
    }
   }
  }
  nearby.sort((a,b)=>a.score-b.score);
  if(nearby.length){
   heading.textContent='Possible connections with a short walk (up to 350 m straight-line). These are NOT verified walking paths or timed transfers. Check accessibility, crossings, and live service before traveling.';
   const timedOptions=[];
   for(const t of nearby.slice(0,5)){
    const aStop=network.stops[t.first.p.stops[t.first.end]],bStop=network.stops[t.second.p.stops[t.second.start]];
    const start=network.stops[t.first.p.stops[t.first.start]],end=network.stops[t.second.p.stops[t.second.end]];
    const card=routeChoice(out,'Bus '+routeName(t.first.p)+' → walk → Bus '+routeName(t.second.p),
     'Walk about '+Math.round(t.walkKm*1000)+' m straight-line between '+aStop.name+' and '+bStop.name,()=>{
      showTransferMap(t.first,t.second);setNavigation([t.first,t.second]);setAppView('guide');
      showSelectedRoute(out,'Bus '+routeName(t.first.p)+' → walk → Bus '+routeName(t.second.p),[
       '1. Board at '+(start?.name||'starting stop'),
       '2. Get off at '+aStop.name,
       '3. Walk to '+bStop.name+' (about '+Math.round(t.walkKm*1000)+' m straight-line; actual walking distance may be longer)',
       '4. Board Bus '+routeName(t.second.p)+' and get off at '+(end?.name||'destination')
      ],[t.first,t.second]);
      $('message').textContent='Walking transfer is an unverified possibility. Check pedestrian access, safety and bus schedules.';
      $('startJourney').disabled=false;
     });
    timedOptions.push({card,legs:[t.first,t.second]});
   }
   await rankTransferOptions(out,heading,timedOptions);
  }else{
   if(!options.nearby){findingTrip=false;return await findDirectTrips({...options,plan:{...currentPlan},nearby:true});}
   heading.textContent='No direct or one-transfer AC Transit option was found near these locations. Try a different starting point or check broader transit options below. We could not verify a connection from these stops in the available AC Transit data. Try the full transit planner below for walking transfers and other agencies.';
  }
  const firstStop=walkingEndpoint('originSearch')||a[0],lastStop=walkingEndpoint('place')||b[0];
  if(Number.isFinite(firstStop?.lat)&&Number.isFinite(firstStop?.lon)&&Number.isFinite(lastStop?.lat)&&Number.isFinite(lastStop?.lon)){
   const link=document.createElement('a');link.className='btn alt';link.style.display='inline-block';link.style.marginTop='12px';
   link.textContent='Explore more transit options in Google Maps ↗';
   const params=new URLSearchParams({api:'1',origin:firstStop.lat+','+firstStop.lon,destination:lastStop.lat+','+lastStop.lon,travelmode:'transit'});
   link.href='https://www.google.com/maps/dir/?'+params.toString();link.target='_blank';link.rel='noopener noreferrer';out.append(link);
   const note=document.createElement('p');note.className='hint';note.textContent='External directions use your chosen starting point and destination. Confirm the locations before traveling.';out.append(note);
  }
  return;
 }
 heading.textContent='Possible one-transfer routes ('+transfers.length+' found). These are stop-order connections only: schedules, transfer wait, and arrival deadlines have NOT been checked.';
 const timedOptions=[];
 for(const t of transfers.slice(0,6)){
  const transfer=network.stops[t.transferId],start=network.stops[t.first.p.stops[t.first.start]],end=network.stops[t.second.p.stops[t.second.end]];
  const card=routeChoice(out,'Bus '+routeName(t.first.p)+' → Bus '+routeName(t.second.p),'Transfer at '+(transfer?.name||'stop'),()=>{
   showTransferMap(t.first,t.second);
   setNavigation([t.first,t.second]);setAppView('guide');
   showSelectedRoute(out,'Bus '+routeName(t.first.p)+' → Bus '+routeName(t.second.p),[
    '1. Board Bus '+routeName(t.first.p)+' at '+(start?.name||'starting stop'),
    '2. Transfer at '+(transfer?.name||'transfer stop'),
    '3. Board Bus '+routeName(t.second.p)+' toward '+(t.second.p.headsign||'its destination'),
    '4. Get off at '+(end?.name||'destination stop')
   ],[t.first,t.second]);
   $('message').textContent='Transfer route selected. Review the instructions and map above. Check actual bus times before traveling.';
   $('arrivals').textContent='Transfer selected. Live predictions for both legs are not yet available.';
   $('scheduled').textContent=$('predicted').textContent=$('delay').textContent='—';
   $('startJourney').disabled=false;
  });
  timedOptions.push({card,legs:[t.first,t.second]});
 }
 await rankTransferOptions(out,heading,timedOptions);
 }finally{if(window.wldTransitFallbackNote){const note=document.createElement('p');note.className='notice';note.textContent=window.wldTransitFallbackNote;out.prepend(note);window.wldTransitFallbackNote=null;}if(walkingContext)showWalkingComparison(out,walkingContext).catch(()=>{});findingTrip=false;button.disabled=false;window.dispatchEvent(new Event('wld:planning-idle'));if(pendingTripSearch){const next=pendingTripSearch;pendingTripSearch=null;queueMicrotask(()=>findDirectTrips(next));}}
}
$('autoFind').onclick=()=>findDirectTrips();
function setDemo(){demo=true;network={routes:[{id:'51B',name:'51B',description:'Demo: Berkeley corridor'},{id:'6',name:'6',description:'Demo: Telegraph Avenue'}],stops:{a:{id:'a',name:'Downtown Berkeley BART',code:'',lat:37.8695,lon:-122.2686},b:{id:'b',name:'UC Berkeley / Bancroft Way',code:'',lat:37.8688,lon:-122.2586},c:{id:'c',name:'College Ave / Ashby Ave',code:'',lat:37.8564,lon:-122.2534},d:{id:'d',name:'Rockridge BART',code:'',lat:37.8447,lon:-122.2514}},patterns:[{route:'51B',direction:'0',headsign:'Rockridge (simulated)',stops:['a','b','c','d']},{route:'51B',direction:'1',headsign:'Downtown Berkeley (simulated)',stops:['d','c','b','a']},{route:'6',direction:'0',headsign:'Telegraph Avenue (simulated)',stops:['a','b','c']}]};$('feedStatus').textContent='● Berkeley demonstration';populateRoutes();populateStopSuggestions();say('Demo mode is simulated. Routes, stop sequences, and delays shown here are illustrative, not live service.');$('arrivals').textContent='Demo mode: no real-time arrivals.';$('scheduled').textContent=$('predicted').textContent=$('delay').textContent='—'}
$('route').onchange=()=>{reset($('pattern'),'Choose direction / pattern');reset($('board'),'Choose a direction first');reset($('exit'),'Choose a boarding stop first');selected=null;$('preview').disabled=true;const route=$('route').value;if(!route)return;patterns=network.patterns.filter(p=>p.route===route);patterns.sort((a,b)=>a.direction.localeCompare(b.direction)||b.stops.length-a.stops.length);patterns.forEach((p,i)=>option($('pattern'),(p.headsign||'Direction '+p.direction)+' · '+p.stops.length+' stops'+(i?' · variant '+(i+1):''),String(i)));$('pattern').disabled=!patterns.length;say(patterns.length?'Choose a direction. Some routes have multiple stop patterns.':'No ordered trip patterns available for this route.')};
$('pattern').onchange=()=>{reset($('board'),'Choose a boarding stop');reset($('exit'),'Choose a boarding stop first');selected=$('pattern').value===''?null:patterns[Number($('pattern').value)];if(!selected)return;populateBoarding();nearest()};
function populateBoarding(){reset($('board'),'Choose a boarding stop');reset($('exit'),'Choose a boarding stop first');$('preview').disabled=true;$('startJourney').disabled=true;if(!selected)return;const filter=$('stopFilter').value.trim().toLowerCase();selected.stops.forEach((id,i)=>{const s=network.stops[id];if(s&&(s.name+' '+s.code).toLowerCase().includes(filter))option($('board'),s.name+' · stop '+(s.code||s.id),String(i))});$('board').disabled=$('board').options.length===1} $('stopFilter').oninput=()=>{populateBoarding();nearest()};function nearest(){if(!locationPoint||!selected)return;const choices=selected.stops.map((id,i)=>({i,s:network.stops[id]})).filter(x=>x.s&&x.s.lat!=null&&x.s.lon!=null&&Array.from($('board').options).some(o=>o.value===String(x.i)));choices.sort((a,b)=>distance(locationPoint.lat,locationPoint.lon,a.s.lat,a.s.lon)-distance(locationPoint.lat,locationPoint.lon,b.s.lat,b.s.lon));if(choices.length){$('board').value=String(choices[0].i);$('locationText').textContent='Nearest stop on this pattern: '+choices[0].s.name+' ('+distance(locationPoint.lat,locationPoint.lon,choices[0].s.lat,choices[0].s.lon).toFixed(2)+' km straight-line). Confirm it is safe to reach.';boardChanged()}}
function boardChanged(){reset($('exit'),'Choose your destination stop');$('preview').disabled=true;$('startJourney').disabled=true;if(!selected||$('board').value==='')return;const from=Number($('board').value);selected.stops.forEach((id,i)=>{if(i<=from)return;const s=network.stops[id];if(s)option($('exit'),s.name+' · stop '+(s.code||s.id),String(i))});$('exit').disabled=false;refreshArrivals()};$('board').onchange=boardChanged;$('exit').onchange=()=>{$('preview').disabled=!$('exit').value;$('startJourney').disabled=!$('exit').value};
function applyStartingCoordinates(lat,lon,source,accuracy,timestamp=Date.now()){
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
 clearStartingLocationPreview();if($('locationHelp'))$('locationHelp').hidden=true;
 locationPoint={lat,lon,accuracy,timestamp,confirmedLast:source==='Confirmed last location'};
 window.wldSearchArea='';
 const areaInput=$('searchArea');if(areaInput){areaInput.value='';const summary=areaInput.closest('details')?.querySelector('summary');if(summary)summary.textContent='Search area · nearby';}
 selectedStopIds.originSearch=null;selectedPlaces.originSearch={name:source==='Map-selected location'?'Map-selected starting point':source==='Confirmed last location'?'Last reported location':'Current location',source:'device-origin',lat,lon};
 $('originSearch').value=selectedPlaces.originSearch.name;$('originSuggestions').replaceChildren();window.wldRefreshPlaceSuggestions?.();
 showLocationOnMap();
 window.dispatchEvent(new CustomEvent('wld:location-set',{detail:{lat,lon}}));
 pendingLocationOrigin=!network?.stops;
 $('locationText').textContent=(source==='Confirmed last location'?'Using the point you confirmed · reported '+Math.max(1,Math.round((Date.now()-timestamp)/60000))+' min ago':'Using your location')+(Number.isFinite(accuracy)?' · ±'+Math.round(accuracy)+' m':'')+'.';
 if($('place').value.trim())findDirectTrips();
}
$('chooseMap').onclick=()=>{
 if(window.innerWidth<=790&&typeof window.wldSelectTab==='function')window.wldSelectTab('map');
 if(!ensureMap()){$('locationText').textContent='Interactive map did not load. Please type a starting stop instead.';return}
 $('locationText').textContent='Tap your starting point on the map.';
 routeMap.invalidateSize();
 routeMap.once('click',e=>applyStartingCoordinates(e.latlng.lat,e.latlng.lng,'Map-selected location'));
 $('map').scrollIntoView({behavior:'smooth',block:'center'});
};
let locationRequestId=0,pendingLocationOrigin=false,startingLocationTimer=null,startingLocationPreview=null,startingLocationWatch=null;
function clearStartingLocationPreview(){startingLocationPreview?.remove();startingLocationPreview=null;for(const id of ['locationUseLast','mapUseLastPoint'])if($(id))$(id).hidden=true;}
async function findNetworkArea(){
 cancelStartingLocationRequest();
 const id=locationRequestId,button=$('locationFindArea');
 button.disabled=true;button.textContent='Finding area…';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);
 try{
  const response=await fetch('https://get.geojs.io/v1/ip/geo.json',{signal:controller.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  if(!response.ok)throw new Error('Area unavailable');
  const data=await response.json(),lat=Number(data.latitude),lon=Number(data.longitude);
  if(!data.latitude||!data.longitude||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Invalid area');
  if(id!==locationRequestId)return;
  if(!ensureMap())throw new Error('Map unavailable');
  window.wldPickSearchLocation('originSearch');
  const pickerId=locationRequestId;
  // Let the Map tab restore its camera before centering the suggested area.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(pickerId!==locationRequestId)return;
  routeMap.setView([lat,lon],12,{animate:false});
  const area=[data.city,data.region].filter(v=>typeof v==='string'&&v.trim()).join(', ');
  $('locationText').textContent='Approximate area'+(area?': '+area:'')+'. Pin your actual starting point.';
  $('mapText').textContent='Approximate network area'+(area?': '+area:'')+'. Tap the map to set your starting point. A VPN may show a different city.';
  let hint=$('networkAreaHint');if(!hint){hint=document.createElement('p');hint.id='networkAreaHint';hint.className='notice';hint.setAttribute('role','status');($('mapExplorer')||$('mapText').parentElement).append(hint);}
  hint.textContent=$('mapText').textContent;
 }catch{
  if(id===locationRequestId)$('locationText').textContent='Area unavailable. Enter an address or choose your start on the map.';
 }finally{clearTimeout(timer);button.disabled=false;button.textContent='Find my area';}
}
function showLocationHelp(message,approximate=null){
 $('locationText').textContent=message;
 let help=$('locationHelp');
 if(!help){
  help=document.createElement('section');help.id='locationHelp';help.className='notice location-help';
  const title=document.createElement('strong');title.textContent='Choose how to set your starting point';
  const actions=document.createElement('div');actions.className='actions';
  const retry=document.createElement('button');retry.type='button';retry.className='btn alt';retry.textContent='Retry location';retry.onclick=()=>$('locate').click();
  const pin=document.createElement('button');pin.type='button';pin.className='btn alt';pin.textContent='Choose starting point on map';pin.id='locationHelpMap';
  const settings=document.createElement('details');settings.className='trip-inspector';
  const summary=document.createElement('summary');summary.textContent='Check location settings';
  const mac=document.createElement('p');mac.textContent='Mac: System Settings → Privacy & Security → Location Services. Enable Location Services and allow Safari. In Safari → Settings → Websites → Location, allow this website. On older macOS, look in System Preferences → Security & Privacy → Privacy.';
  const phone=document.createElement('p');phone.textContent='iPhone: Settings → Privacy & Security → Location Services. Enable Location Services, allow Safari Websites while using it, and enable Precise Location for accurate stop selection. Then reload this page and retry.';
  const area=document.createElement('button');area.type='button';area.className='btn alt';area.id='locationFindArea';area.textContent='Find my area';area.onclick=findNetworkArea;
  const note=document.createElement('p');note.textContent='Find my area uses your internet address with GeoJS to find a rough area. You choose the exact start. A VPN may show another city.';note.className='hint';
  const useLast=document.createElement('button');useLast.type='button';useLast.className='btn';useLast.id='locationUseLast';useLast.textContent='Use this point';useLast.hidden=true;
  settings.append(summary,mac,phone);actions.append(useLast,retry,area,pin);help.append(title,actions,settings,note);$('originSearch').closest('.field').append(help);
 }
 help.hidden=false;
 clearStartingLocationPreview();
 const canConfirm=approximate&&Number.isFinite(approximate.timestamp)&&Date.now()-approximate.timestamp<=86400000&&approximate.accuracy<=50000;
 $('locationUseLast').hidden=!canConfirm;
 if(canConfirm){
  $('locationUseLast').onclick=()=>{cancelStartingLocationRequest();help.hidden=true;applyStartingCoordinates(approximate.lat,approximate.lon,'Confirmed last location',approximate.accuracy,approximate.timestamp);};
  if(ensureMap()){startingLocationPreview=L.circle([approximate.lat,approximate.lon],{radius:Math.max(approximate.accuracy,30),color:'#a96616',fillOpacity:.15}).bindPopup('Last reported location · confirm your starting point').addTo(routeMap);routeMap.fitBounds(startingLocationPreview.getBounds(),{padding:[60,60],maxZoom:15,animate:false});}
 }
 $('locationHelpMap').onclick=()=>{
  cancelStartingLocationRequest();
  window.wldPickSearchLocation('originSearch');
  if(approximate&&routeMap){routeMap.setView([approximate.lat,approximate.lon],14);$('mapText').textContent='Approximate device area only (±'+Math.round(approximate.accuracy)+' m). Tap the map to set your starting point.';}
 };
 window.dispatchEvent(new Event('wld:location-review'));
}
function stopStartingLocationWatch(){if(startingLocationWatch!==null){navigator.geolocation?.clearWatch?.(startingLocationWatch);startingLocationWatch=null;}}
function cancelStartingLocationRequest(){
 stopStartingLocationWatch();
 clearStartingLocationPreview();locationRequestId++;pendingLocationOrigin=false;clearTimeout(startingLocationTimer);startingLocationTimer=null;$('locate').disabled=false;$('locate').textContent='◎ Use my current location';
}
$('locate').onclick=()=>{
 if($('locate').disabled)return;
 if(locationPoint&&[locationPoint.lat,locationPoint.lon,locationPoint.accuracy,locationPoint.timestamp].every(Number.isFinite)&&locationPoint.accuracy<=200&&locationPoint.timestamp<=Date.now()+5000&&Date.now()-locationPoint.timestamp<=15000){
  const fix={...locationPoint};cancelStartingLocationRequest();applyStartingCoordinates(fix.lat,fix.lon,'Device location',fix.accuracy,fix.timestamp);return;
 }
 if(!window.isSecureContext){showLocationHelp('Location requires HTTPS. Open the secure website, or choose your starting point on the map.');return}
 if(!navigator.geolocation){showLocationHelp('Location is unavailable in this browser. Choose your starting point on the map or type a stop.');return}
 const id=++locationRequestId;clearStartingLocationPreview();
 $('locate').disabled=true;$('locate').textContent='Locating…';if($('locationHelp'))$('locationHelp').hidden=true;
 $('locationText').textContent='Finding your location…';
 let done=false,phase=0,phaseTimer=null,lastReported=null;
 stopStartingLocationWatch();
 const offerLast=()=>showLocationHelp(Date.now()-lastReported.timestamp>120000?'Last location: '+Math.max(1,Math.round((Date.now()-lastReported.timestamp)/60000))+' min ago. Check the map, then use this point.':'Approximate location. Check the map, then use this point.',lastReported);
 const finish=()=>{
  if(done||id!==locationRequestId)return false;
  done=true;stopStartingLocationWatch();clearTimeout(watchdog);clearTimeout(phaseTimer);startingLocationTimer=null;$('locate').disabled=false;$('locate').textContent='◎ Use my current location';return true;
 };
 const watchdog=setTimeout(()=>{if(finish()){if(lastReported){offerLast();return;}showLocationHelp('Location took too long. Retry location or choose your starting point on the map. Your previous starting point is kept.');}},40000);startingLocationTimer=watchdog;
 function request(highAccuracy,cached=false){
  clearTimeout(phaseTimer);
  const currentPhase=++phase;
  const current=()=>!done&&id===locationRequestId&&phase===currentPhase;
  const failed=error=>{
   if(!current())return;
   if(!highAccuracy&&!cached&&error?.code!==1){$('locationText').textContent='Improving location…';request(true);return;}
   if(highAccuracy&&!cached&&!lastReported&&error?.code!==1){$('locationText').textContent='Checking your device’s last location…';request(false,true);return;}
   if(!finish())return;
   if(lastReported&&error?.code!==1){offerLast();return;}
   showLocationHelp(error?.code===1?'Location permission denied. Allow this website in your browser and device location settings, then retry.':error?.code===2?'Your browser could not determine your location. Check device Location Services, then retry or choose your starting point on the map.':'Location timed out. Retry location or choose your starting point on the map.');
  };
  // Some browsers fail to call either callback; advance even if the provider hangs.
  phaseTimer=setTimeout(()=>failed({code:3}),cached?6000:highAccuracy?26000:7000);
  const received=position=>{
   if(done||id!==locationRequestId)return;
   const coords=position?.coords||{},lat=coords.latitude,lon=coords.longitude,accuracy=coords.accuracy,stamp=position?.timestamp;
   const sane=[lat,lon,accuracy,stamp].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&accuracy>=0&&stamp<=Date.now()+5000;
   const valid=sane&&Date.now()-stamp<=30000;
   // Planning can use a recent approximate origin; live navigation keeps stricter GPS checks.
   if(sane&&Date.now()-stamp<=120000&&accuracy<=2000){
    if(finish()){
     const approximate=accuracy>200||!valid;
     applyStartingCoordinates(lat,lon,approximate?'Approximate device location':'Device location',accuracy,stamp);
     if(approximate)$('locationText').textContent+=' Approximate—check the blue dot.';
    }
    return;
   }
   if(sane&&Date.now()-stamp<=86400000&&accuracy<=50000){
    const candidate={lat,lon,accuracy,timestamp:stamp};
    if(!lastReported||stamp>lastReported.timestamp)lastReported=candidate;
    offerLast();
    if(cached){if(finish())offerLast();}else if(!highAccuracy)request(true);
    return;
   }
   if(!valid||accuracy>200){
    if(!highAccuracy&&!cached){$('locationText').textContent='Improving location…';request(true);return;}
    if(finish()){showLocationHelp(!valid?'Device location is outdated. Retry for a fresh position or choose your starting point on the map.':'Your device location covers too wide an area. Choose your actual starting point on the map.');}
    return;
   }
  };
  // A watch can produce a fresh fix after an initial cached or approximate result.
  if(highAccuracy&&startingLocationWatch===null&&typeof navigator.geolocation.watchPosition==='function'){
   try{const watch=navigator.geolocation.watchPosition(received,()=>{},{timeout:25000,maximumAge:0,enableHighAccuracy:true});if(done||id!==locationRequestId)navigator.geolocation.clearWatch?.(watch);else startingLocationWatch=watch;}catch{}
  }
  try{navigator.geolocation.getCurrentPosition(received,failed,{timeout:cached?5000:highAccuracy?25000:6000,maximumAge:cached?86400000:0,enableHighAccuracy:highAccuracy});}catch{failed({code:2});}
 }
 request(false);
};$('clearLoc').onclick=()=>{stopStartingLocationWatch();clearStartingLocationPreview();if($('locationHelp'))$('locationHelp').hidden=true;locationRequestId++;pendingLocationOrigin=false;$('locate').disabled=false;$('locate').textContent='◎ Use my current location';if(selectedPlaces.originSearch?.source==='device-origin'){selectedPlaces.originSearch=null;selectedStopIds.originSearch=null;$('originSearch').value='';$('originSuggestions').replaceChildren();}navStopTracking();locationPoint=null;if(routeMap&&locationAccuracyLayer){routeMap.removeLayer(locationAccuracyLayer);locationAccuracyLayer=null;}if(routeMap&&locationMarker){routeMap.removeLayer(locationMarker);locationMarker=null}$('locationText').textContent='Location cleared. Choose a starting point.'};
function chosenStops(){if(!selected||$('board').value===''||$('exit').value==='')return null;const ai=Number($('board').value),bi=Number($('exit').value);if(bi<=ai)return null;return [network.stops[selected.stops[ai]],network.stops[selected.stops[bi]]]}let routeMap=null,routeLayer=null,locationMarker=null,placeMarker=null;
let locationAccuracyLayer=null,mapFollowControl=null;
function updateMapFollowControl(){
 if(!mapFollowControl)return;
 mapFollowControl.textContent=mapFollowing?(!lastNavigationFix?'Finding location…':Date.now()-lastNavigationFix.timestamp>30000?'Waiting for GPS':'Following location'):gpsWatchId!==null?'Recenter':activeNavigation?'Follow my location':'Use my location';
 mapFollowControl.setAttribute('aria-pressed',String(mapFollowing));
}
function installMapFollowControl(){
 if(!routeMap||mapFollowControl)return;
 const control=L.control({position:'bottomleft'});
 control.onAdd=()=>{const b=L.DomUtil.create('button','map-follow-control');b.type='button';b.id='mapFollow';mapFollowControl=b;L.DomEvent.disableClickPropagation(b);L.DomEvent.disableScrollPropagation(b);
  b.onclick=()=>{const view=innerWidth>790?document.body.dataset.desktopView:document.body.dataset.view;if(!journey&&(view==='routes'||view==='map')){$('locate').click();return;}if(gpsWatchId!==null){mapFollowing=true;mapFollowNeedsZoom=false;updateMapFollowControl();if(lastNavigationFix&&Date.now()-lastNavigationFix.timestamp<=30000&&lastNavigationFix.accuracy<=200)routeMap.panTo([lastNavigationFix.lat,lastNavigationFix.lon],{animate:true});else $('navStatus').textContent='Updating your location. Follow the steps.';}else if(activeNavigation)$('navStart').click();else $('locate').click();};return b;};
 control.addTo(routeMap);routeMap.on('dragstart',()=>{mapFollowing=false;routeMap.stop();updateMapFollowControl();});updateMapFollowControl();
}
function ensureMap(){if(typeof L==='undefined')return false;if(!routeMap){$('map').innerHTML='';routeMap=L.map('map',{scrollWheelZoom:false});L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(routeMap);routeMap.setView([37.8715,-122.2585],13)}installMapFollowControl();return true}
function showLocationOnMap({center=true,accuracy=locationPoint?.accuracy}={}){
 if(!locationPoint)return;
 if(!ensureMap()){$('mapText').textContent='Interactive map unavailable. Your written directions remain available.';return;}
 const point=[locationPoint.lat,locationPoint.lon];
 if(locationMarker)locationMarker.setLatLng(point);else locationMarker=L.circleMarker(point,{radius:9,color:'#fff',fillColor:'#176ad1',fillOpacity:1,weight:3}).bindPopup('Your device-reported location').addTo(routeMap);
 if(Number.isFinite(accuracy)){
  if(locationAccuracyLayer)locationAccuracyLayer.setLatLng(point).setRadius(accuracy);
  else locationAccuracyLayer=L.circle(point,{radius:accuracy,color:'#176ad1',weight:1,fillColor:'#176ad1',fillOpacity:.08,interactive:false}).addTo(routeMap);
 }else if(locationAccuracyLayer){locationAccuracyLayer.remove();locationAccuracyLayer=null;}
 if(center&&(!Number.isFinite(accuracy)||accuracy<=200)){
  if(mapFollowNeedsZoom||gpsWatchId===null&&!mapFollowing){routeMap.setView(point,16,{animate:false});mapFollowNeedsZoom=false;}
  else routeMap.panTo(point,{animate:true});
 }
 locationMarker.bringToFront();updateMapFollowControl();
 $('mapText').textContent='Blue dot: device location'+(Number.isFinite(accuracy)?' · accuracy ±'+Math.round(accuracy)+' m':'')+(mapFollowing?' · following':' · map browsing');
}
function drawRoute(){
 const stops=chosenStops();if(!stops||!selected)return;
 const ai=Number($('board').value),bi=Number($('exit').value);
 const segment=selected.stops.slice(ai,bi+1).map(id=>network.stops[id]).filter(p=>p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon));
 if(segment.length<2){$('mapText').textContent='Map unavailable: fewer than two stops have valid coordinates.';return}
 if(typeof L==='undefined'){$('mapText').textContent='Interactive map could not load. Check your internet connection and refresh.';return}
 if(!ensureMap())return;
 if(routeLayer)routeMap.removeLayer(routeLayer);
 routeLayer=L.featureGroup().addTo(routeMap);
 const points=segment.map(p=>[p.lat,p.lon]);
 L.polyline(points,{color:'#d93838',weight:5,opacity:.9}).addTo(routeLayer);
 segment.forEach((p,i)=>{if(i===0||i===segment.length-1){L.circleMarker([p.lat,p.lon],{radius:9,color:i===0?'#16803b':'#d93838',fillColor:'#fff',fillOpacity:1,weight:3}).bindPopup((i===0?'Board: ':'Exit: ')+p.name).addTo(routeLayer)}});
 routeMap.fitBounds(L.latLngBounds(points),{padding:[32,32],maxZoom:16,animate:false});
 setTimeout(()=>routeMap.invalidateSize(),100);
 $('mapText').textContent='Showing '+segment.length+' ordered stops: '+stops[0].name+' → '+stops[1].name+'. Red line connects published stop coordinates; it is NOT the actual road geometry or a live vehicle position.';
}
$('preview').onclick=()=>{try{currentPlan=readTripPlan()}catch(e){say(e.message);return}const stops=chosenStops();if(!stops){say('Choose a destination after your boarding stop.');return}drawRoute();say((demo?'Simulated':'Published')+' stop order shown on map. The line connects stops, not exact streets. This does not guarantee a departure at your chosen time.');$('startJourney').disabled=false;refreshArrivals();setNavigation([{p:selected,start:Number($('board').value),end:Number($('exit').value)}]);setAppView('guide')};
async function refreshArrivals(){
 if(demo){$('arrivals').textContent='Demo mode: no real-time arrivals.';return}
 if(!selected||$('board').value==='')return;
 const stop=network.stops[selected.stops[Number($('board').value)]];
 if(!stop?.code){$('arrivals').textContent='No stop code available for live monitoring at this stop.';return}
 const currentRoute=$('route').value,currentStop=stop.id;
 $('arrivals').textContent='Checking 511 arrivals…';$('refresh').disabled=true;
 $('scheduled').textContent=$('predicted').textContent=$('delay').textContent='—';
 try{
  const result=await api('/api/arrivals?code='+encodeURIComponent(stop.code));
  if(currentRoute!==$('route').value||currentStop!==selected?.stops[Number($('board').value)])return;
  const routeLabel=network.routes.find(x=>x.id===currentRoute)?.name||'';
  const norm=x=>String(x||'').split(':').pop().replace(/[^a-z0-9]/gi,'').toLowerCase();
  const now=Date.now();
  const entries=(result.arrivals||[])
   .filter(x=>norm(x.route)===norm(currentRoute)||norm(x.route)===norm(routeLabel))
   .map(x=>{
    const live=navigator.onLine?freshArrivalPrediction(x,now):null;
    const aimed=Date.parse(x.aimed||'');
    const scheduled=Number.isFinite(aimed)&&aimed>=now-120000&&aimed<=now+14400000?aimed:null;
    return {x,live,scheduled,arrival:live?.expected??scheduled};
   })
   .filter(x=>Number.isFinite(x.arrival))
   .sort((a,b)=>a.arrival-b.arrival);
  $('arrivals').innerHTML='';
  if(!entries.length){
   $('arrivals').textContent='No upcoming scheduled or recent predicted arrivals matched this route. This does not mean the bus is on time.';
   arrivalDelay=null;$('scheduled').textContent=$('predicted').textContent=$('delay').textContent='—';
   $('arrivalUpdated').textContent='Checked 511 at '+new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'.';
   return;
  }
  entries.slice(0,5).forEach(({x,live,scheduled,arrival})=>{
   const div=document.createElement('div');div.className='stoprow';div.dataset.visit=JSON.stringify(x);
   const title=document.createElement('strong');
   const minutes=Math.max(0,Math.ceil((arrival-now)/60000));
   title.textContent=(live?'Predicted ':'Scheduled ')+(minutes===0?'due now':minutes+' min')+' · '+(x.destination||'AC Transit');
   const small=document.createElement('small');
   small.textContent=live?'Scheduled '+fmt(x.aimed)+' · predicted '+fmt(x.expected)+' · vehicle reported '+fmt(x.recorded):'Scheduled '+fmt(x.aimed)+' · live prediction unavailable or stale';
   div.append(title,small);$('arrivals').append(div);
  });
  const first=entries.find(x=>x.live);
  $('scheduled').textContent=fmt(first?.x.aimed);
  $('predicted').textContent=fmt(first?.x.expected);
  arrivalDelay=first?first.live.delayMinutes:null;
  $('delay').textContent=arrivalDelay===null?'Unknown':arrivalDelay+' min';
  $('arrivalUpdated').textContent='511 checked at '+new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+(first?' · vehicle last reported '+fmt(first.x.recorded):' · schedule only; no fresh vehicle report')+'.';
 }catch(e){
  $('arrivals').textContent='511 arrivals unavailable: '+e.message;
  arrivalDelay=null;$('scheduled').textContent=$('predicted').textContent=$('delay').textContent='—';
 }finally{$('refresh').disabled=false}
}
$('refresh').onclick=refreshArrivals;
$('startJourney').onclick=()=>{
 if(journey)return;
 const legs=activeNavigation?.legs;
 const stops=chosenStops();if(!legs?.length&&!stops)return;
 stopDelayMonitor();delayDemo=0;
 const leg=legs?.length?legs[legs.length-1]:null;
 const exit=legs?.length?network.stops[legs[legs.length-1].p.stops[legs[legs.length-1].end]]:stops[1];
 const routeId=leg?leg.p.route:$('route').value;
 const route=legs?.length?legs.map(x=>transportLabel(x.p)).join(' → '):$('route').selectedOptions[0].textContent;
 const untracked=Boolean(!exit?.code||(activeNavigation?.provider==='Transit'&&!leg?.p.rewardTrackingVerified));
 journey={demo,untracked,transfer:Boolean(legs?.length>1),finalLegIndex:legs?.length?legs.length-1:0,route,routeId,exitCode:exit?.code||'',vehicle:null,delay:null,sampled:null,recorded:null,aimed:null,expected:null,busy:false};
 $('finishJourney').disabled=false;updateDelayPreview();
 if(demo){$('journeyStatus').textContent='Simulation started. Demo points only.'}
 else if(untracked){$('journeyStatus').textContent='Trip started. Follow the steps, then finish on arrival. No delay points for this route.'}
 else{$('journeyStatus').textContent='Checking destination predictions for a unique bus…';sampleJourneyDelay();window.wldDelayTimer=setInterval(sampleJourneyDelay,145000)}
 window.wldUpdateGuide?.();
 window.dispatchEvent(new Event('wld:trip-started'));
 // Starting a trip also begins GPS following, using the same permission/error UI.
 // Keep an existing watch so starting after manual following never duplicates it.
 if(activeNavigation&&gpsWatchId===null)$('navStart').click();
 if(journey?.transfer&&!journey.untracked)$('guideTripFeedback').textContent='Trip started. Transfer rewards track the final bus only after you mark boarding complete.';
};
$('finishJourney').onclick=()=>{
 if(!journey)return;
 const impactKm=activeNavigation?.legs?.reduce((sum,leg)=>{const stops=leg.p.stops.slice(leg.start,leg.end+1).map(id=>network.stops[id]);return sum+stops.slice(1).reduce((n,stop,i)=>n+(stop&&stops[i]?distance(stops[i].lat,stops[i].lon,stop.lat,stop.lon):0),0);},0)||0;
 window.dispatchEvent(new CustomEvent('wld:impact-offer',{detail:{km:impactKm}}));
 if(!journey.demo&&(!navigator.onLine||!isFreshJourneyPrediction(journey))){
  $('journeyStatus').textContent='Trip finished. No points awarded because 511 did not provide a verified matching delay prediction.';
  navStopTracking();stopDelayMonitor();journey=null;activeNavigation=null;updateDelayPreview();$('finishJourney').disabled=true;
  window.dispatchEvent(new CustomEvent('wld:trip-finished',{detail:{earned:0,verified:false}}));
  return;
 }
 const demo=Boolean(journey.demo),delay=demo?delayDemo:journey.delay,earned=Math.max(0,Math.round(delay))*10;
 if(journey.demo){
  demoPoints+=earned;
  $('journeyStatus').textContent='Simulation completed: +'+earned+' demo-only points ('+demoPoints+' this session). Your saved prototype balance was not changed.';
 }else{
  points+=earned;
  rewardHistory.unshift({earned,minutes:delay,route:journey.route+(journey.transfer?' (final bus prediction)':' (511 prediction)'),time:new Date().toISOString(),basis:journey.transfer?'final_bus_prediction':'destination_prediction'});
  rewardHistory=rewardHistory.slice(0,20);
  try{localStorage.setItem('wld-berkeley-points',String(points));localStorage.setItem(REWARD_HISTORY_KEY,JSON.stringify(rewardHistory))}catch(e){}
  $('points').textContent=points;renderRewardHistory();
  $('journeyStatus').textContent='Trip completed: +'+earned+' prototype points from a '+delay+'-minute 511 destination prediction. Actual arrival delay is not verified.';
 }
 navStopTracking();stopDelayMonitor();journey=null;activeNavigation=null;updateDelayPreview();$('finishJourney').disabled=true;
 window.dispatchEvent(new CustomEvent('wld:trip-finished',{detail:{earned,verified:!demo,demo}}));
};
window.wldCancelTrip=()=>{
 if(!journey)return;
 navStopTracking();stopDelayMonitor();journey=null;activeNavigation=null;updateDelayPreview();$('finishJourney').disabled=true;
 $('journeyStatus').textContent='Trip cancelled. No points awarded.';
 window.dispatchEvent(new CustomEvent('wld:trip-finished',{detail:{earned:0,verified:false,cancelled:true}}));
};
$('liveRefresh').onclick=()=>{if(journey&&!journey.demo)sampleJourneyDelay()};
updateLiveDashboard();
load();

/* Always-available alternatives to third-party business geocoding. */
(function(){
 const manual=$('manualRoutePicker'),details=$('manualRouteDetails');
 if(manual&&details)manual.addEventListener('click',()=>{
  if(typeof window.wldSelectTab==='function')window.wldSelectTab('routes');
  details.open=true;
  details.scrollIntoView({behavior:'smooth',block:'start'});
  if(network)$('routeFilter').focus({preventScroll:true});
 });
 const picker=$('destinationMapPicker');
 if(picker)picker.addEventListener('click',()=>{
  if(!network){$('autoResults').textContent='Bus stops are still loading. Please try again shortly.';return}
  if(typeof window.wldSelectTab==='function')window.wldSelectTab('map');
  if(!ensureMap()){$('autoResults').textContent='Map unavailable. Choose a destination bus stop by name or select a route manually.';return}
  $('autoResults').textContent='Tap your destination on the map. We will use nearby AC Transit stops.';
  routeMap.invalidateSize();
  routeMap.once('click',e=>{
   const lat=e.latlng.lat,lon=e.latlng.lng;
   if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
   const nearest=Object.values(network.stops).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon))
    .map(p=>({p,d:distance(lat,lon,p.lat,p.lon)})).sort((a,b)=>a.d-b.d)[0];
   if(!nearest||nearest.d>1.2){
    $('autoResults').textContent='No AC Transit stop within 1.2 km of that point. Choose somewhere closer to a bus stop.';
    if(typeof window.wldSelectTab==='function')window.wldSelectTab('routes');
    return;
   }
   selectedStopIds.place=null;
   selectedPlaces.place={name:'Map-selected destination',lat,lon};
   $('place').value='📍 Map-selected destination near '+nearest.p.name;
   $('destinationSuggestions').innerHTML='';
   $('autoResults').textContent='Destination selected near '+nearest.p.name+'. Tap Find my bus route to compare options.';
   if(typeof window.wldSelectTab==='function')window.wldSelectTab('routes');
  });
 });
})();

// Capture exact selections so repeated trips do not silently choose another branch.
window.wldCaptureSearch=()=>({origin:$('originSearch').value.trim(),destination:$('place').value.trim(),stopIds:{...selectedStopIds},places:{...selectedPlaces}});
window.wldRestoreSearch=item=>{
 cancelStartingLocationRequest();if($('locationHelp'))$('locationHelp').hidden=true;
 for(const [id,key] of [['originSearch','origin'],['place','destination']]){
  $(id).value=String(item[key]||'');$(id).dispatchEvent(new Event('input',{bubbles:true}));
  const stopId=item.stopIds?.[id];selectedStopIds[id]=typeof stopId==='string'?stopId:null;
  const p=item.places?.[id];selectedPlaces[id]=p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180?{...p}:null;
 }
 $('originSuggestions').replaceChildren();$('destinationSuggestions').replaceChildren();
};
window.wldPrepareRecovery=reason=>{
 const current=activeNavigation;if(!current)return;
 // During a ride the next stop is not the rider's current location. Ask explicitly.
 window.wldRestoreSearch({...window.wldCaptureSearch(),origin:'',stopIds:{...selectedStopIds,originSearch:null},places:{...selectedPlaces,originSearch:null}});
 window.wldSelectTab?.('routes');
 $('message').textContent=reason+' Choose where you are now, then Find routes. Your current trip stays available in Guide until you select a replacement.';
 $('autoResults').replaceChildren();
 const note=document.createElement('p');note.className='notice recovery-guidance';note.textContent=$('message').textContent;
 const back=document.createElement('button');back.type='button';back.className='btn alt';back.textContent='Return to current trip';back.onclick=()=>window.wldSelectTab?.('guide');
 $('autoResults').append(note,back);$('originSearch').focus();$('originSearch').scrollIntoView({block:'center',behavior:'smooth'});
};

setInterval(()=>{if(journey)updateLiveDashboard();updateMapFollowControl()},15000);

for(const event of ['wld:trip-finished','wld:route-selected'])window.addEventListener(event,updateMapFollowControl);

window.wldPlanFromMapStop=(stopId,target)=>{
 const stop=network?.stops?.[stopId];if(!stop||!['originSearch','place'].includes(target))return;
 if(searchMapClick&&routeMap){routeMap.off('click',searchMapClick);searchMapClick=null;}
 const item=window.wldCaptureSearch(),key=target==='originSearch'?'origin':'destination';
 window.wldRestoreSearch({...item,[key]:stop.name,stopIds:{...item.stopIds,[target]:stopId},places:{...item.places,[target]:null}});
 window.wldSelectTab?.('routes');
 $('message').textContent=(target==='originSearch'?'Starting stop':'Destination stop')+' selected from the map. Review your locations and Find routes.'+(journey?' Your active trip stays available in Guide until you choose a replacement.':'');
 const other=$(target==='originSearch'?'place':'originSearch');other.focus();other.scrollIntoView({block:'center',behavior:'smooth'});
};

function formatLeaveCountdown(minutes){
 if(minutes<60)return minutes+' min';
 if(minutes<1440)return Math.floor(minutes/60)+'h '+minutes%60+'m';
 return Math.floor(minutes/1440)+'d '+Math.floor(minutes%1440/60)+'h';
}
function updateCommuteGuidance(){
 const el=$('commuteLeave');if(!el)return;
 const nav=activeNavigation,match=nav?.connection,board=nav?.steps.findIndex(s=>s.kind==='board');
 if(!nav){el.textContent='';return;}
 if(nav.progress>board){el.textContent='Trip in progress · follow your next instruction.';return;}
 if(!match){el.textContent='Leave-by time unavailable. Check the published departures or find another route.';return;}
 if(nav.provider==='Transit'){el.textContent='Transit plan · leave '+new Date(match.leave).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+' · '+(nav.transitPlan?.walk_minutes||0)+' min total walking. Recheck your route if service changes.';return;}
 const mins=Math.ceil((match.leave-Date.now())/60000),dep=Date.parse(match.chain[0].departure),walk=Math.ceil(nav.walks?.[0]?.minutes||0);
 el.textContent=dep<Date.now()?'Scheduled departure has passed. Use Find another way to recheck your connection.':mins<0?'Scheduled leave-by time has passed. Recheck your connection before traveling.':(mins<=1?'Leave now':'Leave in '+formatLeaveCountdown(mins))+' · '+walk+'-min walk to board · scheduled bus '+new Date(match.chain[0].departure).toLocaleString([],{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+'. Includes a 5-minute boarding buffer.';
}
function maybeRemindStop(lat,lon,accuracy){
 const nav=activeNavigation,step=nav?.steps[nav.progress],el=$('getOffAlert');
 if(!journey||!nav?.plan?.reminders||!el||step?.kind!=='ride'||accuracy>60)return;
 const stop=step.stop;if(!stop||![stop.lat,stop.lon].every(Number.isFinite)||distance(lat,lon,stop.lat,stop.lon)>.3)return;
 const key=String(step.legIndex);if(nav.reminded.has(key))return;nav.reminded.add(key);
 el.hidden=false;el.textContent='Your stop is close: '+stop.name+'. Get ready to '+(step.legIndex<nav.legs.length-1?'get off and transfer.':'get off.')+' Confirm the stop yourself; GPS cannot verify arrival.';
 try{navigator.vibrate?.([150,80,150])}catch{}
}
setInterval(updateCommuteGuidance,15000);
for(const event of ['wld:trip-finished','wld:route-selected'])window.addEventListener(event,()=>{const el=$('getOffAlert');if(el){el.hidden=true;el.textContent='';}updateCommuteGuidance();});

window.wldPlanFromMapPlace=(item,target)=>{
 if(!item||!['originSearch','place'].includes(target)||![item.lat,item.lon].every(Number.isFinite))return;
 if(searchMapClick&&routeMap){routeMap.off('click',searchMapClick);searchMapClick=null;}
 selectSearchPlace(target,{name:item.name,lat:item.lat,lon:item.lon,source:item.source||'Map'});
 window.wldSelectTab?.('routes');
 $('message').textContent='Location selected. Review your trip and Find routes.';
 const other=$(target==='originSearch'?'place':'originSearch');other.focus();other.scrollIntoView({block:'center',behavior:'smooth'});
};
