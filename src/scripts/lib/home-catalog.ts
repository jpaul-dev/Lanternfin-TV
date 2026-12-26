import { homeHosted, homeRequest } from './home-client'
import { sharedSource } from './home-library'
import { sourceKey } from '../../../shared/home-protocol.mjs'

/** Share only descriptive fields returned by the provider. Episode URLs and credentials stay out of the index. */
export function rememberProviderDetails(entry: unknown, kind: 'vod' | 'series', id: string | number, response: any) {
  if (!homeHosted()) return
  const source = sharedSource(entry)
  if (source?.type !== 'xtream') return
  const data = response?.movie_data || {}, info = response?.info || {}
  const details = {
    plot:info.plot || info.description || data.plot || data.description,
    genre:info.genre || data.genre, cast:info.cast || info.actors || data.cast || data.actors,
    director:info.director || data.director, year:info.year || info.releaseDate || info.releasedate || info.release_date || data.year,
  }
  void homeRequest('catalog/' + sourceKey(source) + '/detail',{kind,id:String(id),info:details}).catch(() => {})
}
