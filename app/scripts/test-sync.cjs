const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const test = require('node:test');

test('PKCE, refresh, five-table sync, offline edits and session cleanup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'voxflow-sync-'));
  const project = 'https://example.supabase.co';
  const tables = { dictionary:[], snippets:[], history:[], preferences:[], daily_stats:[] };
  let challenge;
  const electron = {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
      encryptString: text => Buffer.from(Buffer.from(text).toString('base64')),
      decryptString: bytes => Buffer.from(bytes.toString(), 'base64').toString(),
    },
    shell: { openExternal: async href => {
      const params = new URL(href).searchParams;
      challenge = params.get('code_challenge');
      assert.equal(params.get('provider'), 'google');
      await fetch(params.get('redirect_to') + '?code=test');
    } },
  };
  async function mockFetch(url, opts) {
    const u = new URL(url);
    assert.equal(u.origin, project);
    assert.equal(opts.headers.apikey, 'anon');
    const body = opts.body && JSON.parse(opts.body);
    if (u.pathname.endsWith('/token')) {
      if (body.auth_code) {
        assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), challenge);
        return Response.json({access_token:'first',refresh_token:'refresh',expires_at:1});
      }
      assert.equal(body.refresh_token,'refresh');
      return Response.json({access_token:'renewed',refresh_token:'refresh2',expires_in:3600});
    }
    if (u.pathname.endsWith('/user')) return Response.json({id:'user',email:'me@example.com'});
    assert.equal(opts.headers.Authorization, 'Bearer renewed');
    if (u.pathname.endsWith('/logout')) return new Response(null,{status:204});
    const table = tables[u.pathname.split('voxflow_')[1]];
    if (!body) return Response.json(table);
    assert.ok(!opts.body.includes('PRIVATE'));
    for (const row of body) {
      assert.equal(row.user_id,'user');
      const existing = table.find(r => r.id === row.id && r.day === row.day);
      if (existing) Object.assign(existing,row);
      else table.push(row);
    }
    return new Response(null,{status:201});
  }
  const output = buildSync({
    stdin:{contents:"export {SyncManager} from './electron/syncManager';export {DataStore} from './electron/store'",resolveDir:process.cwd()},
    bundle:true,platform:'node',format:'cjs',external:['electron'],write:false,
  }).outputFiles[0].text;
  const mod = {};
  new Function('module','require','fetch',output)(mod, name => name === 'electron' ? electron : require(name), mockFetch);
  const store = new mod.exports.DataStore();
  try {
    store.updateSettings({sync:{...store.settings.sync,supabaseUrl:project,supabaseAnonKey:'anon',autoSync:false},
      asr:{cloud_api_key:'PRIVATE'},polishing:{api_key:'PRIVATE'}});
    store.replaceDictionary([]);
    store.removeSnippet(store.get().snippets[0].id);
    const manager = new mod.exports.SyncManager(store);
    assert.equal((await manager.signInWithGoogle()).email,'me@example.com');
    assert.ok(!readFileSync(store.path+'.session','utf8').includes('refresh'));
    store.upsertDictionary({id:'a',word:'VoxFlow',misheard_as:[]});
    store.upsertSnippet({id:'s',trigger:'go',expansion:'hello'});
    store.addHistory({raw_text:'test',polished_text:'Test.',words_count:1,wpm:60,duration_ms:1000,fixes_count:1,category:'other',window_title:'PRIVATE'});
    assert.equal((await manager.syncNow()).error,null);
    for (const table of Object.values(tables)) assert.equal(table.length,1);
    assert.equal(tables.history[0].platform,'desktop');
    tables.snippets[0].expansion='Updated';
    tables.snippets[0].updated_at=new Date(Date.now()+2000).toISOString();
    tables.daily_stats[0].words=10;
    tables.preferences[0].settings_sync={language:'fr',asr:{cloud_api_key:'leak'}};
    tables.preferences[0].updated_at=new Date(Date.now()+2000).toISOString();
    store.removeDictionary('a');
    assert.equal((await manager.syncNow()).error,null);
    assert.equal(tables.dictionary[0].deleted,true);
    assert.equal(store.get().snippets[0].expansion,'Updated');
    assert.equal(store.settings.language,'fr');
    assert.equal(store.settings.asr.cloud_api_key,'PRIVATE');
    assert.equal((await manager.syncNow()).error,null);
    assert.equal(store.get().stats.totalWords,10);
    // Deleting history erases the cloud transcript, and deletions from other devices apply here.
    const [mine] = store.get().history;
    const row = tables.history[0];
    tables.history.push({...row,id:'phone',raw_text:'from phone',platform:'mobile-ios'},{...row,id:'legacy',raw_text:'keep'});
    store.get().syncMeta.removed['history:legacy'] = true; // recorded by a version that never synced deletions
    store.removeHistory(mine.id);
    assert.equal((await manager.syncNow()).error,null);
    assert.equal(tables.history[0].platform,'deleted');
    assert.equal(tables.history[0].raw_text + tables.history[0].polished_text,'');
    assert.equal(tables.history[2].raw_text,'keep');
    assert.deepEqual(store.get().history.map(h => h.id),['phone']);
    Object.assign(tables.history[1],{raw_text:'',polished_text:'',platform:'deleted'});
    assert.equal((await manager.syncNow()).error,null);
    assert.deepEqual(store.get().history,[]);
    assert.equal(tables.history[1].platform,'deleted');
    assert.equal((await manager.signOut()).email,null);
    assert.equal(store.settings.sync.enabled,false);
  } finally {
    store.flush();
    rmSync(dir,{recursive:true,force:true});
  }
});
