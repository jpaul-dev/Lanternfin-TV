// Provider fields vary across Xtream servers. Match markers at boundaries
// so ordinary titles such as "Adulthood", "XXXII" or "2018" survive.
const label = /(?:^|[^\p{L}\p{N}])(?:adults?(?!\s+swim\b)(?:\s+only)?|xxx|porn(?:o|ography)?|nsfw|erotica|18\s*\+|\+\s*18|nc[- ]?17|r18)(?![\p{L}\p{N}])/iu
const explicit = value => value === true || value === 1 || typeof value === 'string' && /^(?:1|true|yes|adult|xxx|18\+)$/i.test(value.trim())
export function markedAdult(row) {
  return !!row && (explicit(row.is_adult) || explicit(row.adult) || explicit(row.isAdult) ||
    explicit(row.adult_content) || explicit(row.parental_control) ||
    label.test(row.category || row.category_name || '') ||
    (row.parental_rating != null && (/^18$/.test(row.parental_rating) || label.test(row.parental_rating))) ||
    (row.age_rating != null && (/^18$/.test(row.age_rating) || label.test(row.age_rating))) ||
    (row.certification != null && label.test(row.certification)) ||
    (typeof row.rating === 'string' && label.test(row.rating)) ||
    (Array.isArray(row.categories) && row.categories.some(value => label.test(value))) ||
    /(?:^|[^\p{L}\p{N}])(?:xxx|18\s*\+|\+\s*18|nsfw|porn(?:o|ography)?|\[adult\]|adults only)(?![\p{L}\p{N}])/iu.test(row.name || row.title || ''))
}
