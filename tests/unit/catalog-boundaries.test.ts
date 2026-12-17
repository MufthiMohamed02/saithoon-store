import { describe, expect, it } from 'vitest';
import { formatInr, parseRupees } from '@saithoon/shared-kernel';
import { getIdentityEnvironment } from '@saithoon/config';
import { productInputSchema } from '@saithoon/contracts';
import { safeJsonLd } from '../../apps/web/lib/seo.js';

describe('money and catalog boundaries', () => {
  it.each([
    ['0.01', 1],
    ['0.29', 29],
    ['12.3', 1230],
    ['1200.99', 120099],
    ['21474836.47', 2147483647],
  ])('parses %s exactly into paise', (text, expected) => {
    expect(parseRupees(text)).toBe(expected);
  });
  it.each(['1.234', '-1', '1e3', '', 'NaN', '21474836.48'])(
    'rejects invalid amount %s',
    (text) => {
      expect(() => parseRupees(text)).toThrow();
    },
  );
  it('formats INR from integer paise and rejects fractional paise', () => {
    expect(formatInr(12345678)).toBe('₹1,23,456.78');
    expect(() => formatInr(1.1)).toThrow();
  });
  it('validates duplicate normalized SKUs and publication eligibility', () => {
    const variant = {
      sku: 'same',
      label: 'Pack',
      pricePaise: 1000,
      quantity: 1,
      unit: 'piece',
    };
    const body = {
      title: 'Jar',
      slug: 'jar',
      description: '',
      productType: 'general',
      variants: [variant],
    };
    expect(productInputSchema.parse(body).variants[0]?.sku).toBe('SAME');
    expect(
      productInputSchema.safeParse({
        ...body,
        variants: [variant, { ...variant, sku: 'SAME' }],
      }).success,
    ).toBe(false);
    expect(
      productInputSchema.safeParse({
        ...body,
        status: 'published',
        variants: [{ ...variant, active: false }],
      }).success,
    ).toBe(false);
  });
  it('requires a generated secret, paired Google configuration and HTTPS in production', () => {
    const valid = { AUTH_SECRET: 'test-only-secret-that-is-long-enough-123' };
    expect(() => getIdentityEnvironment({})).toThrow('AUTH_SECRET');
    expect(() =>
      getIdentityEnvironment({ AUTH_SECRET: 'REPLACE_WITH_GENERATED_SECRET' }),
    ).toThrow('AUTH_SECRET');
    expect(() =>
      getIdentityEnvironment({ ...valid, GOOGLE_CLIENT_ID: 'id' }),
    ).toThrow('GOOGLE_CLIENT_ID');
    expect(() =>
      getIdentityEnvironment({ ...valid, APP_ENV: 'production' }),
    ).toThrow('PUBLIC_SITE_URL');
    expect(
      getIdentityEnvironment({
        ...valid,
        APP_ENV: 'production',
        PUBLIC_SITE_URL: 'https://store.example',
      }).APP_ENV,
    ).toBe('production');
  });
  it('prevents stored text from terminating a JSON-LD script element', () => {
    const encoded = safeJsonLd({ name: '</script><script>alert(1)</script>' });
    expect(encoded).not.toContain('<');
    expect(JSON.parse(encoded).name).toContain('</script>');
  });
});
