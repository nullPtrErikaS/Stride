/** Thin notice for hosted demos. Shown when the build sets STRIDE_DEMO_NOTE=1 (on by default on Vercel). */
export function DemoNote({ show = process.env.STRIDE_DEMO_NOTE === "1" }: { show?: boolean }) {
  if (!show) return null;
  return (
    <p role="note" className="border-b border-line bg-sunken px-4 py-1.5 text-center text-xs text-muted">
      Demo: all data is fake and resets. Try <span className="font-medium text-ink">demo_maya</span> /{" "}
      <span className="font-medium text-ink">demo-password-123</span>
    </p>
  );
}
