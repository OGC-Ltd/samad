package main

// GET /alerts and friends, in fleet-server's shapes, from the partner's
// events feed. Every partner event is one of three kinds (since 2026-12-09
// only speeding and hours are listed: alertKinds):
//
//	speeding  the partner's over_speeding and geofence_speeding events
//	camera    everything else from the dashcams: driver and road alarms (no
//	          seatbelt, phone use, lane departure, fatigue…) and their
//	          informational notices (camera occlusion)
//	event     the platform's own (geofence entry and exit, approved driver)
//
// and one of our own: `hours`, the driver-hours breaches (hours.go), which go
// to the bell as well and are escalated and de-escalated here like the rest.
//
// Until 2026-11-07 the informational ones reached the bell only; the bell is
// now for driver hours and they are listed here, under All. The
// partner has no fuel data, so the page's fuel kind is never served.

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"
)

// The page's default window: today and the six days before it.
const defaultAlertDays = 7

const (
	kindSpeeding = "speeding"
	kindCamera   = "camera"
	kindEvent    = "event"
	kindHours    = "hours"
)

// The kinds the Alerts page lists (operator, 2026-12-09: "we should only be
// left with overspeeding and driving hours alerts"; the dashcam alarms have
// the Camera page, and geofence events are not policy breaches). Camera and
// event alerts are still kept, and can still be decided.
func (s *Server) alertKinds() []string {
	return []string{kindSpeeding, kindHours}
}

// onAlertsPage: whether an alert of this kind is listed and counted.
func onAlertsPage(kind string) bool { return kind == kindSpeeding || kind == kindHours }

// alertKind is the Alerts page kind of an event.
func alertKind(e PEvent) string {
	switch {
	case e.Source == "hours":
		return kindHours
	case isSpeeding(e):
		return kindSpeeding
	case e.Source == "device":
		return kindCamera
	}
	return kindEvent
}

type alertRow struct {
	e     PEvent
	kind  string
	alarm string    // the camera alarm filter it answers to, or ""
	at    time.Time // when it reached us: the order the page lists in
	stat  string
	read  bool
	hist  []Decision
}

func statusOf(hist []Decision) string {
	if len(hist) == 0 {
		return "open"
	}
	switch hist[len(hist)-1].Outcome {
	case "ESCALATED":
		return "escalated"
	case "DEESCALATED":
		return "deescalated"
	}
	return "open"
}

func choicesFor(status string) []map[string]any {
	var outs []string
	switch status {
	case "escalated":
		outs = []string{"DEESCALATED"}
	case "deescalated":
		outs = []string{"ESCALATED"}
	default:
		outs = []string{"ESCALATED", "DEESCALATED"}
	}
	list := make([]map[string]any, len(outs))
	for i, o := range outs {
		list[i] = map[string]any{"outcome": o, "reason": nil}
	}
	return list
}

// The camera alarms the page can pick out on their own (operator,
// 2026-11-20: "a filter of alerts of No Seatbelt, Phone Use, Driver
// Distracted"), in the page's order.
var cameraAlarms = []string{"no_seatbelt", "phone_use", "driver_distracted"}

// cameraAlarm is which of cameraAlarms a camera alert is, or "". Read from
// the partner's type key loosely, as reportKind does, so a renamed key that
// still says what it is lands in the right place.
func cameraAlarm(e PEvent) string {
	if alertKind(e) != kindCamera {
		return ""
	}
	t := strings.ToLower(e.Type)
	switch {
	case strings.Contains(t, "seatbelt"):
		return "no_seatbelt"
	case strings.Contains(t, "phone"):
		return "phone_use"
	case strings.Contains(t, "distract"):
		return "driver_distracted"
	}
	return ""
}

// alertRows: every listed alert that happened in [from, to), newest arrival
// first, with this person's read marks.
func (s *Server) alertRows(user string, from, to time.Time) []alertRow {
	var rows []alertRow
	for _, e := range s.listedEvents() {
		kind := alertKind(e)
		if !onAlertsPage(kind) {
			continue
		}
		occurred := parseTime(e.OccurredAt)
		if occurred.Before(from) || !occurred.Before(to) {
			continue
		}
		hist := s.store.Decisions(e.EventID)
		rows = append(rows, alertRow{
			e: e, kind: kind, alarm: cameraAlarm(e), at: parseTime(e.ReceivedAt), stat: statusOf(hist), hist: hist,
			read: s.store.IsRead(user, e.EventID, e.ReceivedAt),
		})
	}
	sort.Slice(rows, func(i, j int) bool {
		if !rows[i].at.Equal(rows[j].at) {
			return rows[i].at.After(rows[j].at)
		}
		return rows[i].e.EventID > rows[j].e.EventID
	})
	return rows
}

func (s *Server) alertJSON(r alertRow) map[string]any {
	e := r.e
	var decision any
	if len(r.hist) > 0 {
		decision = r.hist[len(r.hist)-1]
	}
	hist := r.hist
	if hist == nil {
		hist = []Decision{}
	}
	var speed *float64
	if e.Speed != nil {
		speed = e.Speed
	}
	driver := ""
	vname := e.Registration
	var unitOnline any // the unit's state now, for the copied report's Status
	if v, ok := s.store.Vehicle(e.VehicleID); ok {
		driver = driverName(v)
		vname = vehicleName(v)
		unitOnline = online(v.Position)
	}
	out := map[string]any{
		"kind":        r.kind,
		"id":          e.EventID,
		"orgId":       OrgID,
		"vehicleId":   vehicleKey(e.VehicleID),
		"plate":       e.Registration,
		"vehicleName": vname,
		"at":          e.OccurredAt,
		"arrivedAt":   e.ReceivedAt,
		"read":        r.read,
		"status":      r.stat,
		"decision":    decision,
		"history":     hist,
		"choices":     choicesFor(r.stat),
		"cleared":     nil,
		"unitOnline":  unitOnline,
	}
	if r.kind == kindHours {
		rule, detail := s.store.HoursText(e, time.Now()) // today's words with the running figure, old breaches too
		if e.Driver != "" {
			driver = e.Driver // who had the vehicle at the time
		}
		copyTitle, copyDid := s.store.HoursCopy(e, time.Now()) // the copied report's words (hours_copy.go)
		out["hours"] = map[string]any{
			"rule":       e.Type,
			"title":      rule,
			"detail":     detail,
			"driverName": driver,
			"copyTitle":  copyTitle,
			"copyDid":    copyDid,
		}
		return out
	}
	// A platform event reads as a camera alarm does: what, how serious, where.
	if r.kind == kindCamera || r.kind == kindEvent {
		label := e.TypeLabel
		if label == "" {
			label = strings.ReplaceAll(e.Type, "_", " ")
		}
		var road, cabin *string
		if e.Clips != nil {
			road, cabin = e.Clips.RoadFacing, e.Clips.DriverFacing
		}
		out["camera"] = map[string]any{
			"type":       e.Type,
			"label":      label,
			"severity":   severityOf(e),
			"speedKmh":   speed,
			"driverName": driver,
			"lat":        e.Latitude,
			"lng":        e.Longitude,
			"clips":      map[string]any{"roadFacing": road, "driverFacing": cabin},
		}
		return out
	}
	peak := 0.0
	if speed != nil {
		peak = *speed
	}
	over := peak - speedLimitKmh
	if over < 0 {
		over = 0
	}
	out["speeding"] = map[string]any{
		"peakKmh":     peak,
		"avgKmh":      peak,
		"limitKmh":    speedLimitKmh,
		"limitSource": "partner",
		"overByKmh":   over,
		"durationSec": nil,
		"distanceM":   nil,
		"frames":      1,
		"driverName":  driver,
		"endedAt":     e.OccurredAt,
		"lat":         e.Latitude,
		"lng":         e.Longitude,
		"place":       nil,
	}
	return out
}

func alertWindow(q map[string][]string) (time.Time, time.Time) {
	now := time.Now()
	from := fleetMidnight(now, defaultAlertDays-1)
	to := now
	if v := first(q, "from"); v != "" {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			from = t
		} else if t, err := time.Parse("2006-01-02", v); err == nil {
			from = t
		}
	}
	if v := first(q, "to"); v != "" {
		if t, err := time.Parse(time.RFC3339, v); err == nil {
			to = t
		} else if t, err := time.Parse("2006-01-02", v); err == nil {
			to = t
		}
	}
	return from, to
}

func first(q map[string][]string, k string) string {
	if v := q[k]; len(v) > 0 {
		return v[0]
	}
	return ""
}

// GET /alerts
func (s *Server) listAlerts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	user := userOf(r.Context())
	from, to := alertWindow(q)
	kind := q.Get("kind")
	if kind == "" {
		kind = "all"
	}
	status := q.Get("status")
	if status == "" {
		status = "open"
	}
	readF := q.Get("read")
	search := strings.ToUpper(strings.ReplaceAll(q.Get("q"), " ", ""))
	minOver, _ := strconv.ParseFloat(q.Get("minOverKmh"), 64)
	alarm := q.Get("alarm")
	if !contains(cameraAlarms, alarm) {
		alarm = ""
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	offset, _ := strconv.Atoi(q.Get("cursor"))
	orgOK := q.Get("orgs") == "" || contains(strings.Split(q.Get("orgs"), ","), OrgID)

	all := s.alertRows(user, from, to)
	if search != "" {
		kept := all[:0:0]
		for _, row := range all {
			if strings.Contains(strings.ToUpper(strings.ReplaceAll(row.e.Registration, " ", "")), search) {
				kept = append(kept, row)
			}
		}
		all = kept
	}

	// Counts per kind, camera alarm, status and read mark, before those
	// filters: the page's chips say what each choice would show.
	type countKey struct {
		kind   string
		alarm  string
		status string
		read   bool
	}
	counts := map[countKey]int{}
	for _, row := range all {
		counts[countKey{row.kind, row.alarm, row.stat, row.read}]++
	}

	page := []map[string]any{}
	hasNext := false
	if orgOK {
		var kept []alertRow
		for _, row := range all {
			if kind != "all" && row.kind != kind {
				continue
			}
			if alarm != "" && row.alarm != alarm {
				continue
			}
			if status != "all" && row.stat != status {
				continue
			}
			if readF == "read" && !row.read || readF == "unread" && row.read {
				continue
			}
			// "Over the limit by" narrows the overspeeds; it is not a
			// question a camera alarm answers, so those stay.
			if minOver > 0 && row.kind == kindSpeeding && (row.e.Speed == nil || *row.e.Speed-speedLimitKmh < minOver) {
				continue
			}
			kept = append(kept, row)
		}
		if offset < len(kept) {
			end := offset + limit
			if end >= len(kept) {
				end = len(kept)
			} else {
				hasNext = true
			}
			for _, row := range kept[offset:end] {
				page = append(page, s.alertJSON(row))
			}
		}
	}

	var countList any
	if offset == 0 {
		list := []map[string]any{}
		for k, n := range counts {
			c := map[string]any{"orgId": OrgID, "kind": k.kind, "status": k.status, "read": k.read, "n": n}
			if k.alarm != "" {
				c["alarm"] = k.alarm
			}
			list = append(list, c)
		}
		countList = list
	}
	var next any
	if hasNext {
		next = strconv.Itoa(offset + limit)
	}
	writeData(w, map[string]any{
		"orgs":        []any{map[string]any{"id": OrgID, "code": OrgCode, "name": OrgName, "kinds": s.alertKinds(), "canDecide": true}},
		"counts":      countList,
		"range":       map[string]any{"from": from.UTC().Format(time.RFC3339), "to": to.UTC().Format(time.RFC3339)},
		"data":        page,
		"cursor":      next,
		"hasNextPage": hasNext,
	})
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if strings.TrimSpace(v) == s {
			return true
		}
	}
	return false
}

// GET /alerts/summary: the badge, open and unread over the default week.
func (s *Server) alertSummary(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	from := fleetMidnight(now, defaultAlertDays-1)
	byKind := map[string]int{}
	for _, row := range s.alertRows(userOf(r.Context()), from, now) {
		if row.stat == "open" && !row.read {
			byKind[row.kind]++
		}
	}
	writeData(w, map[string]any{
		"open": byKind[kindSpeeding] + byKind[kindCamera] + byKind[kindEvent] + byKind[kindHours], "fuel": 0,
		"speeding": byKind[kindSpeeding], "camera": byKind[kindCamera], "event": byKind[kindEvent], "hours": byKind[kindHours],
		"from": from.UTC().Format(time.RFC3339),
	})
}

// GET /alerts/history: every listed alert held, a fleet day and kind at a time.
func (s *Server) alertHistory(w http.ResponseWriter, r *http.Request) {
	type key struct{ day, kind string }
	perDay := map[key]int{}
	for _, e := range s.listedEvents() {
		if kind := alertKind(e); onAlertsPage(kind) {
			perDay[key{fleetDay(parseTime(e.OccurredAt)), kind}]++
		}
	}
	days := []map[string]any{}
	for k, n := range perDay {
		days = append(days, map[string]any{"orgId": OrgID, "kind": k.kind, "day": k.day, "n": n})
	}
	sort.Slice(days, func(i, j int) bool {
		if days[i]["day"] != days[j]["day"] {
			return days[i]["day"].(string) < days[j]["day"].(string)
		}
		return days[i]["kind"].(string) < days[j]["kind"].(string)
	})
	writeData(w, map[string]any{"days": days})
}

// POST /alerts/read { items: [{ kind, id }] }
func (s *Server) markRead(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			Kind string `json:"kind"`
			ID   string `json:"id"`
		} `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid body")
		return
	}
	ids := make([]string, 0, len(body.Items))
	for _, it := range body.Items {
		ids = append(ids, it.ID)
	}
	n := s.store.MarkRead(userOf(r.Context()), ids)
	s.store.Save()
	writeData(w, map[string]any{"marked": n})
}

// POST /alerts/read-all
func (s *Server) markAllRead(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	s.store.MarkAllRead(userOf(r.Context()), now)
	s.store.Save()
	writeData(w, map[string]any{"readAt": now.UTC().Format(time.RFC3339)})
}

// POST /organisations/{org}/incidents/{kind}/{id}/review { outcome, note }
// Escalate (taken up with the driver) or de-escalate (not one) an overspeed
// or a camera alarm. A decision may be changed later; every one is kept.
func (s *Server) reviewAlert(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	kind, id := vars["kind"], vars["id"]
	var body struct {
		Outcome string `json:"outcome"`
		Note    string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid body")
		return
	}
	if body.Outcome != "ESCALATED" && body.Outcome != "DEESCALATED" {
		writeError(w, http.StatusBadRequest, "outcome must be ESCALATED or DEESCALATED")
		return
	}
	if len(strings.TrimSpace(body.Note)) < 3 {
		writeError(w, http.StatusBadRequest, "a note is required")
		return
	}
	found := false
	for _, e := range s.listedEvents() {
		if e.EventID == id && alertKind(e) == kind {
			found = true
			break
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, "no such alert")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	d := Decision{Outcome: body.Outcome, Note: strings.TrimSpace(body.Note), By: s.cfg.AdminName, At: now}
	s.store.Decide(id, d)
	s.store.MarkRead(userOf(r.Context()), []string{id})
	s.store.Save()
	writeData(w, map[string]any{"id": id, "review": map[string]any{"status": d.Outcome, "at": now, "by": d.By, "note": d.Note}})
}

// listedEvents is every event the Alerts page lists: the partner's, then the
// driver-hours breaches, which are stored apart from them.
func (s *Server) listedEvents() []PEvent {
	return append(s.store.Events(), s.store.HoursEvents()...)
}
