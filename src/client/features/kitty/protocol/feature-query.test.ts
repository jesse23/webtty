import { describe, expect, test } from 'bun:test';
import { parseKittyApc } from './apc-command';
import { isFeatureQuery, supportedFeatures } from './feature-query';

const keysOf = (control: string) => parseKittyApc(`G${control}`)?.keys ?? {};

describe('feature queries', () => {
  test('are a=q commands with an e key', () => {
    expect(isFeatureQuery(keysOf('a=q,i=1,e=T'))).toBe(true);
    expect(isFeatureQuery(keysOf('a=q,i=1'))).toBe(false);
    expect(isFeatureQuery(keysOf('a=T,i=1,e=T'))).toBe(false);
  });

  test.each([
    ['e=T,U=1,C=1', ['e=T', 'C=1', 'U=1']],
    ['e=T,f=100,o=z,s=4,v=5,p=3', ['e=T', 'f=100', 's=4', 'v=5', 'o=z', 'p=3']],
    // Defaults, unsupported values and keys of other actions are left out
    ['e=T,f=32,t=f,z=-1,U=0,c=0', ['e=T']],
    ['e=t,U=1,f=24', ['e=t', 'f=24']],
    ['e=q,o=z', ['e=q', 'o=z']],
    ['e=p,U=1,c=4,r=2,P=1', ['e=p', 'c=4', 'r=2', 'U=1']],
    ['e=d,d=I,p=2,x=1', ['e=d', 'd=I', 'p=2']],
    ['e=d,d=R,x=1,y=9', ['e=d', 'd=R', 'x=1', 'y=9']],
    ['e=d,d=z,z=1', ['e=d']],
    // Animation is not supported: not even e is reported
    ['e=f,r=1', []],
  ])('%s is answered with %p', (query, expected) => {
    expect(supportedFeatures(keysOf(`a=q,i=1,${query}`))).toEqual(expected);
  });
});
