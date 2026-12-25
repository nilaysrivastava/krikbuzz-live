import type { Ball } from './match.ts';

/**
 * Commentary in Hindi, made on the phone. The lines were written by an AI ahead of time, like the
 * English bank, and hold no facts. The gaps are filled from the ball.
 *
 * They are worded so that no verb has to agree with a player, because we do not know anyone's
 * gender from a name.
 */
const LINES = {
  dot: [
    '{bowler} की कसी हुई गेंद, कोई रन नहीं।',
    '{batter} ने {zone} की ओर खेला, लेकिन रन नहीं मिला।',
    'संभलकर खेला {batter} ने। कोई रन नहीं।',
    'गेंद सीधे {zone} पर खड़े फ़ील्डर के पास। रन का कोई मौक़ा नहीं।',
    'अच्छी गेंद, अच्छा बचाव। {batter} को इंतज़ार करना होगा।',
    '{bowler} ने {batter} को बाँधकर रखा है।',
    'इस गेंद पर कुछ नहीं। {zone} पर फ़ील्डर मुस्तैद।',
    '{batter} ने गेंद को पूरा सम्मान दिया। रन नहीं।',
    'दबाव बनाती हुई गेंद। {bowler} की तारीफ़ करनी होगी।',
    'रन की तलाश थी, पर {zone} में जगह नहीं मिली।',
  ],
  one: [
    '{batter} ने {zone} की ओर धकेला और एक रन चुरा लिया।',
    'आसान सा एक रन, {zone} की दिशा में।',
    'हल्के हाथों से {zone} की तरफ़, और एक रन पूरा।',
    '{batter} की समझदारी। तेज़ दौड़ और एक रन।',
    'स्ट्राइक बदली गई। {zone} की ओर एक रन।',
    'सिंगल! {batter} ने {zone} में ख़ाली जगह ढूँढ ली।',
    'एक रन और जुड़ा। स्कोर चलता रहे।',
    '{bowler} की गेंद पर {zone} की ओर एक रन।',
    'छोटा सा पुश, और {batter} के खाते में एक रन।',
    'जोखिम कोई नहीं, रन एक। {zone} की ओर।',
  ],
  two: [
    '{zone} की ओर अच्छा शॉट, और दो रन पूरे।',
    'दो रन! {batter} ने {zone} में गैप ढूँढ लिया।',
    'तेज़ दौड़, शानदार तालमेल और दो रन।',
    '{zone} में गेंद रुकी, तब तक दो रन बन चुके थे।',
  ],
  three: [
    'तीन रन! {zone} की ओर बढ़िया शॉट और ज़बरदस्त दौड़।',
    'गेंद सीमा रेखा से पहले रुकी, लेकिन तीन रन मिल गए।',
  ],
  four: [
    'चौका! {batter} ने {zone} की ओर क्या शॉट लगाया है!',
    'और ये चार रन! {zone} पर किसी के पास कोई मौक़ा नहीं।',
    'बेहतरीन टाइमिंग! {zone} से होकर गेंद सीमा रेखा के पार। चार रन।',
    'चौका! {bowler} की गेंद को पूरी सज़ा मिली।',
    '{batter} के बल्ले से चौका, गोली की रफ़्तार से।',
    'गैप ढूँढा और चौका जड़ दिया! {batter} का कमाल।',
    'वाह! {batter} का चौका। आँखों को सुकून देने वाला शॉट।',
  ],
  six: [
    'छक्का! {batter} ने गेंद को {distance} दूर पहुँचा दिया!',
    'और ये गई गेंद {zone} के ऊपर से! छक्का!',
    'आसमान छूता हुआ छक्का! {batter} का कमाल।',
    'बड़ा, बहुत बड़ा छक्का! पूरे {distance} का।',
    '{bowler} की गेंद सीधे दर्शकों के बीच! छक्का!',
    'क्या प्रहार है! {batter} के बल्ले से पूरे छह रन।',
  ],
  wide: ['वाइड! {bowler} की दिशा भटक गई।', 'गेंद बहुत दूर थी। वाइड।', 'वाइड के रूप में एक अतिरिक्त रन।'],
  wides: ['वाइड, और गेंद सबके पार निकल गई! कुल {runs} रन।'],
  noball: ['नो बॉल! अगली गेंद फ़्री हिट होगी।', '{bowler} का पैर रेखा से आगे। नो बॉल!'],
  noballRuns: ['नो बॉल, और उस पर भी रन! कुल {runs} रन, और फ़्री हिट अभी बाक़ी है।'],
  bye: ['न बल्ला लगा, न दस्ताना। बाई का एक रन।'],
  byes: ['गेंद सबको चकमा दे गई। बाई के {runs} रन।'],
  legbye: ['पैड से लगकर गेंद निकली। लेग बाई का एक रन।', '{batter} के पैड से लेग बाई का एक रन।'],
  bowled: [
    'बोल्ड! {bowler} ने {out} की गिल्लियाँ बिखेर दीं!',
    'क्लीन बोल्ड! {out} के पास इस गेंद का कोई जवाब नहीं था।',
    'स्टंप उखड़ गए! {out} आउट, {bowler} को विकेट।',
  ],
  lbw: ['एलबीडब्ल्यू! {out} विकेट के ठीक सामने।', 'ज़ोरदार अपील, और उँगली उठ गई! {out} एलबीडब्ल्यू आउट।'],
  caught: [
    'कैच आउट! {fielder} ने {out} का कैच लपक लिया।',
    'गेंद हवा में, और {fielder} ने कोई ग़लती नहीं की! {out} आउट।',
    'बड़े शॉट की कोशिश, पर गेंद {zone} पर {fielder} के हाथों में। {out} आउट।',
    '{bowler} को विकेट! {out} का कैच {fielder} के नाम।',
  ],
  caughtAndBowled: ['अपनी ही गेंद पर कैच! {bowler} ने {out} की पारी ख़त्म की।'],
  stumped: ['स्टंप आउट! {fielder} की बिजली जैसी फुर्ती, और {out} आउट।'],
  runout: ['रन आउट! {fielder} का सटीक थ्रो, और {out} क्रीज़ से बाहर।', 'ग़लतफ़हमी, और {out} रन आउट!'],
} as const;

const NAMES: Record<string, string> = {
  'comets-1': 'विहान कुलकर्णी',
  'comets-2': 'रेहान मिर्ज़ा',
  'comets-3': 'आरुष नांबियार',
  'comets-4': 'तेजस भोंसले',
  'comets-5': 'ज़ुबिन कॉन्ट्रैक्टर',
  'comets-6': 'देवराज सोलंकी',
  'comets-7': 'ईशान ताम्हणे',
  'comets-8': 'फ़रहान क़ाज़ी',
  'comets-9': 'निखिल गौड़ा',
  'comets-10': 'समर ढिल्लों',
  'comets-11': 'यश पेडणेकर',
  'tuskers-1': 'अनिकेत सरकार',
  'tuskers-2': 'रोहन डिकोस्टा',
  'tuskers-3': 'कबीर अहलूवालिया',
  'tuskers-4': 'शौर्य राठौड़',
  'tuskers-5': 'मानव अयंगर',
  'tuskers-6': 'अर्णव लाहिड़ी',
  'tuskers-7': 'जय ठक्कर',
  'tuskers-8': 'इमाद लोधी',
  'tuskers-9': 'प्रणव ऊम्मेन',
  'tuskers-10': 'हरकीरत बैंस',
  'tuskers-11': 'लव महतो',
};
const TEAMS: Record<string, string> = { comets: 'डेक्कन कॉमेट्स', tuskers: 'बंगाल टस्कर्स' };
const ZONES: Record<string, string> = {
  'long off': 'लॉन्ग ऑफ़',
  'extra cover': 'एक्स्ट्रा कवर',
  cover: 'कवर',
  point: 'पॉइंट',
  'backward point': 'बैकवर्ड पॉइंट',
  'third man': 'थर्ड मैन',
  'fine leg': 'फ़ाइन लेग',
  'backward square leg': 'बैकवर्ड स्क्वेयर लेग',
  'square leg': 'स्क्वेयर लेग',
  midwicket: 'मिडविकेट',
  'long on': 'लॉन्ग ऑन',
};

function kindOf({ wicket, extras, runsBat, runs, bowler }: Ball): keyof typeof LINES {
  if (wicket?.kind === 'caught' && wicket.fielder?.id === bowler.id) return 'caughtAndBowled';
  if (wicket) return wicket.kind;
  if (extras?.type === 'wide') return runs > 1 ? 'wides' : 'wide';
  if (extras?.type === 'noball') return runsBat > 0 ? 'noballRuns' : 'noball';
  if (extras?.type === 'bye') return runs > 1 ? 'byes' : 'bye';
  if (extras) return 'legbye';
  return (['dot', 'one', 'two', 'three', 'four', 'four', 'six'] as const)[runsBat] ?? 'dot';
}

/** The line for a ball. The same ball always gets the same one. */
export function hindiLine(ball: Ball): string {
  const { batter, bowler, wicket, shot, runs, seq } = ball;
  const gaps: Record<string, string | undefined> = {
    batter: NAMES[batter.id],
    bowler: NAMES[bowler.id],
    out: wicket ? NAMES[wicket.batter.id] : undefined,
    fielder: wicket?.fielder ? NAMES[wicket.fielder.id] : undefined,
    zone: shot ? ZONES[shot.zone] : undefined,
    distance: shot ? `${shot.distance} मीटर` : undefined,
    runs: String(runs),
  };
  const lines: readonly string[] = LINES[kindOf(ball)];
  for (let tries = 0; tries < lines.length; tries++) {
    const line = lines[(seq + tries) % lines.length] ?? '';
    const names = [...line.matchAll(/\{(\w+)\}/g)].map(([, name]) => name ?? '');
    if (names.every((name) => gaps[name])) {
      return line.replace(/\{(\w+)\}/g, (_, name: string) => gaps[name] ?? '');
    }
  }
  return '';
}

/** The score, to be read aloud. */
export function hindiScore(score: {
  teamId: string;
  over: string;
  overEnded: boolean;
  runs: number;
  wickets: number;
  needed: { runs: number; balls: number } | null;
}): string {
  const { teamId, over, overEnded, runs, wickets, needed } = score;
  const team = TEAMS[teamId] ?? '';
  const base = overEnded
    ? `ओवर ${over} समाप्त। ${team}, ${runs} रन, ${wickets} विकेट।`
    : `${team}, ${over} ओवर में ${runs} रन, ${wickets} विकेट।`;
  if (!needed || needed.runs <= 0) return base;
  return `${base} जीत के लिए ${needed.balls} गेंदों में ${needed.runs} रन चाहिए।`;
}
