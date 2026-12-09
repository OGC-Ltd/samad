package main

import (
	"testing"
	"time"
)

func TestHoursCopyWords(t *testing.T) {
	now := time.Date(2026, 12, 9, 16, 0, 0, 0, fleetZone) // a Wednesday
	today := time.Date(2026, 12, 9, 15, 22, 0, 0, fleetZone)
	before := time.Date(2026, 12, 1, 15, 22, 0, 0, fleetZone) // a Tuesday, the week before
	live := func(sec float64) *hoursLive { return &hoursLive{Total: sec} }
	h := func(hr, min int) float64 { return float64(hr*3600 + min*60) }

	for _, tc := range []struct {
		rule        string
		at          time.Time
		f           hoursFacts
		live        *hoursLive
		title, said string
	}{
		{ruleDriveDay, today, hoursFacts{}, live(h(9, 44)), "Over 9 h Driving in a Day",
			"has driven for 9 h 44 min today, beyond the 9 h daily driving limit"},
		{ruleDriveDay, before, hoursFacts{}, nil, "Over 9 h Driving in a Day",
			"has driven for more than 9 h on 1 Dec, beyond the 9 h daily driving limit"},
		{ruleDriveWeek, today, hoursFacts{}, live(h(49, 0)), "Over 48 h Driving in a Week",
			"has driven for 49 h this week, beyond the 48 h weekly driving limit"},
		{ruleWorkDay, today, hoursFacts{}, live(h(8, 30)), "Over 8 h Work in a Day",
			"has worked for 8 h 30 min today, beyond the 8 h daily working limit"},
		{ruleWorkWeek, before, hoursFacts{}, live(h(50, 0)), "Over 48 h Work in a Week",
			"has worked for 50 h in the week from Mon 30 Nov, beyond the 48 h weekly working limit"},
		{ruleTotalDay, today, hoursFacts{}, live(h(12, 5)), "Over 12 h Work in a Day",
			"has worked for 12 h 5 min today, overtime included, beyond the 12 h daily limit"},
		{ruleTotalWeek, today, hoursFacts{}, live(h(61, 0)), "Over 60 h Work in a Week",
			"has worked for 61 h this week, overtime included, beyond the 60 h weekly limit"},
		{ruleBreak, today, hoursFacts{}, live(h(4, 50)), "No Break After 4 h 30 min Driving",
			"has driven for 4 h 50 min without a break, beyond the 4 h 30 min limit before a break"},
		{ruleBreak, today, hoursFacts{}, nil, "No Break After 4 h 30 min Driving",
			"has driven for more than 4 h 30 min without a break, beyond the 4 h 30 min limit before a break"},
		{ruleRestDay, today, hoursFacts{Longest: h(7, 10)}, nil, "Daily Rest Too Short",
			"rested only 7 h 10 min in 24 h, short of the required 11 h of daily rest"},
		{ruleRestDay, today, hoursFacts{}, nil, "Daily Rest Too Short",
			"took no rest in 24 h, short of the required 11 h of daily rest"},
		{ruleRestWeek, today, hoursFacts{Longest: h(20, 0)}, nil, "No 24 h Weekly Rest",
			"rested only 20 h at most this week, short of the required 24 h of weekly rest"},
		{"something_new", today, hoursFacts{}, nil, "", ""},
	} {
		title, said := hoursCopy(tc.rule, tc.at, now, tc.f, tc.live)
		if title != tc.title || said != tc.said {
			t.Errorf("%s:\n got %q / %q\nwant %q / %q", tc.rule, title, said, tc.title, tc.said)
		}
	}
}
