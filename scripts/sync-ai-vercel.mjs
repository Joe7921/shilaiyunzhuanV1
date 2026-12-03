import {spawnSync} from 'node:child_process';

// Read values from the caller's environment; secrets only enter the CLI via stdin.
const providers=JSON.parse(process.env.AI_PROVIDERS||'{}');
const routes=JSON.parse(process.env.AI_ROUTES||'{}');
if(!routes['recipe.chat']||!Object.keys(providers).length)throw Error('AI routing is not configured.');
const names=['AI_PROVIDERS','AI_ROUTES',...new Set(Object.values(providers).map(p=>p.apiKeyEnv))];
for(const name of names){
  if(!/^[A-Z][A-Z0-9_]*$/.test(name)||!process.env[name])throw Error('Missing server configuration: '+name);
}
const cli=process.argv[2];
if(!cli)throw Error('Pass the absolute installed Vercel CLI entrypoint.');
for(const name of names){
  const child=spawnSync(process.execPath,[cli,'env','add',name,'--environment','production','--type','secret','--yes','--project','prj_FOMrXNU4yUTVD5HtNfXRosmYBoIi','--scope','joe7921s-projects'],{input:process.env[name],encoding:'utf8'});
  if(child.status!==0)throw Error('Could not configure '+name+'; inspect the CLI without printing its input.');
  console.log('Configured server variable: '+name);
}
