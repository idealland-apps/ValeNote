import { useMemo, useState, useEffect, useCallback } from 'react';
import type { Root, RootContent } from 'hast';
import { Box, Table, TableBody, TableRow, TableCell, Chip, CircularProgress, IconButton, Tooltip, Typography, useTheme } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneLight, oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import api from '../services/api';

interface Props {
  content: string;
  onTagClick?: (tag: string) => void;
  notePath?: string;
  isPublic?: boolean;
  notebook?: string;
}

interface Frontmatter {
  tags?: string[];
  [key: string]: string | string[] | undefined;
}

function parseTags(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map(t => t.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  if (trimmed.includes(',')) {
    return trimmed
      .split(',')
      .map(t => t.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  return trimmed ? [trimmed.replace(/^["']|["']$/g, '')] : [];
}

function parseFrontmatter(content: string): { frontmatter: Frontmatter | null; body: string } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!match) {
    const altMatch = content.match(/^\*{3}\s*\n([\s\S]*?)\n-{3,}\s*\n([\s\S]*)$/);
    if (!altMatch) {
      return { frontmatter: null, body: content };
    }
    const [, yaml, body] = altMatch;
    return { frontmatter: parseYaml(yaml), body };
  }
  const [, yaml, body] = match;
  return { frontmatter: parseYaml(yaml), body };
}

function parseYaml(yaml: string): Frontmatter | null {
  const frontmatter: Frontmatter = {};
  const lines = yaml.split('\n');
  let currentKey = '';

  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0 && !line.startsWith(' ') && !line.startsWith('-')) {
      currentKey = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (currentKey === 'tags') {
        if (value) {
          frontmatter.tags = parseTags(value);
        } else {
          frontmatter.tags = [];
        }
      } else if (value) {
        frontmatter[currentKey] = value;
      }
    } else if (line.trim().startsWith('-') && currentKey === 'tags') {
      const tag = line.trim().slice(1).trim().replace(/^["']|["']$/g, '');
      if (tag) {
        frontmatter.tags = [...(frontmatter.tags || []), tag];
      }
    }
  }

  return Object.keys(frontmatter).length > 0 ? frontmatter : null;
}

const markdownStyles = {
  wordBreak: 'break-word',
  overflowWrap: 'anywhere',
  fontFamily: 'var(--vn-doc-font-family, var(--vn-font-sans))',
  fontSize: 'var(--vn-doc-font-size, 15px)',
  lineHeight: 1.75,
  color: 'text.primary',
  '& > :first-of-type': { mt: 0 },
  '& h1': {
    fontSize: '1.85em',
    fontWeight: 700,
    lineHeight: 1.3,
    letterSpacing: '-0.025em',
    mt: 3,
    mb: 1.25,
  },
  '& h2': {
    fontSize: '1.45em',
    fontWeight: 650,
    lineHeight: 1.35,
    letterSpacing: '-0.02em',
    mt: 2.75,
    mb: 1,
  },
  '& h3': {
    fontSize: '1.2em',
    fontWeight: 600,
    lineHeight: 1.4,
    letterSpacing: '-0.01em',
    mt: 2.25,
    mb: 0.75,
  },
  '& h4': {
    fontSize: '1.05em',
    fontWeight: 600,
    lineHeight: 1.45,
    mt: 2,
    mb: 0.5,
  },
  '& h5, & h6': {
    fontSize: '0.95em',
    fontWeight: 600,
    color: 'text.secondary',
    mt: 1.75,
    mb: 0.5,
  },
  '& p': { mt: 0, mb: 1.5, lineHeight: 1.75 },
  '& :not(pre) > code': {
    bgcolor: 'action.hover',
    color: (theme: { palette?: { mode?: string } }) => (theme.palette?.mode === 'dark' ? '#f08c9a' : '#c43e52'),
    px: '0.38em',
    py: '0.12em',
    borderRadius: '4px',
    fontFamily: 'var(--vn-font-mono)',
    fontSize: '0.86em',
  },
  '& pre': {
    bgcolor: 'action.hover',
    p: 2,
    borderRadius: '8px',
    overflow: 'auto',
    position: 'relative',
    '& code': { bgcolor: 'transparent', color: 'inherit', p: 0, fontSize: '0.88em' },
  },
  '& .vn-code-block code': {
    bgcolor: 'transparent',
    color: 'inherit',
    px: 0,
    py: 0,
    borderRadius: 0,
    fontSize: 'inherit',
  },
  '& blockquote': {
    borderLeft: '3px solid',
    borderColor: 'divider',
    pl: 2,
    py: 0.25,
    my: 1.75,
    ml: 0,
    color: 'text.secondary',
    '& p:last-of-type': { mb: 0 },
  },
  '& ul, & ol': { pl: 3, mt: 0, mb: 1.5 },
  '& li': { mb: 0.4, '& > p': { mb: 0.5 } },
  '& hr': { border: 'none', borderTop: '1px solid', borderColor: 'divider', my: 3 },
  '& table': { borderCollapse: 'collapse', width: '100%', my: 2, fontSize: '0.92em' },
  '& th, & td': { border: '1px solid', borderColor: 'divider', px: 1.5, py: 0.875, textAlign: 'left' },
  '& th': { bgcolor: 'action.hover', fontWeight: 600 },
  '& img': { maxWidth: '100%', borderRadius: '6px' },
  '& a': {
    color: 'primary.main',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
    textDecorationColor: 'currentColor',
  },
};

function CodeBlock({ children, language, isDark }: { children?: React.ReactNode; language?: string; isDark: boolean }) {
  const [copied, setCopied] = useState(false);

  const code = String(children).replace(/\n$/, '');

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Box
      className="vn-code-block"
      sx={{
        position: 'relative',
        my: 2,
        borderRadius: '8px',
        border: '1px solid',
        borderColor: 'divider',
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          bgcolor: 'action.hover',
          borderBottom: '1px solid',
          borderColor: 'divider',
          px: 1.5,
          height: 32,
        }}
      >
        <Typography
          variant="caption"
          sx={{ color: 'text.secondary', fontFamily: 'var(--vn-font-mono)', fontSize: '0.75rem' }}
        >
          {language || 'text'}
        </Typography>
        <Tooltip title={copied ? 'Copied' : 'Copy code'}>
          <IconButton size="small" onClick={handleCopy} sx={{ p: 0.375, color: 'text.secondary' }}>
            {copied ? <CheckIcon sx={{ fontSize: 15 }} /> : <ContentCopyIcon sx={{ fontSize: 15 }} />}
          </IconButton>
        </Tooltip>
      </Box>
      <SyntaxHighlighter
        style={isDark ? oneDark : oneLight}
        language={language || 'text'}
        PreTag="div"
        customStyle={{
          margin: 0,
          borderRadius: 0,
          fontSize: '0.86em',
          lineHeight: 1.6,
          fontFamily: 'var(--vn-font-mono)',
          padding: '14px 16px',
        }}
        codeTagProps={{
          style: {
            fontFamily: 'var(--vn-font-mono)',
            background: 'transparent',
            padding: 0,
          },
        }}
      >
        {code}
      </SyntaxHighlighter>
    </Box>
  );
}

const blobCache = new Map<string, string>();

function AuthenticatedImage({ src, alt }: { src?: string; alt?: string }) {
  const [result, setResult] = useState<{ src: string; url: string | null; error: boolean } | null>(null);
  const requestPath = useMemo(() => {
    if (!src) return null;
    try {
      return decodeURIComponent(src.replace(/^.*\/api\/v1/, ''));
    } catch {
      return null;
    }
  }, [src]);
  const cachedUrl = src ? blobCache.get(src) : undefined;
  const currentResult = result?.src === src ? result : null;
  const blobUrl = cachedUrl || currentResult?.url;
  const error = !src || !requestPath || currentResult?.error;
  const loading = !!src && !blobUrl && !error;

  useEffect(() => {
    if (!src || !requestPath || blobCache.has(src)) return;
    let cancelled = false;

    api.get(requestPath, { responseType: 'blob' })
      .then(response => {
        if (cancelled) return;
        const url = URL.createObjectURL(response.data);
        blobCache.set(src, url);
        setResult({ src, url, error: false });
      })
      .catch(() => {
        if (!cancelled) setResult({ src, url: null, error: true });
      });
    return () => { cancelled = true; };
  }, [src, requestPath]);

  if (loading) {
    return <CircularProgress size={20} />;
  }

  if (error || !blobUrl) {
    return <Box component="span" sx={{ color: 'error.main' }}>[图片加载失败]</Box>;
  }

  return <img src={blobUrl} alt={alt || ''} style={{ maxWidth: '100%' }} />;
}

function AuthenticatedLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const handleClick = async (e: React.MouseEvent) => {
    if (!href) return;

    const apiBase = import.meta.env.VITE_API_URL || '/api/v1';
    if (!href.startsWith(apiBase + '/attachments/') && !href.startsWith('/api/v1/attachments/')) {
      return;
    }

    e.preventDefault();

    try {
      const apiPath = href.replace(apiBase, '');
      const decodedPath = decodeURIComponent(apiPath);
      const response = await api.get(decodedPath, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const filename = decodeURIComponent(href.split('/').pop() || 'download');
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      console.error('Failed to download attachment');
    }
  };

  return (
    <a href={href} onClick={handleClick}>
      {children}
    </a>
  );
}

function PublicLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const handleClick = async (e: React.MouseEvent) => {
    if (!href) return;

    const apiBase = import.meta.env.VITE_API_URL || '/api/v1';
    if (!href.startsWith(apiBase + '/public/') && !href.startsWith('/api/v1/public/')) {
      return;
    }

    e.preventDefault();

    try {
      const response = await fetch(href);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const filename = href.split('/').pop() || 'download';
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      console.error('Failed to download attachment');
    }
  };

  return (
    <a href={href} onClick={handleClick}>
      {children}
    </a>
  );
}

// Annotate the parsed tree, not React component invocation order. Each parse
// owns its counter, including concurrent renderer instances and render retries.
function headingIndices() {
  return (tree: Root) => {
    let index = 0;
    const visit = (node: Root | RootContent) => {
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
        node.properties['data-heading-index'] = index++;
      }
      if ('children' in node) node.children.forEach(visit);
    };
    visit(tree);
  };
}

export default function MarkdownRenderer({ content, onTagClick, notePath, isPublic, notebook }: Props) {
  const { frontmatter, body } = useMemo(() => parseFrontmatter(content), [content]);
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const resolveUrl = useCallback((url: string) => {
    if (!notePath) return url;

    const noteDir = notePath.substring(0, notePath.lastIndexOf('/'));

    if (!url.startsWith('./') && !url.startsWith('../')) {
      return url;
    }

    let resolvedPath: string;
    if (url.startsWith('./')) {
      resolvedPath = noteDir ? `${noteDir}/${url.slice(2)}` : url.slice(2);
    } else {
      const parts = noteDir.split('/');
      let relPath = url;
      while (relPath.startsWith('../')) {
        parts.pop();
        relPath = relPath.slice(3);
      }
      resolvedPath = parts.length > 0 ? `${parts.join('/')}/${relPath}` : relPath;
    }

    return resolvedPath;
  }, [notePath]);

  const transformUrl = useMemo(() => {
    const apiBase = import.meta.env.VITE_API_URL || '/api/v1';

    const safeEncodePath = (path: string) => {
      return path.split('/').map(segment => {
        try {
          const decoded = decodeURIComponent(segment);
          return encodeURIComponent(decoded);
        } catch {
          return encodeURIComponent(segment);
        }
      }).join('/');
    };

    return (url: string) => {
      const resolvedPath = resolveUrl(url);
      if (resolvedPath === url && !url.startsWith('./') && !url.startsWith('../')) {
        return url;
      }

      const cleanPath = resolvedPath.startsWith('/') ? resolvedPath.slice(1) : resolvedPath;

      if (isPublic && notebook) {
        const pathWithoutNotebook = cleanPath.startsWith(notebook + '/')
          ? cleanPath.slice(notebook.length + 1)
          : cleanPath;
        return `${apiBase}/public/${encodeURIComponent(notebook)}/attachment/${safeEncodePath(pathWithoutNotebook)}`;
      }
      return `${apiBase}/attachments/${safeEncodePath(cleanPath)}`;
    };
  }, [resolveUrl, isPublic, notebook]);

  const components = useMemo(() => {
    return {
      code: ({ children, className, ...props }: { children?: React.ReactNode; className?: string }) => {
        const match = /language-(\w+)/.exec(className || '');
        const isInline = !match && !String(children).includes('\n');
        if (isInline) {
          return <code className={className} {...props}>{children}</code>;
        }
        return <CodeBlock language={match?.[1]} isDark={isDark}>{children}</CodeBlock>;
      },
      pre: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
      img: ({ src, alt }: { src?: string; alt?: string }) => {
        const resolvedSrc = src ? transformUrl(src) : undefined;
        return isPublic ? <img src={resolvedSrc} alt={alt} /> : <AuthenticatedImage src={resolvedSrc} alt={alt} />;
      },
      a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
        const resolvedHref = href ? transformUrl(href) : undefined;
        return isPublic ? <PublicLink href={resolvedHref}>{children}</PublicLink> : <AuthenticatedLink href={resolvedHref}>{children}</AuthenticatedLink>;
      },
    };
  }, [isDark, isPublic, transformUrl]);

  const renderValue = (key: string, value: string | string[] | undefined) => {
    if (key === 'tags' && Array.isArray(value)) {
      return (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {value.map((tag) => (
            <Chip
              key={tag}
              label={tag}
              size="small"
              variant="outlined"
              onClick={onTagClick ? () => onTagClick(tag) : undefined}
              sx={{ cursor: onTagClick ? 'pointer' : 'default' }}
            />
          ))}
        </Box>
      );
    }
    return String(value);
  };

  return (
    <Box>
      {frontmatter && (
        <Box
          sx={{
            mb: 3,
            borderRadius: '8px',
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: 'action.hover',
            overflow: 'hidden',
          }}
        >
          <Table size="small">
            <TableBody>
              {Object.entries(frontmatter).map(([key, value]) => (
                <TableRow key={key}>
                  <TableCell
                    sx={{
                      fontWeight: 500,
                      fontSize: '0.8125rem',
                      fontFamily: 'var(--vn-font-sans)',
                      color: 'text.secondary',
                      width: 112,
                      border: 'none',
                      py: 0.625,
                      px: 1.5,
                    }}
                  >
                    {key}
                  </TableCell>
                  <TableCell
                    sx={{
                      fontSize: '0.8125rem',
                      fontFamily: 'var(--vn-font-sans)',
                      color: 'text.primary',
                      border: 'none',
                      py: 0.625,
                      px: 1.5,
                    }}
                  >
                    {renderValue(key, value)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      <Box sx={markdownStyles}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[headingIndices]}
          urlTransform={isPublic ? transformUrl : undefined}
          components={components}
        >
          {body}
        </ReactMarkdown>
      </Box>
    </Box>
  );
}
