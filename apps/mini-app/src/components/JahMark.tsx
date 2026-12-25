interface JahMarkProps {
  className?: string;
  alt?: string;
}

/**
 * JAH BINGO "J in the circle" emblem, cropped from the brand logo and served
 * from /public/jahMark.jpeg. Used on the opening, landing and onboarding screens.
 */
export function JahMark({ className = "h-10 w-10", alt = "JAH BINGO logo" }: JahMarkProps) {
  return (
    <img
      src="/jahMark.jpeg"
      alt={alt}
      draggable={false}
      className={`block shrink-0 select-none rounded-full object-cover ${className}`}
    />
  );
}
