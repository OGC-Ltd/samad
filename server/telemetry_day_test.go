package main

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// A fix a minute between from and to: moving (40 km/h, ignition on) after 06:00, else parked.
type stepHistory struct {
	calls []([2]time.Time)
}

func (f *stepHistory) History(_ context.Context, _ int, from, to time.Time) ([]PHistoryPoint, error) {
	f.calls = append(f.calls, [2]time.Time{from, to})
	var out []PHistoryPoint
	for t := from.Truncate(time.Minute); t.Before(to); t = t.Add(time.Minute) {
		if t.Before(from) {
			continue
		}
		spd, on := 0.0, false
		if t.In(fleetZone).Hour() >= 6 {
			spd, on = 40, true
		}
		out = append(out, PHistoryPoint{Timestamp: t.UTC().Format(time.RFC3339), Latitude: -1.3, Longitude: 36.8, Speed: spd, Ignition: on})
	}
	// a fix with no position is left out
	out = append(out, PHistoryPoint{Timestamp: from.UTC().Format(time.RFC3339)})
	return out, nil
}

func TestTelemetryDayReadsTheTailOnly(t *testing.T) {
	start := time.Date(2026, 12, 8, 0, 0, 0, 0, fleetZone)
	now := start.Add(7 * time.Hour)
	h := &stepHistory{}
	c := newHistoryDays()

	pts, complete, err := c.day(context.Background(), h, 7, start, now)
	if err != nil || complete || len(pts) != 7*60 || len(h.calls) != 1 {
		t.Fatalf("first read: %d points, complete %v, %d calls, %v", len(pts), complete, len(h.calls), err)
	}
	if !h.calls[0][0].Equal(start) || !h.calls[0][1].Equal(now) {
		t.Errorf("first read asked %v", h.calls[0])
	}

	// Within a minute: from what is held, no partner call
	if _, _, _ = c.day(context.Background(), h, 7, start, now.Add(30*time.Second)); len(h.calls) != 1 {
		t.Errorf("re-read inside a minute called the partner: %d calls", len(h.calls))
	}

	// A minute on: only the tail, from 10 minutes before the last read (late fixes), merged
	later := now.Add(2 * time.Minute)
	pts, _, _ = c.day(context.Background(), h, 7, start, later)
	if len(h.calls) != 2 || !h.calls[1][0].Equal(now.Add(-teleOverlap)) || !h.calls[1][1].Equal(later) {
		t.Fatalf("tail read asked %v", h.calls)
	}
	if len(pts) != 7*60+2 {
		t.Errorf("after the tail: %d points, want %d (no repeats)", len(pts), 7*60+2)
	}
	for i := 1; i < len(pts); i++ {
		if pts[i].T <= pts[i-1].T {
			t.Fatalf("points out of order at %d", i)
		}
	}

	// A past day is read once, whole, and is complete
	y := start.Add(-24 * time.Hour)
	pts, complete, _ = c.day(context.Background(), h, 7, y, now)
	if !complete || len(pts) != 24*60 {
		t.Errorf("yesterday: %d points, complete %v", len(pts), complete)
	}
	n := len(h.calls)
	_, _, _ = c.day(context.Background(), h, 7, y, now.Add(time.Hour))
	if len(h.calls) != n {
		t.Errorf("a complete day was read again")
	}
}

func TestDayColumns(t *testing.T) {
	start := time.Date(2026, 12, 8, 0, 0, 0, 0, fleetZone)
	pts := []trackPoint{{T: start.Add(90 * time.Second).UnixMilli(), Lat: -1.3, Lng: 36.8, Spd: 40, Eng: true}, {T: start.Add(2 * time.Minute).UnixMilli(), Lat: -1.31, Lng: 36.81}}
	d := dayColumns(pts, start, false)
	if d["from"] != start.UnixMilli() || d["t"].([]float64)[0] != 90 || d["eng"].([]int)[0] != 1 || d["eng"].([]int)[1] != 0 || d["spd"].([]float64)[0] != 40 || d["complete"] != false {
		t.Errorf("columns: %v", d)
	}
}

func TestTelemetryDayRoute(t *testing.T) {
	h := newHarness(t)
	token, _ := h.login()
	h.store.SetVehicles([]PVehicle{{VehicleID: 7, Registration: "KDN506L"}})
	base := "/api/v1/organisations/samad/vehicles/"
	now := time.Now()
	for q, want := range map[string]int{
		"7/telemetry/day?day=bad":                                         http.StatusBadRequest,
		"7/telemetry/day?day=" + fleetDay(now.Add(48*time.Hour)):          http.StatusBadRequest,
		"7/telemetry/day?day=" + fleetDay(fleetMidnight(now, teleBack+2)): http.StatusBadRequest,
		"99/telemetry/day?day=" + fleetDay(now):                           http.StatusNotFound,
	} {
		if rec := h.do("GET", base+q, token, nil); rec.Code != want {
			t.Errorf("%s: %d, want %d", q, rec.Code, want)
		}
	}
	if rec := h.do("GET", base+"7/telemetry/day", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("no login: %d", rec.Code)
	}
}
