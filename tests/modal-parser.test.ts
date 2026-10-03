import { describe, expect, it } from 'vitest';
import {
  extractAbilityFromAlt,
  extractCardTypesFromAlt,
  resolveCardTypeLabels,
  splitDomains,
  stripImageQuery,
} from '../src/scrape/modal-parser.js';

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

describe('extractAbilityFromAlt', () => {
  it('cuts the ability after the full name', () => {
    const alt =
      "Riftbound Unit: Sona, Harmonious. At the end of your turn, if I'm at a battlefield, ready up to 4 friendly runes.";
    expect(extractAbilityFromAlt(alt, 'Sona, Harmonious')).toBe(
      "At the end of your turn, if I'm at a battlefield, ready up to 4 friendly runes.",
    );
  });

  it('does not cut at a period inside the name', () => {
    // ogn-109-298 — used to come out as "Mundo, Expert. My Might is …".
    const alt =
      'Riftbound Unit: Dr. Mundo, Expert. My Might is increased by the number of cards in your trash.\nAt the start of your Beginning Phase, recycle 3 from your trash.';
    const expected =
      'My Might is increased by the number of cards in your trash.\nAt the start of your Beginning Phase, recycle 3 from your trash.';
    expect(extractAbilityFromAlt(alt, 'Dr. Mundo, Expert')).toBe(expected);
    // The grid anchor has been seen without the subtitle.
    expect(extractAbilityFromAlt(alt, 'Dr. Mundo')).toBe(expected);
  });

  it('handles several periods in the name', () => {
    // sfd-161-221 — used to come out as "F. Sword. [Equip] …".
    const alt =
      'Riftbound Gear: B.F. Sword. [Equip] [C] ([C]: Attach this to a unit you control.)';
    expect(extractAbilityFromAlt(alt, 'B.F. Sword')).toBe(
      '[Equip] [C] ([C]: Attach this to a unit you control.)',
    );
  });

  it('keeps colons that belong to the name', () => {
    const alt = 'Riftbound Spell: Command: Attack. Choose one —';
    expect(extractAbilityFromAlt(alt, 'Command: Attack')).toBe('Choose one —');
  });

  it('falls back to the first period when the name is unknown', () => {
    const alt = 'Riftbound Spell: Fanfare. The next three times you play a unit this turn, draw 1.';
    expect(extractAbilityFromAlt(alt)).toBe(
      'The next three times you play a unit this turn, draw 1.',
    );
  });

  it('returns null when there is no ability text', () => {
    expect(extractAbilityFromAlt('Riftbound Rune: Fury Rune.', 'Fury Rune')).toBeNull();
    expect(extractAbilityFromAlt(null, 'Fury Rune')).toBeNull();
    expect(extractAbilityFromAlt('Some other alt text', 'Fury Rune')).toBeNull();
  });
});

describe('extractCardTypesFromAlt', () => {
  it('reads the type between "Riftbound" and the colon', () => {
    expect(extractCardTypesFromAlt('Riftbound Spell: Fanfare. Draw 1.')).toEqual(['Spell']);
    expect(extractCardTypesFromAlt('Riftbound Battlefield: Baron Pit. …')).toEqual(['Battlefield']);
  });

  it('splits a comma-separated type list', () => {
    // ven-058-166 "Patched Porobot".
    expect(extractCardTypesFromAlt('Riftbound Unit, Gear: Patched Porobot. …')).toEqual([
      'Unit',
      'Gear',
    ]);
  });

  it('ignores anything that is not a primary card type', () => {
    // unl-t08 "XP Tracker" and unl-t04 "Buff" are typeless tokens.
    expect(extractCardTypesFromAlt('Riftbound None: XP Tracker. Track gained XP here.')).toEqual([]);
    expect(extractCardTypesFromAlt('Riftbound : Buff. A unit may have no more than one buff.')).toEqual([]);
  });

  it('returns [] for missing or unexpected alts', () => {
    expect(extractCardTypesFromAlt(null)).toEqual([]);
    expect(extractCardTypesFromAlt('Card art')).toEqual([]);
  });
});

describe('resolveCardTypeLabels', () => {
  it('keeps the richer panel labels when they agree with the alt', () => {
    const panel = ['Unit', 'Champion'];
    expect(resolveCardTypeLabels(panel, ['Unit'])).toBe(panel);
  });

  it('keeps the panel when it matches any of several alt types', () => {
    const panel = ['Unit'];
    expect(resolveCardTypeLabels(panel, ['Unit', 'Gear'])).toBe(panel);
  });

  it('falls back to the alt type when the panel is empty', () => {
    // rad-047-167 "Fanfare" ships with an empty Card Type panel.
    expect(resolveCardTypeLabels([], ['Spell'])).toEqual(['Spell']);
  });

  it('trusts the alt type when the panel contradicts it', () => {
    // rad-059-167 "Supernova" — panel says Unit, the card is a Spell.
    expect(resolveCardTypeLabels(['Unit'], ['Spell'])).toEqual(['Spell']);
  });

  it('keeps the panel when the alt carries no usable type', () => {
    const panel = ['Token'];
    expect(resolveCardTypeLabels(panel, [])).toBe(panel);
    expect(resolveCardTypeLabels([], [])).toEqual([]);
  });
});
