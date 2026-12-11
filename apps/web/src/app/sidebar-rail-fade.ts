import { cn } from '../components/ui/cn';

export function railFade(isRail: boolean): string {
  return cn('truncate transition-opacity duration-150 motion-reduce:transition-none', isRail && 'opacity-0');
}
