import { useEffect, useState } from 'react';

const fashionEmojis = ['👗', '👖', '👟', '👙', '🧥', '👚', '🧢', '👠', '👜'];

interface BrandedLoadingScreenProps {
  /** Optional status line shown under the changing emoji. */
  message?: string;
}

/**
 * Branded full-screen wait state. Used for the OAuth callback hand-off and the
 * signed-in route loading state so the app never shows a bare lime rectangle
 * between Google returning and the first real screen.
 */
const BrandedLoadingScreen = ({ message = 'Signing you in' }: BrandedLoadingScreenProps) => {
  const [emojiIndex, setEmojiIndex] = useState(0);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: ReturnType<typeof setInterval> | undefined;
    const updateAnimation = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      if (!reducedMotion.matches) {
        timer = setInterval(() => {
          setEmojiIndex((index) => (index + 1) % fashionEmojis.length);
        }, 600);
      }
    };
    updateAnimation();
    reducedMotion.addEventListener('change', updateAnimation);
    return () => {
      if (timer !== undefined) clearInterval(timer);
      reducedMotion.removeEventListener('change', updateAnimation);
    };
  }, []);

  return (
    <div className="native-safe-top fixed inset-0 min-h-[100svh] bg-primary flex flex-col items-center justify-center px-6" role="status" aria-live="polite">
      <div aria-hidden="true" className="flex h-20 w-20 items-center justify-center text-6xl leading-none">
        {fashionEmojis[emojiIndex]}
      </div>
      <p className="mt-4 text-sm font-medium text-primary-foreground">{message.replace(/[.…]+$/, '')}…</p>
    </div>
  );
};

export default BrandedLoadingScreen;
