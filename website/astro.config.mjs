import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLlmsTxt from 'starlight-llms-txt';

export default defineConfig({
  site: 'https://acfufu.github.io',
  base: '/zcode-prism',
  vite: {
    server: {
      fs: {
        allow: [
          fileURLToPath(new URL('.', import.meta.url)),
          fileURLToPath(new URL('../assets', import.meta.url)),
        ],
      },
    },
  },
  integrations: [
    starlight({
      title: 'zcode-prism',
      description: 'ZCode 桌面端（Electron）净室光学增强、只读配额与缓存遥测、Omni 文件检视与思考字幕套件。',
      logo: {
        src: '../assets/logo.svg',
        alt: 'zcode-prism',
      },
      favicon: '/favicon.svg',
      defaultLocale: 'root',
      locales: {
        root: {
          label: '简体中文',
          lang: 'zh-CN',
        },
      },
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/Acfufu/zcode-prism',
        },
      ],
      editLink: {
        baseUrl: 'https://github.com/Acfufu/zcode-prism/edit/main/website/',
      },
      lastUpdated: true,
      head: [
        {
          tag: 'meta',
          attrs: {
            property: 'og:image',
            content: 'https://acfufu.github.io/zcode-prism/social-preview.png',
          },
        },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image:width',
            content: '1280',
          },
        },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image:height',
            content: '640',
          },
        },
        {
          tag: 'meta',
          attrs: {
            name: 'twitter:image',
            content: 'https://acfufu.github.io/zcode-prism/social-preview.png',
          },
        },
      ],
      customCss: ['./src/styles/prism.css'],
      plugins: [
        starlightLlmsTxt({
          projectName: 'zcode-prism',
          description:
            'ZCode Desktop (Electron) clean-room optical enhancement, read-only quota/cache telemetry, Omni workbench, and thinking subtitles suite built on loopback CDP and zero npm runtime dependencies.',
          details: [
            'Hard boundaries for agents and users:',
            '- Never modify ZCode.app, app.asar, or host signatures; never write to ~/.zcode/**.',
            '- Never force-kill ZCode (no kill -9, no taskkill /F).',
            '- Agents installing on behalf of a human must follow AGENT-INSTALL.md and must NEVER run any `resume` command.',
          ].join('\n'),
          exclude: ['404'],
          customSelectors: {
            all: ['.sl-anchor-link'],
          },
          customSets: [
            {
              label: 'Install and Troubleshooting',
              paths: ['start/**', 'troubleshooting'],
              description: '三平台安装、doctor 自检、激活、升级卸载与常见故障排查',
            },
            {
              label: 'Guides and Reference',
              paths: ['guides/**', 'reference/**'],
              description: '主题、WebGL2 试管、思考字幕、Omni 检视台、custom.css、CLI 与安全边界',
            },
          ],
          optionalLinks: [
            {
              label: 'AGENT-INSTALL.md (AI 助手安装合同)',
              url: 'https://github.com/Acfufu/zcode-prism/blob/main/AGENT-INSTALL.md',
              description: 'AI 助手执行安装时必须遵守的硬性规范',
            },
            {
              label: 'SECURITY.md (安全策略与披露边界)',
              url: 'https://github.com/Acfufu/zcode-prism/blob/main/SECURITY.md',
              description: '出网主机清单、localStorage 披露、网关鉴权与漏洞上报通道',
            },
            {
              label: 'CHANGELOG.md (版本变更日志)',
              url: 'https://github.com/Acfufu/zcode-prism/blob/main/CHANGELOG.md',
              description: '各版本新增能力、修复与验证记录',
            },
          ],
        }),
      ],
      sidebar: [
        {
          label: '起步与安装',
          items: [
            { label: '安装与首次激活', slug: 'start/install' },
            { label: '升级、自检与无损卸载', slug: 'start/upgrade-uninstall' },
          ],
        },
        {
          label: '核心功能指南',
          items: [
            { label: '光学主题、字体与设置中心', slug: 'guides/themes-settings' },
            { label: '配额 HUD、WebGL2 试管与遥测', slug: 'guides/telemetry-vial' },
            { label: '双语思考字幕与断流恢复', slug: 'guides/thought-subtitles' },
            { label: 'Omni 检视台、高亮与大纲', slug: 'guides/omni-workbench' },
            { label: 'custom.css 自定义样式', slug: 'guides/custom-css' },
          ],
        },
        {
          label: '参考与安全',
          items: [
            { label: 'CLI 命令与 config.json 参考', slug: 'reference/cli-and-config' },
            { label: '隐私、出网与安全边界', slug: 'reference/privacy-boundary' },
          ],
        },
        {
          label: '故障排查',
          items: [{ label: '常见问题与排障手册', slug: 'troubleshooting' }],
        },
      ],
    }),
  ],
});
