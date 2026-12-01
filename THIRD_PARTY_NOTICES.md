# Third-Party Notices

Manabi Map uses third-party open source software. This file summarizes the main
runtime and build-time dependencies used by the web application.

The authoritative dependency graph is `web/pnpm-lock.yaml`. Regenerate the
license inventory with:

```sh
cd web
pnpm licenses list
```

## Map Data and Tiles

- OpenStreetMap data and standard tiles: Open Database License (ODbL)
- Required attribution: `© OpenStreetMap contributors`
- Copyright and license: https://www.openstreetmap.org/copyright
- Tile usage policy: https://operations.osmfoundation.org/policies/tiles/

### Protomaps vector tiles (used when self-hosted tiles are enabled)

- Protomaps public basemap in PMTiles format, derived from OpenStreetMap data.
- Project: https://protomaps.com/
- Required attribution: `Protomaps © OpenStreetMap contributors`
- Source data license: Open Database License (ODbL)

## Geocoding (Address Search)

Resolving an address / station / place name to a map center point uses one of the
following providers (selectable via `VITE_GEOCODER`):

### GSI Address Search API (default)

- Provider: Geospatial Information Authority of Japan (国土地理院), https://www.gsi.go.jp/
- Terms: GSI content usage terms (Public Data License 1.0 / PDL1.0),
  https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html
- Required attribution: `住所検索: 国土地理院` (Address search: GSI Japan)

### OpenStreetMap Nominatim (fallback provider)

- Attribution: `© OpenStreetMap contributors`, https://www.openstreetmap.org/copyright
- Usage policy: https://operations.osmfoundation.org/policies/nominatim/

## Timetable Data (commute-area and stop-frequency features)

Commute-area ("通える時間") and stop-frequency data are precomputed from the four
public bus timetable feeds (GTFS) below. All four are licensed under CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/deed.ja), are listed on the GTFS Data
Repository (gtfs-data.jp), and are processed (service-day selection, stop matching,
reach-grid computation) before use. Railway timetables are not used.

| Operator (data provider) | Data | Data page | License |
|---|---|---|---|
| 安中市 | 安中市路線バス（あんバス） | https://gtfs-data.jp/search?target_feed=annakacity*annakashi-rosenbus | CC BY 4.0 |
| 太田市 | 太田市営バス | https://gtfs-data.jp/search?target_feed=gunma-otacity*ootacitybus | CC BY 4.0 |
| 永井運輸株式会社 | 永井バス | https://gtfs-data.jp/search?target_feed=nagai-unyu*Nagaibus | CC BY 4.0 |
| 大泉町 | 広域公共バス「あおぞら」 | https://gtfs-data.jp/search?target_feed=oizumitown*kouikikoukyoubasuaozora | CC BY 4.0 |

- Attribution wording: Ota City (太田市) designates the form in its open data terms
  (太田市オープンデータサイト利用規約, dated 令和8年4月1日, section 2), which the city's
  bus open-data page points to. Its entry follows the example for processed use:
  `この通学時間の目安（通える時間と朝の便数）は、以下の著作物を加工して利用しています。太田市営バス GTFSデータ、太田市、クリエイティブ・コモンズ・ライセンス 表示4.0 国際（https://creativecommons.org/licenses/by/4.0/deed.ja）`.
  The other three providers do not designate a wording (checked 2026-12-01 on the
  data pages above and on the providers' own pages). For them, the operator name and
  data name are given as `出典: <事業者名>「<データ名>」GTFSデータ（CC BY 4.0）を加工して作成`.
  If a provider later designates a wording, that wording replaces this form.
- Road data: OpenStreetMap data is not used to compute commute areas. Walking is
  approximated by straight-line distance. The OpenStreetMap notice for map tiles above is unchanged.
- Machine-readable list: `scripts/transit/transit-sources.json` (operator, license,
  attribution, whether the wording was confirmed, enabled or not).

## Runtime Dependencies

| Package | License | Project |
|---|---|---|
| React | MIT | https://react.dev/ |
| React DOM | MIT | https://react.dev/ |
| React Router DOM | MIT | https://github.com/remix-run/react-router |
| React Markdown | MIT | https://github.com/remarkjs/react-markdown |
| Supabase JavaScript Client | MIT | https://github.com/supabase/supabase-js |
| Leaflet | BSD-2-Clause | https://leafletjs.com/ |

## Build and Development Dependencies

| Package | License | Project |
|---|---|---|
| Vite | MIT | https://vite.dev/ |
| TypeScript | Apache-2.0 | https://www.typescriptlang.org/ |
| Tailwind CSS | MIT | https://tailwindcss.com/ |
| Oxlint | MIT | https://oxc.rs/docs/guide/usage/linter |
| Lightning CSS | MPL-2.0 | https://github.com/parcel-bundler/lightningcss |

## Full License Families Detected

As of the current lockfile, `pnpm licenses list` reports these license families:

- 0BSD
- Apache-2.0
- BSD-2-Clause
- BSD-3-Clause
- ISC
- MIT
- MPL-2.0

No GPL, LGPL, AGPL, or ethical-source restricted dependency is currently present
in the npm dependency graph.
