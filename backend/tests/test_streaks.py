"""Tests for the streak engine. Deterministic: no wall-clock reads."""

from dataclasses import FrozenInstanceError
from datetime import date, datetime, timedelta, timezone

import pytest

from stride_api.streaks import (
    StreakInfo,
    friend_streak,
    local_date_for,
    personal_streak,
    today_in,
)

TODAY = date(2026, 6, 15)
D = timedelta(days=1)


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


def days_back(*offsets, base=TODAY):
    return [base - timedelta(days=o) for o in offsets]


# ---------------------------------------------------------------- today_in


class TestTodayIn:
    def test_tz_boundary_chicago_vs_utc(self):
        now = utc(2026, 3, 1, 5, 30)
        assert today_in("America/Chicago", now) == date(2026, 2, 28)
        assert today_in("UTC", now) == date(2026, 3, 1)

    def test_far_east_zone_is_ahead(self):
        now = utc(2026, 12, 31, 16, 0)
        assert today_in("Asia/Tokyo", now) == date(2027, 1, 1)

    def test_dst_spring_forward_day_chicago(self):
        # 2026-03-08: clocks jump 02:00 CST -> 03:00 CDT (08:00Z).
        assert today_in("America/Chicago", utc(2026, 3, 8, 5, 59)) == date(2026, 3, 7)  # 23:59 CST
        assert today_in("America/Chicago", utc(2026, 3, 8, 6, 0)) == date(2026, 3, 8)  # 00:00 CST
        assert today_in("America/Chicago", utc(2026, 3, 9, 4, 59)) == date(2026, 3, 8)  # 23:59 CDT
        assert today_in("America/Chicago", utc(2026, 3, 9, 5, 0)) == date(2026, 3, 9)  # 00:00 CDT

    def test_dst_fall_back_day_chicago(self):
        # 2026-11-01: clocks fall back 02:00 CDT -> 01:00 CST (07:00Z); day is 25h.
        assert today_in("America/Chicago", utc(2026, 11, 1, 4, 59)) == date(2026, 10, 31)  # 23:59 CDT
        assert today_in("America/Chicago", utc(2026, 11, 1, 5, 0)) == date(2026, 11, 1)  # 00:00 CDT
        assert today_in("America/Chicago", utc(2026, 11, 2, 5, 59)) == date(2026, 11, 1)  # 23:59 CST
        assert today_in("America/Chicago", utc(2026, 11, 2, 6, 0)) == date(2026, 11, 2)  # 00:00 CST

    def test_non_utc_aware_input_is_converted(self):
        plus9 = timezone(timedelta(hours=9))
        now = datetime(2026, 3, 1, 14, 30, tzinfo=plus9)  # == 05:30Z
        assert today_in("America/Chicago", now) == date(2026, 2, 28)

    @pytest.mark.parametrize("bad", ["Mars/Olympus_Mons", "", "../etc/passwd", "Not A Zone"])
    def test_unknown_tz_raises_value_error(self, bad):
        with pytest.raises(ValueError):
            today_in(bad, utc(2026, 1, 1))

    def test_naive_datetime_raises(self):
        with pytest.raises(ValueError):
            today_in("UTC", datetime(2026, 1, 1, 12, 0))

    def test_local_date_for_is_alias(self):
        now = utc(2026, 3, 1, 5, 30)
        assert local_date_for("America/Chicago", now) == date(2026, 2, 28)
        assert local_date_for is today_in


# ---------------------------------------------------------- personal_streak


class TestPersonalStreak:
    def test_empty(self):
        assert personal_streak([], TODAY) == StreakInfo(0, 0, False, None)

    def test_empty_generator(self):
        assert personal_streak((d for d in []), TODAY) == StreakInfo(0, 0, False, None)

    def test_single_post_today(self):
        assert personal_streak([TODAY], TODAY) == StreakInfo(1, 1, True, TODAY)

    def test_single_post_yesterday_is_alive(self):
        assert personal_streak([TODAY - D], TODAY) == StreakInfo(1, 1, True, TODAY - D)

    def test_single_post_two_days_ago_is_dead(self):
        info = personal_streak([TODAY - 2 * D], TODAY)
        assert info == StreakInfo(0, 1, False, TODAY - 2 * D)

    def test_consecutive_run_ending_today(self):
        assert personal_streak(days_back(0, 1, 2, 3, 4), TODAY) == StreakInfo(5, 5, True, TODAY)

    def test_gap_breaks_current_run(self):
        # today, yesterday, then a gap, then three days earlier
        info = personal_streak(days_back(0, 1, 3, 4, 5), TODAY)
        assert info == StreakInfo(2, 3, True, TODAY)

    def test_longest_greater_than_current(self):
        info = personal_streak(days_back(1) + days_back(10, 11, 12, 13, 14, 15), TODAY)
        assert info.current == 1
        assert info.longest == 6
        assert info.alive is True
        assert info.longest > info.current

    def test_dead_streak_keeps_longest(self):
        info = personal_streak(days_back(3, 4, 5, 6), TODAY)
        assert info == StreakInfo(0, 4, False, TODAY - 3 * D)

    def test_duplicates_are_deduped(self):
        info = personal_streak([TODAY, TODAY, TODAY - D, TODAY - D, TODAY], TODAY)
        assert info == StreakInfo(2, 2, True, TODAY)

    def test_unsorted_input(self):
        info = personal_streak(days_back(2, 0, 4, 1, 3), TODAY)
        assert info == StreakInfo(5, 5, True, TODAY)

    def test_future_dates_ignored(self):
        info = personal_streak([TODAY + D, TODAY + 5 * D, TODAY - D], TODAY)
        assert info == StreakInfo(1, 1, True, TODAY - D)

    def test_only_future_dates_is_empty(self):
        assert personal_streak([TODAY + D], TODAY) == StreakInfo(0, 0, False, None)

    def test_run_across_month_and_year_boundary(self):
        today = date(2027, 1, 2)
        dates = [date(2026, 12, 30), date(2026, 12, 31), date(2027, 1, 1), date(2027, 1, 2)]
        assert personal_streak(dates, today) == StreakInfo(4, 4, True, today)

    def test_run_across_leap_day(self):
        today = date(2028, 3, 1)
        dates = [date(2028, 2, 28), date(2028, 2, 29), date(2028, 3, 1)]
        assert personal_streak(dates, today) == StreakInfo(3, 3, True, today)

    def test_run_across_chicago_dst_days(self):
        # Posts stamped in Chicago local time around both 2026 DST changes.
        tz = "America/Chicago"
        stamps = [
            utc(2026, 3, 7, 18, 0),  # Mar 7 noon CST
            utc(2026, 3, 8, 17, 0),  # Mar 8 noon CDT (spring forward day)
            utc(2026, 3, 9, 4, 30),  # Mar 8 23:30 CDT (second post same local day)
            utc(2026, 3, 9, 17, 0),  # Mar 9 noon CDT
        ]
        dates = [local_date_for(tz, s) for s in stamps]
        today = today_in(tz, utc(2026, 3, 10, 4, 0))  # Mar 9 23:00 CDT
        assert today == date(2026, 3, 9)
        assert personal_streak(dates, today) == StreakInfo(3, 3, True, date(2026, 3, 9))

        stamps = [
            utc(2026, 10, 31, 17, 0),  # Oct 31 noon CDT
            utc(2026, 11, 1, 6, 30),  # Nov 1 01:30 CDT (first 1:30)
            utc(2026, 11, 1, 7, 30),  # Nov 1 01:30 CST (second 1:30, same day)
            utc(2026, 11, 2, 5, 59),  # Nov 1 23:59 CST
        ]
        dates = [local_date_for(tz, s) for s in stamps]
        assert dates.count(date(2026, 11, 1)) == 3
        today = today_in(tz, utc(2026, 11, 2, 15, 0))  # Nov 2 09:00 CST
        assert personal_streak(dates, today) == StreakInfo(2, 2, True, date(2026, 11, 1))

    def test_streakinfo_is_frozen(self):
        info = personal_streak([TODAY], TODAY)
        with pytest.raises(FrozenInstanceError):
            info.current = 99  # type: ignore[misc]


# ------------------------------------------------------------ friend_streak


class TestFriendStreak:
    def test_both_empty(self):
        assert friend_streak([], [], TODAY, TODAY) == StreakInfo(0, 0, False, None)

    def test_no_overlap(self):
        a = days_back(0, 2, 4)
        b = days_back(1, 3, 5)
        assert friend_streak(a, b, TODAY, TODAY) == StreakInfo(0, 0, False, None)

    def test_one_side_empty(self):
        assert friend_streak(days_back(0, 1), [], TODAY, TODAY) == StreakInfo(0, 0, False, None)

    def test_intersection_only_counts(self):
        a = days_back(0, 1, 2, 3)
        b = days_back(0, 1, 3)  # B missed day 2
        assert friend_streak(a, b, TODAY, TODAY) == StreakInfo(2, 2, True, TODAY)

    def test_shared_today(self):
        assert friend_streak([TODAY], [TODAY], TODAY, TODAY) == StreakInfo(1, 1, True, TODAY)

    def test_alive_boundary_same_zone(self):
        # Latest shared date == today - 1 -> alive
        alive = friend_streak(days_back(1, 2), days_back(1, 2), TODAY, TODAY)
        assert alive == StreakInfo(2, 2, True, TODAY - D)
        # Latest shared date == today - 2 -> dead
        dead = friend_streak(days_back(2, 3), days_back(2, 3), TODAY, TODAY)
        assert dead == StreakInfo(0, 2, False, TODAY - 2 * D)

    def test_different_zones_alive_uses_min_today(self):
        # A in Tokyo is already on Jan 2; B in Chicago is still on Jan 1.
        today_a = today_in("Asia/Tokyo", utc(2027, 1, 1, 16, 0))
        today_b = today_in("America/Chicago", utc(2027, 1, 1, 16, 0))
        assert (today_a, today_b) == (date(2027, 1, 2), date(2027, 1, 1))
        shared = [date(2026, 12, 30), date(2026, 12, 31)]
        # Latest shared Dec 31 >= min(Jan 2, Jan 1) - 1 = Dec 31 -> alive
        info = friend_streak(shared, shared, today_a, today_b)
        assert info == StreakInfo(2, 2, True, date(2026, 12, 31))
        # Argument order does not matter
        assert friend_streak(shared, shared, today_b, today_a) == info

    def test_different_zones_dead_boundary(self):
        today_a, today_b = date(2027, 1, 2), date(2027, 1, 1)
        shared = [date(2026, 12, 29), date(2026, 12, 30)]
        # Latest shared Dec 30 < Dec 31 -> dead
        info = friend_streak(shared, shared, today_a, today_b)
        assert info == StreakInfo(0, 2, False, date(2026, 12, 30))

    def test_different_zones_ahead_user_posts_new_day(self):
        # A (ahead) posted on Jan 2; B can't have yet. Shared still ends Jan 1.
        today_a, today_b = date(2027, 1, 2), date(2027, 1, 1)
        a = [date(2026, 12, 31), date(2027, 1, 1), date(2027, 1, 2)]
        b = [date(2026, 12, 31), date(2027, 1, 1)]
        assert friend_streak(a, b, today_a, today_b) == StreakInfo(2, 2, True, date(2027, 1, 1))

    def test_future_dates_beyond_max_today_ignored(self):
        today_a, today_b = date(2027, 1, 2), date(2027, 1, 1)
        far = date(2027, 1, 5)
        a = [date(2027, 1, 1), date(2027, 1, 2), far]
        b = [date(2027, 1, 1), date(2027, 1, 2), far]
        # Jan 2 is <= max(today) so it counts; Jan 5 is skew and is dropped.
        assert friend_streak(a, b, today_a, today_b) == StreakInfo(2, 2, True, date(2027, 1, 2))

    def test_friend_longest_greater_than_current(self):
        a = days_back(0) + days_back(5, 6, 7, 8)
        b = days_back(0, 2) + days_back(5, 6, 7, 8)
        info = friend_streak(a, b, TODAY, TODAY)
        assert info == StreakInfo(1, 4, True, TODAY)

    def test_friend_duplicates_and_unsorted(self):
        a = [TODAY, TODAY - D, TODAY, TODAY - 2 * D]
        b = [TODAY - 2 * D, TODAY, TODAY - D, TODAY - D]
        assert friend_streak(a, b, TODAY, TODAY) == StreakInfo(3, 3, True, TODAY)

    def test_accepts_generators(self):
        a = (d for d in days_back(0, 1))
        b = (d for d in days_back(0, 1))
        assert friend_streak(a, b, TODAY, TODAY) == StreakInfo(2, 2, True, TODAY)
