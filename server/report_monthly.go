package main

// GET /reports/monthly/figures?org=&month=YYYY-MM — the Monthly report's
// figures (operator, 2026-12-07: "the monthly report that is in raitrack to
// Samad, same format"). The page lays them out as Rai Track's executive
// report does (src/lib/monthlyReportDoc.js) and makes the PDF itself.
//
// What it reads is only what the server already holds: the kept events
// (folded into incidents, incidents.go), the day tallies (km, trips, the
// day's driver), the driver-hours breaches, the reviews, and every unit as
// it is now. No partner call: a month of history for every unit would share
// production's rate limits.
//
// Those records are kept 30 days (keepEventsFor), so a month is counted from
// the first whole fleet day still kept: CountedFrom says from when, and the
// page says so. A per-day archive (planned) will make every month whole.
//
// The month runs from the 1st 00:00 to the next 1st 00:00, Nairobi time; its
// weeks are the 1st–7th, 8th–14th, 15th–21st and the 22nd to the end, as Rai
// Track's are. Fuel and weighbridge are not here: Samad has neither.

import (
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	monthsBack  = 12  // the oldest month the page offers
	movedKm     = 1.0 // a unit "worked" a day it covered at least this
	topOffender = 10  // rows in the top-drivers tables
	topOffline  = 10  // rows in the offline-units table
)

// The hours rules, in the order the page lists them, with the Alerts page's
// own titles (hours_words.go).
var hoursRules = []KPI{
	{Label: "Over 8 h work in a day", Value: ruleWorkDay},
	{Label: "Over 12 h work in a day", Value: ruleTotalDay},
	{Label: "Over 9 h driving in a day", Value: ruleDriveDay},
	{Label: "No break after 4.5 h driving", Value: ruleBreak},
	{Label: "Daily rest too short", Value: ruleRestDay},
	{Label: "Over 48 h work in a week", Value: ruleWorkWeek},
	{Label: "Over 60 h work in a week", Value: ruleTotalWeek},
	{Label: "Over 48 h driving in a week", Value: ruleDriveWeek},
	{Label: "No 24 h weekly rest", Value: ruleRestWeek},
}

// ── what the page receives ───────────────────────────────────────────────

type monthRep struct {
	Period  monthPeriodOut `json:"period"`
	Weeks   []monthWeek    `json:"weeks"`
	Groups  []string       `json:"groups"`
	Use     monthUse       `json:"use"`
	Safety  monthSafety    `json:"safety"`
	Hours   monthHours     `json:"hours"`
	Reviews monthReviews   `json:"reviews"`
	Health  monthHealth    `json:"health"`
}

type monthPeriodOut struct {
	Key      string `json:"key"`   // 2026-11
	Label    string `json:"label"` // November 2026
	From     int64  `json:"from"`  // ms, the 1st 00:00 EAT
	To       int64  `json:"to"`    // ms, the month's end or now
	Days     int    `json:"days"`  // days in the month
	Complete bool   `json:"complete"`
	// The first moment counted, ms, when the month began before the kept
	// records; 0 when the whole month is counted.
	CountedFrom int64 `json:"countedFrom"`
}

type monthWeek struct {
	Label    string `json:"label"` // 1–7
	FirstDay int    `json:"firstDay"`
	LastDay  int    `json:"lastDay"`
	// Counted: false for a week wholly before the kept records or after now,
	// whose figures are unknown, not zero.
	Counted bool `json:"counted"`
}

type monthGroupUse struct {
	Label  string  `json:"label"`
	Units  int     `json:"units"`
	Seen   int     `json:"seen"` // units that sent data in the month
	Worked int     `json:"worked"`
	Km     float64 `json:"km"`
}

type monthIdle struct {
	Plate     string `json:"plate"`
	Group     string `json:"group"`
	LastMoved string `json:"lastMoved"` // fleet day, "" when not in the kept records
	Silent    bool   `json:"silent"`    // sent nothing in the month
}

type monthUse struct {
	Units           int             `json:"units"`
	Reporting       int             `json:"reporting"`
	Worked          int             `json:"worked"`
	Km              float64         `json:"km"`
	KmPerWorkingDay *float64        `json:"kmPerWorkingDay"`
	NoData          int             `json:"noData"`
	DayBands        map[string]int  `json:"dayBands"` // fifteenPlus, twentyOnePlus, twentyFivePlus moved days
	ByGroup         []monthGroupUse `json:"byGroup"`
	Idle            []monthIdle     `json:"idle"`
	IdleCount       int             `json:"idleCount"`
	Weeks           []monthUseWeek  `json:"weeks"`
}

type monthUseWeek struct {
	Km    float64 `json:"km"`
	Moved int     `json:"moved"`
}

type monthKind struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Total int    `json:"total"`
	Units int    `json:"units"`
	Weeks []int  `json:"weeks"`
}

type monthGroupSafety struct {
	Label  string         `json:"label"`
	Km     float64        `json:"km"`
	Units  int            `json:"units"` // units with at least one incident
	Counts map[string]int `json:"counts"`
	Total  int            `json:"total"`
}

type monthOffender struct {
	Plate  string         `json:"plate,omitempty"`
	Driver string         `json:"driver,omitempty"`
	Group  string         `json:"group,omitempty"`
	Trucks []string       `json:"trucks,omitempty"` // a driver's trucks
	Km     float64        `json:"km"`
	Counts map[string]int `json:"counts"`
	Total  int            `json:"total"`
}

type monthSafety struct {
	Kinds   []monthKind        `json:"kinds"`
	Total   int                `json:"total"`
	Units   int                `json:"units"`   // units with at least one incident
	Per1000 *float64           `json:"per1000"` // incidents per 1,000 km
	ByGroup []monthGroupSafety `json:"byGroup"`
	// Every unit and its incidents, most first, those with none last
	// (operator, 2026-12-07: "the units are few … all units and their
	// recorded policy breaches").
	ByUnit  []monthOffender `json:"byUnit"`
	Drivers []monthOffender `json:"drivers"` // the ten with most
}

type monthRule struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Count int    `json:"count"`
}

type monthHoursDriver struct {
	Driver string   `json:"driver"`
	Trucks []string `json:"trucks"`
	Count  int      `json:"count"`
}

type monthHours struct {
	Total   int                `json:"total"`
	Drivers int                `json:"drivers"` // drivers with at least one
	ByRule  []monthRule        `json:"byRule"`
	Top     []monthHoursDriver `json:"top"`
	Weeks   []int              `json:"weeks"`
	// Compliance (operator, 2026-12-07: "insights on compliance in terms of
	// driving hours"): named drivers who drove (moved at least movedKm on a
	// day), and how many had no breach; their driving days, and how many
	// had none. A breach on a day the tallies do not show them driving is
	// still a breach, but cannot make a day non-compliant that was never
	// counted, so each share stays within 100%.
	DriversDriving   int `json:"driversDriving"`
	DriversCompliant int `json:"driversCompliant"`
	DriverDays       int `json:"driverDays"`
	DaysCompliant    int `json:"daysCompliant"`
}

type monthReviews struct {
	Incidents  int `json:"incidents"`
	Escalated  int `json:"escalated"`
	Dismissed  int `json:"dismissed"`
	Unreviewed int `json:"unreviewed"`
}

type monthOffline struct {
	Plate string `json:"plate"`
	Group string `json:"group"`
	Last  int64  `json:"last"` // ms of its last fix, 0 when none
}

type monthHealth struct {
	At            int64          `json:"at"` // ms: as at the run
	Units         int            `json:"units"`
	Online        int            `json:"online"`
	Offline       int            `json:"offline"`
	OfflineList   []monthOffline `json:"offlineList"`
	CameraCovered int            `json:"cameraCovered"` // camera-covered alarms (incidents) in the month
	CameraUnits   int            `json:"cameraUnits"`
	Untracked     int            `json:"untracked"` // roster trucks the platform does not report
}

// ── what the builder reads ───────────────────────────────────────────────

type monthIn struct {
	Key         string
	From, End   time.Time // the 1st 00:00 and the next 1st 00:00, EAT
	Now         time.Time
	CountedFrom time.Time // the first whole fleet day kept, or From
	Vehicles    []PVehicle
	Days        map[string]map[int]DayStats // every kept day, not only the month's
	Events      []PEvent                    // incidents (folded), every kept one
	Hours       []PEvent
	Outcome     func(id string) string // the last review's outcome, "" when none
	Untracked   int
}

// monthBounds is the month "YYYY-MM" in Nairobi time, or ok=false.
func monthBounds(key string) (from, end time.Time, ok bool) {
	t, err := time.ParseInLocation("2006-01", key, fleetZone)
	if err != nil || t.Format("2006-01") != key {
		return time.Time{}, time.Time{}, false
	}
	return t, t.AddDate(0, 1, 0), true
}

// lastFinishedMonth is the month before the one holding now, "YYYY-MM".
func lastFinishedMonth(now time.Time) string {
	n := now.In(fleetZone)
	return time.Date(n.Year(), n.Month()-1, 1, 0, 0, 0, 0, fleetZone).Format("2006-01")
}

// monthWeekOf is the week (0–3) holding day-of-month d (1-based).
func monthWeekOf(d int) int {
	w := (d - 1) / 7
	if w > 3 {
		w = 3
	}
	return w
}

func (s *Server) reportMonthly(w http.ResponseWriter, r *http.Request) {
	if !s.orgParam(w, r) {
		return
	}
	now := time.Now()
	key := strings.TrimSpace(r.URL.Query().Get("month"))
	if key == "" {
		key = lastFinishedMonth(now)
	}
	from, end, ok := monthBounds(key)
	if !ok {
		writeError(w, http.StatusBadRequest, "The month should look like 2026-11.")
		return
	}
	if !from.Before(now) {
		writeError(w, http.StatusBadRequest, "That month has not started yet.")
		return
	}
	n := now.In(fleetZone)
	if from.Before(time.Date(n.Year(), n.Month()-monthsBack+1, 1, 0, 0, 0, 0, fleetZone)) {
		writeError(w, http.StatusBadRequest, "The report goes back "+strconv.Itoa(monthsBack)+" months at most.")
		return
	}
	in := s.monthInput(key, from, end, now)
	if !in.CountedFrom.Before(minTime(end, now)) {
		writeError(w, http.StatusBadRequest, "No records are kept for "+from.Format("January 2006")+
			": events and distances are kept "+strconv.Itoa(int(keepEventsFor.Hours()/24))+" days.")
		return
	}
	writeData(w, buildMonthly(in))
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// monthInput reads what the month needs from the store.
func (s *Server) monthInput(key string, from, end, now time.Time) monthIn {
	in := monthIn{Key: key, From: from, End: end, Now: now, Vehicles: s.store.Vehicles(), Untracked: len(s.store.RosterMissing())}
	// Whole from the start of the fleet day after the keep floor: the floor's
	// own day may have lost its first events.
	cover := fleetMidnight(now.Add(-keepEventsFor), -1)
	var days []string
	for t := fleetMidnight(now.Add(-keepEventsFor), 0); !t.After(now); t = t.AddDate(0, 0, 1) {
		days = append(days, fleetDay(t))
	}
	in.Days = s.store.Days(days)
	first := ""
	for d, m := range in.Days {
		if len(m) > 0 && (first == "" || d < first) {
			first = d
		}
	}
	if first != "" {
		if at, err := time.ParseInLocation("2006-01-02", first, fleetZone); err == nil && at.After(cover) {
			cover = at
		}
	}
	in.CountedFrom = from
	if cover.After(from) {
		in.CountedFrom = cover
	}
	in.Events = foldRepeats(s.store.Events())
	in.Hours = s.store.HoursEvents()
	in.Outcome = func(id string) string {
		if h := s.store.Decisions(id); len(h) > 0 {
			return h[len(h)-1].Outcome
		}
		return ""
	}
	return in
}

// ── the builder: pure ────────────────────────────────────────────────────

type mUnit struct {
	id     int
	plate  string
	group  string
	online bool
	last   time.Time
	// The month's records
	seen      bool
	km        float64
	movedDays int
	weekKm    [4]float64
	weekMoved [4]bool
	counts    map[string]int
	total     int
	driverKm  map[string]float64 // who drove it, by km
	lastMoved string             // over every kept day
}

type mDriver struct {
	name   string
	trucks map[string]bool
	km     float64
	counts map[string]int
	total  int
}

func buildMonthly(in monthIn) monthRep {
	to := minTime(in.End, in.Now)
	days := int(in.End.Sub(in.From).Hours()/24 + 0.5)
	rep := monthRep{Period: monthPeriodOut{
		Key: in.Key, Label: in.From.Format("January 2006"), From: in.From.UnixMilli(), To: to.UnixMilli(),
		Days: days, Complete: !in.Now.Before(in.End),
	}}
	if in.CountedFrom.After(in.From) {
		rep.Period.CountedFrom = in.CountedFrom.UnixMilli()
	}
	for i := 0; i < 4; i++ {
		a := i*7 + 1
		b := a + 6
		if i == 3 {
			b = days
		}
		ws := in.From.AddDate(0, 0, a-1)
		we := in.From.AddDate(0, 0, b)
		rep.Weeks = append(rep.Weeks, monthWeek{
			Label: strconv.Itoa(a) + "–" + strconv.Itoa(b), FirstDay: a, LastDay: b,
			Counted: we.After(in.CountedFrom) && ws.Before(to),
		})
	}

	// Every unit as it is now.
	units := map[int]*mUnit{}
	var order []*mUnit
	groups := map[string]bool{}
	for _, v := range in.Vehicles {
		u := &mUnit{id: v.VehicleID, plate: v.Registration, group: typeWords(vehicleType(v)), counts: map[string]int{}, driverKm: map[string]float64{}}
		if u.plate == "" {
			u.plate = vehicleKey(v.VehicleID)
		}
		if p := v.Position; p != nil {
			u.online = online(p)
			u.last = parseTime(p.LastUpdate)
		}
		units[v.VehicleID] = u
		order = append(order, u)
		groups[u.group] = true
	}
	sort.SliceStable(order, func(i, j int) bool { return order[i].plate < order[j].plate })
	unitOf := func(id int, plate string) *mUnit {
		if u := units[id]; u != nil {
			return u
		}
		// An event from a unit no longer listed still counts, under its plate.
		if plate == "" {
			plate = vehicleKey(id)
		}
		u := &mUnit{id: id, plate: plate, group: "Vehicle", counts: map[string]int{}, driverKm: map[string]float64{}}
		units[id] = u
		order = append(order, u)
		groups[u.group] = true
		return u
	}

	// The day tallies: km, moved days, the day's driver.
	firstKey, endKey := fleetDay(in.CountedFrom), fleetDay(to.Add(-time.Nanosecond))
	dayDriver := map[string]map[int]string{}
	for day, m := range in.Days {
		dayDriver[day] = map[int]string{}
		for id, st := range m {
			name := strings.TrimSpace(st.Driver)
			if placeholderDriver.MatchString(name) {
				name = ""
			}
			dayDriver[day][id] = name
			if st.Km >= movedKm {
				if u := units[id]; u != nil && day > u.lastMoved {
					u.lastMoved = day
				}
			}
			if day < firstKey || day > endKey || !strings.HasPrefix(day, in.Key) {
				continue
			}
			u := unitOf(id, "")
			u.seen = true
			if st.Km <= 0 {
				continue
			}
			u.km += st.Km
			dom, _ := strconv.Atoi(day[8:10])
			wk := monthWeekOf(dom)
			u.weekKm[wk] += st.Km
			if st.Km >= movedKm {
				u.movedDays++
				u.weekMoved[wk] = true
			}
			if name != "" {
				u.driverKm[name] += st.Km
			}
		}
	}

	inMonth := func(e PEvent) (time.Time, bool) {
		at := parseTime(e.OccurredAt)
		return at, !at.IsZero() && !at.Before(in.CountedFrom) && at.Before(to)
	}
	driverOn := func(at time.Time, id int) string {
		if n := dayDriver[fleetDay(at)][id]; n != "" {
			return n
		}
		return ""
	}

	// Incidents, each kind on its own.
	kinds := map[string]*monthKind{}
	for _, b := range breachKinds {
		k := &monthKind{Key: b.Value, Label: b.Label, Weeks: make([]int, 4)}
		kinds[b.Value] = k
	}
	kindUnits := map[string]map[int]bool{}
	drivers := map[string]*mDriver{}
	cameraUnits := map[int]bool{}
	for _, e := range in.Events {
		at, ok := inMonth(e)
		if !ok {
			continue
		}
		kind := reportKind(e)
		u := unitOf(e.VehicleID, e.Registration)
		u.seen = true
		if kind == "camera_covered" {
			rep.Health.CameraCovered++
			cameraUnits[u.id] = true
			continue
		}
		k := kinds[kind]
		if k == nil {
			continue
		}
		k.Total++
		k.Weeks[monthWeekOf(at.In(fleetZone).Day())]++
		if kindUnits[kind] == nil {
			kindUnits[kind] = map[int]bool{}
		}
		kindUnits[kind][u.id] = true
		u.counts[kind]++
		u.total++
		rep.Safety.Total++
		switch in.Outcome(e.EventID) {
		case "ESCALATED":
			rep.Reviews.Escalated++
		case "DEESCALATED":
			rep.Reviews.Dismissed++
		default:
			rep.Reviews.Unreviewed++
		}
		if name := driverOn(at, e.VehicleID); name != "" {
			dk := driverKey(name)
			d := drivers[dk]
			if d == nil {
				d = &mDriver{name: displayName(name), trucks: map[string]bool{}, counts: map[string]int{}}
				drivers[dk] = d
			}
			d.trucks[u.plate] = true
			d.counts[kind]++
			d.total++
		}
	}
	rep.Reviews.Incidents = rep.Safety.Total
	rep.Health.CameraUnits = len(cameraUnits)
	// A driver's km: the days they had each truck. And who drove on which
	// days, for driving-hours compliance.
	driving := map[string]bool{}    // driverKey
	drivingDay := map[string]bool{} // driverKey|day
	for day, m := range in.Days {
		if day < firstKey || day > endKey || !strings.HasPrefix(day, in.Key) {
			continue
		}
		for id, st := range m {
			name := dayDriver[day][id]
			if name == "" || st.Km <= 0 {
				continue
			}
			if d := drivers[driverKey(name)]; d != nil {
				d.km += st.Km
			}
			if st.Km >= movedKm {
				driving[driverKey(name)] = true
				drivingDay[driverKey(name)+"|"+day] = true
			}
		}
	}

	// Use and the groups.
	use := &rep.Use
	use.DayBands = map[string]int{"fifteenPlus": 0, "twentyOnePlus": 0, "twentyFivePlus": 0}
	use.Weeks = make([]monthUseWeek, 4)
	byGroup := map[string]*monthGroupUse{}
	safetyGroup := map[string]*monthGroupSafety{}
	movedDays := 0
	for _, u := range order {
		g := byGroup[u.group]
		if g == nil {
			g = &monthGroupUse{Label: u.group}
			byGroup[u.group] = g
		}
		sg := safetyGroup[u.group]
		if sg == nil {
			sg = &monthGroupSafety{Label: u.group, Counts: map[string]int{}}
			safetyGroup[u.group] = sg
		}
		g.Units++
		use.Units++
		if u.seen {
			g.Seen++
			use.Reporting++
		} else {
			use.NoData++
		}
		g.Km += u.km
		sg.Km += u.km
		use.Km += u.km
		if u.movedDays > 0 {
			g.Worked++
			use.Worked++
			movedDays += u.movedDays
		}
		for i := 0; i < 4; i++ {
			use.Weeks[i].Km += u.weekKm[i]
			if u.weekMoved[i] {
				use.Weeks[i].Moved++
			}
		}
		switch {
		case u.movedDays >= 25:
			use.DayBands["twentyFivePlus"]++
			fallthrough
		case u.movedDays >= 21:
			use.DayBands["twentyOnePlus"]++
			fallthrough
		case u.movedDays >= 15:
			use.DayBands["fifteenPlus"]++
		}
		if u.total > 0 {
			sg.Units++
			rep.Safety.Units++
		}
		for k, n := range u.counts {
			sg.Counts[k] += n
		}
		sg.Total += u.total
		if u.movedDays == 0 {
			use.IdleCount++
			use.Idle = append(use.Idle, monthIdle{Plate: u.plate, Group: u.group, LastMoved: u.lastMoved, Silent: !u.seen})
		}
	}
	if movedDays > 0 {
		v := use.Km / float64(movedDays)
		use.KmPerWorkingDay = &v
	}
	// The longest idle first: never moved in the kept records, then the oldest last move.
	sort.SliceStable(use.Idle, func(i, j int) bool { return use.Idle[i].LastMoved < use.Idle[j].LastMoved })
	for _, label := range sortedKeys(groups) {
		if g := byGroup[label]; g != nil {
			use.ByGroup = append(use.ByGroup, *g)
		}
		if sg := safetyGroup[label]; sg != nil {
			rep.Safety.ByGroup = append(rep.Safety.ByGroup, *sg)
		}
		rep.Groups = append(rep.Groups, label)
	}

	// Safety: the kinds, the rate, the worst units and drivers.
	for _, b := range breachKinds {
		k := kinds[b.Value]
		k.Units = len(kindUnits[b.Value])
		rep.Safety.Kinds = append(rep.Safety.Kinds, *k)
	}
	if use.Km >= 1 {
		v := float64(rep.Safety.Total) / use.Km * 1000
		rep.Safety.Per1000 = &v
	}
	byUnit := make([]monthOffender, 0, len(order))
	for _, u := range order { // by plate, so ties stay in plate order
		byUnit = append(byUnit, monthOffender{Plate: u.plate, Driver: mainDriver(u.driverKm), Group: u.group, Km: u.km, Counts: u.counts, Total: u.total})
	}
	sort.SliceStable(byUnit, func(i, j int) bool { return byUnit[i].Total > byUnit[j].Total })
	rep.Safety.ByUnit = byUnit
	var dl []monthOffender
	for _, d := range drivers {
		dl = append(dl, monthOffender{Driver: d.name, Trucks: sortedKeys(d.trucks), Km: d.km, Counts: d.counts, Total: d.total})
	}
	sort.SliceStable(dl, func(i, j int) bool {
		if dl[i].Total != dl[j].Total {
			return dl[i].Total > dl[j].Total
		}
		return dl[i].Driver < dl[j].Driver
	})
	if len(dl) > topOffender {
		dl = dl[:topOffender]
	}
	rep.Safety.Drivers = dl

	// Driver hours.
	rep.Hours.Weeks = make([]int, 4)
	byRule := map[string]int{}
	hoursBy := map[string]*monthHoursDriver{}
	breached, breachedDay := map[string]bool{}, map[string]bool{}
	for _, e := range in.Hours {
		at, ok := inMonth(e)
		if !ok {
			continue
		}
		rep.Hours.Total++
		byRule[e.Type]++
		rep.Hours.Weeks[monthWeekOf(at.In(fleetZone).Day())]++
		plate := e.Registration
		if u := units[e.VehicleID]; u != nil {
			plate = u.plate
		}
		name := strings.TrimSpace(e.Driver)
		if name == "" || name == "Unassigned" || placeholderDriver.MatchString(name) {
			name = ""
		}
		key := driverKey(name)
		if key == "" {
			key = "truck:" + plate
		} else {
			breached[key] = true
			breachedDay[key+"|"+fleetDay(at)] = true
		}
		d := hoursBy[key]
		if d == nil {
			d = &monthHoursDriver{Driver: displayName(name)}
			hoursBy[key] = d
		}
		if plate != "" && !slices.Contains(d.Trucks, plate) {
			d.Trucks = append(d.Trucks, plate)
		}
		d.Count++
	}
	rep.Hours.DriversDriving, rep.Hours.DriverDays = len(driving), len(drivingDay)
	for k := range driving {
		if !breached[k] {
			rep.Hours.DriversCompliant++
		}
	}
	for k := range drivingDay {
		if !breachedDay[k] {
			rep.Hours.DaysCompliant++
		}
	}
	for _, r := range hoursRules {
		rep.Hours.ByRule = append(rep.Hours.ByRule, monthRule{Key: r.Value, Label: r.Label, Count: byRule[r.Value]})
	}
	for k, d := range hoursBy {
		if !strings.HasPrefix(k, "truck:") {
			rep.Hours.Drivers++
		}
		sort.Strings(d.Trucks)
		rep.Hours.Top = append(rep.Hours.Top, *d)
	}
	sort.SliceStable(rep.Hours.Top, func(i, j int) bool {
		a, b := rep.Hours.Top[i], rep.Hours.Top[j]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return a.Driver < b.Driver
	})
	if len(rep.Hours.Top) > topOffender {
		rep.Hours.Top = rep.Hours.Top[:topOffender]
	}

	// System health: as it is now.
	h := &rep.Health
	h.At = in.Now.UnixMilli()
	h.Untracked = in.Untracked
	for _, v := range in.Vehicles {
		u := units[v.VehicleID]
		h.Units++
		if u.online {
			h.Online++
			continue
		}
		h.Offline++
		o := monthOffline{Plate: u.plate, Group: u.group}
		if !u.last.IsZero() {
			o.Last = u.last.UnixMilli()
		}
		h.OfflineList = append(h.OfflineList, o)
	}
	// The longest silent first; a unit never heard from leads.
	sort.SliceStable(h.OfflineList, func(i, j int) bool { return h.OfflineList[i].Last < h.OfflineList[j].Last })
	if len(h.OfflineList) > topOffline {
		h.OfflineList = h.OfflineList[:topOffline]
	}
	if rep.Groups == nil {
		rep.Groups = []string{}
	}
	return rep
}

// mainDriver is who covered most of a unit's km, "" when no driver was named.
func mainDriver(byKm map[string]float64) string {
	best, km := "", 0.0
	for _, name := range sortedKeys(byKm) {
		if byKm[name] > km {
			best, km = name, byKm[name]
		}
	}
	return displayName(best)
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
