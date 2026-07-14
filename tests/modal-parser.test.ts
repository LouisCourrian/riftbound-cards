import { describe, expect, it } from 'vitest';
import { stripImageQuery } from '../src/scrape/modal-parser.js';

describe('stripImageQuery', () => {
  it('drops the CMS resize query string to get the full-size URL', () => {
    const full = 'https://cmsassets.rgpub.io/sanity/images/dsfx7636/game_data_live/33df1c56-744x1039.png';
    const sized = `${full}?accountingTag=RB&auto=format&fit=fill&q=80&w=444`;
    expect(stripImageQuery(sized)).toBe(full);
  });

  it('leaves URLs without a query string alone', () => {
    const url = 'https://example.com/a.png';
    expect(stripImageQuery(url)).toBe(url);
  });

  it('passes null / undefined / empty through as null', () => {
    expect(stripImageQuery(null)).toBeNull();
    expect(stripImageQuery(undefined)).toBeNull();
    expect(stripImageQuery('')).toBeNull();
  });
});
