import { defineConfig } from 'electron-vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import svgr from 'vite-plugin-svgr';
import { productWiki } from '@ylib/product-server/service/vite';
import { labEntryPath, labHtmlPath, labPageRoute } from '@true-north/dev-lab/page/paths';
import type { Plugin } from 'vite';

// 获取当前文件的目录路径
const currentFilePath = fileURLToPath(import.meta.url);
const currentDirPath = path.dirname(currentFilePath);
const srcDir = path.resolve(currentDirPath, 'src');
const productWikiRoot = path.resolve(currentDirPath, '../../packages/product-wiki');
const verdScrollsRoot = path.resolve(currentDirPath, '../../../verd-scrolls');
const isProductDev = process.env.TN_DEV_PROFILE === 'product';
const devProfile = isProductDev ? 'product' : 'lab';
const watchMainProcess = process.env.TN_WATCH_MAIN === '1';
const profileDefine = {
  'process.env.TN_DEV_PROFILE': JSON.stringify(devProfile),
};

const pluginSdkSrc = path.resolve(currentDirPath, '../../packages/plugin-sdk/src');
const pluginSdkMain = path.resolve(pluginSdkSrc, 'main/index.ts');
const pluginSdkRenderer = path.resolve(pluginSdkSrc, 'renderer/index.ts');

const pluginSdkAliases = [
  { find: '@true-north/plugin-sdk/renderer', replacement: pluginSdkRenderer },
  { find: '@true-north/plugin-sdk/main', replacement: pluginSdkMain },
  { find: '@true-north/plugin-sdk', replacement: pluginSdkSrc },
];

function resolveProductWikiOutsideRoot(): Plugin {
  const extensions = ['', '.ts', '.tsx', '.js', '.json'];
  return {
    name: 'resolve-product-wiki-outside-root',
    enforce: 'pre',
    resolveId(id, importer) {
      const bare = id.split('?')[0];
      if (bare === './catalog.generated' || bare === './catalog.generated.ts') {
        const generated = path.join(productWikiRoot, 'src/catalog.generated.ts');
        if (fs.existsSync(generated)) return generated;
      }
      if (bare.includes('wiki/') && bare.endsWith('.json')) {
        const fromWikiSrc = path.normalize(path.resolve(path.join(productWikiRoot, 'src'), bare));
        if (fromWikiSrc.startsWith(productWikiRoot) && fs.existsSync(fromWikiSrc)) return fromWikiSrc;
      }
      if (!bare.startsWith('.')) return;
      const raw = importer ? importer.split('?')[0] : '';
      const importerFile = raw.startsWith('file:') ? fileURLToPath(raw) : raw;
      const fromDir = path.isAbsolute(importerFile)
        ? path.dirname(importerFile)
        : path.join(productWikiRoot, 'src');
      if (!fromDir.startsWith(productWikiRoot)) return;
      const base = path.resolve(fromDir, bare);
      for (const ext of extensions) {
        const candidate = !path.extname(base) && ext ? `${base}${ext}` : base;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      }
      return undefined;
    },
  };
}

function desktopLabPage(): Plugin {
  return {
    name: 'desktop-lab-page',
    configureServer(server) {
      server.watcher.add(path.dirname(labHtmlPath));
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== labPageRoute) {
          next();
          return;
        }
        try {
          const entryUrl = `/@fs/${labEntryPath.replace(/\\/g, '/').replace(/^\/+/, '')}`;
          let html = fs.readFileSync(labHtmlPath, 'utf-8');
          html = html.replace('./Lab.tsx', entryUrl);
          html = await server.transformIndexHtml(labPageRoute, html);
          html = html.replace(/<script[^>]*virtual:product-wiki-runtime[^>]*><\/script>/g, '');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  main: {
    resolve: {
      alias: [
        ...pluginSdkAliases,
        { find: '@', replacement: path.resolve(srcDir, 'main') },
        { find: '@true-north/enum', replacement: path.resolve(currentDirPath, '../../packages/business/enum/index.ts') },
        { find: '@true-north/vo', replacement: path.resolve(currentDirPath, '../../packages/business/vo/index.ts') },
        {
          find: '@true-north/dev-lab/collector',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/collector.ts'),
        },
        { find: '@true-north/dev-lab', replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/index.ts') },
      ],
      extensions: ['.ts', '.js', '.json'],
    },
    build: {
      outDir: 'dist/main',
      rollupOptions: {
        input: {
          index: path.resolve(srcDir, 'main/index.ts'),
        },
        external: [
          'electron',
          'sqlite3',
          'typeorm',
          'typeorm-naming-strategies',
          'reflect-metadata',
          'class-validator',
          'class-transformer',
          /^react-dnd/,
          /^dnd-core/,
          /^immutability-helper/,
          '@sue/extract',
        ],
      },
      minify: false, // 禁用压缩以保留 TypeORM 装饰器元数据
      sourcemap: process.env.NODE_ENV !== 'production',
      watch:
        process.env.NODE_ENV === 'development' && watchMainProcess
          ? {
              include: [
                path.resolve(srcDir, 'main/**/*'),
                path.resolve(srcDir, 'service/**/*'),
                path.resolve(srcDir, 'plugin/**/*'),
                path.resolve(currentDirPath, '../../packages/plugin-sdk/src/**/*'),
                path.resolve(currentDirPath, '../../packages/plugin-contract/src/**/*'),
                path.resolve(currentDirPath, '../../packages/plugin-ui/src/**/*'),
                path.resolve(currentDirPath, '../../packages/plugins/**/*'),
                ...(isProductDev
                  ? [
                      path.resolve(currentDirPath, '../../packages/product-wiki/src/**/*'),
                      path.resolve(currentDirPath, '../../packages/product-wiki/wiki/**/*'),
                    ]
                  : [path.resolve(currentDirPath, '../../packages/dev-lab/src/**/*')]),
              ],
            }
          : undefined,
    },
    // 开发环境配置
    define: {
      __DEV__: process.env.NODE_ENV === 'development',
      ...profileDefine,
    },
  },
  preload: {
    define: profileDefine,
    // 预加载脚本配置
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: {
          index: path.resolve(srcDir, 'preload/index.ts'),
        },
        external: [
          'electron',
          'sqlite3',
          'typeorm',
          'reflect-metadata',
          'class-validator',
          'class-transformer',
          /^react-dnd/,
          /^dnd-core/,
          /^immutability-helper/,
        ],
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
      minify: false, // 禁用压缩以保留 TypeORM 装饰器元数据
      sourcemap: process.env.NODE_ENV !== 'production',
      watch:
        process.env.NODE_ENV === 'development'
          ? {
              include: [path.resolve(srcDir, 'preload/**/*')],
            }
          : undefined,
    },
  },
  renderer: {
    server: {
      port: 8100,
      strictPort: true,
      fs: {
        allow: [
          path.resolve(currentDirPath, '../..'),
          verdScrollsRoot,
        ],
      },
    },
    // 渲染进程配置
    root: path.resolve(srcDir, 'render'),
    define: {
      'import.meta.env.VITE_DEV_PROFILE': JSON.stringify(devProfile),
    },
    plugins: [
      react(),
      tailwindcss(),
      svgr({
        svgrOptions: { exportType: 'default' },
        include: '**/*.svg',
      }),
      ...(isProductDev
        ? [
            resolveProductWikiOutsideRoot(),
            productWiki({
              data: path.resolve(currentDirPath, '../../packages/product-wiki/src/data.ts'),
            }),
          ]
        : [desktopLabPage()]),
    ],
    css: {
      preprocessorOptions: {
        less: {
          javascriptEnabled: true,
        },
      },
      devSourcemap: true,
    },
    resolve: {
      conditions:
        process.env.NODE_ENV === 'production'
          ? ['browser', 'module', 'import', 'default']
          : ['development', 'browser', 'module', 'import', 'default'],
      dedupe: [
        'react',
        'react-dom',
        '@board/common',
        '@board/core',
        '@board/draw',
        '@board/layouts',
        '@board/mind',
        '@board/react',
        '@board/react-mind',
        '@board/react-text',
        '@board/react-workflow',
        '@board/text',
        '@board/workflow',
        '@sue/design-web-react',
        '@ant-design/icons',
      ],
      alias: [
        {
          find: /^@\/(.*)$/,
          replacement: path.resolve(srcDir, 'render/$1'),
        },
        {
          find: '@',
          replacement: path.resolve(srcDir, 'render'),
        },
        {
          find: /^@sue\/design-web-react$/,
          replacement: path.resolve(currentDirPath, '../../node_modules/@sue/design-web-react'),
        },
        {
          find: /^@sue\/design-web-react\/locale\/(.*)$/,
          replacement: path.resolve(currentDirPath, '../../node_modules/@sue/design-web-react/dist/locale/$1'),
        },
        {
          find: /^@sue\/design-web-react\/dist\/(.*)$/,
          replacement: path.resolve(currentDirPath, '../../node_modules/@sue/design-web-react/dist/$1'),
        },
        ...pluginSdkAliases,
        {
          find: '@true-north/enum',
          replacement: path.resolve(currentDirPath, '../../packages/business/enum/index.ts'),
        },
        {
          find: '@true-north/vo',
          replacement: path.resolve(currentDirPath, '../../packages/business/vo/index.ts'),
        },
        {
          find: '@true-north/dev-lab/page',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/page/index.ts'),
        },
        {
          find: '@true-north/dev-lab/dock',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/dock.ts'),
        },
        {
          find: '@true-north/dev-lab/panel',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/panel/index.ts'),
        },
        {
          find: '@true-north/dev-lab/collector',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/collector.ts'),
        },
        {
          find: '@true-north/dev-lab',
          replacement: path.resolve(currentDirPath, '../../packages/dev-lab/src/index.ts'),
        },
        {
          find: '@true-north/common-web-utils',
          replacement: path.resolve(currentDirPath, '../../packages/common-web/utils/src/index.ts'),
        },
        // TODO 临时处理，后续需要修改
        {
          find: /^lodash$/,
          replacement: 'lodash-es',
        },
      ],
    },
    build: {
      outDir: 'dist/renderer',
      rollupOptions: {
        input: {
          index: path.resolve(srcDir, 'render/index.html'),
        },
        external: [/^react-dnd/, /^dnd-core/, /^immutability-helper/],
      },
      minify: false, // 禁用压缩以保留 TypeORM 装饰器元数据
      sourcemap: process.env.NODE_ENV !== 'production',
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'mitt',
        'lodash-es',
        'marked',
        '@board/react > classnames',
        '@board/react > ahooks',
        '@board/react > roughjs',
        '@board/react > roughjs/bin/rough',
        '@board/core > is-hotkey',
        '@board/core > points-on-curve',
        '@board/core > immer',
        '@board/core > roughjs',
        '@board/core > roughjs/bin/svg',
        '@board/core > roughjs/bin/core',
        '@board/draw > is-hotkey',
        '@board/draw > points-on-curve',
        '@board/common > is-hotkey',
        '@board/common > lodash/throttle',
        '@board/react-text > @tiptap/starter-kit',
        '@board/react-text > @tiptap/extension-heading',
        '@board/react-text > @tiptap/extension-bullet-list',
        '@board/react-text > @tiptap/extension-ordered-list',
        '@board/react-text > @tiptap/extension-list-item',
        '@board/react-text > @tiptap/extension-table',
        '@board/react-text > @tiptap/extension-table-row',
        '@board/react-text > @tiptap/extension-table-cell',
        '@board/react-text > @tiptap/extension-table-header',
        '@board/react-text > @tiptap/extension-underline',
        '@board/react-text > @tiptap/extension-placeholder',
        '@board/react-text > @tiptap/extension-link',
        '@board/react-text > @tiptap/extension-text-style',
        '@board/react-text > @tiptap/extension-color',
        '@board/react-text > @tiptap/extension-text-align',
        '@board/react-text > @tiptap/react',
        '@board/react-text > @tiptap/html',
      ],
      exclude: [
        '@board/common',
        '@board/core',
        '@board/draw',
        '@board/layouts',
        '@board/mind',
        '@board/react',
        '@board/react-mind',
        '@board/react-text',
        '@board/react-workflow',
        '@board/text',
        '@board/workflow',
        '@true-north/common-web-utils',
      ],
    },
  },
});
