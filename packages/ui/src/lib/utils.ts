import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

export { formatDate, formatDateTime } from '@rems/utils/dates';

// Teach tailwind-merge the theme's custom tokens so `cn('shadow-card', 'shadow-none')` keeps only the last one.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      shadow: ['card', 'lift'],
      color: ['surface', 'primary-hover', 'primary-soft', 'accent', 'accent-soft'],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
