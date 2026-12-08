package main

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"sync"
	"time"
)

// GET /organisations/{org}/vehicles/{vehicleId}/telemetry/day?day=YYYY-MM-DD&since=<ms>
//
// One fleet day of a unit's readings, for the vehicle panel and the clicked unit
// card (src/lib/vehicleDay): where and when it set off, the distance, idle time,
// the speed line, overspeeds. Until this route the panel read Samad's catch-all
// empty list and showed "Not moved today" on a unit the replay had driving all
// day (operator, 2026-12-08, KDJ 847X).
//
// From the partner's position history, which has position, speed and ignition
// only: fuel, engine hours and odometer stay "not available" in the panel.
//
// The panel re-reads every minute with `since` (its last reading). The server
// keeps each unit's day for a minute (teleTTL) and then asks the partner only
// for the tail, so an open panel costs about one partner call a minute however
// many people have it open.

// historyDays holds the days read for the panel.
type historyDays struct {
	mu   sync.Mutex
	days map[string]*teleDay
}

type teleDay struct {
	pts   []trackPoint
	until time.Time // read up to here
	at    time.Time // when last read
	used  time.Time
}

const (
	teleTTL     = 55 * time.Second // under the panel's minute, so each re-read can bring the next tail
	teleOverlap = 10 * time.Minute // the partner may file a fix a few minutes late
	teleMaxDays = 200              // units × days held; the least recently used goes first
	teleBack    = 31               // days back a panel may ask for
)

func newHistoryDays() *historyDays { return &historyDays{days: map[string]*teleDay{}} }

// day is the unit's fixes for the fleet day starting at `start`, read up to `now`
// for today, and whether the day is over (nothing more will come).
func (c *historyDays) day(ctx context.Context, h historian, vid int, start, now time.Time) ([]trackPoint, bool, error) {
	end := start.Add(24 * time.Hour)
	closed := !end.After(now.Add(-teleOverlap))
	key := fmt.Sprintf("%d|%s", vid, fleetDay(start))

	c.mu.Lock()
	held := c.days[key]
	if held != nil && ((closed && !held.until.Before(end)) || now.Sub(held.at) < teleTTL) {
		held.used = now
		pts := held.pts
		c.mu.Unlock()
		return pts, closed && !held.until.Before(end), nil
	}
	var old []trackPoint
	from := start
	if held != nil {
		old = held.pts
		from = held.until.Add(-teleOverlap)
		if from.Before(start) {
			from = start
		}
	}
	c.mu.Unlock()

	until := end
	if !closed {
		until = now
	}
	hist, err := h.History(ctx, vid, from, until)
	if err != nil {
		return nil, false, err
	}
	pts := mergeFixes(old, hist, start, end)

	c.mu.Lock()
	c.days[key] = &teleDay{pts: pts, until: until, at: now, used: now}
	for len(c.days) > teleMaxDays {
		var oldest string
		var t time.Time
		for k, d := range c.days {
			if oldest == "" || d.used.Before(t) {
				oldest, t = k, d.used
			}
		}
		delete(c.days, oldest)
	}
	c.mu.Unlock()
	return pts, closed, nil
}

// mergeFixes adds the partner's fixes to those held: inside the day, with a
// position, one per instant, in time order.
func mergeFixes(held []trackPoint, hist []PHistoryPoint, start, end time.Time) []trackPoint {
	byT := make(map[int64]trackPoint, len(held)+len(hist))
	for _, p := range held {
		byT[p.T] = p
	}
	for _, p := range hist {
		t := parseTime(p.Timestamp)
		if t.IsZero() || t.Before(start) || !t.Before(end) || (p.Latitude == 0 && p.Longitude == 0) {
			continue
		}
		byT[t.UnixMilli()] = trackPoint{T: t.UnixMilli(), Lat: p.Latitude, Lng: p.Longitude, Spd: p.Speed, Hdg: p.Course, Eng: p.Ignition}
	}
	out := make([]trackPoint, 0, len(byT))
	for _, p := range byT {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].T < out[j].T })
	return out
}

// dayColumns is the panel's shape (src/lib/vehicleDay decodeColumns): one array
// per field, `t` in seconds from the day's start.
func dayColumns(pts []trackPoint, start time.Time, complete bool) map[string]any {
	from := start.UnixMilli()
	t := make([]float64, len(pts))
	lat := make([]float64, len(pts))
	lng := make([]float64, len(pts))
	spd := make([]float64, len(pts))
	eng := make([]int, len(pts))
	for i, p := range pts {
		t[i] = float64(p.T-from) / 1000
		lat[i], lng[i], spd[i] = p.Lat, p.Lng, p.Spd
		if p.Eng {
			eng[i] = 1
		}
	}
	return map[string]any{"from": from, "t": t, "lat": lat, "lng": lng, "spd": spd, "eng": eng, "complete": complete}
}

func (s *Server) telemetryDay(w http.ResponseWriter, r *http.Request) {
	v, ok := s.vehicleParam(w, r)
	if !ok {
		return
	}
	now := time.Now()
	day := r.URL.Query().Get("day")
	if day == "" {
		day = fleetDay(now)
	}
	start, err := time.ParseInLocation("2006-01-02", day, fleetZone)
	if err != nil {
		writeError(w, http.StatusBadRequest, "day must be YYYY-MM-DD")
		return
	}
	if start.After(now) {
		writeError(w, http.StatusBadRequest, "that day has not started yet")
		return
	}
	if start.Before(fleetMidnight(now, teleBack)) {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("a day in the last %d days", teleBack))
		return
	}
	pts, complete, err := s.teleDays.day(r.Context(), s.client, v.VehicleID, start, now)
	if err != nil {
		partnerFailed(w, err)
		return
	}
	if since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64); err == nil {
		i := sort.Search(len(pts), func(i int) bool { return pts[i].T > since })
		pts = pts[i:]
	}
	writeData(w, dayColumns(pts, start, complete))
}
