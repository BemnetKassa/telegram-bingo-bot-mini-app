export function ToggleSwitch(props: {
  checked: boolean;
  onChange: () => void;
  label: string;
  className?: string;
}) {
  const { checked, onChange, label, className = "" } = props;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 active:scale-95 ${
        checked
          ? "bg-emerald-500 shadow-[0_0_14px_rgba(16,185,129,0.55)]"
          : "bg-white/15 ring-1 ring-white/10"
      } ${className}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}
