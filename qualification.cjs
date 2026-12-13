'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=process.cwd(),temp=fs.mkdtempSync(path.join(os.tmpdir(),'rb-base-test-'));
const git=(cwd,...args)=>cp.execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
const base='e43db64a36403e2750a708da84683fbf170ce3f1', repair='6924c5802b6133335d9d5728e2c77d49c60b60b5';
const init=path.join(temp,'source'),remote=path.join(temp,'remote.git');
git(root,'clone','--local',root,init);
git(init,'checkout','--detach',base);git(init,'config','user.name','Local qualification');git(init,'config','user.email','qualification@invalid.example');
git(init,'fetch','--no-tags','https://github.com/Nimclea/releasebridge-customer-0-lab.git','refs/pull/15/head');
assert.equal(git(init,'rev-parse','FETCH_HEAD'),repair);
git(init,'merge','--no-ff','--no-edit',repair);
const positive=git(init,'rev-parse','HEAD');
git(root,'init','--bare',remote);
git(init,'push',remote,positive+':refs/pull/15/head');
const key=JSON.parse(git(init,'show',base+':.releasebridge/behavior-claims.json')).acceptance_public_key;
const preload=path.join(temp,'projection.cjs');
fs.writeFileSync(preload,`// Only GitHub metadata is projected. Git, source, trust anchors, Docker and sandbox checks run normally.
const repo={id:1441046166,owner:{id:210114408},default_branch:'main',full_name:'Nimclea/releasebridge-customer-0-lab'};
global.fetch=async url=>{
 const u=new URL(url);if(u.origin!=='https://api.github.com')throw Error('unexpected peer');
 const prefix='/repos/'+repo.full_name;
 const rows={[prefix]:repo,[prefix+'/git/ref/heads/main']:{object:{sha:process.env.RB_BASE_SHA}},
 [prefix+'/pulls/15']:{state:'open',base:{repo,ref:'main',sha:process.env.RB_BASE_SHA},head:{repo,sha:process.env.RB_HEAD_SHA}},
 [prefix+'/pulls/15/reviews']:[]};
 if(!Object.hasOwn(rows,u.pathname))throw Error('unexpected lookup '+u.pathname);
 return {ok:true,json:async()=>rows[u.pathname]};
};`);
const env={...process.env,GITHUB_EVENT_NAME:'pull_request_target',RB_BASE_REF:'main',RB_PR_NUMBER:'15',RB_ACCEPTANCE_PUBLIC_KEY:key,RB_BASE_SHA:base};
function run(label,head,checkout,expected){
 const dir=path.join(temp,label);git(root,'clone','--local',init,dir);git(dir,'checkout','--detach',checkout);
 git(dir,'remote','set-url','origin',remote);
 const r=cp.spawnSync(process.execPath,['--require',preload,'.releasebridge/additive-behavior.cjs'],{cwd:dir,env:{...env,RB_HEAD_SHA:head},encoding:'utf8'});
 const output=r.stdout+r.stderr;
 if(expected==='positive'){
  assert.equal(r.status,0,output);assert(output.includes('RELEASEBRIDGE_ADDITIVE=PASS_ENFORCED_CLAIMS=1 CLAIM_HEAD=cad7661e4703f28e525455a33be9e84d764d6a12711cb4500a2fb7abd4060ac8'),output);
 }else{assert.notEqual(r.status,0,output);assert(output.includes(expected),output);}
 console.log('QUALIFICATION_ONLY '+label+' verified');
}
run('base-runner-original-R01',positive,base,'positive');
run('wrong-checkout',positive,positive,'TRUSTED_BASE_CHECKOUT_REQUIRED');
git(init,'checkout','--detach',base);git(init,'rm','.github/workflows/releasebridge-additive-behavior.yml');git(init,'commit','-m','isolated removal control');
const removal=git(init,'rev-parse','HEAD');git(init,'update-ref','refs/heads/test-removal',removal);
git(init,'push',remote,'+'+removal+':refs/pull/15/head');
run('removal',removal,base,'ADDITIVE_CONTROL_REMOVED_OR_REPLACED');
