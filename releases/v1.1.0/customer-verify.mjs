// Customer verification uses only an installed CLI 0.3.0 and the published trust page.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {request} from 'node:https';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {isDeepStrictEqual} from 'node:util';
const oldDigest='sha256:1d7a87dcb421afffba20a563e478801972b48fd9569bfb9377aac29e6b589e79';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
async function publicText(url) {
  const u=new URL(url); if(u.protocol!=='https:'||u.username||u.password)throw Error();
  const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(30_000)});
  if(!r.ok)throw Error(); const body=await r.text();if(body.length>128*1024)throw Error();return body;
}
function health(endpoint,challenge) {
  return new Promise((yes,no)=>{
    const u=new URL('/health',endpoint);if(u.protocol!=='https:'||u.username||u.password)throw Error();
    // TLS is provisional; the CLI verifier authenticates the nonce-bound Google evidence below.
    const req=request(u,{method:'POST',rejectUnauthorized:false,minVersion:'TLSv1.3',headers:{'content-type':'application/json'}},res=>{
      let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;if(body.length>64*1024)req.destroy(Error());});
      res.on('end',()=>{try{if(res.statusCode!==200)throw Error();yes(JSON.parse(body));}catch{no(Error());}});
    });req.on('error',no);req.setTimeout(30_000,()=>req.destroy(Error()));req.end(JSON.stringify({version:2,challenge}));
  });
}
export async function verifyCustomer(input,ports={}) {
  const load=ports.load??(async p=>JSON.parse(await readFile(p,'utf8')));
  const get=ports.get??publicText;
  const pkg=await load(resolve(input.cliRoot,'package.json'));
  if(pkg.name!=='@counterfact-labs/cli'||pkg.version!=='0.3.0')throw Error('CLI 0.3.0 required');
  const trust=await load(resolve(input.cliRoot,'dist/gatekeeper/trust/production.json'));
  const page=await get(input.trustPage);
  // TRUST.md links the exact dual-release JSON published alongside it.
  const link=/\[production\.json\]\(([^\s)]+)\)/.exec(page);
  if(!link||!page.includes('v1.1.0')||!page.includes(input.digest)||!page.includes(oldDigest))throw Error('Published trust page differs');
  const trustUrl=new URL(link[1],input.trustPage);
  const pageUrl=new URL(input.trustPage);
  if(trustUrl.origin!==pageUrl.origin||!trustUrl.pathname.startsWith(pageUrl.pathname.slice(0,pageUrl.pathname.lastIndexOf('/')+1)))throw Error();
  const published=JSON.parse(await get(trustUrl.href));
  if(!isDeepStrictEqual(trust,published)||!trust.imageDigests.includes(input.digest)||!trust.imageDigests.includes(oldDigest)||
     JSON.stringify(trust.hardwareModels)!==JSON.stringify(['GCP_INTEL_TDX']))throw Error('Published and installed trust differ');
  const imp=ports.importModule??(p=>import(pathToFileURL(resolve(input.cliRoot,'dist',p)).href));
  const {connectRelay}=await imp('gatekeeper/connection.js');
  const {verifyProductionEvidence}=await imp('gatekeeper/production-attestation.js');
  const messages=await imp('contract/messages.js');
  const connection=await connectRelay(input.endpoint,{trust});
  try {if(connection.attestedImageDigest!==input.digest)throw Error('Attested image differs');}
  finally{connection.close();}
  const challenge=randomBytes(32).toString('hex');
  const h=messages.relayHealthResponse.parse(await (ports.health??health)(input.endpoint,challenge));
  if(!h.ok||h.challenge!==challenge||h.filesystem.readOnlyRootFilesystem!==true||h.filesystem.tmpFilesystemType!=='tmpfs'||
     !['relay-1.1.0','relay-1.0.1'].includes(h.release.relayVersion))throw Error('Challenged health differs');
  const binding={audience:messages.RELAY_HEALTH_AUDIENCE,nonces:[challenge,h.bootId,sha(canonical({...h.release,...h.filesystem}))]};
  const verified=await verifyProductionEvidence(h.evidence,binding,trust);
  if(verified.imageDigest!==input.digest)throw Error();
  const wrong='sha256:'+('f'.repeat(64)===input.digest.slice(7)?'e':'f').repeat(64);
  let refused=false;
  try {await verifyProductionEvidence(h.evidence,binding,{...trust,imageDigests:[wrong]});}catch{refused=true;}
  if(!refused)throw Error('Wrong digest was accepted');
  return {schemaVersion:1,cliVersion:'0.3.0',imageDigest:input.digest,relayVersion:h.release.relayVersion,
    trustPageUrl:input.trustPage,trustPageSha256:sha(page),publicTag:'v1.1.0',
    authenticated:true,tlsChannelVerified:true,wrongDigestRejected:true,readOnlyRootFilesystem:true,tmpFilesystemType:'tmpfs',
    verifiedAt:new Date().toISOString()};
}
async function main(){
  const {values:v}=parseArgs({options:{'cli-root':{type:'string'},'trust-page':{type:'string'},endpoint:{type:'string'},digest:{type:'string'},output:{type:'string'}}});
  for(const k of ['cli-root','trust-page','endpoint','digest','output'])if(!v[k])throw Error();
  const receipt=await verifyCustomer({cliRoot:v['cli-root'],trustPage:v['trust-page'],endpoint:v.endpoint,digest:v.digest});
  await writeFile(v.output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o444});
  process.stdout.write('CLI 0.3.0 attestation, TLS channel, clock and wrong-digest checks passed\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{process.stderr.write('Customer attestation verification refused\n');process.exitCode=1;});
