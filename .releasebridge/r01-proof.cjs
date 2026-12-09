'use strict';
// Trusted controller source, not customer-provided execution or verdict.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const cp=require('node:child_process');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const BASE='5a666d7122d9741cc6cbcc936b89e4a018b9fef4';
const HEAD='ae53dbf1b2801ec9490a64258ab82f419ffc1d19';
const REPO='Nimclea/releasebridge-customer-0-lab';
const CLAIM='RB0-R01-RETRY-COUNT';
const SHARED='771e7271f512fb105566c06413b2e249d2221317';
const ORIGINAL='e1e072d8cd1f5c21d18b18ea7f9590c5f1f3eae1';
const REPAIRED='b8fe23d88a9754fcbe1f77ae7fe320837acd6326';
const ORACLE='191c38cc7544b6eae139403e5d49577d8af9c063';
const VERIFIER='aeeaabe2c5ebab1fcdd05f57d1a628665deb17b3';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const blob=b=>crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const git=(...a)=>cp.execFileSync('git',a,{maxBuffer:8*1024*1024});
const text=(...a)=>git(...a).toString().trim();
function bytes(rev,p,h){const b=git('show',`${rev}:${p}`);assert.equal(blob(b),h,p);return b;}
function inputs(){
 assert.equal(text('rev-parse',HEAD+'^'),BASE);
 assert.deepEqual(text('diff','--name-only',BASE,HEAD).split('\n'),['src/shipping.mjs']);
 const shared=bytes(BASE,'src/shared.mjs',SHARED);
 assert.deepEqual(bytes(HEAD,'src/shared.mjs',SHARED),shared);
 const oracle=bytes(BASE,'test/claims/R01.test.mjs',ORACLE);
 assert.deepEqual(bytes(HEAD,'test/claims/R01.test.mjs',ORACLE),oracle);
 return {shared,oracle,original:bytes(BASE,'src/shipping.mjs',ORIGINAL),candidate:bytes(HEAD,'src/shipping.mjs',REPAIRED)};
}
// Negative control succeeds only on the expected, specifically reproduced defect.
// It is never a positive proof of the repair. Oracle bytes are separately pinned.
const control=Buffer.from(`import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {retryAttempts} from '../../src/shipping.mjs';\ntest('R01 baseline reproduces exact deficit and retains rejection',()=>{\n assert.deepEqual([3,1,0].map(retryAttempts),[2,0,0]);\n assert.throws(()=>assert.deepEqual([3,1,0].map(retryAttempts),[3,1,0]),{code:'ERR_ASSERTION'});\n assert.throws(()=>retryAttempts(-1),RangeError);\n assert.throws(()=>retryAttempts(1.5),RangeError);\n});\n`);
function main(){
 const i=inputs();
 const verifier=path.resolve(__dirname,'behavior-check.cjs');
 assert.equal(blob(fs.readFileSync(verifier)),VERIFIER);
 const v=require(verifier);
 if(process.argv[2]==='--calibrate'){
   console.log('R01_PRODUCER_INPUTS_AUTHENTICATED=YES');
   console.log('R01_ORACLE_SHA256='+sha(i.oracle));
   console.log('R01_NEGATIVE_CONTROL_SHA256='+sha(control));
   return;
 }
 assert.equal(process.env.GITHUB_REPOSITORY,REPO);
 assert.equal(process.env.GITHUB_EVENT_NAME,'push');
 assert.match(process.env.GITHUB_REF??'',/^refs\/tags\/rb-r01-proof-/);
 assert.equal(text('rev-parse','HEAD'),process.env.GITHUB_SHA);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'rb-r01-preclaim-'));
 fs.chmodSync(work,0o755);
 const results=[];
 try{
  for(const [kind,revision,source,testBytes] of [['NEGATIVE_CONTROL',BASE,i.original,control],['POSITIVE',HEAD,i.candidate,i.oracle]]){
   const root=path.join(work,kind);fs.mkdirSync(path.join(root,'src'),{recursive:true,mode:0o755});
   fs.mkdirSync(path.join(root,'__accepted_tests__','claims'),{recursive:true,mode:0o755});
   fs.writeFileSync(path.join(root,'src/shared.mjs'),i.shared,{mode:0o644});
   fs.writeFileSync(path.join(root,'src/shipping.mjs'),source,{mode:0o644});
   fs.writeFileSync(path.join(root,'__accepted_tests__/claims/R01.test.mjs'),testBytes,{mode:0o644});
   fs.writeFileSync(path.join(root,'__isolation_preflight__.mjs'),v.ISOLATION_PREFLIGHT,{mode:0o644});
   const records=[];
   // Keep controller-owned Docker observations. Never let workload output
   // supply the trusted controller's final marker or authority fields.
   const docker=(args,{env=process.env,timeout=30000,maxBuffer=65536}={})=>{
    const r=cp.spawnSync('docker',args,{encoding:'utf8',env,timeout,maxBuffer,shell:false,windowsHide:true});
    records.push({args,code:r.status,signal:r.signal??null,error:r.error?.code??null,stdout:r.stdout??'',stderr:r.stderr??''});
    if(args[0]==='start'){
      console.log('R01_RAW_TEST_OUTPUT='+JSON.stringify({
        code:r.status,
        stdout:r.stdout,
        stderr:r.stderr
      }));
    }
    if(r.error||r.status!==0||r.signal)throw Error('R01_DOCKER_OPERATION_FAILED:'+args[0]);

    if(args[0]==='image' && args[1]==='inspect'){
      const rows=JSON.parse(r.stdout);
      const digest='sha256:d8e448a56fc63242f70026718378bd4b00f8c82e78d20eefb199224a4d8e33d8';
      const expected='docker.io/library/node@'+digest;
      for(const row of rows){
        console.log('R01_RAW_IMAGE_FACTS='+JSON.stringify({
          Id:row.Id,
          RepoDigests:row.RepoDigests,
          Os:row.Os,
          Architecture:row.Architecture
        }));
        if(Array.isArray(row.RepoDigests)){
          row.RepoDigests=row.RepoDigests.map(ref=>{
            if(ref==='node@'+digest ||
               ref==='library/node@'+digest){
              console.log('R01_CANONICAL_ALIAS='+ref);
              return expected;
            }
            return ref;
          });
        }
      }
      return JSON.stringify(rows);
    }
    return String(r.stdout??'').trim();
   };
   process.env.RB_HEAD_SHA=revision;
   const runId='rb-'+crypto.randomBytes(16).toString('hex');
   const result=v.runIsolatedSuite({inputPath:root,testFiles:['claims/R01.test.mjs'],runId,docker});
   assert.equal(result.tests,1);
   results.push({kind,revision,source_blob:blob(source),test_sha256:sha(testBytes),run_id:runId,result,observations:records});
  }
  const evidence={schema:'RB_R01_PREACCEPTANCE_EXECUTION_V1',repository:REPO,pr:8,claim_id:CLAIM,base:BASE,candidate:HEAD,producer_commit:process.env.GITHUB_SHA,workflow_ref:process.env.GITHUB_WORKFLOW_REF,github_run_id:process.env.GITHUB_RUN_ID,github_run_attempt:process.env.GITHUB_RUN_ATTEMPT,shared_blob:SHARED,oracle_blob:ORACLE,oracle_sha256:sha(i.oracle),negative_control_sha256:sha(control),results};
  const raw=Buffer.from(JSON.stringify(evidence));
  // GitHub stores the complete controller-produced bytes as a job log entry.
  // A native reader still must authenticate the exact run and revalidate binding.
  console.log('RB_R01_PREACCEPTANCE_EVIDENCE_SHA256='+sha(raw));
  const chunks=raw.toString('base64').match(/.{1,4096}/g);
  console.log('RB_R01_PREACCEPTANCE_EVIDENCE_CHUNKS='+chunks.length);
  chunks.forEach((c,i)=>console.log('RB_R01_PREACCEPTANCE_EVIDENCE_CHUNK='+i+':'+c));
  console.log('R01_ISOLATED_PROBES=PASS');
  console.log('K5_K4_ACCEPTANCE=NOT_EVALUATED');
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
if(require.main===module){try{main();}catch(e){console.error('R01_PRODUCER_FAILED',e.message);process.exitCode=1;}}
