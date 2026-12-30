import Link from "next/link";
import type { ReactNode } from "react";
import type { UserPublic } from "@/lib/api";
import { Avatar } from "./ui";

/** Avatar, name (linking to the profile) and @username, with actions on the right. */
export function UserRow({ user, meta, children }: { user: UserPublic; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-16 items-center gap-3 px-4 py-3 sm:px-5">
      <Avatar name={user.display_name} />
      <div className="min-w-0 flex-1">
        <Link href={`/u/${user.username}`} className="block truncate rounded text-[15px] font-semibold text-ink hover:underline">
          {user.display_name}
        </Link>
        <p className="truncate text-sm text-muted">
          @{user.username}
          {meta ? <> · {meta}</> : null}
        </p>
      </div>
      {children ? <div className="flex shrink-0 items-center gap-1.5">{children}</div> : null}
    </div>
  );
}
