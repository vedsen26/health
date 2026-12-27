// The same calculations as the Claude dashboard. Keep the two in step.
const C = {};
const dash = { calc: (id, o) => { C[id] = o; } };

dash.calc('weight_series',{inputs:['weekly','markers'],title:'Weight and path',description:'Logged weights beside the 2027 path',fn:(weekly,markers)=>{
 const a=markers.filter(r=>r.Marker==='Weight'&&r.Value!=null&&r['date:Date:start']>='2026-12-01').map(r=>({date:r['date:Date:start'].slice(0,10),weight:+r.Value,path:null}));
 const b=weekly.filter(r=>r['date:Week starting:start']).map(r=>({date:r['date:Week starting:start'].slice(0,10),weight:r['Weight kg']==null?null:+r['Weight kg'],path:r['On-track kg']==null?null:+r['On-track kg']}));
 return a.concat(b).sort((x,y)=>x.date<y.date?-1:1);
}});
dash.calc('bp_series',{inputs:['weekly','markers'],title:'Blood pressure readings',description:'Readings averaged by day, plus weekly home averages',fn:(weekly,markers)=>{
 const by={};
 markers.forEach(r=>{const d=(r['date:Date:start']||'').slice(0,10);if(!d||r.Value==null)return;const place=r.Source==='Home'?'home':'clinic';const k=d+place;
  const g=by[k]=by[k]||{date:d,place,s:[],d:[]};
  if(r.Marker==='BP systolic')g.s.push(+r.Value);
  if(r.Marker==='BP diastolic')g.d.push(+r.Value)});
 const avg=v=>Math.round(v.reduce((x,y)=>x+y,0)/v.length);
 const a=Object.values(by).filter(r=>r.s.length&&r.d.length).map(r=>({date:r.date,place:r.place,systolic:avg(r.s),diastolic:avg(r.d)}));
 const b=weekly.filter(r=>r['BP systolic']!=null&&r['BP diastolic']!=null&&r['date:Week starting:start']).map(r=>({date:r['date:Week starting:start'].slice(0,10),place:'home',systolic:+r['BP systolic'],diastolic:+r['BP diastolic']}));
 return a.concat(b).sort((x,y)=>x.date<y.date?-1:1);
}});
dash.calc('latest',{inputs:['weekly','markers','bp_series'],title:'Latest values',description:'Most recent logged value of each headline measure',fn:(weekly,markers,bp)=>{
 const wk=weekly.filter(r=>r['date:Week starting:start']).map(r=>({...r,d:r['date:Week starting:start'].slice(0,10)})).sort((x,y)=>x.d<y.d?-1:1);
 const last=(f)=>{const q=wk.filter(r=>r[f]!=null);const r=q[q.length-1];return r?{value:+r[f],date:r.d,note:'week of'}:{value:null,date:null,note:''}};
 let w=last('Weight kg');
 if(w.value==null){const m=markers.filter(r=>r.Marker==='Weight'&&r.Value!=null&&r['date:Date:start']).sort((x,y)=>x['date:Date:start']<y['date:Date:start']?-1:1).pop();if(m)w={value:+m.Value,date:m['date:Date:start'].slice(0,10),note:'recorded'}}
 const b=(bp||[])[(bp||[]).length-1];
 const ws=wk.filter(r=>r['Weight kg']!=null&&r.d.startsWith('2027'));
 const avg=ws.length?Math.round(ws.reduce((s,r)=>s+ +r['Weight kg'],0)/ws.length*10)/10:null;
 return [{metric:'weight',...w},
  {metric:'systolic',value:b?b.systolic:null,date:b?b.date:null,note:b?b.place+', recorded':''},
  {metric:'diastolic',value:b?b.diastolic:null,date:b?b.date:null,note:b?b.place+', recorded':''},
  {metric:'average',value:avg,date:ws.length?ws[ws.length-1].d:null,note:'mean of weigh-ins to'},
  {metric:'rhr',...last('Resting HR')},{metric:'sleep',...last('Sleep hours')},{metric:'vo2',...last('VO2 max')}];
}});
dash.calc('bloods',{inputs:['markers'],title:'Blood results by marker',description:'Latest and previous result for each marker',fn:(markers)=>{
 const guide={'Total cholesterol':'Below 5.0','Non-HDL':'Below 4.0','LDL':'Below 3.0','HDL':'1.0 or above (men)','HbA1c':'Below 42'};
 const list=['Total cholesterol','Non-HDL','LDL','HDL','Triglycerides','HbA1c','TSH','Free T4','eGFR','Creatinine','ALT','Haemoglobin','Ferritin','Vitamin D','Vitamin B12','PSA'];
 const units={'Total cholesterol':'mmol/L','Non-HDL':'mmol/L','LDL':'mmol/L','HDL':'mmol/L','Triglycerides':'mmol/L','HbA1c':'mmol/mol'};
 const nameOf=r=>r.Marker==='Other'?String(r.Result||'Other test').replace(/, (NHS App|GP|Private|Home|Told Claude)$/,''):r.Marker;
 const rows=markers.filter(r=>r.Value!=null).map(r=>({...r,name:nameOf(r),d:(r['date:Date:start']||'').slice(0,10)}));
 const extra=[...new Set(rows.filter(r=>r.Marker==='Other').map(r=>r.name))].sort();
 return list.concat(extra.filter(n=>!list.includes(n))).map(m=>{
  const q=rows.filter(r=>r.name===m).sort((a,b)=>a.d<b.d?-1:1);
  const c=q[q.length-1],p=q[q.length-2];
  const lo=c&&c['Ref low']!=null?+c['Ref low']:null,hi=c&&c['Ref high']!=null?+c['Ref high']:null;
  const range=lo!=null&&hi!=null?lo+' to '+hi:hi!=null?'up to '+hi:lo!=null?'from '+lo:null;
  let reading='Not added yet';
  if(c){const v=+c.Value;reading=lo!=null&&v<lo?'Below lab range':hi!=null&&v>hi?'Above lab range':c.Flag==='Out of range'?'Flagged out of range':range!=null?'Within lab range':c.Flag==='In range'?'In range':'No range given'}
  return {marker:m,latest:c?+c.Value:null,previous:p?+p.Value:null,unit:(c&&c.Unit)||units[m]||null,date:c&&c.d?c.d:null,range,guide:guide[m]||'Use the lab range',reading};
 });
}});
dash.calc('check_list',{inputs:['checks'],title:'Checks, most urgent first',description:'Screenings and reviews in order of urgency',fn:(checks)=>{
 const o={'Do now':0,'Confirm':1,'Scheduled':2,'Up to date':3};
 return checks.filter(r=>r.Check).map(r=>({check:r.Check,status:r.Status||null,last:r['date:Last done:start']?r['date:Last done:start'].slice(0,10):null,next:r['date:Next due:start']?r['date:Next due:start'].slice(0,10):null,notes:r.Notes||null})).sort((a,b)=>(o[a.status]??4)-(o[b.status]??4));
}});
dash.calc('check_count',{inputs:['checks'],title:'Checks to do now',description:'Checks with the status Do now',fn:(checks)=>checks.filter(r=>r.Status==='Do now').length});
dash.calc('signals',{inputs:['weekly','bp_series','bloods','check_list'],title:'Early signals',description:'Logged values that cross one of the signal rules',fn:(weekly,bp,bloods,checks)=>{
 const out=[],today=new Date().toISOString().slice(0,10);
 const wk=weekly.filter(r=>r['date:Week starting:start']).sort((x,y)=>x['date:Week starting:start']<y['date:Week starting:start']?-1:1);
 const vals=f=>wk.filter(r=>r[f]!=null).map(r=>+r[f]);
 const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
 const b=(bp||[])[(bp||[]).length-1];
 if(b){
  const s=b.place==='home'?135:140,d=b.place==='home'?85:90,age=Math.floor((Date.parse(today)-Date.parse(b.date))/864e5);
  const old=age>60?' It was recorded '+age+' days ago.':'';
  if(b.systolic>=180||b.diastolic>=120)out.push({signal:'Blood pressure, urgent',reading:'Last reading '+b.systolic+'/'+b.diastolic+'.'+old,action:'Recheck now. If it is still this high, call NHS 111 for urgent advice. With chest pain, breathlessness, weakness, confusion, or trouble seeing or speaking, call 999.'});
  else if(b.systolic>=s||b.diastolic>=d)out.push({signal:'Blood pressure',reading:'Last '+b.place+' reading '+b.systolic+'/'+b.diastolic+', against a guide of below '+s+'/'+d+'.'+old,action:'Get it rechecked at your GP or a pharmacy, and ask for a target.'});
  else if(bp.some((r,i)=>(r.systolic>=(r.place==='home'?135:140)||r.diastolic>=(r.place==='home'?85:90))&&bp.length-1-i<4)){
   const h=bp.filter(r=>r.systolic>=(r.place==='home'?135:140)||r.diastolic>=(r.place==='home'?85:90)).pop();
   out.push({signal:'Blood pressure, keep checking',reading:'Latest '+b.systolic+'/'+b.diastolic+' is below the guide, but '+h.systolic+'/'+h.diastolic+' came before it.',action:'Take home readings morning and evening for 4 to 7 days, then share them with your GP.'});
  }
  else if(age>60)out.push({signal:'Blood pressure is out of date',reading:'Last reading was '+age+' days ago.',action:'Take a fresh home reading.'});
 }else out.push({signal:'No blood pressure on record',reading:'There is no reading to track.',action:'Take a home or pharmacy reading.'});
 const w=wk.filter(r=>r['Weight kg']!=null&&r['On-track kg']!=null).pop();
 if(w){const g=Math.round((w['Weight kg']-w['On-track kg'])*10)/10;if(g>=1)out.push({signal:'Weight above path',reading:g+' kg above the 2027 path.',action:'Look at snack-free days first.'})}
 const h=vals('Resting HR');if(h.length>=6){const g=Math.round(mean(h.slice(-2))-mean(h.slice(-10,-2)));if(g>=5)out.push({signal:'Resting heart rate up',reading:g+' bpm above your earlier weeks.',action:'Consider illness, alcohol, poor sleep or overtraining. See your GP if it lasts.'})}
 const v=vals('HRV ms');if(v.length>=6){const g=Math.round((1-mean(v.slice(-2))/mean(v.slice(-10,-2)))*100);if(g>=20)out.push({signal:'Heart rate variability down',reading:g+'% below your earlier weeks.',action:'Ease off training and protect sleep for a week.'})}
 const z=vals('Sleep hours').slice(-3);if(z.length===3&&z.every(x=>x<6.75))out.push({signal:'Short sleep',reading:'Under 6h 45m for three weeks running.',action:'Move bedtime before cutting anything else.'});
 const say=d=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(Date.parse(d));
 (bloods||[]).filter(r=>/^(Above|Below|Flagged)/.test(r.reading)).forEach(r=>out.push({signal:r.marker,reading:r.latest+' '+(r.unit||'')+', '+r.reading.toLowerCase()+(r.range?' ('+r.range+')':'')+(r.date?', on '+say(r.date):'')+'.',action:'Ask your GP what it means for you'+(r.date&&Date.parse(today)-Date.parse(r.date)>365*864e5?' and whether to repeat it, as it is over a year old.':'.')}));
 const three=f=>vals(f).slice(-3),mo=three('Mood'),en=three('Energy'),st=three('Stress');
 if(mo.length===3&&mo.every(x=>x<=2))out.push({signal:'Low mood',reading:'You rated your mood 1 or 2 for three logged weeks running.',action:'Talk to someone you trust and to your GP. In England you can also refer yourself to NHS talking therapies.'});
 if(st.length===3&&st.every(x=>x>=4))out.push({signal:'High stress',reading:'You rated your stress 4 or 5 for three logged weeks running.',action:'Look at what can come off your plate. Talk to your GP if it is affecting sleep, mood or blood pressure.'});
 if(en.length===3&&en.every(x=>x<=2))out.push({signal:'Low energy',reading:'You rated your energy 1 or 2 for three logged weeks running.',action:'Check your sleep first, and mention it to your GP so they can consider blood tests.'});
 (checks||[]).filter(r=>r.next&&r.next<today).forEach(r=>out.push({signal:'Overdue: '+r.check,reading:'Was due '+r.next+'.',action:'Book it.'}));
 return out;
}});
dash.calc('signal_count',{inputs:['signals'],title:'Number of signals',description:'How many signal rules are crossed',fn:(signals)=>(signals||[]).length});

dash.calc('areas',{inputs:['weekly','bp_series','bloods','check_list','weight_series','signals'],title:'Wellbeing by area',description:'Seven areas, each with its latest values and a status',fn:(weekly,bp,bloods,checks,weights,signals)=>{
 const today=new Date().toISOString().slice(0,10),days=d=>Math.floor((Date.parse(today)-Date.parse(d))/864e5);
 const wk=weekly.filter(r=>r['date:Week starting:start']).map(r=>({...r,d:r['date:Week starting:start'].slice(0,10)})).sort((x,y)=>x.d<y.d?-1:1);
 const got=f=>wk.filter(r=>r[f]!=null).map(r=>({v:+r[f],d:r.d}));
 const mean=q=>q.reduce((s,r)=>s+r.v,0)/q.length,on=n=>(signals||[]).some(s=>s.signal.startsWith(n));
 const need=name=>({name,text:'Not logged yet',date:null,change:null,state:'need'});
 const change=(q,u)=>{if(q.length<2)return null;const g=Math.round((q[q.length-1].v-q[q.length-2].v)*10)/10;return g===0?'no change':(g>0?'up ':'down ')+Math.abs(g)+(u||'')};
 const item=(name,f,unit,judge)=>{const q=got(f);if(!q.length)return need(name);const l=q[q.length-1];return {name,text:Math.round(l.v*10)/10+unit,date:l.d,change:change(q),state:days(l.d)>60?'old':judge(q)}};
 const four=q=>mean(q.slice(-4));
 const blood=(name,m,judge)=>{const r=(bloods||[]).find(b=>b.marker===m);if(!r||r.latest==null)return {...need(name),text:'Not added yet'};
  const flagged=/^(Above|Below|Flagged)/.test(r.reading);
  return {name,text:r.latest+' '+(r.unit||''),date:r.date,change:r.previous!=null?(r.latest===r.previous?'no change':'was '+r.previous):null,state:flagged||!judge(r.latest)?'watch':r.date&&days(r.date)>365?'old':'ok'}};
 const b=(bp||[])[(bp||[]).length-1],p=(bp||[])[(bp||[]).length-2];
 const w=(weights||[]).filter(r=>r.weight!=null),lw=w[w.length-1],pw=w[w.length-2];
 let ws=null;if(lw){const at=(weights||[]).filter(r=>r.path!=null),near=at.find(r=>r.date>=lw.date)||at[at.length-1];ws=days(lw.date)>60?'old':near&&lw.weight-near.path>=1?'watch':'ok'}
 const tests=(bloods||[]).filter(r=>r.date).map(r=>r.date).sort(),lt=tests[tests.length-1];
 const due=(checks||[]).filter(c=>c.status==='Do now'||(c.next&&c.next<today));
 const areas=[
  ['Heart','trends',[b?{name:'Blood pressure',text:b.systolic+'/'+b.diastolic,date:b.date,change:p?'was '+p.systolic+'/'+p.diastolic:null,state:on('Blood pressure')?'watch':'ok'}:need('Blood pressure'),
   item('Resting heart rate','Resting HR',' bpm',()=>on('Resting heart rate')?'watch':'ok'),
   blood('Non-HDL cholesterol','Non-HDL',v=>v<4),blood('Triglycerides','Triglycerides',()=>true)]],
  ['Body','trends',[lw?{name:'Weight',text:lw.weight+' kg',date:lw.date,change:pw?'was '+pw.weight:null,state:ws}:need('Weight'),
   item('Waist','Waist cm',' cm',q=>q[q.length-1].v<82.5?'ok':'watch'),blood('Blood sugar (HbA1c)','HbA1c',v=>v<42)]],
  ['Fitness','trends',[item('Running','Run km',' km',q=>four(q)<12?'watch':'ok'),item('Strength','Strength sessions',' sessions',q=>four(q)<1.5?'watch':'ok'),item('VO2 max','VO2 max','',()=>'info')]],
  ['Sleep and recovery','trends',[item('Sleep a night','Sleep hours',' hours',q=>mean(q.slice(-3))<6.75?'watch':'ok'),item('Heart rate variability','HRV ms',' ms',()=>on('Heart rate variability')?'watch':'info')]],
  ['Food habits','trends',[item('Snack-free days','Snack-free days',' of 7',()=>'info'),item('12h+ fasting nights','Fasting nights',' of 7',()=>'info')]],
  ['How you feel','trends',[item('Energy','Energy',' of 5',q=>q[q.length-1].v<=2?'watch':'ok'),item('Mood','Mood',' of 5',q=>q[q.length-1].v<=2?'watch':'ok'),item('Stress','Stress',' of 5',q=>q[q.length-1].v>=4?'watch':'ok')]],
  ['Prevention','checks',[lt?{name:'Latest blood test',text:days(lt)>365?'Over a year ago':'Within a year',date:lt,change:null,state:days(lt)>365?'watch':'ok'}:{...need('Blood tests'),text:'Not added yet'},
   {name:'Checks to do now',text:String(due.length),date:null,change:due.length?due.map(c=>c.check).join('; '):null,state:due.length?'watch':(checks||[]).length?'ok':'need'}]]];
 return areas.map(([area,view,items])=>{const has=k=>items.some(i=>i.state===k);
  return {area,view,status:has('watch')?'Watch':has('ok')?'On track':has('info')?'Tracking':'Needs data',detail:items.map(i=>i.name+': '+i.text).join('. ')+'.',items}});
}});


// src: {weekly, markers, checks} as returned by /api/data
export function compute(src) {
  const v = { ...src };
  const get = (k) => (k in v ? v[k] : (v[k] = C[k].fn(...C[k].inputs.map(get))));
  Object.keys(C).forEach(get);
  return v;
}
