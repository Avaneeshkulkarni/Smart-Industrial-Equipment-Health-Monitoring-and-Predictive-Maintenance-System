// =============================================================================
// PredictX Core Types
// =============================================================================

// --------------- Equipment ---------------

export type EquipmentType =
  | 'robotic_arm'
  | 'pump'
  | 'compressor'
  | 'cnc_machine';

export type EquipmentStatus = 'healthy' | 'warning' | 'degrading' | 'critical' | 'offline';

export interface Plant {
  id: string;
  name: string;
  location: string;
  timezone: string;
}

export type EquipmentDataSourceType = 'live_sensor' | 'dataset_upload';
export type LiveSensorProtocol = 'http_push' | 'http_poll';

export interface EquipmentDataSource {
  equipmentId: string;
  sourceType: EquipmentDataSourceType;
  sensorProtocol?: LiveSensorProtocol | null;
  sensorEndpointUrl?: string | null;
  pollIntervalSeconds?: number | null;
  datasetFilename?: string | null;
  datasetRowCount?: number | null;
  lastIngestedAt?: string | null;
  isActive: boolean;
}

export interface Equipment {
  id: string;                  // e.g. "MTR-001"
  name: string;
  type: EquipmentType;
  status: EquipmentStatus;
  healthScore: number;         // 0–100
  plant: string;               // plant ID
  location: string;            // e.g. "Bay A, Line 3"
  installDate: string;         // ISO date string
  lastMaintenanceDate: string;
  nextMaintenanceDate: string;
  model: string;
  manufacturer: string;
  serialNumber: string;
  ratedPower?: number;         // kW
  operatingHours: number;
  tags: string[];
  dataSource?: EquipmentDataSource | null;
}

// --------------- Sensor Parameters ---------------

export type ParameterCategory = 'thermal' | 'mechanical' | 'electrical' | 'process' | 'quality';

export interface SensorParameter {
  key: string;                 // e.g. "temperature", "vibration", "toolWear"
  label: string;               // Human-readable: "Temperature", "Vibration"
  unit: string;                // °C, mm/s, A, bar, etc.
  category: ParameterCategory;
  min?: number;
  max?: number;
  /** PROTOTYPE THRESHOLD — NOT AN ENGINEERING STANDARD. Optional when unverified. */
  warningThreshold?: number;
  /** PROTOTYPE THRESHOLD — NOT AN ENGINEERING STANDARD. Optional when unverified. */
  criticalThreshold?: number;
  decimalPlaces?: number;
  lowIsBad?: boolean;
}

export interface ParameterThresholds {
  warning: number;
  critical: number;
}

// --------------- Sensor Readings ---------------

/**
 * Flexible sensor reading — values keyed by parameterKey, not fixed fields.
 * Different equipment types have different parameters; never assume a fixed shape.
 */
export interface SensorReading {
  timestamp: string;           // ISO datetime
  equipmentId: string;
  values: { [parameterKey: string]: number | null | undefined };
}

// --------------- Health ---------------

export type HealthStatus = 'healthy' | 'warning' | 'critical';

export interface HealthSnapshot {
  equipmentId: string;
  timestamp: string;
  score: number;               // 0–100
  status: HealthStatus;
  anomalyScore: number;        // 0–1 (higher = more anomalous)
  trend: 'improving' | 'stable' | 'degrading';
}

// --------------- Alerts ---------------

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type AlertStatus = 'active' | 'acknowledged' | 'resolved';

export interface Alert {
  id: string;
  equipmentId: string;
  equipmentName: string;
  severity: AlertSeverity;
  status: AlertStatus;
  title: string;
  message: string;
  parameterKey?: string;       // Which sensor triggered this
  parameterValue?: number;
  threshold?: number;
  triggeredAt: string;         // ISO datetime
  acknowledgedAt?: string;
  resolvedAt?: string;
  acknowledgedBy?: string;
}

// --------------- Predictions ---------------

/**
 * Fault prediction for a specific failure mode.
 * Labeled as DEMO PREDICTION / MOCK ML OUTPUT — not a real trained model.
 */
export interface FaultPrediction {
  failureMode: string;
  probability: number;         // 0–1
  confidenceInterval: [number, number]; // [lower, upper]
}

/**
 * RUL = Remaining Useful Life estimate.
 * Labeled as DEMO PREDICTION / MOCK ML OUTPUT.
 */
export interface CalibrationBin {
  binLower: number;
  binUpper: number;
  count: number;
  positiveCount: number;
  meanPredictedProbability: number;
  observedFrequency: number;
  confidenceInterval95: [number, number] | null;
  uncertaintyWidth: number | null;
}

export interface UncertaintyEstimate {
  calibratedProbability: number;
  confidenceInterval95: [number, number];
  uncertaintyWidth: number;
  validatedConfidence: number;
  binSampleCount: number;
  binRange: [number, number];
  source: string;
}

export interface ModelEvaluationMetrics {
  sampleCount?: number;
  positiveCount?: number;
  accuracy?: number | null;
  precision?: number | null;
  recall?: number | null;
  f1?: number | null;
  rocAuc?: number | null;
  brierScore?: number | null;
  expectedCalibrationError?: number | null;
  maxCalibrationError?: number | null;
  calibrationCurve?: CalibrationBin[] | null;
}

export interface RULPrediction {
  equipmentId: string;
  estimatedDays: number;
  confidenceLevel: number | null; // 0–1 or null when uncalibrated
  lowerBound: number;          // days
  upperBound: number;          // days
  basisParameters: string[];   // which sensor params drove this estimate
  timestamp: string;
}

export interface Prediction {
  equipmentId: string;
  timestamp: string;
  anomalyScore: number;        // 0–1
  riskScore: number;           // 0–100
  predictionConfidence: number | null; // 0–1 or null when uncalibrated
  uncertaintyEstimate?: UncertaintyEstimate | null;
  modelEvaluation?: ModelEvaluationMetrics | null;
  faultPredictions: FaultPrediction[];
  faultDiagnosisSupported?: boolean;
  faultDiagnosisMessage?: string;
  rul: RULPrediction;
  isRealModel?: boolean;
  modelArtifact?: string;
  healthScore?: number;
  healthStatus?: 'Healthy' | 'Warning' | 'Degrading' | 'Critical' | 'Unknown';
  decisionRule?: string;
  available?: boolean;
  message?: string;
  formula?: string;
  partialModelAvailability?: boolean;
  availableSignals?: string[];
  missingSignals?: string[];
  effectiveWeights?: Record<string, number>;
  signals?: {
    xgboost?: {
      probability: number;
      riskScore: number;
      threshold: number;
      triggered: boolean;
    };
    isolationForest?: {
      anomalyRisk: number;
      threshold: number;
      triggered: boolean;
    };
    lstm?: {
      probability: number;
      threshold: number;
      triggered: boolean;
    };
  };
}

// --------------- Maintenance ---------------

export type WorkOrderStatus = 'pending' | 'scheduled' | 'in-progress' | 'completed';

export type WorkOrderPriority = 'low' | 'medium' | 'high' | 'critical';

export interface WorkOrder {
  id: string;
  equipmentId: string;
  equipmentName: string;
  issue: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  technician?: string;
  createdDate: string;
  scheduledDate?: string;
  completedDate?: string;
  estimatedDuration?: number;  // hours
  notes?: string;
}

export interface MaintenanceRecommendation {
  id: string;
  equipmentId: string;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  estimatedCost?: number;
  estimatedDowntime?: number;  // hours
  basedOn: string[];           // fault prediction IDs / sensor thresholds
  createdAt: string;
}

export interface MaintenanceRecord {
  id: string;
  equipmentId: string;
  type: 'preventive' | 'corrective' | 'predictive' | 'inspection';
  description: string;
  performedBy: string;
  date: string;
  duration: number;            // hours
  cost?: number;
  findings?: string;
  partsReplaced?: string[];
}

// --------------- Users ---------------

export type UserRole = 'plant-manager' | 'maintenance' | 'admin' | 'operator';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  plant: string;
  avatar?: string;
}

// --------------- Analytics ---------------

export interface HealthDistributionPoint {
  range: string;
  count: number;
}

export interface EquipmentTypeMetric {
  type: EquipmentType;
  displayName: string;
  avgHealth: number;
  count: number;
  criticalCount: number;
  warningCount: number;
}

export interface AnalyticsSummary {
  totalEquipment: number;
  healthyCount: number;
  warningCount: number;
  criticalCount: number;
  offlineCount: number;
  avgHealthScore: number;
  activeAlerts: number;
  pendingWorkOrders: number;
  anomaliesDetected: number;   // last 24h
}
