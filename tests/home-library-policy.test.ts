import { describe, expect, it } from "vitest"
import { introForCut } from "../src/scripts/lib/home-intro"
import { parseM3U } from "../src/scripts/lib/m3u-parser"
import { markedAdult } from "../shared/content-rating.mjs"
import { parseCategoriesToMap, mapXtreamSeriesRows, mapXtreamLiveRows, mapXtreamVodRows } from "../src/scripts/lib/catalog-mappers.js"

describe("Home metadata", () => {
  it("keeps adult markers in all lists including a second flagged category", () => {
    const categories = parseCategoriesToMap([{category_id:1,category_name:"General"}, {category_id:2,category_name:"Restricted",is_adult:"1"}])
    const rows = [{stream_id:1,series_id:1,name:"Example",category_ids:[1,2]},{stream_id:2,series_id:2,name:"Other",is_adult:1}]
    for (const mapper of [mapXtreamLiveRows,mapXtreamVodRows,mapXtreamSeriesRows]) {
      expect(mapper(rows,categories).every(markedAdult)).toBe(true)
    }
    expect(markedAdult({name:"Adulthood (2018)",category:"Adventure"})).toBe(false)
    expect(markedAdult({category:"UK | 18+"})).toBe(true)
    expect(markedAdult({category:"XXX"})).toBe(true)
    expect(markedAdult({category:"Adult Swim"})).toBe(false)
    expect(markedAdult({age_rating:18})).toBe(true)
    const list = parseM3U('#EXTM3U\n#EXTINF:-1 tvg-rating="18+",Example\nhttp://example.org/test.ts')
    expect(markedAdult(list.entries[0])).toBe(true)
    expect(markedAdult({is_adult:"0", name:"Normal"})).toBe(false)
  })
  it("suppresses duration mismatches and ambiguous intro timings", () => {
    const marker = { start:12, end:30, duration:180 }
    const other = { ...marker, start:70,end:90 }
    expect(introForCut([marker],181)).toBe(marker)
    expect(introForCut([marker],199)).toBeUndefined()
    expect(introForCut([marker,other],180)).toBeUndefined()
    expect(introForCut([marker,{ ...other,duration:240 }],240)?.start).toBe(70)
    expect(introForCut([{...marker,duration:null}],180)?.start).toBe(12)
    expect(introForCut([marker],NaN)).toBeUndefined()
  })
})
