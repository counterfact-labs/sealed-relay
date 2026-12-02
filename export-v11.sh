#!/usr/bin/env bash
# Export an immutable commit; install and build only in a private temporary archive.
# The legacy filename is retained; the canonical publisher supplies the release version.
set -euo pipefail
if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo 'Usage: ./export-v11.sh /path/to/counterfact-local [commit-or-ref]' >&2
  exit 2
fi
destination=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
for leftover in "$destination"/.relay-export-*; do
  if [[ -e "$leftover" || -L "$leftover" ]]; then
    echo 'A previous export transaction remains; recover it before exporting again.' >&2
    exit 2
  fi
done
source_repo=$(cd -- "$1" && pwd -P)
if [[ "$source_repo" == "$destination" || "$source_repo" == "$destination/"* || "$destination" == "$source_repo/"* ]]; then
  echo 'Source and destination must be separate checkouts.' >&2
  exit 2
fi
commit=$(git -C "$source_repo" rev-parse --verify --end-of-options "${2:-HEAD}^{commit}")
temporary_root=$(cd -- "${TMPDIR:-/tmp}" && pwd -P)
if [[ "$temporary_root" == "$source_repo" || "$temporary_root" == "$source_repo/"* || "$temporary_root" == "$destination" || "$temporary_root" == "$destination/"* ]]; then
  echo 'Temporary directory must be outside both checkouts.' >&2
  exit 2
fi
export_work=$(mktemp -d "$temporary_root/relay-v11-export.XXXXXX")
chmod 700 "$export_work"
echo "Export commit: $commit"
echo "Local evidence: $export_work"
trap 'echo "Export stopped before completion; evidence retained at $export_work" >&2' ERR
mkdir "$export_work/upstream"
git -C "$source_repo" archive "$commit" | tar -x -C "$export_work/upstream"
git -C "$source_repo" show -s --format=%ct "$commit" > "$export_work/source-epoch"
# Pinned compiler dependencies are the only downloads. No lifecycle scripts run.
(
  cd "$export_work/upstream"
  node --input-type=module <<'JS'
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const settings=JSON.parse(await readFile('scripts/relay/public/release-settings.json','utf8'));
if(process.versions.node!==settings.nodeVersion) throw Error(`Use Node ${settings.nodeVersion}`);
if(execFileSync('npm',['--version'],{encoding:'utf8'}).trim()!==settings.npmVersion) throw Error(`Use npm ${settings.npmVersion}`);
JS
  npm ci --ignore-scripts --no-audit --no-fund > "$export_work/npm.log" 2>&1
  # Bundle the publication owner against workspace source; no private workspace build is needed.
  node --input-type=module <<'JS'
import { build } from 'esbuild';
import { resolve } from 'node:path';
await build({stdin:{contents:`
export { publicSourceInputs, publicBuildInputs, publicRootFiles, publishPublicSource } from './scripts/relay/public-source.ts';
export { bundleRuntimeInputs, bundleRuntime } from './scripts/relay/image.ts';
export { assertPublicSourcePath } from './scripts/relay/public-source-paths.ts';
export { privateEngineInput } from './scripts/relay/runtime-policy.ts';
export { instructionCorpus, scanBytes } from './scripts/relay/image-content.ts';
export { contentSecretRefusal } from './packages/core/src/conventions/content-secrets.ts';
`,resolveDir:process.cwd(),loader:'ts'},outfile:'.export-owner.mjs',bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',alias:{'@counterfact-labs/analysis-core':resolve('packages/core/src')},logLevel:'silent'});
JS
  node --input-type=module - "$export_work" "$commit" <<'JS'
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { publicSourceInputs, publicRootFiles, bundleRuntimeInputs, bundleRuntime,
  assertPublicSourcePath, privateEngineInput, publishPublicSource } from './.export-owner.mjs';
const [work,commit]=process.argv.slice(2),source=process.cwd();
const raw=await bundleRuntimeInputs({source,entryPoint:'relay/production-server.ts',forbidden:[]});
// Use the publication owner's complete loader, child, build and explicit-root closure.
const {runtime,build,files,childSha256}=await publicSourceInputs(source);
const forbidden=files.filter(p=>{try{assertPublicSourcePath(p);return false;}catch{return true;}});
const privateRuntime=raw.inputs.filter(privateEngineInput);
let runtimeBuildError=null;
try { await bundleRuntime({source,entryPoint:'relay/production-server.ts',forbidden:[]}); }
catch(error) { runtimeBuildError=error.message; }
const runtimeSha256=createHash('sha256').update(raw.contents).digest('hex');
const audit={sourceCommit:commit,sourceEpoch:Number((await readFile(work+'/source-epoch','utf8')).trim()),runtimeSha256,childSha256,
  runtimeInputCount:raw.inputs.length,runtime,build,roots:publicRootFiles,files,forbidden,privateRuntime,runtimeBuildError};
await writeFile(work+'/closure-audit.json',JSON.stringify(audit,null,2)+'\n');
await writeFile(work+'/upstream-runtime.mjs',raw.contents);
if(forbidden.length||privateRuntime.length||runtimeBuildError){
  console.error('Export refused by existing source/runtime policy. See closure-audit.json. Destination unchanged.');
  process.exit(1);
}
const summary=await publishPublicSource({source,output:work+'/public'});
await writeFile(work+'/publication.json',JSON.stringify(summary,null,2)+'\n');
JS
)
# Update publication-only metadata. Runtime and build-owner source bytes stay unchanged.
node --input-type=module - "$export_work" "$destination" <<'JS'
import { readFile,writeFile,cp,readdir,lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const [work,destination]=process.argv.slice(2),root=join(work,'public');
const audit=JSON.parse(await readFile(join(work,'closure-audit.json'),'utf8'));
const record=JSON.parse(await readFile(join(root,'reproduction.json'),'utf8'));
// relayVersion is already read from production-release.ts by the canonical publisher.
const version=/^relay-(\d+\.\d+\.\d+)$/.exec(record.relayVersion)?.[1];
if(!version) throw Error('Expected a canonical relay release version');
record.sourceCommit=audit.sourceCommit; record.sourceEpoch=audit.sourceEpoch;
await writeFile(join(root,'reproduction.json'),JSON.stringify(record,null,2)+'\n');
// Only older sources need this replacement; current publishers already use the release version.
// Historical release fixtures in reproduce.test.ts must retain their original versions.
for(const name of ['tools/reproduce.mjs','tools/reproduce-driver.ts']){
  const path=join(root,name),text=await readFile(path,'utf8');
  await writeFile(path,text.replaceAll('1.0.1',version));
}
// Keep the standalone driver aligned with buildImage's engine staging and inventory.
const driverPath=join(root,'tools/reproduce-driver.ts');
let driver=await readFile(driverPath,'utf8');
if(!driver.includes('enginePin: config.engine')){
  for(const [before,after] of [
    ['import { productionImageFiles }','import { imageFiles }'],
    ['await stageRuntime({ source, destination: context, bundle: join(input, "sealed.json"), publicKey,',
     'await stageRuntime({ source, destination: context, release: config, bundle: join(input, "sealed.json"), publicKey,\n    engine: config.engine ? join(input, "engine-sealed.json") : undefined, enginePin: config.engine,'],
    ['Object.keys(productionImageFiles)','Object.keys(imageFiles(!!config.engine))'],
  ]){
    if(!driver.includes(before)) throw Error('Reproduction driver changed upstream; review its engine staging before export.');
    driver=driver.replace(before,after);
  }
  await writeFile(driverPath,driver);
}
const toolPath=join(root,'tools/reproduce.mjs');
let tool=await readFile(toolPath,'utf8');
if(!tool.includes('["engine-sealed.json",')){
  const before='["model-credential.enc", "opt/counterfact/relay/model-credential.enc"]])';
  if(!tool.includes(before)) throw Error('Reproduction input checks changed upstream; review engine ciphertext checks before export.');
  tool=tool.replace(before,'["model-credential.enc", "opt/counterfact/relay/model-credential.enc"],\n      ...record.image.config?.engine ? [["engine-sealed.json", "opt/counterfact/bundle/engine-sealed.json"]] : []])');
  tool=tool.replace('Exact release sealed.json and model-credential.enc are required;',
    'Exact release sealed.json and model-credential.enc are required (plus engine-sealed.json when pinned);');
  await writeFile(toolPath,tool);
}
await cp(join(destination,'export-v11.sh'),join(root,'export-v11.sh'));
const guide=(await readFile(join(destination,'REPRODUCE.md'),'utf8'))
  .replace(/^# Reproduce relay \d+\.\d+\.\d+$/m,`# Reproduce relay ${version}`)
  .replace(/(git archive )v\d+\.\d+\.\d+\b/g,`$1v${version}`)
  .replace(/(intended for `)v\d+\.\d+\.\d+`/g,`$1v${version}\``);
await writeFile(join(root,'REPRODUCE.md'),guide);
// Preserve published history and repository scan policy before inventorying the export.
for(const name of ['releases','.github','.gitleaksignore']){
  const path=join(destination,name);
  try { await lstat(path); } catch(error) { if(error.code==='ENOENT') continue; throw error; }
  await cp(path,join(root,name),{recursive:true,errorOnExist:true,force:false});
}
await writeFile(join(root,'tools/source-closure.json'),JSON.stringify(audit,null,2)+'\n');
await writeFile(join(root,'README.md'),`# Counterfact relay ${version} source\n\nThe runtime import closure and reproduction build owners are in \`source/\`.\nAnalysis algorithms and instructions are supplied only in the sealed release inputs.\nThe root and core package manifests are trimmed for a locked install; their scripts and private exports are omitted.\nSee [REPRODUCE.md](REPRODUCE.md) for runtime, image and attestation checks, and [NOTICE.md](NOTICE.md) for attribution.\n`);
await writeFile(join(root,'VERIFY.md'),`# Verify relay ${version}\n\nSee [REPRODUCE.md](REPRODUCE.md). \`reproduction.json\` pins the runtime and records the upstream commit. Image metadata and encrypted release inputs are supplied during release preparation.\n`);
await writeFile(join(root,'REPORT.md'),`# Public relay source export\n\nUpstream commit: ${audit.sourceCommit}.\nRuntime closure: ${audit.runtime.length} first-party files. Build closure: ${audit.build.length} files. Combined source set including explicit build roots: ${audit.files.length} files.\n\nThe exporter requires two independent standalone runtime rebuilds to match the upstream runtime byte for byte before replacing this tree. The image digest and exact release ciphertext inputs remain release-preparation inputs; no complete image reproduction is claimed by this export.\n`);
const files=[];
async function walk(folder,prefix=''){
  for(const name of (await readdir(folder)).sort()){
    const path=join(folder,name),rel=prefix+name,stat=await lstat(path);
    if(stat.isDirectory()) await walk(path,rel+'/');
    else if(stat.isFile()){if(rel!=='SHA256SUMS') files.push(rel);}
    else throw Error('Nonregular export entry');
  }
}
await walk(root);
const sums=[];
for(const path of files.sort()) sums.push(createHash('sha256').update(await readFile(join(root,path))).digest('hex')+'  '+path+'\n');
await writeFile(join(root,'SHA256SUMS'),sums.join(''));
// Scan added publication files through the same owners as the original publisher.
const owners=await import(join(work,'upstream/.export-owner.mjs'));
const forbidden=await owners.instructionCorpus(join(work,'upstream'));
for(const path of [...files,'SHA256SUMS']){
  const bytes=await readFile(join(root,path));
  if(owners.contentSecretRefusal({},bytes.toString('utf8'))) throw Error('Secret content in export');
  owners.scanBytes(bytes,forbidden);
}
JS
(
  cd "$export_work/public"
  node --test tools/reproduce.test.ts > "$export_work/reproduce-tests.log" 2>&1
  node tools/reproduce.mjs --runtime-only "$export_work/rebuild" > "$export_work/rebuild.log" 2>&1
)
cmp "$export_work/upstream-runtime.mjs" "$export_work/rebuild/first-context/runtime.mjs"
cmp "$export_work/upstream-runtime.mjs" "$export_work/rebuild/second-context/runtime.mjs"
# Never replace the destination before both standalone builds have passed.
python3 - "$destination" "$export_work" <<'PY'
from pathlib import Path
import sys,tarfile,shutil,tempfile,subprocess
import os,signal
root,work=map(Path,sys.argv[1:])
# Re-check after the builds in case another transaction appeared while they ran.
if any(root.glob('.relay-export-*')):
    raise RuntimeError('A previous export transaction remains; recover it before exporting again')
# Preserve Git metadata and fully ignored top-level entries using Git's own rules.
ignored=subprocess.check_output(['git','-C',str(root),'ls-files','--others','--ignored','--exclude-standard','--directory','-z'])
local={'.git'}
for entry in ignored.split(b'\0'):
    name=os.fsdecode(entry).rstrip('/')
    if name and '/' not in name: local.add(name)
original=[path for path in root.iterdir() if path.name not in local]
if any(path.name in local for path in (work/'public').iterdir()):
    raise RuntimeError('Export must not contain local-only entries')
with tarfile.open(work/'previous-public-tree.tar.gz','w:gz') as archive:
    for path in original: archive.add(path,arcname=path.name)
# Bind mounts can reject cross-mount renames even when st_dev is equal.
# Only verified publication files enter this transaction; builds stay outside both checkouts.
transaction=Path(tempfile.mkdtemp(prefix='.relay-export-',dir=root))
incoming=[]
backup=transaction/'previous-tree'
def interrupted(signum,frame):
    raise InterruptedError('Export replacement interrupted')
signal.signal(signal.SIGTERM,interrupted)
try:
    shutil.copytree(work/'public',transaction/'incoming')
    incoming=list((transaction/'incoming').iterdir())
    backup.mkdir()
    for path in original: path.rename(backup/path.name)
    for path in incoming: path.rename(root/path.name)
except BaseException:
    # Restore complete directory entries, including modes, without another large copy.
    signal.signal(signal.SIGINT,signal.SIG_IGN)
    signal.signal(signal.SIGTERM,signal.SIG_IGN)
    for path in incoming:
        installed=root/path.name
        if not os.path.lexists(path) and os.path.lexists(installed): installed.rename(path)
    for path in original:
        saved=backup/path.name
        if os.path.lexists(saved): saved.rename(path)
    shutil.rmtree(transaction)
    raise
shutil.rmtree(transaction)
PY
trap - ERR
echo "Export and two byte-identical runtime rebuilds verified at $commit."
echo "Previous public tree backup: $export_work/previous-public-tree.tar.gz"
echo 'Working tree replaced; review and scan the local export before publication. Image metadata remains pending.'
