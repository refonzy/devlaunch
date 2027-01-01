export const CURRENT_VERSION='0.2.0';
export const RELEASE_PAGE='https://github.com/refonzy/devlaunch/releases/latest';
export const RELEASE_API='https://api.github.com/repos/refonzy/devlaunch/releases/latest';
const semver=/^v?(\d+)\.(\d+)\.(\d+)$/;
export function compareVersions(a,b){const x=semver.exec(a),y=semver.exec(b);if(!x||!y)throw Error('Unsupported version');for(let i=1;i<=3;i++){const d=Number(x[i])-Number(y[i]);if(d)return Math.sign(d);}return 0;}
export async function checkUpdate(fetchFn=fetch){
 const r=await fetchFn(RELEASE_API,{headers:{Accept:'application/vnd.github+json','User-Agent':'DevLaunch/'+CURRENT_VERSION},signal:AbortSignal.timeout(10000),redirect:'error'});
 if(!r.ok)throw Error('GitHub update check failed (HTTP '+r.status+').');
 const release=await r.json(),match=semver.exec(release.tag_name||'');if(!match||release.draft||release.prerelease)throw Error('Unexpected release information.');
 const latest=match.slice(1).join('.');return {current:CURRENT_VERSION,latest,available:compareVersions(latest,CURRENT_VERSION)>0,url:RELEASE_PAGE};
}
