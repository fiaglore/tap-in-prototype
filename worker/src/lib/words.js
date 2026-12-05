// The visit word: what a resident gives a visitor instead of a code or a link.
//
//  - A word belongs to one visit and is matched inside one house, which is what makes a short word safe: a guess has to be right
//    for the house the guard types, and wrong tries lock the house (see residence-visits.js).
//  - Only HMAC(pepper, "visitword|<house>|<word>") is used to match. The resident's app can show the word back, so a copy is kept
//    sealed (AES-GCM, key derived from the pepper and the visit id) and erased when the visit ends. No route hands a word to
//    security or to a manager.
//  - A resident can take a suggestion or type their own. Custom words follow rules, below.
import { HttpError, base64url, hmacHex, randomBytes, randomInt, safeEqual } from './util.js';

export const MIN_WORD_LETTERS = 6;
export const MAX_WORD_LETTERS = 20;

// Easy to say and hear, different from each other, nothing rude, no names, no brands. All at least six letters.
const FIRST = `lantern harbour meadow pelican orchard thunder saffron cobalt tangent velvet whistle anchor bamboo cactus dolphin
eclipse falcon garnet hammock iceberg jasmine kettle lagoon magnet nutmeg ostrich paprika quartz rocket sunrise
umbrella violet walnut yonder zephyr balloon biscuit blossom bonfire bracket buffalo cabinet caramel carousel cashew
chimney cinnamon clover coconut compass copper cottage cricket crystal cypress dagger desert diamond donkey dragon
drizzle emerald fabric feather ferret fiddle fireside flannel forest fountain freckle galaxy ginger glacier glimmer
goblet granite gravel harvest hickory horizon indigo island jacket jigsaw juniper kitten ladder lavender lighthouse
locket marble marigold meteor mermaid mirror monsoon mustard napkin needle nickel noodle oatmeal orange oyster paddle
pancake parrot peanut pebble pepper pigeon pillow pineapple planet plumage pocket pollen pomelo popcorn puzzle pyramid
quiver rabbit radish raisin ribbon rooster saddle sailor salmon sapphire satchel scarlet seagull shadow shelter silver
sketch skyline slipper sparrow spindle spiral sponge squirrel stardust sticker strawberry sundial sunflower swallow
sweater teapot thimble thistle ticket timber tomato trumpet tunnel turnip turtle twilight vanilla vessel village
walrus wardrobe waterfall whisper willow window winter wizard wombat yogurt zigzag`.split(/\s+/).filter(Boolean);

// More words, so the suggestions last longer when many residents invite visitors each day.
const MORE = `giraffe leopard cheetah gazelle antelope panther penguin flamingo peacock pheasant starling kestrel osprey condor toucan parakeet
canary cardinal hedgehog badger beaver weasel marmot gopher lizard iguana tortoise seahorse starfish lobster mussel shrimp sardine
herring mackerel catfish tilapia grouper snapper acacia baobab banyan mahogany orchid hibiscus daffodil bluebell camellia magnolia
gardenia begonia petunia azalea papaya lychee banana cherry apricot almond hazelnut chestnut pumpkin cabbage carrot cucumber
spinach parsley butter cookie muffin waffle pretzel sandwich porridge pudding custard sherbet blanket cushion curtain bucket
basket hammer wrench pulley saucer teacup spatula candle pencil eraser marker telescope valley canyon volcano prairie plateau
savanna tundra garden pasture hillside riverbank seashore sunset rainbow breeze blizzard nebula aurora zenith equinox crimson
turquoise amethyst harmony melody rhythm chorus anthem ballad lullaby voyage journey shipyard beacon signal trolley tractor
carriage rickshaw cruiser sailboat steamer solstice skylight rooftop balcony veranda courtyard cobblestone staircase hallway
pavilion gazebo campfire marshmallow toffee nougat truffle praline brownie cupcake pastry croissant baguette cereal granola
honeycomb sunbeam moonlight starlight daylight firefly ladybird butterfly dragonfly bumblebee grasshopper caterpillar chameleon
armadillo kangaroo platypus wallaby alpaca reindeer mongoose meerkat pangolin albatross kittiwake cormorant mallard wigeon
nightingale blackbird skylark hornbill`.split(/\s+/).filter(Boolean);

export const SUGGESTED_WORDS = [...FIRST, ...MORE];

// Words people guess first, and words that belong to the gate itself. A visitor who knows a house's name for "visitor" must not be
// able to walk in with it. Not exhaustive; the lock after three wrong tries is what stops guessing. Checked after normalising.
export const COMMON_WORDS = new Set(`password passwords letmein welcome hello1 abcdef abcdefg qwerty qwertyui asdfgh zxcvbn secret secrets please thanks thankyou
visitor visitors guest guests delivery deliveries contractor contractors security gateman gatekeeper estate estates resident residents
manager houses house flat flats apartment landlord tenant member family friends friend brother sister mother father daughter cousin uncle
auntie aunty grandma grandpa driver driving office worker workers plumber plumbing electrician carpenter cleaner cleaners housekeeper
cooking dinner lunch breakfast pizza parcel package packages courier dispatch rider bikeman monday tuesday wednesday thursday friday
saturday sunday weekend january february march april august september october november december morning evening afternoon tonight tomorrow
yesterday nigeria nigerian lagos abuja ibadan kaduna kano portharcourt enugu jesus allah blessed blessing church mosque birthday
wedding party people through little school before between should always another because without nothing something someone everything
anything really together friendly beautiful awesome amazing number numbers number1 admin administrator system testing sample example
default random anyone anybody nobody everybody entrance gateway outside inside enter entering access allowed permit permitted allow
open opened opening closed close closing locked unlock unlocked verify verified valid invalid correct wrong answer question
yes please okay pretty simple normal general special perfect better bigger smaller second minute hours month yearly weekly daily
online mobile phone phones camera picture pictures photo photos music dancing football soccer arsenal chelsea liverpool barcelona
madrid manutd`.split(/\s+/).filter(Boolean));

// Lower case, accents removed, only letters kept ("Lan-tern ", "LANTERN" and "lántern" are one word). Used for a word a resident
// types and for what a guard types, so both sides agree.
export function normaliseWord(raw) {
  return String(raw ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
}

// Throws a 400 saying why a custom word is refused, or returns the normalised word.
export function checkCustomWord(raw) {
  const original = String(raw ?? '').trim();
  const w = normaliseWord(original);
  if (!w) throw new HttpError(400, 'word_invalid', 'Use letters only.');
  if (w.length < MIN_WORD_LETTERS) throw new HttpError(400, 'word_too_short', `Use at least ${MIN_WORD_LETTERS} letters.`);
  if (w.length > MAX_WORD_LETTERS) throw new HttpError(400, 'word_too_long', `Use at most ${MAX_WORD_LETTERS} letters.`);
  if (/^(.)\1+$/.test(w) || 'abcdefghijklmnopqrstuvwxyz'.includes(w) || 'zyxwvutsrqponmlkjihgfedcba'.includes(w) || 'qwertyuiopasdfghjklzxcvbnm'.includes(w)) {
    throw new HttpError(400, 'word_too_common', 'That is too easy to guess. Choose another word.');
  }
  if (COMMON_WORDS.has(w)) throw new HttpError(400, 'word_too_common', 'That is too common and easy to guess. Choose another word.');
  return w;
}

// n different suggestions, none in `taken` (a Set of normalised words already in use in the house).
export function pickSuggestions(n, taken = new Set()) {
  const pool = SUGGESTED_WORDS.filter((w) => !taken.has(w));
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(randomInt(pool.length), 1)[0]);
  return out;
}

// The house-free hash that makes a word unique across every estate (see migration 0027).
export const wordKey = (env, word) => hmacHex(env.SECRET_PEPPER, `visitwordkey|${normaliseWord(word)}`);

// A suggestion made of two suggested words run together ("lantern" + "meadow" = "lanternmeadow"). Used only when every single
// word is already taken, which gives hundreds of thousands more combinations. Short words only, so it stays easy to say.
export function compoundSuggestion() {
  const short = SUGGESTED_WORDS.filter((w) => w.length <= 7);
  const a = short[randomInt(short.length)];
  let b = short[randomInt(short.length)];
  while (b === a) b = short[randomInt(short.length)];
  return a + b;
}

export const wordHash = (env, unitId, word) => hmacHex(env.SECRET_PEPPER, `visitword|${unitId}|${normaliseWord(word)}`);

// ---- the resident's own copy, sealed ----
async function sealKey(env, visitId) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`visitword-seal|${env.SECRET_PEPPER}|${visitId}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function sealWord(env, visitId, word) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env, visitId), new TextEncoder().encode(word)));
  return b64(iv) + '.' + b64(ct);
}
export async function openWord(env, visitId, sealed) {
  if (!sealed) return null;
  try {
    const [iv, ct] = String(sealed).split('.');
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await sealKey(env, visitId), unb64(ct)));
  } catch { return null; }
}

// ---- the gate's ticket ----
// A valid check gives the guard's phone a short-lived ticket naming that visit and that guard. Letting someone in needs the ticket,
// so nobody can be admitted on a visit whose word was never checked. It carries no word.
export const TICKET_SEC = 300;
export async function makeTicket(env, { visitId, guardId, estateId, exp }) {
  const body = [visitId, guardId, estateId, exp].join('.');
  return base64url(new TextEncoder().encode(body)) + '.' + (await hmacHex(env.SECRET_PEPPER, 'gateticket|' + body)).slice(0, 32);
}
export async function readTicket(env, ticket, now) {
  const [b, mac] = String(ticket ?? '').split('.');
  if (!b || !mac || b.length > 200) return null;
  let body;
  try { body = new TextDecoder().decode(Uint8Array.from(atob(b.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); } catch { return null; }
  const want = (await hmacHex(env.SECRET_PEPPER, 'gateticket|' + body)).slice(0, 32);
  if (!safeEqual(want, mac)) return null;
  const [visitId, guardId, estateId, exp] = body.split('.');
  if (!visitId || Number(exp) < now) return null;
  return { visitId, guardId, estateId, exp: Number(exp) };
}
