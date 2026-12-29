import { startServer } from './run.mjs';
import fs from 'node:fs'; import path from 'node:path';
const s=await startServer({env:{SOLIDSHAPE_DEBUG:'1'}});
const v=(st)=>[st.bodies.reduce((a,b)=>a+b.volumeMm3,0), st.activeTabId, st.timeline.length ?? st.timeline];
const id=await s.create('A');
await s.feature('solid.box',{length:10,width:10,height:10},{name:'B1'});
console.log(v(await s.state()));
await new Promise(r=>setTimeout(r,1500));
const h=path.join(s.dir,'history');
const log=()=>{for(const f of fs.readdirSync(h,{recursive:true})) if(String(f).endsWith('log.jsonl')) console.log(fs.readFileSync(path.join(h,f),'utf8'));};
log();
await s.feature('solid.box',{length:5,width:5,height:5,corner:[200,0,0],operation:'new'},{name:'B2'});
await new Promise(r=>setTimeout(r,1500)); log();
console.log((await s.get('/api/history')).entries);
const b=await s.post('/api/history/restore',{id:(await s.get('/api/history')).entries[0].id});
console.log(v(b.state)); console.log(v(await s.state()));
console.log(s.log());
await s.stop();process.exit(0)
