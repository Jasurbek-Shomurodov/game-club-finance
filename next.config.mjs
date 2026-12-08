import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  webpack: (config, { webpack }) => {
    // exceljs pulls in unzipper, whose Open.s3 helper requires the AWS SDK only when called.
    // The app never opens zips from S3, so the optional module is left out of the bundle.
    config.plugins.push(new webpack.IgnorePlugin({ resourceRegExp: /^@aws-sdk\/client-s3$/ }));
    return config;
  },
};

export default withNextIntl(nextConfig);
