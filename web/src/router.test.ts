import { describe, expect, it } from 'vitest';
import { parseRoute } from './router';

describe('parseRoute', () => {
  it.each([
    ['', { page: 'home' }],
    ['#/', { page: 'home' }],
    ['#/new', { page: 'new' }],
    ['#/new/milestone', { page: 'new', template: 'milestone' }],
    ['#/how', { page: 'how' }],
    ['#how', { page: 'how' }], // old in-page anchor from the home page
    ['#/e/12', { page: 'escrow', id: 12n }],
    ['#/nope', { page: 'notfound' }],
  ])('%s', (hash, route) => expect(parseRoute(hash)).toEqual(route));
});
