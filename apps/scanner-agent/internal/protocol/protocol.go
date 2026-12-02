// Package protocol holds the wire types shared with the Creator OS API (see packages/domain/src/agent.ts).
package protocol

const Version = 1

// Observation kinds.
const (
	KindFile  = "file"
	KindHash  = "hash"
	KindProbe = "probe"
	KindError = "error"
)

// File states.
const (
	StateStable           = "STABLE"
	StateStillWriting     = "STILL_WRITING"
	StatePermissionDenied = "PERMISSION_DENIED"
	StateIncomplete       = "INCOMPLETE"
)

type Probe struct {
	DurationMs   float64                `json:"durationMs,omitempty"`
	Fps          float64                `json:"fps,omitempty"`
	Width        int                    `json:"width,omitempty"`
	Height       int                    `json:"height,omitempty"`
	Codec        string                 `json:"codec,omitempty"`
	AudioCodec   string                 `json:"audioCodec,omitempty"`
	HasAudio     *bool                  `json:"hasAudio,omitempty"`
	Bitrate      float64                `json:"bitrate,omitempty"`
	Rotation     float64                `json:"rotation,omitempty"`
	FormatName   string                 `json:"formatName,omitempty"`
	Mime         string                 `json:"mime,omitempty"`
	CreationTime string                 `json:"creationTime,omitempty"`
	Workflow     map[string]interface{} `json:"workflow,omitempty"`
}

type Observation struct {
	EventID            string  `json:"eventId"`
	Seq                int     `json:"seq"`
	Kind               string  `json:"kind"`
	Path               string  `json:"path"`
	FileID             string  `json:"fileId,omitempty"`
	Size               int64   `json:"size"`
	MtimeMs            float64 `json:"mtimeMs"`
	CtimeMs            float64 `json:"ctimeMs,omitempty"`
	MtimePrecisionMs   float64 `json:"mtimePrecisionMs,omitempty"`
	State              string  `json:"state,omitempty"`
	StableObservations int     `json:"stableObservations"`
	QuickSignature     string  `json:"quickSignature,omitempty"`
	FullHash           string  `json:"fullHash,omitempty"`
	HashAlg            string  `json:"hashAlg,omitempty"`
	Ext                string  `json:"ext,omitempty"`
	ProbeState         string  `json:"probeState,omitempty"`
	Probe              *Probe  `json:"probe,omitempty"`
	Error              string  `json:"error,omitempty"`
}

type Counts struct {
	Scanned int `json:"scanned"`
	Errors  int `json:"errors"`
}

type PathError struct {
	Path  string `json:"path"`
	Error string `json:"error"`
}

type IngestBatch struct {
	RootID       string        `json:"rootId"`
	RunID        string        `json:"runId"`
	JobType      string        `json:"jobType"`
	Phase        string        `json:"phase"`
	Complete     *bool         `json:"complete,omitempty"`
	Counts       *Counts       `json:"counts,omitempty"`
	Errors       []PathError   `json:"errors,omitempty"`
	Observations []Observation `json:"observations"`
}

type WantHash struct {
	Path   string `json:"path"`
	RootID string `json:"rootId"`
}

type WantPreview struct {
	InstanceID string `json:"instanceId"`
	Path       string `json:"path"`
}

type IngestResponse struct {
	Ack         int           `json:"ack"`
	Accepted    int           `json:"accepted"`
	Duplicates  int           `json:"duplicates"`
	Rejected    int           `json:"rejected"`
	WantHash    []WantHash    `json:"wantHash"`
	WantPreview []WantPreview `json:"wantPreview"`
	ServerTime  string        `json:"serverTime"`
}

type RootHealth struct {
	RootID     string  `json:"rootId"`
	Reachable  bool    `json:"reachable"`
	Error      string  `json:"error,omitempty"`
	FreeBytes  float64 `json:"freeBytes,omitempty"`
	TotalBytes float64 `json:"totalBytes,omitempty"`
	QueueDepth int     `json:"queueDepth"`
	Scanning   bool    `json:"scanning"`
}

type GPUReading struct {
	Name string `json:"name"`
	UtilPct *float64 `json:"utilPct,omitempty"`
	TempC *float64 `json:"tempC,omitempty"`
	MemoryTotalBytes *uint64 `json:"memoryTotalBytes,omitempty"`
	MemoryUsedBytes *uint64 `json:"memoryUsedBytes,omitempty"`
}

type HardwareReading struct {
	SampledAt string `json:"sampledAt"`
	CPUPct *float64 `json:"cpuPct,omitempty"`
	RAMTotalBytes *uint64 `json:"ramTotalBytes,omitempty"`
	RAMUsedBytes *uint64 `json:"ramUsedBytes,omitempty"`
	GPUs []GPUReading `json:"gpus"`
}

type Load struct {
	CPUPct float64 `json:"cpuPct,omitempty"`
	Scanning bool `json:"scanning"`
	Hardware *HardwareReading `json:"hardware,omitempty"`
}

type Heartbeat struct {
	AgentVersion string       `json:"agentVersion"`
	Hostname     string       `json:"hostname,omitempty"`
	OS           string       `json:"os,omitempty"`
	ListenURLs   []string     `json:"listenUrls"`
	TailscaleIP  string       `json:"tailscaleIp,omitempty"`
	ScannerListenerReady *bool `json:"scannerListenerReady,omitempty"`
	Load         *Load        `json:"load,omitempty"`
	Roots        []RootHealth `json:"roots"`
}

type RootConfig struct {
	RootID             string   `json:"rootId"`
	DisplayPath        string   `json:"displayPath"`
	Recursive          bool     `json:"recursive"`
	IncludeGlobs       []string `json:"includeGlobs"`
	ExcludeGlobs       []string `json:"excludeGlobs"`
	Extensions         []string `json:"extensions"`
	ScanIntervalMinute int      `json:"scanIntervalMinutes"`
	SettleSeconds      int      `json:"settleSeconds"`
	HashMode           string   `json:"hashMode"`
	FollowLinks        bool     `json:"followLinks"`
	State              string   `json:"state"`
	ScanRequested      bool     `json:"scanRequested"`
	ReconcileRequested bool     `json:"reconcileRequested"`
}

type Config struct {
	DeviceID          string       `json:"deviceId"`
	Protocol          int          `json:"protocol"`
	HeartbeatSeconds  int          `json:"heartbeatSeconds"`
	MaxConcurrentHash int          `json:"maxConcurrentHash"`
	Roots             []RootConfig `json:"roots"`
	Revoked           bool         `json:"revoked"`
	ScannerRestartID string `json:"scannerRestartId,omitempty"`
	ScannerRestartUntil string `json:"scannerRestartUntil,omitempty"`
}

type PreviewRequest struct {
	InstanceID string `json:"instanceId"`
	Path       string `json:"path"`
}

// FileOp is one owner-confirmed rename, move, or delete. Size is the indexed byte size.
type FileOp struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	FromPath string `json:"fromPath"`
	ToPath   string `json:"toPath,omitempty"`
	Size     int64  `json:"size"`
}

type FileOpResult struct {
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
	ToPath string `json:"toPath,omitempty"`
}

// VideoEdit is one saved trim. The agent writes a new file and leaves the source alone.
type VideoEdit struct {
	ID       string  `json:"id"`
	Mode     string  `json:"mode"`
	FromPath string  `json:"fromPath"`
	ToPath   string  `json:"toPath"`
	StartMs  int     `json:"startMs"`
	EndMs    int     `json:"endMs"`
	Size     int64   `json:"size"`
	Rotate   float64 `json:"rotate"`
}

type VideoEditProgress struct {
	ID          string `json:"id"`
	ProgressPct int    `json:"progressPct"`
}

type VideoEditResult struct {
	ID     string          `json:"id"`
	OK     bool            `json:"ok"`
	Error  string          `json:"error,omitempty"`
	ToPath string          `json:"toPath,omitempty"`
	Size   int64           `json:"size,omitempty"`
	Probe  *Probe          `json:"probe,omitempty"`
}

// WindowsTask is one Task Scheduler name the owner saved. The agent only queries or restarts that name.
type WindowsTask struct {
	ID       string `json:"id"`
	TaskName string `json:"taskName"`
}

type WindowsRestart struct {
	ID       string `json:"id"`
	TaskID   string `json:"taskId"`
	TaskName string `json:"taskName"`
}

type WindowsTasksPage struct {
	Tasks    []WindowsTask    `json:"tasks"`
	Restarts []WindowsRestart `json:"restarts"`
}

type WindowsTaskReport struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
}

type WindowsTaskResult struct {
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
	Status string `json:"status,omitempty"`
	Detail string `json:"detail,omitempty"`
}

