import { createTheme } from '@mui/material/styles';
import type { ThemeOptions } from '@mui/material/styles';

export type EditorFontFamily = 'sans' | 'serif' | 'mono';

export const FONT_SANS =
  'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Helvetica Neue", Arial, sans-serif';

export const FONT_SERIF =
  'ui-serif, Georgia, Cambria, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "Times New Roman", serif';

export const FONT_MONO =
  'ui-monospace, "SF Mono", SFMono-Regular, "Cascadia Mono", "Cascadia Code", Menlo, Consolas, "PingFang SC", "Microsoft YaHei UI", monospace';

export const EDITOR_FONT_STACKS: Record<EditorFontFamily, string> = {
  sans: FONT_SANS,
  serif: FONT_SERIF,
  mono: FONT_MONO,
};

function createBaseTheme(
  mode: 'light' | 'dark',
  primaryColor = '#1976d2',
  editorFontFamily: EditorFontFamily = 'sans',
  editorFontSize = 15,
): ThemeOptions {
  const isDark = mode === 'dark';
  const scrollbarThumb = isDark ? 'rgba(240, 246, 252, 0.14)' : 'rgba(15, 23, 42, 0.14)';
  const scrollbarThumbHover = isDark ? 'rgba(240, 246, 252, 0.26)' : 'rgba(15, 23, 42, 0.26)';
  const codeColor = isDark ? lightenColor(primaryColor, 0.42) : darkenColor(primaryColor, 0.18);
  const codeBg = isDark ? hexToRgba(primaryColor, 0.16) : hexToRgba(primaryColor, 0.08);
  const linkColor = isDark ? lightenColor(primaryColor, 0.35) : primaryColor;
  const linkUrlColor = isDark ? hexToRgba(lightenColor(primaryColor, 0.35), 0.75) : hexToRgba(primaryColor, 0.78);
  const selectionBg = isDark ? hexToRgba(primaryColor, 0.28) : hexToRgba(primaryColor, 0.16);
  const selectionBgFocused = isDark ? hexToRgba(primaryColor, 0.34) : hexToRgba(primaryColor, 0.22);

  return {
    shape: {
      borderRadius: 8,
    },
    typography: {
      fontFamily: FONT_SANS,
      fontSize: 14,
      h4: {
        fontSize: '1.375rem',
        fontWeight: 600,
        lineHeight: 1.3,
        letterSpacing: '-0.02em',
      },
      h5: {
        fontSize: '1.125rem',
        fontWeight: 600,
        lineHeight: 1.35,
        letterSpacing: '-0.015em',
      },
      h6: {
        fontSize: '1rem',
        fontWeight: 600,
        lineHeight: 1.4,
        letterSpacing: '-0.01em',
      },
      subtitle1: {
        fontSize: '0.875rem',
        fontWeight: 600,
        lineHeight: 1.4,
        letterSpacing: '-0.01em',
      },
      subtitle2: {
        fontSize: '0.8125rem',
        fontWeight: 600,
        lineHeight: 1.4,
      },
      body1: {
        fontSize: '0.875rem',
        lineHeight: 1.5,
      },
      body2: {
        fontSize: '0.8125rem',
        lineHeight: 1.5,
      },
      caption: {
        fontSize: '0.75rem',
        lineHeight: 1.4,
      },
      button: {
        fontSize: '0.8125rem',
        fontWeight: 500,
        textTransform: 'none',
      },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          ':root': {
            '--vn-font-sans': FONT_SANS,
            '--vn-font-serif': FONT_SERIF,
            '--vn-font-mono': FONT_MONO,
            '--vn-doc-font-family': EDITOR_FONT_STACKS[editorFontFamily],
            '--vn-doc-font-size': `${editorFontSize}px`,
            '--vn-code-color': codeColor,
            '--vn-code-bg': codeBg,
            '--vn-link-color': linkColor,
            '--vn-link-url-color': linkUrlColor,
            '--vn-selection-bg': selectionBg,
            '--vn-selection-bg-focused': selectionBgFocused,
          },
          body: {
            overscrollBehavior: 'none',
            WebkitFontSmoothing: 'antialiased',
            MozOsxFontSmoothing: 'grayscale',
            textRendering: 'optimizeLegibility',
          },
          '*::-webkit-scrollbar': {
            width: 8,
            height: 8,
          },
          '*::-webkit-scrollbar-track': {
            background: 'transparent',
          },
          '*::-webkit-scrollbar-thumb': {
            backgroundColor: scrollbarThumb,
            borderRadius: 999,
            border: '2px solid transparent',
            backgroundClip: 'content-box',
          },
          '*::-webkit-scrollbar-thumb:hover': {
            backgroundColor: scrollbarThumbHover,
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontSize: '0.8125rem',
            fontWeight: 500,
            borderRadius: 6,
          },
          sizeSmall: {
            padding: '4px 10px',
            fontSize: '0.8125rem',
          },
          sizeMedium: {
            padding: '6px 14px',
            fontSize: '0.875rem',
          },
          sizeLarge: {
            padding: '8px 18px',
            fontSize: '0.875rem',
          },
        },
        defaultProps: {
          disableElevation: true,
          size: 'small',
        },
      },
      MuiIconButton: {
        defaultProps: {
          size: 'small',
        },
        styleOverrides: {
          root: {
            borderRadius: 6,
          },
          sizeSmall: {
            padding: 5,
          },
        },
      },
      MuiTextField: {
        defaultProps: {
          size: 'small',
        },
        styleOverrides: {
          root: {
            '& .MuiOutlinedInput-root': {
              fontSize: '0.875rem',
            },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            fontSize: '0.875rem',
            borderRadius: 8,
          },
          input: {
            '&.MuiInputBase-inputSizeSmall': {
              padding: '7px 12px',
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          sizeSmall: {
            fontSize: '0.875rem',
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontSize: '0.8125rem',
            fontWeight: 500,
          },
          sizeSmall: {
            padding: '4px 10px',
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            minHeight: 36,
            minWidth: 44,
            padding: '6px 12px',
            fontSize: '0.8125rem',
            fontWeight: 500,
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: {
            minHeight: 36,
          },
        },
      },
      MuiChip: {
        defaultProps: {
          size: 'small',
        },
        styleOverrides: {
          sizeSmall: {
            height: 22,
            fontSize: '0.75rem',
            borderRadius: 6,
          },
        },
      },
      MuiTooltip: {
        defaultProps: {
          enterDelay: 500,
        },
        styleOverrides: {
          tooltip: {
            fontSize: '0.75rem',
            fontWeight: 500,
            borderRadius: 6,
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            padding: '6px 10px',
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            borderRadius: 8,
            border: `1px solid ${isDark ? 'rgba(240, 246, 252, 0.09)' : 'rgba(15, 23, 42, 0.08)'}`,
          },
          list: {
            padding: '4px 0',
          },
        },
        defaultProps: {
          slotProps: {
            paper: {
              elevation: 2,
            },
          },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            margin: '0 4px',
            paddingLeft: 8,
            paddingRight: 8,
            minHeight: 30,
            fontSize: '0.8125rem',
          },
        },
      },
      MuiListItemIcon: {
        styleOverrides: {
          root: {
            minWidth: 26,
          },
        },
      },
      MuiListItemText: {
        styleOverrides: {
          primary: {
            fontSize: '0.8125rem',
          },
          secondary: {
            fontSize: '0.75rem',
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 12,
          },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: '1rem',
            fontWeight: 600,
            padding: '14px 20px',
          },
        },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: {
            paddingTop: 0,
            padding: '8px 20px',
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: {
          root: {
            padding: '10px 20px 14px',
          },
        },
      },
      MuiFilledInput: {
        styleOverrides: {
          root: {
            '&::before, &::after': {
              borderBottom: 'none',
            },
            '&:hover:not(.Mui-disabled, .Mui-error):before': {
              borderBottom: 'none',
            },
            borderRadius: 8,
          },
        },
      },
      MuiSkeleton: {
        defaultProps: {
          animation: 'wave',
        },
      },
    },
  };
}

export const getTheme = (
  mode: 'light' | 'dark',
  primaryColor?: string,
  editorFontFamily: EditorFontFamily = 'sans',
  editorFontSize = 15,
) => {
  const color = primaryColor || '#1976d2';
  const isDark = mode === 'dark';

  return createTheme({
    ...createBaseTheme(mode, color, editorFontFamily, editorFontSize),
    palette: {
      mode,
      primary: {
        main: isDark ? lightenColor(color, 0.3) : color,
      },
      secondary: {
        main: isDark ? '#ce93d8' : '#9c27b0',
      },
      background: isDark
        ? { default: '#1a1d21', paper: '#141619' }
        : { default: '#f8f9fa', paper: '#ffffff' },
      text: isDark
        ? { primary: '#e6edf3', secondary: '#8b949e', disabled: '#6e7681' }
        : { primary: '#1f2328', secondary: '#59636e', disabled: '#8c959f' },
      divider: isDark ? 'rgba(240, 246, 252, 0.09)' : 'rgba(15, 23, 42, 0.08)',
      action: isDark
        ? {
            hover: 'rgba(240, 246, 252, 0.055)',
            selected: 'rgba(240, 246, 252, 0.09)',
          }
        : {
            hover: 'rgba(15, 23, 42, 0.04)',
            selected: 'rgba(15, 23, 42, 0.075)',
          },
    },
  });
};

export const lightTheme = getTheme('light');
export const darkTheme = getTheme('dark');

function parseHex(hex: string): [number, number, number] {
  let cleaned = hex.replace('#', '').trim();
  if (cleaned.length === 3) {
    cleaned = cleaned.split('').map((ch) => ch + ch).join('');
  }
  const num = parseInt(cleaned, 16);
  if (Number.isNaN(num)) {
    return [25, 118, 210];
  }
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function lightenColor(hex: string, amount: number): string {
  const [red, green, blue] = parseHex(hex);
  const r = Math.min(255, Math.floor(red + (255 - red) * amount));
  const g = Math.min(255, Math.floor(green + (255 - green) * amount));
  const b = Math.min(255, Math.floor(blue + (255 - blue) * amount));
  return `#${(r << 16 | g << 8 | b).toString(16).padStart(6, '0')}`;
}

function darkenColor(hex: string, amount: number): string {
  const [red, green, blue] = parseHex(hex);
  const r = Math.max(0, Math.floor(red * (1 - amount)));
  const g = Math.max(0, Math.floor(green * (1 - amount)));
  const b = Math.max(0, Math.floor(blue * (1 - amount)));
  return `#${(r << 16 | g << 8 | b).toString(16).padStart(6, '0')}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const [red, green, blue] = parseHex(hex);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}
