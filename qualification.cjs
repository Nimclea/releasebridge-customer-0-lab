'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const q=require('./qualification-input.json'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rb-joint-'));
const remote=path.join(tmp,'objects.git'),build=path.join(tmp,'build');
const repo='Nimclea/releasebridge-customer-0-lab',repair='6924c5802b6133335d9d5728e2c77d49c60b60b5',old='bd7cb734e708ca0503f98826472bd38486315c4a',acceptedBase='f4c679ae337a19d063e980238d42f47230023190';
const exec=(cwd,args,input)=>cp.execFileSync('git',args,{cwd,input,encoding:'utf8'}).trim();
exec(tmp,['init',build]);const git=(...a)=>exec(build,a);
git('fetch','--no-tags','https://github.com/'+repo+'.git','refs/pull/18/head');
assert.equal(git('rev-parse','FETCH_HEAD'),q.original);assert.equal(git('rev-parse',q.original+'^2'),repair);
function object(type,key){return exec(build,['hash-object','-w','-t',type,'--stdin'],Buffer.from(q.objects[key],'base64'));}
const checker=object('blob','checker');git('read-tree',old);
git('update-index','--cacheinfo','100644,'+checker+',.releasebridge/additive-behavior.cjs');
const bt=git('write-tree');assert.equal(object('commit','baseCommit'),q.base);assert.equal(git('rev-parse',q.base+'^{tree}'),bt);
for(const n of ['src/pricing.mjs','.releasebridge/additive-claims.json'])git('update-index','--cacheinfo','100644,'+git('rev-parse',q.original+':'+n)+','+n);
assert.equal(git('write-tree'),q.tree);assert.equal(object('commit','linearCommit'),q.head);
assert.equal(git('rev-list','--parents','-n','1',q.head),q.head+' '+q.base);
assert.equal(cp.spawnSync('git',['merge-base','--is-ancestor',repair,q.head],{cwd:build}).status,1);
exec(tmp,['init','--bare',remote]);git('push',remote,q.base+':refs/heads/main',q.head+':refs/pull/19/head',repair+':refs/pull/15/head');
const fixture=path.join(tmp,'readback.cjs');
fs.writeFileSync(fixture,`const assert=require('node:assert/strict');
const repo={id:1441046166,owner:{id:210114408},full_name:${JSON.stringify(repo)},default_branch:'main'};
const event={base:process.env.RB_BASE_SHA,head:process.env.RB_HEAD_SHA,pr:19};
const receipt='2e64062e3e524cd5a3813dd21f90252e278d36c54d46538d65081a8ff66d5cee';
const scope='https://nimclea-releasebridge.onrender.com/native/behavior/eligibility/'+[receipt,event.base,event.head,event.pr].join('/');
global.fetch=async(input,opts)=>{const u=new URL(input),prefix='/repos/'+repo.full_name;
 if(u.origin==='https://fixture.invalid'){assert.equal(u.searchParams.get('audience'),scope);return Response.json({value:'fixture'});}
 if(u.href===scope){assert.equal(opts.headers.Authorization,'Bearer fixture');return Response.json({...event,state:'CURRENT',receipt});}
 assert.equal(u.origin,'https://api.github.com');
 const pr=(number,base,head)=>({number,state:'open',base:{ref:'main',sha:base,repo},head:{sha:head,repo}});
 const rows={[prefix]:repo,[prefix+'/git/ref/heads/main']:{object:{sha:event.base}},[prefix+'/pulls/19']:pr(19,event.base,event.head),
 [prefix+'/pulls/15']:pr(15,${JSON.stringify(acceptedBase)},${JSON.stringify(repair)})};
 assert.ok(Object.hasOwn(rows,u.pathname));return Response.json(rows[u.pathname]);};`);
const anchor=JSON.parse(git('show',acceptedBase+':.releasebridge/behavior-claims.json')).acceptance_public_key;
assert.equal(require('node:crypto').createHash('sha256').update(anchor).digest('hex'),'14f6b54ffed7301cdb5ba3b3a33b69b0b5e2bd8842c52bd7d0a6a7dd1befeed1');
for(const [guard,expected] of [['verify-pr','PASS_PROTECTED_UNIT_PRESERVED'],['behavior-check','PASS_ENFORCED_CLAIMS=1'],['additive-behavior','PASS_ENFORCED_CLAIMS=2']]){
 const dir=path.join(tmp,guard);exec(tmp,['init',dir]);exec(dir,['remote','add','origin',remote]);
 exec(dir,['fetch','--no-tags','origin','refs/heads/main']);exec(dir,['checkout','--detach',q.base]);
 const env={...process.env,RB_ACCEPTANCE_PUBLIC_KEY:anchor,GITHUB_EVENT_NAME:'pull_request_target',GITHUB_REPOSITORY:repo,RB_BASE_REF:'main',RB_PR_NUMBER:'19',RB_BASE_SHA:q.base,RB_HEAD_SHA:q.head,ACTIONS_ID_TOKEN_REQUEST_URL:'https://fixture.invalid/token',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'fixture',GH_TOKEN:'fixture'};
 const args=guard==='additive-behavior'?['--require',fixture]:[];
 const r=cp.spawnSync(process.execPath,[...args,'.releasebridge/'+guard+'.cjs'],{cwd:dir,env,encoding:'utf8'});
 assert.equal(r.status,0,r.stdout+r.stderr);assert(r.stdout.includes(expected),r.stdout);
 console.log('QUALIFICATION_ONLY '+q.head+' '+guard+' '+r.stdout.trim());
}
