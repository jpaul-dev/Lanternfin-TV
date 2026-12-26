# Skip intro in Lanternfin Home

A Home browser can offer **Skip intro** when an Xtream episode reaches a known opening. The button seeks to the end of the opening only when pressed. Playback works without a snapshot.

## Install or update on the Home computer

* On Windows, double-click **skipdb.bat**. On macOS or Linux, run **./skipdb.sh** from the project folder. This requests the latest public dump from [SkipDB’s GitHub releases](https://github.com/SkipDB-TV/skipdb/releases/latest).
* To stay offline, drag the original JSON file onto **skipdb.bat**, or run `./skipdb.sh /absolute/path/to/skipdb-dump.json`. Use the unmodified file from [SkipDB data](https://skipdb.tv/data).
* Run the same tool again to update. Home checks the format, license, date and usable records before replacing the local copy. It reads the new file on the next episode lookup. No restart or subscription is needed. SkipDB publishes daily snapshots. Home only downloads one when you run the tool.
* The file lives at `~/.lanternfin/home/skipdb-dump.json` or inside `LANTERNFIN_HOME_DATA` if set. Remove the file to disable the feature server-wide. To hide the button on just one browser profile, open **Skip intro** on a series page and clear **Show Skip intro for matching episodes**.

## Why a button may be missing

1. Home uses a manually supplied series IMDb ID first, then the provider’s ID. Otherwise it checks its local weekly Wikidata copy for one series with the same normalized name and premiere year and exactly one IMDb ID. Correct missing or conflicting metadata under **Skip intro** on the series page. Enter the series ID beginning with `tt`, not an individual episode ID. Clear the field and save to return to automatic matching. Overrides stay in the browser for this profile, playlist and series.
2. The original dump must have an approved intro for that exact series, season and episode. Conflicting timings, unsafe ranges and incompatible known runtimes are skipped. Different episode numbering, edits or missing duration information can still cause mismatches.
3. The Home web player needs a finite duration and a seekable timeline. Look in **Skip intro** for status during playback. The lookup runs on the Home computer. Playing an episode sends no request to SkipDB, Wikidata or IMDb for this feature.

## Data and license

Timing data comes from [SkipDB](https://skipdb.tv/data), under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) with [Service Provider Reciprocity](https://github.com/SkipDB-TV/skipdb/blob/main/DATA-LICENSE). The [publisher explains code and data licenses separately](https://skipdb.tv/license). Wikidata structured data is [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing).

This optional integration is for a private household. The software ships without the dataset or SkipDB server code. Home retains the original file and constructs a temporary lookup in memory. It does not add household timestamps, save a merged timing catalog, accept votes or publish household data.

Before redistributing data or operating a public service, read the linked terms. The express read-only API exception does not expressly cover downloaded snapshots. If the reciprocity trigger applies, the complete corresponding timing records must be publicly downloadable without authentication in JSON or CSV, as frequently as you update or consume them, under compatible open terms. Retain attribution, observe ODbL share-alike and access obligations and carry forward the full additional terms unchanged for a derivative database. These duties concern timing data. Do not publish the Home data directory, viewer details, provider credentials or watch history. If uncertain about your deployment, leave the data uninstalled pending clarification from SkipDB.
