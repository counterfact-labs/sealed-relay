/* global AbortSignal, Buffer, URL, clearTimeout, fetch, process, setTimeout */
// Requires a relay with channel-bound health and the reviewed release identifiers supplied below.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {request} from 'node:https';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {isDeepStrictEqual} from 'node:util';
import {relayHealthBindingValue} from '../../../contract/health-binding-value.ts';
import {relayExportedKeyMaterial} from '../../../transport/tls-exporter.ts';
import {relaySubjects} from '../../../gatekeeper/trust/identity.ts';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function publicText(url) {
  const u=new URL(url); if(u.protocol!=='https:'||u.username||u.password)throw Error();
  const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(30_000)});
  if(!r.ok)throw Error(); const body=await r.text();if(body.length>128*1024)throw Error();return body;
}
async function health(endpoint,challenge,policy,prepareRelayTls) {
  const identity=await prepareRelayTls(endpoint,policy);
  return new Promise((yes,no)=>{
    const u=new URL('/health',endpoint);if(u.protocol!=='https:'||u.username||u.password)throw Error();
    let socket,exportedKeyMaterial;
    const req=request(u,{...identity.options,method:'POST',ca:identity.options.ca,rejectUnauthorized:true,
      minVersion:'TLSv1.3',maxVersion:'TLSv1.3',agent:false,
      maxHeaderSize:16*1024,headers:{'content-type':'application/json','cache-control':'no-store'}},res=>{
      if(res.socket!==socket||!exportedKeyMaterial||res.statusCode!==200||
         !/^application\/json(?:;|$)/i.test(res.headers['content-type']??'')){req.destroy(Error());return;}
      const chunks=[];let bytes=0;
      res.on('data',chunk=>{bytes+=chunk.length;if(bytes>64*1024)req.destroy(Error());else chunks.push(chunk);});
      res.on('error',no);
      res.on('aborted',()=>no(Error()));
      res.on('end',()=>{try{yes({response:JSON.parse(Buffer.concat(chunks).toString('utf8')),exportedKeyMaterial,imageDigest:identity.verified.imageDigest});}catch{no(Error());}});
    });
    req.on('socket',actual=>{
      if(socket){req.destroy(Error());return;}socket=actual;
      actual.once('secureConnect',()=>{
        try{if(!actual.getPeerCertificate().raw?.equals(identity.certificate.raw))throw Error();
          exportedKeyMaterial=relayExportedKeyMaterial(actual);actual.disableRenegotiation();}
        catch{req.destroy(Error());}
      });
      let handshakes=0;
      actual.on('secure',()=>{if(++handshakes>1)req.destroy(Error());});
    });
    const timer=setTimeout(()=>req.destroy(Error()),30_000);
    req.on('close',()=>clearTimeout(timer));req.on('error',no);
    req.end(JSON.stringify({version:2,challenge,channelBound:true}));
  });
}
export async function verifyCustomer(input,ports={}) {
  const environment=input.environment===undefined?'production':input.environment;
  if(typeof environment!=='string'||!Object.hasOwn(relaySubjects,environment))throw Error('Environment must be staging or production');
  if(input.servername!==undefined&&environment!=='staging')throw Error('TLS servername requires explicit staging trust');
  if(environment==='staging'?(typeof input.consoleOrigin!=='string'||!input.consoleOrigin):input.consoleOrigin!==undefined)throw Error();
  const subject=relaySubjects[environment];
  if(![input.cliVersion,input.publicTag,input.relayVersion].every(value=>typeof value==='string'&&value.length>0)||
     !/^sha256:[0-9a-f]{64}$/.test(input.digest)||!/^sha256:[0-9a-f]{64}$/.test(input.rollbackDigest))throw Error('Reviewed release identifiers required');
  const load=ports.load??(async p=>JSON.parse(await readFile(p,'utf8')));
  const get=ports.get??publicText;
  const pkg=await load(resolve(input.cliRoot,'package.json'));
  if(pkg.name!=='@counterfact-labs/cli'||pkg.version!==input.cliVersion)throw Error('Installed CLI version differs');
  const trust=await load(resolve(input.cliRoot,'dist/gatekeeper/trust/production.json'));
  const page=await get(input.trustPage);
  // TRUST.md links the exact rollout trust JSON published alongside it.
  const link=/\[production\.json\]\(([^\s)]+)\)/.exec(page);
  if(!link||!page.includes(input.publicTag)||!page.includes(input.digest)||!page.includes(input.rollbackDigest))throw Error('Published trust page differs');
  const trustUrl=new URL(link[1],input.trustPage);
  const pageUrl=new URL(input.trustPage);
  if(trustUrl.origin!==pageUrl.origin||!trustUrl.pathname.startsWith(pageUrl.pathname.slice(0,pageUrl.pathname.lastIndexOf('/')+1)))throw Error();
  const published=JSON.parse(await get(trustUrl.href));
  if(!isDeepStrictEqual(trust,published)||!trust.imageDigests.includes(input.digest)||!trust.imageDigests.includes(input.rollbackDigest)||
     JSON.stringify(trust.hardwareModels)!==JSON.stringify(['GCP_INTEL_TDX']))throw Error('Published and installed trust differ');
  const imp=ports.importModule??(p=>import(pathToFileURL(resolve(input.cliRoot,'dist',p)).href));
  const {connectRelay,prepareRelayTls,stagingRelayTlsPolicy}=await imp('gatekeeper/connection.js');
  const {verifyProductionEvidence}=await imp('gatekeeper/production-attestation.js');
  const messages=await imp('contract/messages.js');
  if(!trust.subjects.includes(subject))throw Error('Selected environment subject is not admitted');
  const selectedTrust={...trust,subjects:[subject]};
  const connectionPolicy=environment==='staging'
    ?stagingRelayTlsPolicy(selectedTrust,input.consoleOrigin,input.servername):{trust:selectedTrust};
  const connection=await connectRelay(input.endpoint,connectionPolicy);
  try {if(connection.attestedImageDigest!==input.digest)throw Error('Attested image differs');}
  finally{connection.close();}
  const challenge=randomBytes(32).toString('hex');
  const probe=await health(input.endpoint,challenge,connectionPolicy,prepareRelayTls);
  const h=messages.relayHealthResponse.parse(probe.response);
  if(!h.ok||h.challenge!==challenge||h.filesystem.readOnlyRootFilesystem!==true||h.filesystem.tmpFilesystemType!=='tmpfs'||
     h.release.relayVersion!==input.relayVersion)throw Error('Challenged health differs');
  const binding=relayHealthBindingValue({challenge,bootId:h.bootId,facts:{...h.release,...h.filesystem}},probe.exportedKeyMaterial);
  const verified=await verifyProductionEvidence(h.evidence,binding,selectedTrust);
  if(verified.imageDigest!==input.digest||verified.imageDigest!==probe.imageDigest)throw Error();
  const wrong='sha256:'+('f'.repeat(64)===input.digest.slice(7)?'e':'f').repeat(64);
  let refused=false;
  try {await verifyProductionEvidence(h.evidence,binding,{...selectedTrust,imageDigests:[wrong]});}catch{refused=true;}
  if(!refused)throw Error('Wrong digest was accepted');
  return {schemaVersion:1,environment,subject,cliVersion:pkg.version,imageDigest:input.digest,relayVersion:h.release.relayVersion,
    trustPageUrl:input.trustPage,trustPageSha256:sha(page),publicTag:input.publicTag,
    authenticated:true,tlsChannelVerified:true,wrongDigestRejected:true,readOnlyRootFilesystem:true,tmpFilesystemType:'tmpfs',
    verifiedAt:new Date().toISOString()};
}
async function main(){
  const {values:v}=parseArgs({options:{'cli-root':{type:'string'},'trust-page':{type:'string'},endpoint:{type:'string'},digest:{type:'string'},
    'cli-version':{type:'string'},'public-tag':{type:'string'},'relay-version':{type:'string'},'rollback-digest':{type:'string'},output:{type:'string'},
    environment:{type:'string'},servername:{type:'string'},'console-origin':{type:'string'}}});
  for(const k of ['cli-root','trust-page','endpoint','digest','cli-version','public-tag','relay-version','rollback-digest','output'])if(!v[k])throw Error();
  const receipt=await verifyCustomer({cliRoot:v['cli-root'],trustPage:v['trust-page'],endpoint:v.endpoint,digest:v.digest,
    cliVersion:v['cli-version'],publicTag:v['public-tag'],relayVersion:v['relay-version'],rollbackDigest:v['rollback-digest'],environment:v.environment,servername:v.servername,consoleOrigin:v['console-origin']});
  await writeFile(v.output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o444});
  process.stdout.write('Attestation, TLS channel, clock and wrong-digest checks passed\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{process.stderr.write('Customer attestation verification refused\n');process.exitCode=1;});
