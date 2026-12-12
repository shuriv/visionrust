'use client'

import { Globe } from 'lucide-react'
import { cn } from '@/lib/utils'

// Regional Indicator Symbol Letter A (U+1F1E6) .. Z (U+1F1FF)
const REGIONAL_PAIR_RE = /([\u{1F1E6}-\u{1F1FF}]{2})/gu

function regionalEmojiToCode(emoji: string): string | null {
  const cps = Array.from(emoji).map((ch) => ch.codePointAt(0) ?? 0)
  if (cps.length !== 2) return null
  const a = cps[0] - 0x1f1e6
  const b = cps[1] - 0x1f1e6
  if (a < 0 || a > 25 || b < 0 || b > 25) return null
  return String.fromCharCode(65 + a, 65 + b)
}

const KEYWORD_TO_CODE: Array<[RegExp, string]> = [
  [/\b(germany|deutschland|frankfurt|falkenstein|berlin|munich|nuremberg|германи[яию]|франкфурт)\b/i, 'DE'],
  [/\b(russia|moscow|spb|petersburg|kazan|novosibirsk|росси[яию]|москв[аеу]|питер|рф)\b/i, 'RU'],
  [/\b(netherlands|holland|amsterdam|rotterdam|нидерланд[ыа]?|голланди[яи]|амстердам)\b/i, 'NL'],
  [/\b(finland|helsinki|espoo|финлянди[яию]|хельсинки)\b/i, 'FI'],
  [/\b(united states|usa|america|new york|dallas|los angeles|miami|seattle|chicago|ashburn|silicon|сша|америк[аеи]|нью[- ]?йорк|майами)\b/i, 'US'],
  [/\b(united kingdom|britain|england|london|manchester|великобритани[яи]|англи[яи]|лондон)\b/i, 'GB'],
  [/\b(sweden|stockholm|швеци[яию]|стокгольм)\b/i, 'SE'],
  [/\b(france|paris|marseille|strasbourg|франци[яию]|париж)\b/i, 'FR'],
  [/\b(switzerland|zurich|geneva|швейцари[яию]|цюрих)\b/i, 'CH'],
  [/\b(austria|vienna|австри[яию]|вена)\b/i, 'AT'],
  [/\b(poland|warsaw|krakow|gdansk|польш[аеи]|варшав[ае])\b/i, 'PL'],
  [/\b(turkey|turkiye|istanbul|ankara|турци[яию]|стамбул)\b/i, 'TR'],
  [/\b(japan|tokyo|osaka|япони[яию]|токио)\b/i, 'JP'],
  [/\b(singapore|сингапур)\b/i, 'SG'],
  [/\b(hong\s?kong|гонконг)\b/i, 'HK'],
  [/\b(korea|seoul|коре[яию]|сеул)\b/i, 'KR'],
  [/\b(canada|toronto|montreal|vancouver|канад[аеу]|торонто)\b/i, 'CA'],
  [/\b(australia|sydney|melbourne|австрали[яию]|сидней)\b/i, 'AU'],
  [/\b(ukraine|kyiv|kiev|украин[аеу]|киев)\b/i, 'UA'],
  [/\b(kazakhstan|almaty|astana|казахстан|алматы|астана)\b/i, 'KZ'],
  [/\b(estonia|tallinn|эстони[яию]|таллин)\b/i, 'EE'],
  [/\b(latvia|riga|латви[яию]|рига)\b/i, 'LV'],
  [/\b(lithuania|vilnius|литв[аеу]|вильнюс)\b/i, 'LT'],
  [/\b(czech|czechia|prague|чехи[яию]|прага)\b/i, 'CZ'],
  [/\b(spain|madrid|barcelona|испани[яию]|мадрид)\b/i, 'ES'],
  [/\b(italy|milan|rome|итали[яию]|милан)\b/i, 'IT'],
  [/\b(bulgaria|sofia|болгари[яию]|софия)\b/i, 'BG'],
  [/\b(romania|bucharest|румыни[яию]|бухарест)\b/i, 'RO'],
  [/\b(brazil|sao paulo|бразили[яию])\b/i, 'BR'],
  [/\b(india|mumbai|delhi|bangalore|инди[яию]|мумбаи)\b/i, 'IN'],
  [/\b(uae|dubai|emirates|оаэ|дубай|эмират[ы]?)\b/i, 'AE'],
  [/\b(ireland|dublin|ирланди[яию]|дублин)\b/i, 'IE'],
  [/\b(norway|oslo|норвеги[яию]|осло)\b/i, 'NO'],
  [/\b(denmark|copenhagen|дани[яию]|копенгаген)\b/i, 'DK'],
  [/\b(belgium|brussels|бельги[яию]|брюссель)\b/i, 'BE'],
  [/\b(moldova|chisinau|молдов[аеу]|молдави[яи])\b/i, 'MD'],
  [/\b(georgia|tbilisi|грузи[яию]|тбилиси)\b/i, 'GE'],
  [/\b(armenia|yerevan|армени[яию]|ереван)\b/i, 'AM'],
  [/\b(israel|tel aviv|израил[ья])\b/i, 'IL'],
  [/\b(vietnam|hanoi|вьетнам)\b/i, 'VN'],
  [/\b(taiwan|taipei|тайван[ья])\b/i, 'TW'],
  [/\b(mexico|мексик[аеи])\b/i, 'MX'],
  [/\b(hungary|budapest|венгри[яию]|будапешт)\b/i, 'HU'],
  [/\b(serbia|belgrade|серби[яию]|белград)\b/i, 'RS'],
  [/\b(cyprus|limassol|кипр)\b/i, 'CY'],
  [/\b(portugal|lisbon|португали[яию])\b/i, 'PT'],
  [/\b(greece|athens|греци[яию])\b/i, 'GR'],
  [/\b(slovakia|bratislava|словаки[яию])\b/i, 'SK'],
  [/\b(belarus|minsk|беларус[ьи]|минск)\b/i, 'BY'],
  [/\b(uzbekistan|tashkent|узбекистан|ташкент)\b/i, 'UZ'],
  [/\b(iceland|reykjavik|исланди[яию])\b/i, 'IS'],
  [/\b(luxembourg|люксембург)\b/i, 'LU'],
  [/\b(europe|европ[аеи])\b/i, 'EU'],
]

const KNOWN_CODES = new Set([
  'DE', 'RU', 'NL', 'FI', 'US', 'GB', 'UK', 'EN', 'SE', 'FR', 'CH', 'AT', 'PL',
  'TR', 'JP', 'SG', 'HK', 'KR', 'CA', 'AU', 'UA', 'KZ', 'EE', 'LV', 'LT', 'CZ',
  'ES', 'IT', 'BG', 'RO', 'BR', 'IN', 'AE', 'IE', 'NO', 'DK', 'BE', 'MD', 'GE',
  'AM', 'IL', 'VN', 'TW', 'MX', 'HU', 'RS', 'CY', 'PT', 'GR', 'SK', 'BY', 'UZ',
  'IS', 'LU', 'EU', 'ZA', 'ID', 'TH', 'MY', 'AR', 'CL', 'CN',
])

function normalizeCode(raw: string): string {
  const up = raw.toUpperCase()
  if (up === 'UK' || up === 'EN') return 'GB'
  return up
}

/**
 * Extract an ISO-2 country code from a server title (handling broken Windows
 * Regional Indicator flag emojis like `🇩🇪`, bracket tags `[DE]`, prefixes `DE -`,
 * and English/Russian country/city names) and return a cleaned display title.
 */
export function extractCountryFromName(name: string): {
  code: string | null
  cleanName: string
} {
  let code: string | null = null
  let clean = name

  // 1. Regional Indicator flag emoji pair (e.g. 🇩🇪 -> DE; Windows WebView2 renders these as plain letters "DE")
  const emojiMatches = [...name.matchAll(REGIONAL_PAIR_RE)]
  if (emojiMatches.length > 0) {
    const parsed = regionalEmojiToCode(emojiMatches[0][1])
    if (parsed) {
      code = normalizeCode(parsed)
      clean = name
        .replace(REGIONAL_PAIR_RE, '')
        .replace(/^[\s\-|·•:]+/, '')
        .trim()
    }
  }

  // 2. Explicit 2-letter code prefix/tag: `[DE] Frankfurt`, `DE | Frankfurt`, `DE-01`
  if (!code) {
    const tagMatch = name.match(/(?:^|\s|\[|\()([A-Z]{2})(?:\]|\)|(?=\s*[-|·•_\d\s])|$)/)
    if (tagMatch && KNOWN_CODES.has(tagMatch[1])) {
      code = normalizeCode(tagMatch[1])
    }
  }

  // 3. Country / major city keywords (English & Russian)
  if (!code) {
    for (const [re, iso] of KEYWORD_TO_CODE) {
      if (re.test(name)) {
        code = iso
        break
      }
    }
  }

  return {
    code,
    cleanName: clean || name,
  }
}

/**
 * Crisp inline SVG country flag (zero external requests, identical across Windows/macOS/Linux/Android).
 */
export function CountryFlag({
  code,
  className,
}: {
  code: string | null
  className?: string
}) {
  if (!code) {
    return <Globe size={15} className={cn('text-muted-foreground', className)} />
  }

  const c = normalizeCode(code)

  return (
    <svg
      viewBox="0 0 24 18"
      aria-label={c}
      className={cn(
        'h-[18px] w-[24px] shrink-0 overflow-hidden rounded-[4px] ring-1 ring-black/10 dark:ring-white/15',
        className,
      )}
    >
      {renderFlagShapes(c)}
    </svg>
  )
}

function renderFlagShapes(code: string) {
  switch (code) {
    // Horizontal tricolors
    case 'DE':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#18181b" />
          <rect width="24" height="6" y="6" fill="#dc2626" />
          <rect width="24" height="6" y="12" fill="#facc15" />
        </>
      )
    case 'RU':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ffffff" />
          <rect width="24" height="6" y="6" fill="#1d4ed8" />
          <rect width="24" height="6" y="12" fill="#dc2626" />
        </>
      )
    case 'NL':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ae1c28" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#21468b" />
        </>
      )
    case 'LU':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ed2939" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#00a1de" />
        </>
      )
    case 'AT':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ed2939" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#ed2939" />
        </>
      )
    case 'EE':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#0072ce" />
          <rect width="24" height="6" y="6" fill="#18181b" />
          <rect width="24" height="6" y="12" fill="#ffffff" />
        </>
      )
    case 'LT':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#fdb913" />
          <rect width="24" height="6" y="6" fill="#006a44" />
          <rect width="24" height="6" y="12" fill="#c1272d" />
        </>
      )
    case 'BG':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ffffff" />
          <rect width="24" height="6" y="6" fill="#00966e" />
          <rect width="24" height="6" y="12" fill="#d62612" />
        </>
      )
    case 'HU':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#cd2a3e" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#436f4d" />
        </>
      )
    case 'AM':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#d90012" />
          <rect width="24" height="6" y="6" fill="#0033a0" />
          <rect width="24" height="6" y="12" fill="#f2a800" />
        </>
      )
    case 'RS':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#c6363c" />
          <rect width="24" height="6" y="6" fill="#0c4076" />
          <rect width="24" height="6" y="12" fill="#ffffff" />
        </>
      )
    case 'SK':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ffffff" />
          <rect width="24" height="6" y="6" fill="#0b4ea2" />
          <rect width="24" height="6" y="12" fill="#ee1c25" />
          <rect width="5" height="6" x="4" y="6" rx="1" fill="#ee1c25" stroke="#ffffff" strokeWidth="0.6" />
        </>
      )
    case 'ES':
      return (
        <>
          <rect width="24" height="4.5" y="0" fill="#aa151b" />
          <rect width="24" height="9" y="4.5" fill="#f1bf00" />
          <rect width="24" height="4.5" y="13.5" fill="#aa151b" />
        </>
      )
    case 'LV':
      return (
        <>
          <rect width="24" height="7" y="0" fill="#9e3039" />
          <rect width="24" height="4" y="7" fill="#ffffff" />
          <rect width="24" height="7" y="11" fill="#9e3039" />
        </>
      )
    case 'IN':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#ff9933" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#138808" />
          <circle cx="12" cy="9" r="2" fill="none" stroke="#000080" strokeWidth="0.8" />
        </>
      )
    case 'AR':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#74acdf" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#74acdf" />
          <circle cx="12" cy="9" r="1.8" fill="#f6b40e" />
        </>
      )
    case 'UZ':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#0099b5" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#1eb53a" />
          <rect width="24" height="0.8" y="5.6" fill="#ce1126" />
          <rect width="24" height="0.8" y="11.6" fill="#ce1126" />
        </>
      )
    // Horizontal bicolors
    case 'PL':
      return (
        <>
          <rect width="24" height="9" y="0" fill="#ffffff" />
          <rect width="24" height="9" y="9" fill="#dc143c" />
        </>
      )
    case 'UA':
      return (
        <>
          <rect width="24" height="9" y="0" fill="#0057b7" />
          <rect width="24" height="9" y="9" fill="#ffd700" />
        </>
      )
    case 'ID':
      return (
        <>
          <rect width="24" height="9" y="0" fill="#ce1126" />
          <rect width="24" height="9" y="9" fill="#ffffff" />
        </>
      )
    case 'SG':
      return (
        <>
          <rect width="24" height="9" y="0" fill="#ef3340" />
          <rect width="24" height="9" y="9" fill="#ffffff" />
          <circle cx="6.2" cy="4.5" r="2.6" fill="#ffffff" />
          <circle cx="7.3" cy="4.5" r="2.2" fill="#ef3340" />
        </>
      )
    case 'BY':
      return (
        <>
          <rect width="24" height="12" y="0" fill="#c8313e" />
          <rect width="24" height="6" y="12" fill="#4aa657" />
          <rect width="3.2" height="18" x="0" fill="#ffffff" />
        </>
      )
    // Vertical tricolors
    case 'FR':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#002395" />
          <rect width="8" height="18" x="8" fill="#ffffff" />
          <rect width="8" height="18" x="16" fill="#ed2939" />
        </>
      )
    case 'IT':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#009246" />
          <rect width="8" height="18" x="8" fill="#ffffff" />
          <rect width="8" height="18" x="16" fill="#ce2b37" />
        </>
      )
    case 'IE':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#169b62" />
          <rect width="8" height="18" x="8" fill="#ffffff" />
          <rect width="8" height="18" x="16" fill="#ff883e" />
        </>
      )
    case 'BE':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#18181b" />
          <rect width="8" height="18" x="8" fill="#fae042" />
          <rect width="8" height="18" x="16" fill="#ed2939" />
        </>
      )
    case 'RO':
    case 'MD':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#002b7f" />
          <rect width="8" height="18" x="8" fill="#fcd116" />
          <rect width="8" height="18" x="16" fill="#ce1126" />
        </>
      )
    case 'MX':
      return (
        <>
          <rect width="8" height="18" x="0" fill="#006847" />
          <rect width="8" height="18" x="8" fill="#ffffff" />
          <rect width="8" height="18" x="16" fill="#ce1126" />
          <circle cx="12" cy="9" r="1.8" fill="#6b4f2a" />
        </>
      )
    case 'CA':
      return (
        <>
          <rect width="6" height="18" x="0" fill="#d80621" />
          <rect width="12" height="18" x="6" fill="#ffffff" />
          <rect width="6" height="18" x="18" fill="#d80621" />
          <polygon points="12,5 13.5,8.5 15.5,8 14,10.5 14.5,12 12,11.2 9.5,12 10,10.5 8.5,8 10.5,8.5" fill="#d80621" />
        </>
      )
    case 'PT':
      return (
        <>
          <rect width="9.5" height="18" x="0" fill="#006600" />
          <rect width="14.5" height="18" x="9.5" fill="#ff0000" />
          <circle cx="9.5" cy="9" r="3" fill="#ffcc00" />
        </>
      )
    // Nordic crosses
    case 'FI':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <rect width="24" height="4" y="7" fill="#003580" />
          <rect width="4" height="18" x="7" fill="#003580" />
        </>
      )
    case 'SE':
      return (
        <>
          <rect width="24" height="18" fill="#006aa7" />
          <rect width="24" height="3.6" y="7.2" fill="#fecc00" />
          <rect width="3.6" height="18" x="7" fill="#fecc00" />
        </>
      )
    case 'DK':
      return (
        <>
          <rect width="24" height="18" fill="#c60c30" />
          <rect width="24" height="3.2" y="7.4" fill="#ffffff" />
          <rect width="3.2" height="18" x="7.5" fill="#ffffff" />
        </>
      )
    case 'NO':
      return (
        <>
          <rect width="24" height="18" fill="#ba0c2f" />
          <rect width="24" height="4.8" y="6.6" fill="#ffffff" />
          <rect width="4.8" height="18" x="6.6" fill="#ffffff" />
          <rect width="24" height="2.4" y="7.8" fill="#00205b" />
          <rect width="2.4" height="18" x="7.8" fill="#00205b" />
        </>
      )
    case 'IS':
      return (
        <>
          <rect width="24" height="18" fill="#02529c" />
          <rect width="24" height="4.8" y="6.6" fill="#ffffff" />
          <rect width="4.8" height="18" x="6.6" fill="#ffffff" />
          <rect width="24" height="2.4" y="7.8" fill="#dc1e35" />
          <rect width="2.4" height="18" x="7.8" fill="#dc1e35" />
        </>
      )
    // Distinct national flags
    case 'CH':
      return (
        <>
          <rect width="24" height="18" fill="#d52b1e" />
          <rect width="10" height="3.2" x="7" y="7.4" fill="#ffffff" />
          <rect width="3.2" height="10" x="10.4" y="4" fill="#ffffff" />
        </>
      )
    case 'US':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <rect width="24" height="1.8" y="0" fill="#b22234" />
          <rect width="24" height="1.8" y="3.6" fill="#b22234" />
          <rect width="24" height="1.8" y="7.2" fill="#b22234" />
          <rect width="24" height="1.8" y="10.8" fill="#b22234" />
          <rect width="24" height="1.8" y="14.4" fill="#b22234" />
          <rect width="11" height="9.2" fill="#3c3b6e" />
        </>
      )
    case 'GB':
      return (
        <>
          <rect width="24" height="18" fill="#012169" />
          <path d="M0,0 L24,18 M24,0 L0,18" stroke="#ffffff" strokeWidth="3.2" />
          <path d="M0,0 L24,18 M24,0 L0,18" stroke="#c8102e" strokeWidth="1.4" />
          <path d="M12,0 V18 M0,9 H24" stroke="#ffffff" strokeWidth="5" />
          <path d="M12,0 V18 M0,9 H24" stroke="#c8102e" strokeWidth="2.8" />
        </>
      )
    case 'AU':
      return (
        <>
          <rect width="24" height="18" fill="#00008b" />
          <rect width="11" height="9" fill="#012169" />
          <path d="M5.5,0 V9 M0,4.5 H11" stroke="#ffffff" strokeWidth="2.4" />
          <path d="M5.5,0 V9 M0,4.5 H11" stroke="#c8102e" strokeWidth="1.2" />
          <circle cx="17.5" cy="5.5" r="1.2" fill="#ffffff" />
          <circle cx="19.5" cy="11" r="1.2" fill="#ffffff" />
          <circle cx="15" cy="13" r="1.1" fill="#ffffff" />
          <circle cx="6" cy="13.5" r="1.7" fill="#ffffff" />
        </>
      )
    case 'TR':
      return (
        <>
          <rect width="24" height="18" fill="#e30a17" />
          <circle cx="10" cy="9" r="4.2" fill="#ffffff" />
          <circle cx="11.3" cy="9" r="3.4" fill="#e30a17" />
          <circle cx="15" cy="9" r="1.3" fill="#ffffff" />
        </>
      )
    case 'JP':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <circle cx="12" cy="9" r="4.8" fill="#bc002d" />
        </>
      )
    case 'KR':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <circle cx="12" cy="9" r="4.2" fill="#c60c30" />
          <path d="M7.8,9 A4.2,4.2 0 0,0 16.2,9 A2.1,2.1 0 0,1 12,9 A2.1,2.1 0 0,0 7.8,9 Z" fill="#003478" />
        </>
      )
    case 'HK':
      return (
        <>
          <rect width="24" height="18" fill="#de2910" />
          <circle cx="12" cy="9" r="3.8" fill="#ffffff" />
          <circle cx="12" cy="9" r="1.6" fill="#de2910" />
        </>
      )
    case 'CN':
      return (
        <>
          <rect width="24" height="18" fill="#de2910" />
          <polygon points="5.5,3 6.3,5.5 9,5.5 6.8,7 7.6,9.5 5.5,8 3.4,9.5 4.2,7 2,5.5 4.7,5.5" fill="#ffde00" />
        </>
      )
    case 'TW':
      return (
        <>
          <rect width="24" height="18" fill="#fe0000" />
          <rect width="12" height="9" fill="#000095" />
          <circle cx="6" cy="4.5" r="2.3" fill="#ffffff" />
        </>
      )
    case 'VN':
      return (
        <>
          <rect width="24" height="18" fill="#da251d" />
          <polygon points="12,4 13.4,8 17.5,8 14.2,10.4 15.4,14.2 12,11.8 8.6,14.2 9.8,10.4 6.5,8 10.6,8" fill="#ffff00" />
        </>
      )
    case 'CZ':
      return (
        <>
          <rect width="24" height="9" y="0" fill="#ffffff" />
          <rect width="24" height="9" y="9" fill="#d7141a" />
          <polygon points="0,0 11,9 0,18" fill="#11457e" />
        </>
      )
    case 'KZ':
      return (
        <>
          <rect width="24" height="18" fill="#00afca" />
          <circle cx="12" cy="8.5" r="3.2" fill="#fec50c" />
          <rect width="8" height="1.2" x="8" y="13" rx="0.6" fill="#fec50c" />
        </>
      )
    case 'AE':
      return (
        <>
          <rect width="24" height="6" y="0" fill="#00732f" />
          <rect width="24" height="6" y="6" fill="#ffffff" />
          <rect width="24" height="6" y="12" fill="#18181b" />
          <rect width="6" height="18" x="0" fill="#ff0000" />
        </>
      )
    case 'BR':
      return (
        <>
          <rect width="24" height="18" fill="#009c3b" />
          <polygon points="12,2.5 21.5,9 12,15.5 2.5,9" fill="#ffdf00" />
          <circle cx="12" cy="9" r="3.4" fill="#002776" />
        </>
      )
    case 'IL':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <rect width="24" height="2.4" y="2" fill="#0038b8" />
          <rect width="24" height="2.4" y="13.6" fill="#0038b8" />
          <polygon points="12,6.2 14.6,10.8 9.4,10.8" fill="none" stroke="#0038b8" strokeWidth="0.9" />
          <polygon points="12,11.8 14.6,7.2 9.4,7.2" fill="none" stroke="#0038b8" strokeWidth="0.9" />
        </>
      )
    case 'GE':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <rect width="24" height="3.2" y="7.4" fill="#ff0000" />
          <rect width="3.2" height="18" x="10.4" fill="#ff0000" />
          <rect width="2" height="2" x="4" y="3" fill="#ff0000" />
          <rect width="2" height="2" x="18" y="3" fill="#ff0000" />
          <rect width="2" height="2" x="4" y="13" fill="#ff0000" />
          <rect width="2" height="2" x="18" y="13" fill="#ff0000" />
        </>
      )
    case 'GR':
      return (
        <>
          <rect width="24" height="18" fill="#0d5eaf" />
          <rect width="24" height="2" y="2" fill="#ffffff" />
          <rect width="24" height="2" y="6" fill="#ffffff" />
          <rect width="24" height="2" y="10" fill="#ffffff" />
          <rect width="24" height="2" y="14" fill="#ffffff" />
          <rect width="10" height="10" fill="#0d5eaf" />
          <rect width="10" height="2" y="4" fill="#ffffff" />
          <rect width="2" height="10" x="4" fill="#ffffff" />
        </>
      )
    case 'CY':
      return (
        <>
          <rect width="24" height="18" fill="#ffffff" />
          <ellipse cx="12" cy="8.5" rx="5" ry="3" fill="#d57800" />
          <rect width="7" height="1" x="8.5" y="13" rx="0.5" fill="#4e5b31" />
        </>
      )
    case 'TH':
      return (
        <>
          <rect width="24" height="3" y="0" fill="#a51931" />
          <rect width="24" height="3" y="3" fill="#ffffff" />
          <rect width="24" height="6" y="6" fill="#2d2a4a" />
          <rect width="24" height="3" y="12" fill="#ffffff" />
          <rect width="24" height="3" y="15" fill="#a51931" />
        </>
      )
    case 'EU':
      return (
        <>
          <rect width="24" height="18" fill="#003399" />
          <circle cx="12" cy="9" r="5" fill="none" stroke="#ffcc00" strokeWidth="1.2" strokeDasharray="1.3 1.3" />
        </>
      )
    default:
      // Clean dark badge with crisp 2-letter ISO code for rare countries
      return (
        <>
          <rect width="24" height="18" fill="#27272a" />
          <text
            x="12"
            y="12"
            textAnchor="middle"
            fill="#f4f4f6"
            fontSize="8.5"
            fontWeight="700"
            fontFamily="ui-monospace, monospace"
          >
            {code.slice(0, 2)}
          </text>
        </>
      )
  }
}
