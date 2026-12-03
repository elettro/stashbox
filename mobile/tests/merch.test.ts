import { describe, expect, it } from 'vitest';
import { merchQuery } from '../src/components/NowPlaying';

describe('merchQuery', () => {
  it('uses the song shop link search term, else the title', () => {
    expect(merchQuery({ shopUrl: 'https://stashbox.ai/search?q=Dirty+Bird', title: 'x' })).toBe('Dirty Bird');
    expect(merchQuery({ shopUrl: "https://stashbox.ai/search?q=I'm+Waiting", title: 'x' })).toBe("I'm Waiting");
    expect(merchQuery({ shopUrl: 'https://stashbox.ai/search?q=drinking+fire&options%5Bprefix%5D=last', title: 'x' })).toBe('drinking fire');
    expect(merchQuery({ shopUrl: '', title: 'Sun Ra' })).toBe('Sun Ra');
  });
});

import { handlesFromSearchPage } from '../src/lib/shop';

describe('handlesFromSearchPage', () => {
  it('reads product links from the main results, in order, once each', () => {
    const html = '<header><a href="/products/nav-item">x</a></header><main><a href="/products/sun-ra-tee?variant=1">a</a><a href="/collections/all/products/hoodie-2">b</a><a href="/products/sun-ra-tee">c</a></main><footer><a href="/products/foot">f</a></footer>';
    expect(handlesFromSearchPage(html)).toEqual(['sun-ra-tee', 'hoodie-2']);
  });
});
