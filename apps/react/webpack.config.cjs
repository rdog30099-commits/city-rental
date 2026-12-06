// Production-сборка React через Webpack 5 (альтернатива esbuild-скрипту build.ts).
// Разделение кода: публичная SSR-страница грузит только ssr-hydrate + общий чанк react-dom; кабинет — main.
// Запуск: npx webpack --config apps/react/webpack.config.cjs --mode production
const path = require('node:path');
const webpack = require('webpack');
const { BundleAnalyzerPlugin } = require('webpack-bundle-analyzer');

module.exports = {
  context: path.resolve(__dirname, '../..'),
  entry: { main: './apps/react/src/main.tsx', 'ssr-hydrate': './apps/react/src/ssr-hydrate.tsx' },
  output: {
    path: path.resolve(__dirname, '../../dist/assets/react'),
    publicPath: '/assets/react/',
    filename: '[name].js', // стабильные имена для оболочки; чанки с contenthash
    chunkFilename: 'chunk-[contenthash:10].js',
    clean: true,
  },
  resolve: { extensions: ['.tsx', '.ts', '.js'], extensionAlias: { '.js': ['.ts', '.tsx', '.js'], '.ts': ['.ts', '.tsx'] } },
  module: { rules: [{ test: /\.tsx?$/, loader: 'ts-loader', options: { transpileOnly: true, configFile: path.resolve(__dirname, '../../tsconfig.json') } }] },
  plugins: [
    new webpack.DefinePlugin({ 'process.env.NODE_ENV': '"production"' }),
    new BundleAnalyzerPlugin({ analyzerMode: 'static', reportFilename: path.resolve(__dirname, 'report.html'), openAnalyzer: false, generateStatsFile: true, statsFilename: path.resolve(__dirname, 'stats.json') }),
  ],
  optimization: { splitChunks: { chunks: 'all', cacheGroups: { react: { test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, name: false, priority: 10 } } }, moduleIds: 'deterministic' },
  performance: { maxEntrypointSize: 450 * 1024, hints: 'warning' },
  devtool: 'source-map',
};
