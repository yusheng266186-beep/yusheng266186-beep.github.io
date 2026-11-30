// Only a versioned and authenticated cloud reply can opt the production runner out of Dot.
export async function readLiveRoute({url, token, prior, fetchImpl = fetch}) {
 const fallback = {provider:'dot',revision:null,status:'default'};
 const unavailable = prior?.status === 'verified' || prior?.status === 'unavailable'
  ? {...prior,status:'unavailable'} : fallback;
 if (!url || !token) return unavailable;
 try {
  const response = await fetchImpl(new URL('/runner/route',url),{
   headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) return unavailable;
  const value = await response.json();
  if (value?.schema!==1 || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value.provider) ||
   !Number.isSafeInteger(value.revision) || value.revision<0) return unavailable;
  return {provider:value.provider,revision:value.revision,status:'verified'};
 } catch { return unavailable; }
}

// Bind the transport without changing the sealed research algorithm or its legacy request contract.
export function bindLiveResearch(route,bulk,fetchImpl=fetch) {
 return async (url,options)=>{
  const body=JSON.parse(options.body);
  if(route.status!=='verified'||route.provider==='dot'||route.revision!==body.expectedRevision)throw Error('MODEL_REVISION_CONFLICT');
  const response=await fetchImpl(url,{...options,body:JSON.stringify({...body,bulk,expectedProvider:route.provider})});
  if(response.ok){
   const value=await response.clone().json();
   if(value.revision!==route.revision||value.provider!==route.provider)throw Error('MODEL_REVISION_CONFLICT');
  }
  return response;
 };
}
