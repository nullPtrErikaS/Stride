"""Posts, feed, per-user post lists and cheers (B5)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, delete, select

from ..deps import ClockDep, CurrentUser, SessionDep
from ..live import Event, Publish
from ..models import Cheer, Post, User
from ..schemas import PostIn, PostOut, PostPage
from ..social import can_see_posts_of, friend_ids, page_posts, posts_out, user_or_404
from ..streaks import local_date_for
from ..timeutil import to_db

router = APIRouter(tags=["posts"])

Limit = Annotated[int, Query(ge=1, le=50)]
Cursor = Annotated[str | None, Query()]

_NOT_FOUND = HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")


def _visible_post(session: Session, me: User, post_id: int) -> Post:
    post = session.get(Post, post_id)
    if post is None or not can_see_posts_of(session, me.id, post.author_id):
        raise _NOT_FOUND
    return post


@router.post("/posts", response_model=PostOut, status_code=status.HTTP_201_CREATED)
def create_post(body: PostIn, me: CurrentUser, session: SessionDep, clock: ClockDep, publish: Publish) -> PostOut:
    now = clock()
    post = Post(author_id=me.id, text=body.text, created_at=to_db(now), local_date=local_date_for(me.tz, now))
    session.add(post)
    session.commit()
    session.refresh(post)
    out = posts_out(session, [post], me.id)[0]
    publish(Event(type="post.created", post_id=post.id, author_id=me.id))
    return out


@router.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_post(post_id: int, me: CurrentUser, session: SessionDep, publish: Publish) -> Response:
    post = session.get(Post, post_id)
    if post is None or post.author_id != me.id:
        raise _NOT_FOUND  # 404 for others too, so a post's existence isn't leaked
    session.exec(delete(Cheer).where(Cheer.post_id == post.id))
    session.delete(post)
    session.commit()
    publish(Event(type="post.deleted", post_id=post_id, author_id=me.id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/feed", response_model=PostPage)
def feed(me: CurrentUser, session: SessionDep, cursor: Cursor = None, limit: Limit = 20) -> PostPage:
    items, next_cursor = page_posts(session, [me.id, *friend_ids(session, me.id)], me.id, cursor, limit)
    return PostPage(items=items, next_cursor=next_cursor)


@router.get("/users/{username}/posts", response_model=PostPage)
def user_posts(
    username: str, me: CurrentUser, session: SessionDep, cursor: Cursor = None, limit: Limit = 20
) -> PostPage:
    user = user_or_404(session, username)
    if not can_see_posts_of(session, me.id, user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    items, next_cursor = page_posts(session, [user.id], me.id, cursor, limit)
    return PostPage(items=items, next_cursor=next_cursor)


@router.post("/posts/{post_id}/cheer", response_model=PostOut)
def cheer(post_id: int, me: CurrentUser, session: SessionDep, clock: ClockDep, publish: Publish) -> PostOut:
    post = _visible_post(session, me, post_id)
    existing = session.exec(select(Cheer).where(Cheer.post_id == post.id, Cheer.user_id == me.id)).first()
    changed = False
    if existing is None:
        session.add(Cheer(post_id=post.id, user_id=me.id, created_at=to_db(clock())))
        try:
            session.commit()
            changed = True
        except IntegrityError:
            session.rollback()  # a parallel request cheered first (and published); cheering is idempotent
        session.refresh(post)
    out = posts_out(session, [post], me.id)[0]
    if changed:
        publish(Event(type="cheer.updated", post_id=post.id, author_id=post.author_id, actor_id=me.id))
    return out


@router.delete("/posts/{post_id}/cheer", response_model=PostOut)
def uncheer(post_id: int, me: CurrentUser, session: SessionDep, publish: Publish) -> PostOut:
    post = _visible_post(session, me, post_id)
    removed = session.exec(delete(Cheer).where(Cheer.post_id == post.id, Cheer.user_id == me.id)).rowcount
    session.commit()
    out = posts_out(session, [post], me.id)[0]
    if removed:
        publish(Event(type="cheer.updated", post_id=post.id, author_id=post.author_id, actor_id=me.id))
    return out
