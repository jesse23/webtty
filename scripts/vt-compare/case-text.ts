// The output that the cases are asked about (constants, ADR 079).

export const PARAGRAPH = [
  'The quick (brown) fox-jumps over "the lazy" dog: foo_bar/baz.txt http://a.b/c?d=e end',
  '  indented line   ',
  '',
  '한국어 世界 word',
  '',
].join('\r\n');
export const LINES = Array.from({ length: 60 }, (_, i) => `line ${i} Foo bar ${i % 7} baz`).join(
  '\r\n',
);
export const PROMPT = '\x1b]133;A\x07$ \x1b]133;B\x07';
export const command = (typed: string, output: string) =>
  `${PROMPT}${typed}\r\n\x1b]133;C\x07${output}\x1b]133;D;0\x07`;
export const SESSION = command('ls', 'a\r\nb\r\n') + command('pwd', '/home\r\n') + PROMPT;
