import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TurndownService = require('turndown') as new (options?: {
  codeBlockStyle?: 'fenced' | 'indented';
  headingStyle?: 'atx' | 'setext';
}) => {
  turndown: (html: string) => string;
};

const turndownService = new TurndownService({
  codeBlockStyle: 'fenced',
  headingStyle: 'atx',
});

export function convertHtmlToMarkdown(html: string): string {
  return turndownService.turndown(html).trim();
}
