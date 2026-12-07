-- portrait-dump.lua — DFHack script: dump per-unit appearance data for
-- historical figures so Legends Tome can compose portraits that match the
-- game's own legends-mode portraits.
--
-- No DFHack plugin needed: pure Lua over the DFHack API.
--
-- Install:  copy this file into <DF install>/dfhack-config/scripts/
-- Run:      with a world loaded, type `portrait-dump` in the DFHack console.
--           Fortress mode dumps the living cast; legends mode dumps whatever
--           historical-figure units the loaded map materializes. The summary
--           prints units.active size so an empty run is self-diagnosing.
-- Output:   portrait-dump.json in the game directory + a printed summary.
--           Units that fail mid-build are recorded with an `error` field
--           instead of aborting the run.
--
-- Per unit that carries a historical-figure id:
--   hfid        historical figure id (joins to figures.id in the DB)
--   name/sex/race/caste
--   colors      raw tissue-color indices + names resolved through the caste's
--               color_modifiers -> descriptor_pattern -> descriptor_color
--   tissues     per style slot: body-part token, tissue name (HAIR/BEARD/…),
--               tissue_length, tissue_style (0..4, -1 = none)
--   bp_mods     appearance modifiers: type int, body-part token, value
--               (type 10 = DENSE per the game's raws; others mapped at import)
--   syndromes   syndrome names (CE_VAMPIRE, zombie, necromancer variants…)
--
-- Notes:
--   * Only units present in the world carry appearance data. In fortress mode
--     that is the living cast; historical figures who died in history have no
--     unit object, so no appearance is stored anywhere for them — the app
--     falls back to seeded defaults there.
--   * DFHack vector metamethods raise on bad reads and `#` has been observed
--     to disagree with element access on vectors of raw references, so EVERY
--     element read goes through vecAt() (bounds test + pcall) and each unit
--     build is pcall-wrapped.
--   * Color indices are 0-based in DF: resolution tries pattern_index[c+1]
--     first, then [c]; raw indices are always emitted so the mapping can be
--     corrected at import time if a sanity check fails.
--   * Equipment/clothing is deliberately not dumped yet: the item/subtype
--     accessors are the least certain part of the API and clothing is an
--     optional tint in the compositor.

local mode = df.global.gamemode
local modename = 'unknown'
if mode == df.game_mode.DWARF then modename = 'fortress'
elseif df.game_mode.ADVENTURE and mode == df.game_mode.ADVENTURE then modename = 'adventure'
elseif df.game_mode.LEGENDS and mode == df.game_mode.LEGENDS then modename = 'legends'
end
if modename == 'unknown' then modename = 'unknown(' .. tostring(mode) .. ')' end

local function pget(fn)
  local ok, v = pcall(fn)
  if ok then return v end
  return nil
end

-- Safe vector read: nil vector / non-number index / out of bounds / raising
-- metamethod all yield nil instead of crashing the script.
local function vecAt(v, i)
  if not v or type(i) ~= 'number' or i < 1 then return nil end
  local n = pget(function() return #v end)
  if not n or i > n then return nil end
  return pget(function() return v[i] end)
end

-- ---- minimal JSON encoder (DFHack's Lua has no json module) ----
local function esc(s)
  s = tostring(s)
  s = s:gsub('[\1-\31]', function(c) return string.format('\\u%04x', c:byte()) end)
  s = s:gsub('\\', '\\\\'):gsub('"', '\\"')
  return '"' .. s .. '"'
end

local function enc(v)
  local t = type(v)
  if t == 'nil' then return 'null' end
  if t == 'boolean' then return v and 'true' or 'false' end
  if t == 'number' then
    if v ~= v or v == math.huge or v == -math.huge then return 'null' end
    return string.format('%.10g', v)
  end
  if t == 'string' then return esc(v) end
  if t == 'table' then
    local n = #v
    if n > 0 then
      local parts = {}
      for i = 1, n do parts[i] = enc(v[i]) end
      return '[' .. table.concat(parts, ',') .. ']'
    end
    local parts = {}
    for k, val in pairs(v) do
      if type(k) == 'string' then parts[#parts + 1] = esc(k) .. ':' .. enc(val) end
    end
    table.sort(parts) -- deterministic output
    return '{' .. table.concat(parts, ',') .. '}'
  end
  return 'null'
end

-- ---- per-unit extraction ----
local function buildUnit(unit, hfid)
  local rec = {
    hfid = hfid,
    name = pget(function() return dfhack.df2utf(dfhack.units.getReadableName(unit)) end),
    sex = pget(function() return unit.sex == 0 and 'F' or 'M' end),
    caste = pget(function() return unit.caste end),
  }
  local raw = pget(function() return df.creature_raw.find(unit.race) end)
  rec.race = pget(function() return raw and (raw.id or raw.creature_id) end) or tostring(unit.race)
  local caste = raw and pget(function() return raw.caste[unit.caste] end)

  -- tissue colors: raw index + resolved descriptor color name
  local colors = {}
  local cms = pget(function() return caste and caste.color_modifiers end)
  local ncms = pget(function() return cms and #cms end) or 0
  local accolors = pget(function() return unit.appearance and unit.appearance.colors end)
  for i = 1, ncms do
    local cm = vecAt(cms, i)
    local c = vecAt(accolors, i)
    local cname, pid
    if cm then
      local pi = pget(function() return cm.pattern_index end)
      if c ~= nil then pid = vecAt(pi, c + 1) or vecAt(pi, c) end
      local pat = pid and pget(function() return df.descriptor_pattern.find(pid) end)
      -- first element of the pattern's color list (C++ colors[0] = Lua [1])
      local cid = vecAt(pget(function() return pat and pat.colors end), 1)
      local col = cid and pget(function() return df.descriptor_color.find(cid) end)
      cname = col and pget(function() return col.id end)
    end
    if cm or c ~= nil then colors[i] = { idx = c, name = cname, pattern = pid } end
  end
  rec.colors = colors

  -- styled tissues (hair / beard / eyebrows …): parallel arrays indexed
  -- 1-based over caste.bp_appearance.style_part_idx / style_layer_idx
  local tissues = {}
  local bpa = pget(function() return caste and caste.bp_appearance end)
  local body = pget(function() return caste and caste.body_info end)
  local spi = pget(function() return bpa and bpa.style_part_idx end)
  local nspi = pget(function() return spi and #spi end) or 0
  local atlen = pget(function() return unit.appearance and unit.appearance.tissue_length end)
  local atsty = pget(function() return unit.appearance and unit.appearance.tissue_style end)
  for i = 1, nspi do
    local part_idx = vecAt(spi, i)
    local layer_idx = vecAt(pget(function() return bpa and bpa.style_layer_idx end), i)
    local bp = vecAt(pget(function() return body and body.body_parts end), part_idx)
    local tname = pget(function()
      local layer = vecAt(bp and bp.layers, layer_idx)
      local tissue = vecAt(caste and caste.tissue, layer and layer.tissue_id)
      local n = tissue and tissue.tissue_name_singular
      if not n or n == '' then n = vecAt(tissue and tissue.tissue_material_str, 1) end
      return n
    end)
    tissues[i] = {
      part = pget(function() return bp and bp.token end),
      tissue = tname,
      length = vecAt(atlen, i),
      style = vecAt(atsty, i),
    }
  end
  rec.tissues = tissues

  -- appearance modifiers (density, broadness, nose/eye shapes …)
  local mods = {}
  local midx = pget(function() return bpa and bpa.modifier_idx end)
  local nmod = pget(function() return midx and #midx end) or 0
  local modv = pget(function() return unit.appearance and unit.appearance.bp_modifiers end)
  for i = 1, nmod do
    local mod_idx = vecAt(midx, i)
    local part_idx = vecAt(pget(function() return bpa and bpa.part_idx end), i)
    local mdef = vecAt(pget(function() return bpa and bpa.modifiers end), mod_idx)
    mods[i] = {
      type = pget(function() return mdef and mdef.modifier.type end),
      part = pget(function()
        local bp = vecAt(body and body.body_parts, part_idx)
        return bp and bp.token
      end),
      layer = vecAt(pget(function() return bpa and bpa.layer_idx end), i),
      value = vecAt(modv, i),
    }
  end
  rec.bp_mods = mods

  -- syndromes (vampire / necromancer / undead palettes key off these)
  local synd = {}
  local syms = pget(function() return unit.syndromes end)
  for _, sy in ipairs(syms or {}) do
    synd[#synd + 1] = pget(function() return sy.syndrome_name end) or 'unknown'
  end
  rec.syndromes = synd

  return rec
end

-- ---- collect ----
local out = { generated = os.date('!%Y-%m-%dT%H:%M:%SZ'), mode = modename, units = {} }
local seen = {}
local nactive = pget(function() return #df.global.world.units.active end) or 0
local nerr = 0
for _, unit in ipairs(df.global.world.units.active) do
  local hfid = pget(function() return unit.hist_figure_id end)
  if type(hfid) == 'number' and hfid >= 0 and not seen[hfid] then
    seen[hfid] = true
    local ok, rec = pcall(buildUnit, unit, hfid)
    if ok then
      out.units[#out.units + 1] = rec
    else
      nerr = nerr + 1
      out.units[#out.units + 1] = { hfid = hfid, error = tostring(rec) }
    end
  end
end

-- ---- write ----
local path = 'portrait-dump.json'
local f = io.open(path, 'w')
if not f then
  print('portrait-dump: cannot write ' .. path .. ' (check directory permissions)')
  return
end
f:write(enc(out))
f:close()
print(('portrait-dump: mode=%s, units.active=%d, %d with historical figures (%d errors) -> %s')
  :format(modename, nactive, #out.units, nerr, path))
if #out.units == 0 then
  print('  hint: nothing to dump — appearance data lives on live units, so run')
  print('        this from a loaded fortress map. Legends mode, the launcher and')
  print('        historical figures who died in history hold no unit object.')
end
if out.units[1] then
  local u = out.units[1]
  if u.error then
    print(('  first unit failed: #%s %s'):format(tostring(u.hfid), tostring(u.error)))
  else
    print(('  sample: #%s %s %s race=%s colors=%d tissues=%d mods=%d syndromes=%d')
      :format(tostring(u.hfid), tostring(u.name), tostring(u.sex), tostring(u.race),
              #u.colors, #u.tissues, #u.bp_mods, #u.syndromes))
  end
end