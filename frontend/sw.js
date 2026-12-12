// Cache only same-origin static app files. API and account data stay out of Cache Storage.
const shell = ['./','./index.html','./src/style.css','./src/app.js','./src/core.js','./src/plus.js','./src/trends.js','./src/habits.js','./src/icon.svg','./src/app.webmanifest'];
const urls = new Set(shell.map(path=>new URL(path,self.registration.scope).href));
const key = 'racion-shell-v2-'+self.registration.scope;
self.addEventListener('install',event=>event.waitUntil(caches.open(key).then(cache=>cache.addAll(shell))));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if (req.method!=='GET'||!urls.has(req.url)||req.headers.has('Authorization')) return;
  event.respondWith((async()=>{
    const cache=await caches.open(key);
    try {
      const response=await fetch(req);
      if (response.ok && !response.redirected) await cache.put(req,response.clone()).catch(()=>{});
      return response;
    } catch (error) {
      const saved=await cache.match(req);
      if(saved) return saved;
      throw error;
    }
  })());
});
