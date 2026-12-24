import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Joins class names. Later ones win when two set the same thing. */
export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes));
