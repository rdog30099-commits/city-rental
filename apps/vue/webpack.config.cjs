// Production-сборка Vue через Webpack 5: vue-loader (SFC), ts-loader (TS), динамические импорты (ленивые маршруты),
// хеши имён (contenthash), отчёт по чанкам (stats.json + report.html) и удалённый модуль Module Federation для Angular.
const path = require('node:path');
const { VueLoaderPlugin } = require('vue-loader');
const webpack = require('webpack');
const { BundleAnalyzerPlugin } = require('webpack-bundle-analyzer');
const { ModuleFederationPlugin } = webpack.container;

module.exports = {
  entry: { main: './src/main.ts' },
  output: {
    path: path.resolve(__dirname, '../../dist/assets/vue'),
    publicPath: '/assets/vue/',
    filename: (d) => (d.chunk.name === 'main' ? 'main.js' : '[name].[contenthash:10].js'), // main.js — стабильное имя для оболочки
    chunkFilename: 'chunk.[name].[contenthash:10].js',
    clean: true,
  },
  resolve: { extensions: ['.ts', '.js', '.vue'], extensionAlias: { '.js': ['.ts', '.js'] } },
  module: {
    rules: [
      { test: /\.vue$/, loader: 'vue-loader' },
      { test: /\.ts$/, loader: 'ts-loader', options: { appendTsSuffixTo: [/\.vue$/], transpileOnly: true } },
      { test: /\.css$/, use: ['vue-style-loader', 'css-loader'] },
    ],
  },
  plugins: [
    new VueLoaderPlugin(),
    new webpack.DefinePlugin({ __VUE_OPTIONS_API__: false, __VUE_PROD_DEVTOOLS__: false, __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false }),
    // удалённый модуль: Angular лениво загружает /assets/vue/remoteEntry.js и берёт ./ShiftSummary
    new ModuleFederationPlugin({
      name: 'fieldWidgets',
      filename: 'remoteEntry.js',
      exposes: { './ShiftSummary': './src/widget/index.ts' },
      // eager: vue кладётся в основной файл и сразу доступен как общий модуль — иначе на старте «Shared module is not available for eager consumption»
      shared: { vue: { singleton: true, eager: true, requiredVersion: false } },
    }),
    new BundleAnalyzerPlugin({ analyzerMode: 'static', reportFilename: path.resolve(__dirname, 'report.html'), openAnalyzer: false, generateStatsFile: true, statsFilename: path.resolve(__dirname, 'stats.json') }),
  ],
  optimization: { splitChunks: { chunks: 'async' }, moduleIds: 'deterministic' },
  performance: { maxEntrypointSize: 450 * 1024, hints: 'warning' },
  devtool: 'source-map',
};
