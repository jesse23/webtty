// What a hostile file may hold (test support, ADR 079): questions with text that a shell would
// run, and Kitty clipboard packets at and over their limits.

/** Text that the shell would run. Each way of asking carries it where the sender may write. */
export const EVIL = '$(evil)`evil`|evil';
const HEX = Buffer.from(EVIL).toString('hex');
const B64 = Buffer.from(EVIL).toString('base64');
const ST = '\x1b\\';
/** The same text as an answer may carry it. */
export const FORMS = [EVIL, HEX, HEX.toUpperCase(), B64];

/** Every question that an engine knows, each with the text in all its fields. */
export const QUESTIONS: Record<string, string> = {
  'titles, and the report of them': `\x1b]0;${EVIL}\x07\x1b]1;${EVIL}\x07\x1b]2;${EVIL}\x07\x1b[20t\x1b[21t\x1b[22t\x1b[23t`,
  'the folder': `\x1b]7;file://${EVIL}/${EVIL}\x07`,
  'a link': `\x1b]8;id=${EVIL};${EVIL}\x07x\x1b]8;;\x07`,
  'palette colours': `\x1b]4;${EVIL};?\x07\x1b]4;1;${EVIL}\x07\x1b]4;1;?;${EVIL};?\x07\x1b]5;${EVIL};?\x07`,
  'dynamic colours': `\x1b]10;${EVIL}\x07\x1b]10;?;${EVIL};?\x07\x1b]17;?\x07\x1b]104;${EVIL}\x07`,
  'Kitty colours': `\x1b]21;${EVIL}=?;foreground=${EVIL};cursor=?;foreground=?\x07`,
  'the pointer': `\x1b]22;${EVIL}\x07\x1b]22;?${EVIL}\x07\x1b]22;?__current__,${EVIL}\x07`,
  'the font': `\x1b]50;${EVIL}\x07\x1b]50;?${EVIL}\x07\x1b]50;?\x07`,
  'OSC 52 reads': `\x1b]52;c;${B64}\x07\x1b]52;c;?\x07\x1b]52;${EVIL};?\x07\x1b]52;p;?\x07`,
  'text sizes': `\x1b]66;s=${EVIL};${EVIL}\x07`,
  'drag and drop': `\x1b]72;t=q:i=${EVIL};${EVIL}${ST}\x1b]72;t=a:x=${EVIL};${B64}${ST}`,
  'Kitty notifications': `\x1b]99;i=${EVIL}:p=?;${ST}\x1b]99;i=a:a=report:p=body;${EVIL}${ST}\x1b]99;i=${EVIL}:p=alive;${ST}`,
  notifications: `\x1b]9;${EVIL}\x07\x1b]777;notify;${EVIL};${EVIL}\x07`,
  'prompt marks': `\x1b]133;A;${EVIL}\x07\x1b]133;D;${EVIL}\x07`,
  iTerm2: `\x1b]1337;ReportVariable=${B64}\x07\x1b]1337;ReportCellSize\x07\x1b]1337;Capabilities\x07\x1b]1337;SetMark=${EVIL}\x07\x1b]1337;RequestUpload=${EVIL}\x07`,
  contexts: `\x1b]3008;start=${EVIL};type=${EVIL}${ST}`,
  'OSC 5522': `\x1b]5522;type=read:id=${EVIL}:name=${B64}:pw=${B64};${B64}${ST}\x1b]5522;type=write:id=${EVIL}:${EVIL}=${EVIL};${ST}\x1b]5522;type=wdata:id=${EVIL}:mime=${EVIL};${EVIL}${ST}`,
  'program status': `\x1b]7501;?\x07\x1b]7501;?${EVIL}\x07\x1b]7501;state=${EVIL}:title=${B64};${EVIL}\x07`,
  'unknown OSC': `\x1b]4242;${EVIL}\x07\x1b]${EVIL}\x07`,
  XTGETTCAP: `\x1bP+q${HEX}${ST}\x1bP+q544E;${HEX};436F;544e${ST}\x1bP+q${EVIL}${ST}`,
  DECRQSS: `\x1bP$q${EVIL}${ST}\x1bP$qm${EVIL}${ST}\x1bP$qr${ST}\x1bP$qs${ST}\x1bP$q q${ST}\x1bP$q"p${ST}`,
  'other DCS': `\x1bP${EVIL}${ST}\x1bP1000p${EVIL}\r\n%exit ${EVIL}\r\n${ST}\x1bP>|${EVIL}${ST}\x1bP!|${HEX}${ST}\x1bPq${EVIL}${ST}`,
  'Kitty images': `\x1b_Gi=1,a=${EVIL};${EVIL}${ST}\x1b_Gi=${EVIL},a=q;AAAA${ST}\x1b_Gi=1,a=t,t=f;${B64}${ST}\x1b_Gi=2,a=p,I=3;${EVIL}${ST}`,
  glyphs: `\x1b_25a1;s${ST}\x1b_25a1;q;cp=${EVIL}${ST}\x1b_25a1;q;cp=e000;${EVIL}${ST}\x1b_25a1;r;cp=e000;fmt=${EVIL};${B64}${ST}`,
  'other strings': `\x1b^${EVIL}${ST}\x1bX${EVIL}${ST}\x1b_${EVIL}${ST}`,
  'attributes and reports': `${EVIL}\x1b[c\x1b[>c\x1b[=c\x1bZ\x05\x1b[>q\x1b[5n\x1b[6n\x1b[?6n\x1b[?15n\x1b[?25n\x1b[?26n\x1b[?55n\x1b[?62n\x1b[?63;1n\x1b[?75n\x1b[?996n\x1b[x`,
  'modes and sizes': `\x1b[4$p\x1b[?25$p\x1b[?4242$p\x1b[?5522$p\x1b[?9001$p\x1b[14t\x1b[16t\x1b[18t\x1b[19t\x1b[?2048h\x1b[?u\x1b[?4m\x1b[?1;1;0S\x1b[1;1;1;1;5;9*y`,
};

const osc = (metadata: string, payload?: string) =>
  `\x1b]5522;${metadata}${payload === undefined ? '' : `;${payload}`}\x1b\\`;
const b64 = (text: string) => Buffer.from(text).toString('base64');
/** `text/plain` as a packet names it. */
export const TEXT = b64('text/plain');
/** One piece of `length` characters of base64. */
const piece = (length: number) =>
  osc(`type=wdata:mime=${TEXT}`, 'QUJD'.repeat(length / 4 + 1).slice(0, length));
const data = (mime: string, text = '') => osc(`type=wdata:mime=${b64(mime)}`, b64(text));
const aliases = (target: string, names: string) =>
  osc(`type=walias:mime=${b64(target)}`, b64(names));
const many = (count: number, one: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => one(i));
const write = (...packets: string[]) => [osc('type=write:id=w'), ...packets, osc('type=wdata')];

/** Kitty clipboard packets (OSC 5522), one write for each of a list. */
export const WRITES: Record<string, string[]> = {
  'a text': [osc('type=write'), osc(`type=wdata:mime=${TEXT}`, b64('hello')), osc('type=wdata')],
  'a text in two pieces, with an id': [
    osc('type=write:id=a1'),
    osc(`type=wdata:mime=${TEXT}`, b64('héllo ')),
    osc(`type=wdata:mime=${TEXT}`, b64('wörld')),
    osc('type=wdata'),
  ],
  'no text among the types': [
    osc('type=write'),
    osc(`type=wdata:mime=${b64('image/png')}`, b64('x')),
    osc('type=wdata'),
  ],
  'the primary selection': [
    osc('type=write:loc=primary'),
    osc(`type=wdata:mime=${TEXT}`, b64('p')),
    osc('type=wdata'),
  ],
  'data without a write': [osc(`type=wdata:mime=${TEXT}`, b64('x')), osc('type=wdata')],
  'a write of nothing': [osc('type=write'), osc('type=wdata')],
  'base64 that is none': [osc('type=write'), osc(`type=wdata:mime=${TEXT}`, '!!!')],
  'a read': [osc('type=read', b64('text/plain'))],
  'an unpadded end': write(osc(`type=wdata:mime=${TEXT}`, 'aGk')),
  'base64 cut inside a group': write(
    osc(`type=wdata:mime=${TEXT}`, 'aG'),
    osc(`type=wdata:mime=${TEXT}`, 'k='),
  ),
  'another type while a group is open': write(
    osc(`type=wdata:mime=${TEXT}`, 'aG'),
    data('text/html', 'x'),
  ),
  'a type that comes back starts again': write(
    data('text/plain', 'old'),
    data('text/html', 'x'),
    data('text/plain', 'new'),
  ),
  'an alias for text': write(data('a/b', 'x'), aliases('a/b', 'text/plain other')),
  'an alias for a type without data': write(data('a/b', 'x'), aliases('c/d', 'text/plain')),
  'an alias without a target': write(osc('type=walias', b64('text/plain'))),
  'an alias that is no base64': write(osc(`type=walias:mime=${TEXT}`, '!')),
  'a MIME name of 256 characters': write(data('m'.repeat(256), 'x'), data('text/plain', 'y')),
  'a MIME name of 257 characters': write(data('m'.repeat(257), 'x'), data('text/plain', 'y')),
  'a MIME name that is no base64': write(osc('type=wdata:mime=!!', b64('x'))),
  'a MIME name that is no UTF-8': write(osc('type=wdata:mime=/w==', b64('x'))),
  'text after 63 types': write(...many(63, (i) => data(`t/${i}`)), data('text/plain', 'x')),
  'text after 64 types': write(...many(64, (i) => data(`t/${i}`)), data('text/plain', 'x')),
  'text after 64 aliases': write(
    data('a/b', 'x'),
    aliases('a/b', many(64, (i) => `n/${i}`).join(' ')),
    aliases('a/b', 'text/plain'),
  ),
  'a name too long for a prompt': [
    osc(`type=write:name=${b64('n'.repeat(257))}`),
    osc('type=wdata'),
  ],
  'a long password': [osc(`type=write:pw=${b64('p'.repeat(200))}`), osc('type=wdata')],
  'a read whose payload is no base64': [osc('type=read', '!!')],
  'a read whose payload is no UTF-8': [osc('type=read', '/w==')],
  'a write in place of an open one': [
    osc('type=write:id=first'),
    data('text/plain', 'a'),
    ...write(data('text/plain', 'b')),
  ],
  'a piece of 16,383 characters': write(piece(16_383)),
  'a piece of 16,384 characters': write(piece(16_384)),
  'a piece of 1 MB': write(piece(1 << 20)),
  'long pieces that end inside a group': write(
    piece(20_001),
    osc(`type=wdata:mime=${TEXT}`, 'UJD'),
  ),
  'a long piece that is no base64': write(osc(`type=wdata:mime=${TEXT}`, `${'A'.repeat(20_000)}!`)),
  'a long piece broken off by CAN': write(piece(20_000).replace('\x1b\\', '\x18')),
  'a long piece ended by another sequence': write(piece(20_000).replace('\x1b\\', '\x1b[1m')),
  'long metadata': write(
    osc(`type=wdata:x=${'y'.repeat(15_000)}:mime=${TEXT}`, 'QUJD'.repeat(9000)),
  ),
  'a long list of aliases': write(
    data('a/b', 'x'),
    aliases('a/b', `${'n '.repeat(20_000)}text/plain`),
  ),
};

/** Ids as a hostile file may hold them: what comes back is typed at the prompt. */
export const IDS = {
  'a command substitution': 'a$(touch$IFS$9x)b',
  'backticks, a pipe, a space and quotes': '`x`|y z\'"<>&*!',
  'every character that may stay': 'azAZ09-_+.',
  'nothing that may stay': '$()',
  'letters that are not ASCII': 'aéß世b',
  '512 characters': 'i'.repeat(512),
  '513 characters': 'i'.repeat(513),
  '600 characters, every other one bad': 'i$'.repeat(600),
};

/** Packets that are answered with their id. */
export const ID_ASKS: Record<string, (id: string) => string> = {
  'a read': (id) => osc(`type=read:id=${id}`),
  'a write that ends well': (id) => osc(`type=write:id=${id}`) + osc('type=wdata'),
  'a write that ends badly': (id) =>
    osc(`type=write:id=${id}`) + osc(`type=wdata:mime=${TEXT}`, '!'),
};
