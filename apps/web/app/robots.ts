import type { MetadataRoute } from 'next';
import { getWebEnvironment } from '@saithoon/config';
export default function robots(): MetadataRoute.Robots {
  const env = getWebEnvironment();
  return {
    rules: {
      userAgent: '*',
      ...(env.APP_ENV === 'production'
        ? {
            allow: '/',
            disallow: [
              '/admin',
              '/account',
              '/cart',
              '/checkout',
              '/orders/',
              '/api/',
              '/sign-in',
              '/sign-up',
              '/forgot-password',
              '/reset-password',
            ],
          }
        : { disallow: '/' }),
    },
    sitemap: `${env.PUBLIC_SITE_URL}/sitemap.xml`,
  };
}
