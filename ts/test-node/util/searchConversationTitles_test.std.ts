// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { getDefaultConversation } from '../../test-helpers/getDefaultConversation.std.ts';
import { searchConversationTitles } from '../../util/searchConversationTitles.std.ts';

describe('searchContactTitles', () => {
  const conversations = [
    getDefaultConversation({
      title: 'Ally Apple',
    }),
    getDefaultConversation({
      title: 'Betty Banana',
    }),
    getDefaultConversation({
      title: 'Catty Cantaloupe',
    }),
    getDefaultConversation({
      title: 'Debby Dancing Date',
    }),
  ];

  function assertSearchEquals(
    terms: Array<string>,
    expectedTitles: Array<string>,
    message?: string
  ) {
    const titles = searchConversationTitles(conversations, terms).map(
      contact => contact.title
    );

    assert.sameMembers(titles, expectedTitles, message);
  }

  it('matches full name components', () => {
    assertSearchEquals(['ally'], ['Ally Apple'], 'first name');
    assertSearchEquals(['apple'], ['Ally Apple'], 'last name');
    assertSearchEquals(['danc'], ['Debby Dancing Date'], 'middle name');
  });

  it('matches based on name component prefix', () => {
    assertSearchEquals(['all'], ['Ally Apple']);
    assertSearchEquals(['app'], ['Ally Apple']);
  });

  it('does not return single character matches', () => {
    assertSearchEquals(['a'], []);
    assertSearchEquals([], []);
  });

  it('matches accented and unaccented prefixes consistently', () => {
    const contact = getDefaultConversation({ title: 'Élodie Noël' });
    const contacts = [contact, ...conversations];

    for (const term of ['Elodie', 'Élodie', 'E\u0301lo', 'NOËL']) {
      assert.deepEqual(searchConversationTitles(contacts, [term]), [contact]);
    }
  });

  it('normalizes each term before checking its length', () => {
    const contact = getDefaultConversation({ title: 'Élodie' });
    assert.isEmpty(searchConversationTitles([contact], ['E\u0301']));
    assertSearchEquals(['Áll', 'Bétty'], ['Ally Apple', 'Betty Banana']);
  });

  it('only returns prefix matches', () => {
    assertSearchEquals(['lly'], []);
    assertSearchEquals(['anana'], []);
  });
});
