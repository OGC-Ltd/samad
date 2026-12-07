package main

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

// monthSample: November 2026, counted from the 8th, seen on 3 December.
// Three trucks and a trailer: KDA 001A works most days and breaks the rules,
// KDA 002B works a little, KDA 003C sends data but never moves, the trailer
// sends nothing at all.
func monthSample() monthIn {
	from, end, _ := monthBounds("2026-11")
	now := time.Date(2026, 12, 3, 10, 0, 0, 0, fleetZone)
	pos := func(on bool, last time.Time) *PPosition {
		st := "offline"
		if on {
			st = "stationary"
		}
		return &PPosition{MotionStatus: st, LastUpdate: last.UTC().Format(time.RFC3339)}
	}
	in := monthIn{
		Key: "2026-11", From: from, End: end, Now: now,
		CountedFrom: time.Date(2026, 11, 8, 0, 0, 0, 0, fleetZone),
		Vehicles: []PVehicle{
			{VehicleID: 1, Registration: "KDA 001A", Type: "TRUCK", Position: pos(true, now)},
			{VehicleID: 2, Registration: "KDA 002B", Type: "TRUCK", Position: pos(false, now.Add(-48*time.Hour))},
			{VehicleID: 3, Registration: "KDA 003C", Type: "TRUCK", Position: pos(true, now)},
			{VehicleID: 4, Registration: "ZD 4444", Type: "TRAILER"},
		},
		Days:      map[string]map[int]DayStats{},
		Untracked: 2,
		Outcome:   func(string) string { return "" },
	}
	// KDA 001A: 100 km on each of 8–30 Nov (23 days), Jane driving, John on the 30th.
	for d := 8; d <= 30; d++ {
		day := time.Date(2026, 11, d, 0, 0, 0, 0, fleetZone).Format("2006-01-02")
		in.Days[day] = map[int]DayStats{1: {Km: 100, Driver: "JANE DOE"}, 3: {Km: 0}}
		if d == 30 {
			in.Days[day][1] = DayStats{Km: 100, Driver: "John Roe"}
		}
	}
	// KDA 002B: 40 km on the 9th and the 20th, a placeholder driver.
	in.Days["2026-11-09"][2] = DayStats{Km: 40, Driver: "Samad DriverA"}
	in.Days["2026-11-20"][2] = DayStats{Km: 40}
	// A day in December (not November's) and one before the count began.
	in.Days["2026-12-01"] = map[int]DayStats{2: {Km: 500}}
	in.Days["2026-11-07"] = map[int]DayStats{1: {Km: 999}}

	at := func(d, h int) string { return time.Date(2026, 11, d, h, 0, 0, 0, fleetZone).UTC().Format(time.RFC3339) }
	ev := func(id, typ string, veh, d, h int) PEvent {
		return PEvent{EventID: id, Type: typ, VehicleID: veh, OccurredAt: at(d, h)}
	}
	in.Events = []PEvent{
		ev("a", "over_speeding", 1, 9, 10), ev("b", "over_speeding", 1, 16, 10), ev("c", "over_speeding", 1, 23, 10),
		ev("d", "seatbelt_off", 1, 30, 10), ev("e", "harsh_braking", 2, 9, 11),
		ev("f", "phone_use", 1, 30, 12), // John's day
		ev("g", "camera_occlusion", 3, 12, 8),
		ev("h", "over_speeding", 1, 5, 10),   // before the count began
		ev("i", "something_else", 1, 12, 10), // not a breach
		{EventID: "j", Type: "over_speeding", VehicleID: 1, OccurredAt: "2026-11-30T21:30:00Z"}, // 1 Dec in Nairobi
	}
	in.Hours = []PEvent{
		{EventID: "h1", Type: ruleWorkDay, VehicleID: 1, Driver: "JANE DOE", OccurredAt: at(10, 18)},
		{EventID: "h2", Type: ruleBreak, VehicleID: 1, Driver: "Jane Doe", OccurredAt: at(24, 14)},
		{EventID: "h3", Type: ruleRestDay, VehicleID: 2, Driver: "Unassigned", OccurredAt: at(20, 6)},
	}
	return in
}

func TestMonthlyFigures(t *testing.T) {
	rep := buildMonthly(monthSample())

	p := rep.Period
	if p.Label != "November 2026" || p.Days != 30 || !p.Complete || p.CountedFrom == 0 {
		t.Errorf("period: %+v", p)
	}
	if got := []string{rep.Weeks[0].Label, rep.Weeks[3].Label}; got[0] != "1–7" || got[1] != "22–30" {
		t.Errorf("weeks: %v", got)
	}
	if rep.Weeks[0].Counted || !rep.Weeks[1].Counted {
		t.Errorf("1–7 is before the count began, 8–14 is counted: %+v", rep.Weeks)
	}

	u := rep.Use
	if u.Units != 4 || u.Reporting != 3 || u.NoData != 1 || u.Worked != 2 {
		t.Errorf("units %d reporting %d noData %d worked %d", u.Units, u.Reporting, u.NoData, u.Worked)
	}
	if u.Km != 2380 {
		t.Errorf("km: %v, want 23×100 + 2×40 (not December's, not the 7th)", u.Km)
	}
	if u.KmPerWorkingDay == nil || *u.KmPerWorkingDay != 2380.0/25 {
		t.Errorf("km per working day: %v", u.KmPerWorkingDay)
	}
	if u.DayBands["twentyOnePlus"] != 1 || u.DayBands["fifteenPlus"] != 1 || u.DayBands["twentyFivePlus"] != 0 {
		t.Errorf("day bands: %v", u.DayBands)
	}
	if u.IdleCount != 2 || u.Idle[0].Plate != "KDA 003C" || u.Idle[1].Plate != "ZD 4444" || !u.Idle[1].Silent || u.Idle[0].Silent {
		t.Errorf("idle: %+v", u.Idle)
	}
	if u.Weeks[1].Km != 740 || u.Weeks[1].Moved != 2 {
		t.Errorf("8–14: %+v", u.Weeks[1])
	}

	s := rep.Safety
	if s.Total != 6 {
		t.Errorf("incidents: %d, want 6 (not the 5th, not the camera, not the other, not 1 Dec)", s.Total)
	}
	kind := map[string]monthKind{}
	for _, k := range s.Kinds {
		kind[k.Key] = k
	}
	if kind["overspeed"].Total != 3 || kind["overspeed"].Units != 1 || kind["overspeed"].Weeks[1] != 1 {
		t.Errorf("overspeed: %+v", kind["overspeed"])
	}
	if s.Per1000 == nil || *s.Per1000 < 2.52 || *s.Per1000 > 2.53 {
		t.Errorf("per 1,000 km: %v", s.Per1000)
	}
	// Every unit, most first, those with none last in plate order.
	var plates []string
	for _, u := range s.ByUnit {
		plates = append(plates, u.Plate)
	}
	if strings.Join(plates, ",") != "KDA 001A,KDA 002B,KDA 003C,ZD 4444" || s.ByUnit[0].Total != 5 || s.ByUnit[0].Driver != "Jane Doe" || s.ByUnit[3].Total != 0 {
		t.Errorf("by unit: %+v", s.ByUnit)
	}
	if len(s.Drivers) != 2 || s.Drivers[0].Driver != "Jane Doe" || s.Drivers[0].Total != 3 || s.Drivers[1].Driver != "John Roe" {
		t.Errorf("drivers: %+v (the placeholder driver is no driver)", s.Drivers)
	}
	if s.Drivers[0].Km != 2200 {
		t.Errorf("Jane's km: %v", s.Drivers[0].Km)
	}

	h := rep.Hours
	if h.Total != 3 || h.Drivers != 1 || h.Top[0].Driver != "Jane Doe" || h.Top[0].Count != 2 {
		t.Errorf("hours: %+v", h)
	}
	// Jane drove 8–29 Nov (22 days) and John the 30th: two drivers, 23
	// driving days; Jane breached on the 10th and the 24th, John never.
	if h.DriversDriving != 2 || h.DriversCompliant != 1 || h.DriverDays != 23 || h.DaysCompliant != 21 {
		t.Errorf("compliance: drivers %d/%d, days %d/%d", h.DriversCompliant, h.DriversDriving, h.DaysCompliant, h.DriverDays)
	}
	if h.ByRule[0].Key != ruleWorkDay || h.ByRule[0].Count != 1 {
		t.Errorf("by rule: %+v", h.ByRule)
	}

	if r := rep.Reviews; r.Incidents != 6 || r.Unreviewed != 6 {
		t.Errorf("reviews: %+v", r)
	}

	hl := rep.Health
	if hl.Units != 4 || hl.Online != 2 || hl.Offline != 2 || hl.CameraCovered != 1 || hl.Untracked != 2 {
		t.Errorf("health: %+v", hl)
	}
	if hl.OfflineList[0].Plate != "ZD 4444" || hl.OfflineList[0].Last != 0 {
		t.Errorf("never heard from comes first: %+v", hl.OfflineList)
	}
}

func TestMonthlyReviewsAndToDate(t *testing.T) {
	in := monthSample()
	in.Outcome = func(id string) string {
		switch id {
		case "a":
			return "ESCALATED"
		case "b", "c":
			return "DEESCALATED"
		}
		return ""
	}
	if r := buildMonthly(in).Reviews; r.Escalated != 1 || r.Dismissed != 2 || r.Unreviewed != 3 {
		t.Errorf("reviews: %+v", r)
	}
	// Seen on 15 November: to date, and the 22nd onwards not counted yet.
	in.Now = time.Date(2026, 11, 15, 12, 0, 0, 0, fleetZone)
	rep := buildMonthly(in)
	if rep.Period.Complete || rep.Weeks[3].Counted || !rep.Weeks[2].Counted {
		t.Errorf("to date: %+v %+v", rep.Period, rep.Weeks)
	}
	if rep.Use.Km != 800+40 {
		t.Errorf("km to the 15th, 12:00: %v", rep.Use.Km)
	}
}

func TestMonthBounds(t *testing.T) {
	from, end, ok := monthBounds("2026-02")
	if !ok || from.Format(time.RFC3339) != "2026-02-01T00:00:00+03:00" || end.Format("2006-01-02") != "2026-03-01" {
		t.Errorf("February: %v %v %v", from, end, ok)
	}
	for _, bad := range []string{"2026-13", "2026-1", "Nov", "", "2026-11-01"} {
		if _, _, ok := monthBounds(bad); ok {
			t.Errorf("%q accepted", bad)
		}
	}
	if got := lastFinishedMonth(time.Date(2026, 1, 1, 0, 30, 0, 0, fleetZone)); got != "2025-12" {
		t.Errorf("last finished month on 1 Jan: %s", got)
	}
	// 21:30 UTC on 31 Dec is already 1 Jan in Nairobi.
	if got := lastFinishedMonth(time.Date(2025, 12, 31, 21, 30, 0, 0, time.UTC)); got != "2025-12" {
		t.Errorf("Nairobi's month: %s", got)
	}
}

func TestMonthlyRoute(t *testing.T) {
	h := newHarness(t)
	token, _ := h.login()
	now := time.Now().In(fleetZone)
	this := now.Format("2006-01")
	rec := h.do("GET", "/api/v1/reports/monthly/figures?org=samad&month="+this, token, nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"key":"`+this+`"`) {
		t.Fatalf("this month: %d %s", rec.Code, rec.Body)
	}
	// Last month by default: counted from the kept records, or refused once
	// none of it is kept any more (from about the 30th of this month).
	if rec := h.do("GET", "/api/v1/reports/monthly/figures?org=samad", token, nil); rec.Code != http.StatusOK && rec.Code != http.StatusBadRequest {
		t.Errorf("last month by default: %d %s", rec.Code, rec.Body)
	}
	old := time.Date(now.Year(), now.Month()-3, 1, 0, 0, 0, 0, fleetZone).Format("2006-01")
	next := time.Date(now.Year(), now.Month()+1, 1, 0, 0, 0, 0, fleetZone).Format("2006-01")
	for _, m := range []string{old, next, "2026-13", "x"} {
		if rec := h.do("GET", "/api/v1/reports/monthly/figures?org=samad&month="+m, token, nil); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d", m, rec.Code)
		}
	}
	if rec := h.do("GET", "/api/v1/reports/monthly/figures?org=samad&month="+this, "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("signed out: %d", rec.Code)
	}
}
