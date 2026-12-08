import { parseInlineLinks } from "./components/inline-links";
import { githubUrl } from "./components/shared";
import { createZhDict } from "./i18n/zh";
import type { LandingDict, MetaPage } from "./i18n/types";
import { isLiveRoute, siteRoutes } from "./site/sitemap";
import { SITE_ORIGIN } from "./structured-data";

const DOCS_URL = `${SITE_ORIGIN}/docs`;

/** Marketing routes that have their own title and description. */
const ROUTE_META: Readonly<Record<string, MetaPage>> = {
  "/about": "about",
  "/changelog": "changelog",
  "/contact-sales": "contactSales",
  "/download": "download",
  "/licensing": "licensing",
  "/privacy": "privacy",
};

/** Dictionary copy as Markdown, with root-relative links made absolute. */
function markdownText(text: string): string {
  return parseInlineLinks(text)
    .map((segment) => {
      if (segment.type === "text") return segment.text;
      const href = segment.href.startsWith("/") ? `${SITE_ORIGIN}${segment.href}` : segment.href;
      return `[${segment.label}](${href})`;
    })
    .join("");
}

/**
 * `/llms.txt` for the marketing site (llmstxt.org): what Multica is, how to
 * start, and where the Markdown docs live. Every product fact comes from the
 * dictionary the pages render, so the two cannot drift apart.
 */
export function buildLlmsTxt(
  dict: LandingDict = createZhDict(),
  isLive: (href: string) => boolean = isLiveRoute,
): string {
  const { meta, home, faq } = dict;
  const capabilities = Object.values(home.features.items).map((item) => `- **${item.title}**: ${item.body}`);
  const pages = siteRoutes()
    .filter((route) => isLive(route) && ROUTE_META[route])
    .map((route) => {
      const page = meta[ROUTE_META[route]!];
      return `- [${page.title}](${SITE_ORIGIN}${route}): ${page.description}`;
    });
  const questions = faq.items.flatMap((item) => [`### ${item.question}`, "", markdownText(item.answer), ""]);

  return [
    "# Multica",
    "",
    `> ${meta.home.description}`,
    "",
    home.hero.lead,
    "",
    "## 核心能力",
    "",
    ...capabilities,
    "",
    "## 上手",
    "",
    `- **Multica 云版本**：由 Multica 托管。在 ${SITE_ORIGIN} 登录，按[快速开始](${DOCS_URL}/cloud-quickstart.md)操作。`,
    `- **桌面应用**：${meta.download.description} [下载](${SITE_ORIGIN}/download) · [桌面端文档](${DOCS_URL}/desktop-app.md)`,
    `- **自托管**：用 Docker Compose 或 Kubernetes 在自己的基础设施上运行 Multica。[自托管快速开始](${DOCS_URL}/self-host-quickstart.md)`,
    `- **给安装 Multica 的 AI 智能体**：[面向 AI 智能体的自托管安装指引](${DOCS_URL}/self-hosting-ai.md)列出了需要执行的具体命令。`,
    "",
    "## 文档",
    "",
    `- [文档索引](${DOCS_URL}/llms.txt)：每个文档页面，Markdown 格式。`,
    `- [完整文档](${DOCS_URL}/llms-full.txt)：所有文档汇总在一个 Markdown 文件里。`,
    `- [支持的 AI 编码工具](${DOCS_URL}/providers.md)：Multica 能运行的编码工具，以及各自支持的能力。`,
    `- [源代码](${githubUrl})：公开仓库。`,
    "",
    "## 常见问题",
    "",
    ...questions,
    "## 页面",
    "",
    ...pages,
    "",
  ].join("\n");
}
