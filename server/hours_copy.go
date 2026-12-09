package main

// The words of a driver-hours breach as an operator shares it on WhatsApp
// (the Alerts page's copy button, src/lib/breachCopy.js; operator,
// 2026-12-09): the report's title, and what the driver did, which the page
// puts after the driver's name: "Luka Wanjala Khaemba has driven for 9 h 44
// min today, beyond the 9 h daily driving limit, breaching the driver hours
// policies." Every limit in hours and minutes ("4 h 30 min", not "4.5 h").

import (
	"fmt"
	"time"
)

// The report's title per rule: "Policy Breach ⚠️ – <title>".
var hoursCopyTitle = map[string]string{
	ruleDriveDay:  "Over 9 h Driving in a Day",
	ruleDriveWeek: "Over 48 h Driving in a Week",
	ruleWorkDay:   "Over 8 h Work in a Day",
	ruleWorkWeek:  "Over 48 h Work in a Week",
	ruleTotalDay:  "Over 12 h Work in a Day",
	ruleTotalWeek: "Over 60 h Work in a Week",
	ruleBreak:     "No Break After 4 h 30 min Driving",
	ruleRestDay:   "Daily Rest Too Short",
	ruleRestWeek:  "No 24 h Weekly Rest",
}

// hm is "45 min", "9 h" or "9 h 44 min".
func hm(sec float64) string {
	m := int(sec / 60)
	switch {
	case m < 60:
		return fmt.Sprintf("%d min", m)
	case m%60 == 0:
		return fmt.Sprintf("%d h", m/60)
	}
	return fmt.Sprintf("%d h %d min", m/60, m%60)
}

// hoursCopy is a breach's title and what the driver did, as of now. A rule
// these words don't know gives "", "".
func hoursCopy(rule string, at, now time.Time, f hoursFacts, live *hoursLive) (title, did string) {
	title = hoursCopyTitle[rule]
	if title == "" {
		return "", ""
	}
	at = at.In(fleetZone)
	daySpan := "on " + at.Format("2 Jan")
	if fleetDay(at) == fleetDay(now) {
		daySpan = "today"
	}
	weekSpan := "in the week from " + fleetWeek(at).Format("Mon 2 Jan")
	if fleetWeek(at).Equal(fleetWeek(now)) {
		weekSpan = "this week"
	}
	// The figure: the running total where it is known, else "more than"
	// the limit it went past.
	figure := func() string {
		limit := hoursLimitOf[rule].Seconds()
		if live != nil && live.Total > limit {
			return hm(live.Total)
		}
		return "more than " + hm(limit)
	}

	switch rule {
	case ruleDriveDay:
		return title, fmt.Sprintf("has driven for %s %s, beyond the 9 h daily driving limit", figure(), daySpan)
	case ruleDriveWeek:
		return title, fmt.Sprintf("has driven for %s %s, beyond the 48 h weekly driving limit", figure(), weekSpan)
	case ruleWorkDay:
		return title, fmt.Sprintf("has worked for %s %s, beyond the 8 h daily working limit", figure(), daySpan)
	case ruleWorkWeek:
		return title, fmt.Sprintf("has worked for %s %s, beyond the 48 h weekly working limit", figure(), weekSpan)
	case ruleTotalDay:
		return title, fmt.Sprintf("has worked for %s %s, overtime included, beyond the 12 h daily limit", figure(), daySpan)
	case ruleTotalWeek:
		return title, fmt.Sprintf("has worked for %s %s, overtime included, beyond the 60 h weekly limit", figure(), weekSpan)
	case ruleBreak:
		driven := "more than 4 h 30 min"
		if live != nil && live.Total > driveBeforeRest.Seconds() {
			driven = hm(live.Total)
		}
		return title, fmt.Sprintf("has driven for %s without a break, beyond the 4 h 30 min limit before a break", driven)
	case ruleRestDay:
		if f.Longest < 60 {
			return title, "took no rest in 24 h, short of the required 11 h of daily rest"
		}
		return title, fmt.Sprintf("rested only %s in 24 h, short of the required 11 h of daily rest", hm(f.Longest))
	case ruleRestWeek:
		if f.Longest < 60 {
			return title, fmt.Sprintf("took no rest %s, short of the required 24 h of weekly rest", weekSpan)
		}
		return title, fmt.Sprintf("rested only %s at most %s, short of the required 24 h of weekly rest", hm(f.Longest), weekSpan)
	}
	return "", ""
}

// HoursCopy is hoursCopy with the breach's running figure from the
// vehicle's tally, as of now.
func (s *Store) HoursCopy(e PEvent, now time.Time) (title, did string) {
	at := parseTime(e.OccurredAt)
	if at.IsZero() {
		return "", ""
	}
	s.mu.RLock()
	live := s.hoursLive(e, now)
	s.mu.RUnlock()
	return hoursCopy(e.Type, at, now, hoursFactsOf(e), live)
}
