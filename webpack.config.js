/* eslint-disable @typescript-eslint/no-var-requires */
/* eslint-env node */

const { defineReactCompilerLoaderOption, reactCompilerLoader } = require("react-compiler-webpack");
const CopyWebpackPlugin = require("copy-webpack-plugin");
const CssMinimizerPlugin = require("css-minimizer-webpack-plugin");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const path = require("path");
const { version, versionName } = require("./version.js");
const webpack = require("webpack");

const COMMON_CONFIG = {
  devtool: "source-map",
  entry: {
    background: "./app/background.ts",
    options: "./app/options.tsx",
    popup: "./app/popup.tsx",
  },
  mode: "development",
  module: {
    rules: [
      {
        exclude: /node_modules/,
        test: /\.[mc]?[jt]sx?$/i,
        use: [
          // Type checking happens in `npm run check-types`; the compiler's output does not type\
          // check.
          { loader: "ts-loader", options: { transpileOnly: true } },
          {
            loader: reactCompilerLoader,
            options: defineReactCompilerLoaderOption({}),
          },
        ],
      },
      {
        test: /\.s?css$/,
        use: [
          MiniCssExtractPlugin.loader,
          "css-loader",
          {
            loader: "sass-loader",
            // Extracted styles are concatenated. A BOM in the middle of the bundle
            // corrupts the following selector when CSS is minified (including .fas).
            options: { sassOptions: { charset: false } },
          },
        ],
      },
      {
        test: /\.woff2?$/i,
        type: "asset/resource",
        dependency: { not: ["url"] },
      },
      {
        test: /\.(svg)$/,
        use: ["file-loader"],
      },
    ],
  },
  optimization: {
    minimizer: [new CssMinimizerPlugin()],
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        { from: "app/img/", to: "img/" },
        { from: "app/_locales/", to: "_locales/" },
        { from: "LICENSE.txt" },
        { from: "README.md" },
      ],
    }),
    new MiniCssExtractPlugin(),
    new webpack.DefinePlugin({ VERSION_NAME: JSON.stringify(versionName) }),
    new HtmlWebpackPlugin({
      cache: false, // Disable cache to always create file in multi-compiler build
      chunks: ["options"],
      filename: "options.html",
      template: "./app/options.template.html",
    }),
    new HtmlWebpackPlugin({
      cache: false, // Disable cache to always create file in multi-compiler build
      chunks: ["popup"],
      filename: "popup.html",
      template: "./app/popup.template.html",
    }),
  ],
  resolve: {
    extensions: [".js", ".ts", ".tsx"],
  },
  stats: { children: false },
};

module.exports = [
  Object.assign({}, COMMON_CONFIG, {
    name: "chrome",
    output: {
      path: path.join(__dirname, "dist", "chrome"),
      filename: "[name].entry.js",
    },
    plugins: COMMON_CONFIG.plugins.concat([
      new CopyWebpackPlugin({
        patterns: [
          {
            from: "app/manifest.chrome.json",
            to: "manifest.json",
            transform(buffer) {
              const manifest = JSON.parse(buffer.toString());
              manifest.version = version;
              if (versionName !== version) manifest.version_name = versionName;
              return JSON.stringify(manifest, null, 2);
            },
          },
        ],
      }),
      new webpack.DefinePlugin({
        EXTENSION_URL: JSON.stringify(
          "https://chrome.google.com/webstore/detail/egnjhciaieeiiohknchakcodbpgjnchh/",
        ),
        // Only Chromium opens installed web apps in "app" windows.
        HAS_APP_WINDOWS: JSON.stringify(true),
        HAS_FAVICON_API: JSON.stringify(true),
        // See https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus/ContextType#browser_compatibility
        HAS_MENU_CONTEXT_TYPE_TAB: JSON.stringify(false),
      }),
    ]),
  }),
  Object.assign({}, COMMON_CONFIG, {
    name: "firefox",
    output: {
      path: path.join(__dirname, "dist", "firefox"),
      filename: "[name].entry.js",
    },
    plugins: COMMON_CONFIG.plugins.concat([
      new CopyWebpackPlugin({
        patterns: [
          {
            from: "app/manifest.firefox.json",
            to: "manifest.json",
            transform(buffer) {
              const manifest = JSON.parse(buffer.toString());
              manifest.version = version;
              return JSON.stringify(manifest, null, 2);
            },
          },
        ],
      }),
      new webpack.DefinePlugin({
        EXTENSION_URL: JSON.stringify(
          "https://addons.mozilla.org/en-US/firefox/addon/tabwrangler/",
        ),
        HAS_APP_WINDOWS: JSON.stringify(false),
        HAS_FAVICON_API: JSON.stringify(false),
        // See https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus/ContextType#browser_compatibility
        HAS_MENU_CONTEXT_TYPE_TAB: JSON.stringify(true),
      }),
    ]),
  }),
];
