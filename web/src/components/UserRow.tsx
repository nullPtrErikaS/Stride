import Link from "next/link";
import type { ReactNode } from "react";
import type { UserPublic } from "@/lib/api";
import { Avatar, cx } from "./ui";

/**
 * Avatar, name (linking to the profile) and @username, with actions on the right.
 * `stackActions`: the actions get their own line under the name, so the name never truncates (request rows).
 */
export function UserRow({
  user, meta, below, children, stackActions = false,
}: {
  user: UserPublic;
  meta?: ReactNode;
  /** An extra line under the @username (e.g. an invitation), so it never squeezes the name. */
  below?: ReactNode;
  children?: ReactNode;
  stackActions?: boolean;
}) {
  return (
    <div className={cx("flex min-h-16 items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5", stackActions && "flex-wrap")}>
      <Avatar name={user.display_name} seed={user.username} />
      <div className="min-w-0 flex-1">
        <Link href={`/u/${user.username}`} className="block truncate rounded text-[15px] font-semibold text-ink hover:underline">
          {user.display_name}
        </Link>
        <p className={cx("text-sm text-muted", stackActions ? "break-words" : "truncate")}>
          @{user.username}
          {meta ? <> · {meta}</> : null}
        </p>
        {below ? <div className="mt-0.5">{below}</div> : null}
      </div>
      {/* No shrink-0: when the actions grow (e.g. a remove confirmation) they wrap instead of overflowing the row. */}
      {children ? (
        <div className={cx("flex min-w-0 flex-wrap items-center justify-end gap-1.5", stackActions && "w-full justify-start pl-[3.25rem]")}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
