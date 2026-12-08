/* Supabase REST API：唯讀 JSON 匯出工具。 */
window.APP_CONFIG = {
  SUPABASE_URL: "https://dnbngzuwaltmkalfyydk.supabase.co",
  // publishable key 可放前端；實際權限由 Supabase RLS／RPC 決定
  SUPABASE_KEY: "sb_publishable_DeHuWKMzk_smJiNPn4XJfw_-q0MiP-s",
};
window.ModelABData = (() => {
  "use strict";
  const C = window.APP_CONFIG;
  const tables = {
    ta1_events: "event",
    ta2_station_wip: "station_wip",
    ta3_station_flow: "station_flow",
    ta4_production_run: "production_run",
    ta5_wip_timeline: "wip_timeline"
  };
  const order = {production_run:"created_at.asc,id.asc"};
  async function readTable(table) {
    const rows = [];
    for (let page = 0; page < 10000; page++) {
      const query = new URLSearchParams({select:"*",order:order[table] || "id.asc",limit:"1000",offset:String(rows.length)});
      const res = await fetch(C.SUPABASE_URL.replace(/\/$/,"")+"/rest/v1/"+table+"?"+query,{
        headers:{apikey:C.SUPABASE_KEY,Prefer:"count=exact"},
        signal:AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(table+" HTTP "+res.status+"："+await res.text());
      const batch = await res.json();
      if (!Array.isArray(batch)) throw new Error(table+" 回傳格式錯誤");
      rows.push(...batch);
      const total = (res.headers.get("content-range") || "").split("/")[1];
      if (!batch.length || (total && total !== "*" && rows.length >= Number(total))) return rows;
    }
    throw new Error(table+" 超過分頁上限");
  }
  const str = v => String(v ?? "").trim().toUpperCase();
  const groupOf = v => str(v).match(/^G\d+(?=-|$)/)?.[0] || "";
  const roundOf = v => {
    const s = str(v);
    const m = s.match(/^(?:G\d+-T|TEST)(\d+)(?:-|$)/);
    return m ? "TEST"+Number(m[1]) : /(?:^|-)OFFICIAL$|^FORMAL$/.test(s) ? "FORMAL" : "";
  };
  function explicit(r) {
    const codes = [r.flow_key,r.run_code,r.run_id,r.group_id];
    const group = groupOf(r.base_group_id) || codes.map(groupOf).find(Boolean) || "";
    const round = codes.map(roundOf).find(Boolean) || roundOf(r.round) || roundOf(r.product_id) || (str(r.product_id).startsWith("TEST") ? "TEST1" : "");
    return {group,round};
  }
  function catalog(data) {
    const runs = new Map();
    for (const [key, rows] of Object.entries(data)) {
      if (key !== "ta1_events" && key !== "ta4_production_run") continue;
      for (const r of rows) {
        const a = explicit(r);
        const id = str(r.run_uuid || r.run_id || (key === "ta4_production_run" ? r.id : ""));
        if (!a.round && key === "ta1_events" && r.product_id) a.round = "FORMAL";
        if (id && !groupOf(id)) {
          const old = runs.get(id) || {};
          runs.set(id,{group:a.group || old.group,round:a.round || old.round});
        }
      }
    }
    const identify = (r,key) => {
      const a = explicit(r);
      const id = str(r.run_uuid || r.run_id || (key === "ta4_production_run" ? r.id : ""));
      const linked = runs.get(id) || {};
      return {group:a.group || linked.group || "",round:a.round || linked.round || (key === "ta1_events" && r.product_id ? "FORMAL" : "")};
    };
    const pairs = new Map();
    for (const [key,rows] of Object.entries(data)) for (const r of rows) {
      const {group,round} = identify(r,key);
      if (group && round) pairs.set(group+"|"+round,{group,round});
    }
    return {identify,pairs:[...pairs.values()].sort((a,b)=>a.group.localeCompare(b.group,undefined,{numeric:true}) || a.round.localeCompare(b.round,undefined,{numeric:true}))};
  }
  async function load() {
    const data = Object.fromEntries(await Promise.all(Object.entries(tables).map(async ([k,t])=>[k,await readTable(t)])));
    return {data,...catalog(data)};
  }
  // ALL 可套用於組別、場次，直接篩選原始資料，避免共用列重複。
  function exportJSON(snapshot, group="ALL", round="ALL") {
    const groups = group === "ALL" ? null : new Set(Array.isArray(group) ? group : [group]);
    const matchesGroup = g => groups === null || groups.has(g);
    const pairs = snapshot.pairs.filter(p =>
      matchesGroup(p.group) &&
      (round === "ALL" || p.round === round));
    const output = {metadata:{
      relay_schema_version:"3.0", timezone:"Asia/Taipei",
      group_id:groups === null ? "ALL" : groups.size === 1 ? [...groups][0] : "MULTI", round, exported_at:new Date().toISOString(),
      group_ids:groups === null ? [...new Set(pairs.map(p=>p.group))] : [...groups],
      rounds:[...new Set(pairs.map(p=>p.round))],
      shared_group_rows_included:true
    }};
    for (const [key,rows] of Object.entries(snapshot.data)) {
      output[key] = rows.filter(r => {
        // 全部組別 + 全部場次：完整備份，不排除無法分類的資料。
        if (group === "ALL" && round === "ALL") return true;
        const a = snapshot.identify(r,key);
        if (!matchesGroup(a.group)) return false;
        if (round === "ALL" || a.round === round) return true;
        return !a.round && ["ta2_station_wip","ta3_station_flow"].includes(key)
          && !r.run_uuid && (!r.run_id || groupOf(r.run_id))
          && pairs.some(p => p.group === a.group);
      });
    }
    return output;
  }
  const filename = (group="ALL",round="ALL") => (Array.isArray(group) ? [...new Set(group)].join("-") : group)+"_"+round+".json";
  function download(json,name) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(json,null,2)],{type:"application/json"}));
    const a=document.createElement("a"); a.href=url;a.download=name;
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return Object.freeze({load,exportJSON,filename,download,catalog});
})();
