'use strict';
const cp=require('node:child_process'),crypto=require('node:crypto'),fs=require('node:fs');
const path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {verifySet,assertPrefix,ISOLATION_PREFLIGHT,runIsolatedSuite}=require('./behavior-check.cjs');
const MAX_INPUT_BYTES=64*1024*1024;
const repo='Nimclea/releasebridge-customer-0-lab',branch='main';
const journal='.releasebridge/additive-claims.json',original='.releasebridge/behavior-claims.json';
const controls=['.github/workflows/releasebridge-additive-behavior.yml','.releasebridge/additive-behavior.cjs'];
const installationPaths=[...controls,journal];
const r01='cad7661e4703f28e525455a33be9e84d764d6a12711cb4500a2fb7abd4060ac8';
const oid=s=>/^[a-f0-9]{40}$/.test(s);
const fail=m=>{throw Error('RB_BEHAVIOR_DENY:'+m)};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const safePath=p=>typeof p==='string'&&/^[-\w./]+$/.test(p)&&!p.startsWith('/')&&!p.split('/').some(x=>!x||x==='.'||x==='..')&&!p.startsWith('.git/');
function git(...args){const r=cp.spawnSync('git',args,{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});if(r.status!==0)fail('GIT_'+args[0]);return r.stdout.trim();}
function bytesAt(ref,p){if(!safePath(p))fail('UNSAFE_PATH');const r=cp.spawnSync('git',['show',ref+':'+p],{encoding:null,timeout:30000,maxBuffer:4*1024*1024});if(r.status!==0)fail('BLOB_MISSING:'+p);return r.stdout;}
function jsonAt(ref,p){try{return JSON.parse(bytesAt(ref,p).toString('utf8'));}catch(e){fail('JSON_INVALID:'+p);}}
function canonical(x){if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';if(x&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';return JSON.stringify(x);}
function verifyAdditiveSet(set,repo,branch,{historical=false}={}){
 if(set?.schema!=='RB_BEHAVIOR_CLAIM_SET_V1'||set.repository!==repo||set.branch!==branch||!Array.isArray(set.history)||set.history.length>4096)fail('CLAIM_SET_BINDING');
 if(!set.history.length)return {state:'READY_NO_ACCEPTED_BEHAVIOR_CLAIMS',claims:[],head:null};
 if(typeof set.acceptance_public_key!=='string'||!set.acceptance_public_key)fail('PRODUCT_ACCEPTANCE_KEY_UNAVAILABLE');
 if(typeof process.env.RB_ACCEPTANCE_PUBLIC_KEY!=='string'||!process.env.RB_ACCEPTANCE_PUBLIC_KEY||set.acceptance_public_key.replace(/\\n/g,'\n')!==process.env.RB_ACCEPTANCE_PUBLIC_KEY.replace(/\\n/g,'\n'))fail('PRODUCT_ACCEPTANCE_TRUST_ANCHOR_MISMATCH');
 let key;try{key=crypto.createPublicKey(set.acceptance_public_key.replace(/\\n/g,'\n'));}catch{fail('PRODUCT_ACCEPTANCE_KEY_INVALID');}
 if(key.asymmetricKeyType!=='ed25519')fail('PRODUCT_ACCEPTANCE_KEY_TYPE');
 let parent=null;const ids=new Set(),latest=new Map(),behaviorLatest=new Map(),usedBlobs=new Map(),claims=[];
 for(let i=0;i<set.history.length;i++){
  const e=set.history[i];if(!e||typeof e.payload!=='string'||typeof e.signature!=='string'||!/^[A-Za-z0-9_-]+$/.test(e.signature))fail('ENVELOPE_INVALID');
  const raw=Buffer.from(e.payload,'utf8');if(!crypto.verify(null,raw,key,Buffer.from(e.signature,'base64url')))fail('PRODUCT_ACCEPTANCE_SIGNATURE_INVALID');
  let p;try{p=JSON.parse(e.payload);}catch{fail('PAYLOAD_JSON');}
  if(!['RB_AGENT_FIX_ACCEPTED_V1','RB_AGENT_FIX_ACCEPTED_V2'].includes(p.schema)||p.repo!==repo||p.branch!==branch||!safePath(p.path)||!/^[a-f0-9]{40}$/.test(p.blob||'')||!/^[a-f0-9]{40}$/.test(p.head||'')||typeof p.issuer!=='string'||!p.issuer||!Number.isSafeInteger(p.issued_at)||!Number.isSafeInteger(p.expires_at)||p.expires_at<=p.issued_at||p.expires_at-p.issued_at>604800)fail('ACCEPTANCE_PAYLOAD_INVALID');
  const digest=sha(raw);if(ids.has(digest))fail('HISTORY_REPLAY');ids.add(digest);
  const legacy=p.schema==='RB_AGENT_FIX_ACCEPTED_V1',claimId=legacy?'legacy:'+p.path:p.claim_id;
  if(legacy&&i!==0)fail('LEGACY_REPLACEMENT_REQUIRES_SUCCESSION');
  if(!legacy&&(typeof claimId!=='string'||!/^[-\w:.\/]{1,200}$/.test(claimId)||p.parent!==parent))fail('HISTORY_PARENT_OR_CLAIM_INVALID');
  const prior=latest.get(claimId);if(!legacy&&(p.revision!==(prior?prior.revision+1:1)||p.predecessor!==(prior?prior.digest:null)))fail('CLAIM_SUCCESSION');
  if(prior&&prior.path!==p.path)fail('CLAIM_PATH_CHANGED');
  for(const [other,v] of latest)if(other!==claimId&&((v.path===p.path&&(!p.behavior||!behaviorLatest.has(other)))||v.path.startsWith(p.path+'/')||p.path.startsWith(v.path+'/')))fail('CLAIM_PATH_CONFLICT');
  const used=usedBlobs.get(claimId)||new Set();if(used.has(p.blob))fail('CLAIM_ROLLBACK');used.add(p.blob);usedBlobs.set(claimId,used);
  if(p.behavior){
   if(legacy||p.behavior.schema!=='RB_ACCEPTED_BEHAVIOR_V1'||p.behavior.claim_id!==claimId||p.behavior.revision!==p.revision||p.behavior.predecessor!==p.predecessor||p.behavior.source?.repo!==repo||p.behavior.source?.branch!==branch||p.behavior.source?.path!==p.path||p.behavior.source?.blob!==p.blob||p.behavior.source?.head!==p.head)fail('BEHAVIOR_ACCEPTANCE_BINDING');
   if(p.behavior.k4?.outcome!=='PRESERVE'||p.behavior.k4?.reason_code!=='AFFECTED_CLAIM_REPROVEN_CURRENT'||!/^[A-F0-9]{64}$/.test(p.behavior.k4?.decision_id||''))fail('ORIGINAL_K4_RECEIPT_INVALID');
   const k5=p.behavior.k5;if(k5?.schema!=='RB_K5_BEHAVIOR_EVIDENCE_V1'||k5.status!=='QUALIFIED'||!/^[a-f0-9]{64}$/.test(k5.evidence_digest||'')||!/^[a-f0-9]{64}$/.test(k5.regression_digest||'')||!k5.execution_ref||k5.impact_complete!==true||!Array.isArray(k5.negative_controls)||k5.negative_controls.length<1)fail('K5_EVIDENCE_UNAVAILABLE');
   const tests=p.behavior.tests;if(!Array.isArray(tests)||tests.length<1||tests.length>32)fail('REGRESSION_SUITE_MISSING');
   const names=new Set();for(const t of tests){if(!t||typeof t.name!=='string'||names.has(t.name)||!safePath(t.name)||typeof t.bytes_base64!=='string'||t.bytes_base64.length>350000||!/^[a-f0-9]{64}$/.test(t.sha256||''))fail('TEST_BUNDLE_INVALID');names.add(t.name);const b=Buffer.from(t.bytes_base64,'base64');if(b.length>256*1024||sha(b)!==t.sha256)fail('TEST_BUNDLE_DIGEST');}
   const suiteDigest=sha(Buffer.from(canonical(tests),'utf8'));if(suiteDigest!==k5.regression_digest||p.behavior.regression_digest!==suiteDigest)fail('REGRESSION_EVIDENCE_BINDING');
   if(!historical&&p.expires_at<=Math.floor(Date.now()/1000))fail('NEW_ACCEPTANCE_EXPIRED');
   behaviorLatest.set(claimId,{claim_id:claimId,revision:p.revision,digest,source:p.behavior.source,tests,k5,k4:p.behavior.k4});
  }else if(behaviorLatest.has(claimId))fail('BEHAVIOR_CLAIM_DOWNGRADE');
  latest.set(claimId,{revision:legacy?1:p.revision,digest,path:p.path,blob:p.blob});parent=digest;
 }
 claims.push(...behaviorLatest.values());claims.sort((a,b)=>a.claim_id.localeCompare(b.claim_id));
 return {state:claims.length?'ACCEPTED_BEHAVIOR_CLAIMS':'READY_NO_ACCEPTED_BEHAVIOR_CLAIMS',claims,head:parent};
}

function prepareInput({root,sourceRef,claims}){
 if(!path.isAbsolute(root))fail('SANDBOX_INPUT_PATH_INVALID');
 const testsRoot=path.join(root,'__accepted_tests__');fs.mkdirSync(path.join(root,'src'),{recursive:true});fs.mkdirSync(testsRoot,{recursive:true});let total=0;const dirs=new Set([root,path.join(root,'src'),testsRoot]);
 const rows=git('ls-tree','-r','-l','-z','--full-tree',sourceRef,'--','src').split('\0').filter(Boolean),srcList=[];
 for(const row of rows){const m=row.match(/^100(?:644|755) blob [a-f0-9]{40} +\d+\t(src\/.+)$/);if(!m||!safePath(m[1]))fail('SOURCE_TREE_CONTAINS_UNSUPPORTED_ENTRY');srcList.push(m[1]);}
 if(!srcList.length||srcList.length>10000)fail('SOURCE_TREE_UNAVAILABLE');
 for(const p of srcList){const b=bytesAt(sourceRef,p);total+=b.length;if(b.length>4*1024*1024||total>MAX_INPUT_BYTES)fail('SANDBOX_INPUT_LIMIT');const dest=path.join(root,...p.split('/'));fs.mkdirSync(path.dirname(dest),{recursive:true});dirs.add(path.dirname(dest));fs.writeFileSync(dest,b,{flag:'wx',mode:0o644});}
 const names=new Set();for(const c of claims)for(const t of c.tests){if(names.has(t.name)||!safePath(t.name))fail('TEST_NAME_COLLISION_OR_PATH');names.add(t.name);const b=Buffer.from(t.bytes_base64,'base64');if(b.length>256*1024||total+b.length>MAX_INPUT_BYTES||sha(b)!==t.sha256)fail('SANDBOX_INPUT_LIMIT_OR_TEST_DIGEST');total+=b.length;const dest=path.join(testsRoot,t.name+'.test.mjs');fs.mkdirSync(path.dirname(dest),{recursive:true});dirs.add(path.dirname(dest));fs.writeFileSync(dest,b,{flag:'wx',mode:0o644});}
 const preflight=Buffer.from(ISOLATION_PREFLIGHT,'utf8');total+=preflight.length;if(total>MAX_INPUT_BYTES)fail('SANDBOX_INPUT_LIMIT');fs.writeFileSync(path.join(root,'__isolation_preflight__.mjs'),preflight,{flag:'wx',mode:0o644});
 for(const dir of dirs){let cur=dir;while(cur.startsWith(root)){dirs.add(cur);const parent=path.dirname(cur);if(parent===cur)break;cur=parent;}}
 for(const dir of dirs)fs.chmodSync(dir,0o755);
 return {files:[...names].map(n=>n+'.test.mjs').sort(),bytes:total};
}
const completedReceipts = [{
 receipt:'2e64062e3e524cd5a3813dd21f90252e278d36c54d46538d65081a8ff66d5cee',
 envelope:'b1632245796f8f2c026f9bd5f2143377fd0b6393c9967774bffd9fafa5b4f4aa',
 issued:'2026-12-13T01:10:32.000Z', completed:'2026-12-13T01:11:02.962Z', expires:'2026-12-13T01:15:32.000Z'
}];
function admittedCompletion(entry,records){
 const p=JSON.parse(entry.payload),receipt=sha(entry.payload);
 const matches=records.filter(r=>r.receipt===receipt);
 if(matches.length!==1)return false;
 const r=matches[0],issued=Date.parse(r.issued),completed=Date.parse(r.completed),expires=Date.parse(r.expires);
 return r.envelope===sha(JSON.stringify({payload:entry.payload,signature:entry.signature})) &&
  issued===1000*p.issued_at && expires===1000*p.expires_at && issued<=completed && completed<expires;
}

function changed(a,b){return git('diff','--no-renames','--name-only','-z',a,b).split('\0').filter(Boolean).sort();}
function requireOwnerReview(reviews,head){
 const decisions=reviews.filter(r=>r.user?.id===210114408&&r.commit_id===head&&
  ['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(r.state)).sort((a,b)=>b.id-a.id);
 if(decisions[0]?.state!=='APPROVED')fail('EXACT_CUSTOMER_OWNER_MAINTENANCE_DECISION_REQUIRED');
}
async function currentActivation(receipt,{base,head,pr}){
 const origin='https://nimclea-releasebridge.onrender.com';
 const route='/native/behavior/eligibility/'+receipt+'/'+base+'/'+head+'/'+pr;
 const url=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
 url.searchParams.set('audience',origin+route);
 const token=await fetch(url,{redirect:'error',headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
 if(!token.ok)fail('ACTIVATION_IDENTITY_UNAVAILABLE');
 const {value}=await token.json();
 const response=await fetch(origin+route,{redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+value}});
 if(!response.ok)fail('ACTIVATION_AUTHORITY_UNAVAILABLE');
 const result=await response.json();
 if(result.state!=='CURRENT' || result.receipt!==receipt || result.base!==base ||
    result.head!==head || result.pr!==pr)fail('ACTIVATION_AUTHORITY_MISMATCH');
 return result.completion;
}
async function check(event,get,eligibility=currentActivation){
 const {base,head,pr}=event;
 if(!oid(base)||!oid(head)||!Number.isSafeInteger(pr)||pr<1)fail('ADDITIVE_EVENT_INVALID');
 async function current(){
  const repository=await get(''),pull=await get('/pulls/'+pr);
  if(repository.id!==1441046166||repository.owner?.id!==210114408||repository.archived||repository.disabled||
     repository.full_name!==repo||repository.default_branch!==branch||
     pull.state!=='open'||pull.base.repo.id!==repository.id||pull.base.ref!==branch||
     pull.base.sha!==base||pull.head.sha!==head||(await get('/git/ref/heads/main')).object.sha!==base)
   fail('ADDITIVE_BINDING_CHANGED');
 }
 await current();
 const baseSet=jsonAt(base,journal),nextSet=jsonAt(head,journal);
 const inherited=jsonAt(base,original);
 verifySet(inherited,repo,branch,{historical:true});
 verifyAdditiveSet(baseSet,repo,branch,{historical:true});
 const next=verifyAdditiveSet(nextSet,repo,branch,{historical:true});
 if(!inherited.history.length||sha(inherited.history[0].payload)!==r01||
    nextSet.acceptance_public_key!==inherited.acceptance_public_key||
    baseSet.acceptance_public_key!==nextSet.acceptance_public_key)fail('ADDITIVE_ANCHOR_MISMATCH');
 assertPrefix(baseSet,nextSet);
 assertPrefix(inherited,nextSet);
 const files=changed(base,head);
 if(files.some(n=>controls.includes(n))){
  if(files.some(n=>!controls.includes(n)))fail('MIXED_CONSUMER_MAINTENANCE');
  for(const name of controls){
   if(!git('ls-tree',head,'--',name).startsWith('100644 blob '))fail('ADDITIVE_CONTROL_REMOVED_OR_REPLACED');
  }
  const reviews=[];
  for(let page=1;;page++){
   const rows=await get('/pulls/'+pr+'/reviews?per_page=100&page='+page);
   reviews.push(...rows);if(rows.length<100)break;
  }
  requireOwnerReview(reviews,head);
 }
 for(const entry of nextSet.history.slice(baseSet.history.length)){
  const p=JSON.parse(entry.payload),auth=p.authorization;
  if(p.issued_at*1000>Date.now()+60000 || (!p.behavior) || auth?.customer_id!==210114408||
     auth.repository_id!==1441046166||auth.installation_id!==177350406||!oid(auth.base)||
     !Number.isSafeInteger(auth.pr)||auth.pr<1)fail('ADDITIVE_ACCEPTANCE_OUT_OF_SCOPE');
  const source=await get('/pulls/'+auth.pr);
  if(source.number!==auth.pr||source.state!=='open'||source.base.repo.id!==1441046166||source.head.repo.id!==1441046166||
     source.head.sha!==p.head||source.base.ref!==branch||(source.base.sha!==auth.base && source.base.sha!==base))fail('REPAIR_BINDING_CHANGED');
  git('merge-base','--is-ancestor',auth.base,base);
  // A linear activation reuses signed bytes without importing the repair branch's commits.
  if(cp.spawnSync('git',['cat-file','-e',p.head+'^{commit}']).status!==0){
   git('fetch','--no-tags','origin','refs/pull/'+auth.pr+'/head');
   if(git('rev-parse','FETCH_HEAD')!==p.head)fail('REPAIR_BINDING_CHANGED');
  }
  git('merge-base','--is-ancestor',auth.base,p.head);
  git('merge-base','--is-ancestor',base,head);
  if(changed(auth.base,base).some(n=>!installationPaths.includes(n)))fail('RECOVERY_BASE_DRIFT');
  assert.deepEqual(changed(auth.base,p.head),[p.path]);
  assert.deepEqual(files,[journal,p.path].sort());
  const completion=await eligibility(sha(entry.payload),event);
  if(p.expires_at*1000<=Date.now() && !admittedCompletion(entry,completedReceipts) &&
     !(completion && completion.request_id===auth.request_id && admittedCompletion(entry,[completion])))
   fail('NEW_ACCEPTANCE_EXPIRED_OR_FUTURE');
  const before=git('ls-tree',auth.base,'--',p.path),after=git('ls-tree',p.head,'--',p.path);
  if(!/^100644 blob /.test(before)||!after.startsWith('100644 blob '+p.blob+'\t')||
     git('ls-tree',head,'--',p.path)!==after)fail('RECOVERY_SOURCE_DRIFT');
 }
 return {next};
}

async function main(){
 const base=process.env.RB_BASE_SHA,head=process.env.RB_HEAD_SHA,pr=Number(process.env.RB_PR_NUMBER);
 if(process.env.GITHUB_REPOSITORY!==repo||process.env.RB_BASE_REF!==branch||!oid(base)||!oid(head)||
    !Number.isSafeInteger(pr)||pr<1)fail('ADDITIVE_EVENT_INVALID');
 if(process.env.GITHUB_EVENT_NAME!=='pull_request_target'||git('rev-parse','HEAD')!==base)
  fail('TRUSTED_BASE_CHECKOUT_REQUIRED');
 git('fetch','--no-tags','origin','refs/pull/'+pr+'/head');
 if(git('rev-parse','FETCH_HEAD')!==head)fail('PR_HEAD_CHANGED_DURING_FETCH');
 git('merge-base','--is-ancestor',base,head);
 const token=process.env.GH_TOKEN;delete process.env.GH_TOKEN;
 const get=async suffix=>{
  const response=await fetch('https://api.github.com/repos/'+repo+suffix,{redirect:'error',
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'}});
  if(!response.ok)fail('GITHUB_READ_'+response.status);return response.json();
 };
 const {next}=await check({base,head,pr},get);
 cp.spawnSync('git',['config','--local','--unset-all','http.https://github.com/.extraheader']);
 git('remote','remove','origin');
 if(cp.spawnSync('git',['config','--local','--get-regexp','extraheader']).status!==1)fail('CHECKOUT_CREDENTIAL_READBACK');
 const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'rb-additive-'));
 try{
  fs.chmodSync(workspace,0o755);
  const root=path.join(workspace,'input');fs.mkdirSync(root);
  const prepared=prepareInput({root,sourceRef:head,claims:next.claims});
  const result=runIsolatedSuite({inputPath:root,testFiles:prepared.files,runId:'rb-'+crypto.randomBytes(16).toString('hex')});
  const again=await check({base,head,pr},get);
  assert.equal(again.next.head,next.head);
  console.log('RELEASEBRIDGE_ADDITIVE=PASS_ENFORCED_CLAIMS='+next.claims.length+' CLAIM_HEAD='+next.head+
   ' PR='+pr+' BASE='+base+' HEAD='+head+' RESULT_BINDING_SHA256='+sha(canonical({repo,branch,pr,base,head,claims:next.head,result})));
 }finally{fs.rmSync(workspace,{recursive:true,force:true});}
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={verifyAdditiveSet,check,admittedCompletion,requireOwnerReview};
