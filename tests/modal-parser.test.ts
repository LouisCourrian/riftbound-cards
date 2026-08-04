import { describe, expect, it } from 'vitest';
import { splitDomains, stripImageQuery } from '../src/scrape/modal-parser.js';

describe('splitDomains', () => {
  it('keeps every symbol printed in the frame, in order', () => {
    // "Loose Cannon" (ogn-251-298) renders two <p> under the Domain label.
    expect(splitDomains(['Fury', 'Chaos'])).toEqual(['Fury', 'Chaos']);
  });

  it('handles the mono-domain case', () => {
    expect(splitDomains(['Calm'])).toEqual(['Calm']);
  });

  it('splits a single comma-separated <p> too', () => {
    expect(splitDomains(['Fury, Chaos'])).toEqual(['Fury', 'Chaos']);
  });

  it('drops blanks and duplicates', () => {
    expect(splitDomains(['Fury', '  ', 'Fury', 'Chaos'])).toEqual(['Fury', 'Chaos']);
  });

  it('returns an empty list when the panel has no Domain rows', () => {
    expect(splitDomains([])).toEqual([]);
  });
});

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
