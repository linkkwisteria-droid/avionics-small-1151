/*
 * Project : Small Avionics 1151 - Firmware (BENCH / LOGIC VALIDATION BUILD)
 * File    : avionics-small-1151.ino
 * Authors : Wisteria / Gemini / OpenAI-assisted revision
 *
 * SAFETY NOTICE:
 * Bench/logic validation baseline only. Recovery/ignition output is
 * INTENTIONALLY NOT IMPLEMENTED (RESERVED_IGNITER_PIN is never configured
 * or driven). Do not connect pyrotechnics or actuators. See README.md for
 * full pinout, serial commands, FSM details, and design notes.
 */

/* ============================================================================
 * 1. LIBRARIES
 * ========================================================================== */

#include <Arduino.h>
#include <Wire.h>
#include <SPI.h>
#include <Adafruit_BMP280.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <SD.h>
#include <math.h>
#include <ctype.h>
#include <string.h>

/* ============================================================================
 * 2. CONFIGURATION
 * ========================================================================== */

// Serial / bus configuration
static constexpr uint32_t SERIAL_BAUD = 115200;
static constexpr int I2C_SDA_PIN = 21;
static constexpr int I2C_SCL_PIN = 22;
static constexpr int SD_CS_PIN = 5;

// Indicator / input pins
static constexpr int STATUS_LED_PIN = 4;
static constexpr int LIFTOFF_LED_PIN = 16;
static constexpr int BUZZER_PIN = 14;
static constexpr int LIFTOFF_SWITCH_PIN = 17;

// Reserved documentation constant. Deliberately never configured or written.
static constexpr int RESERVED_IGNITER_PIN = 13;

// Set to 1 only for a harmless bench buzzer connected to the specified pin.
#define ENABLE_BUZZER 0

// Sampling and queue configuration
static constexpr uint32_t SENSOR_PERIOD_MS = 100; // 10 Hz acquisition task
static constexpr uint32_t MAX_SENSOR_SAMPLE_AGE_MS = 300;
static constexpr uint32_t SENSOR_UPDATE_TIMEOUT_MS = 1000;
static constexpr uint8_t ACTIVE_SENSOR_FAULT_CONFIRM_SAMPLES = 3;
static constexpr uint32_t LOG_FLUSH_INTERVAL_MS = 1000;
static constexpr UBaseType_t SENSOR_QUEUE_LENGTH = 8;
static constexpr UBaseType_t LOG_QUEUE_LENGTH = 120;
static constexpr UBaseType_t COMMAND_QUEUE_LENGTH = 8;
static constexpr UBaseType_t EVENT_QUEUE_LENGTH = 4;

// BMP280 configuration
static constexpr uint8_t BMP280_ADDRESS = 0x76;
static constexpr float SEA_LEVEL_HPA = 1013.25f;

// State-machine thresholds (development defaults; tune from vehicle testing)
static constexpr float LAUNCH_ACCEL_THRESHOLD_MS2 = 25.0f;
static constexpr uint8_t LAUNCH_CONFIRM_SAMPLES = 3;

static constexpr float MIN_APOGEE_ALTITUDE_M = 60.0f;
static constexpr float APOGEE_FALL_DISTANCE_M = 5.0f;
static constexpr uint8_t APOGEE_CONFIRM_SAMPLES = 3;

static constexpr float LANDING_ALTITUDE_WINDOW_M = 3.0f;
static constexpr float LANDING_ACCEL_MIN_MS2 = 7.8f;
static constexpr float LANDING_ACCEL_MAX_MS2 = 11.8f;
static constexpr uint32_t LANDING_STABLE_TIME_MS = 5000;

// Altitude EMA low-pass filter coefficient (0 < alpha <= 1)
static constexpr float ALTITUDE_FILTER_ALPHA = 0.25f;

// CSV path
static const char *FLIGHT_LOG_PATH = "/flight_log.csv";

/* ============================================================================
 * 3. TYPES
 * ========================================================================== */

enum class FlightState : uint8_t {
  STANDBY = 0,
  ASCENT  = 1,
  DESCENT = 2,
  GROUND  = 3,
  ERROR   = 4
};

enum class FaultReason : uint8_t {
  NONE = 0,
  SENSOR_INVALID,
  SAMPLE_STALE,
  SENSOR_TIMEOUT
};

enum class ControlCommand : uint8_t {
  ARM,
  SAFE,
  SIM_GO
};

enum class SystemEvent : uint8_t {
  RECOVERY_REQUEST_TELEMETRY_ONLY
};

struct SensorSample {
  uint32_t timestampMs;
  bool barometerValid;
  bool imuValid;
  float pressurePa;
  float absoluteAltitudeM;
  float accelerationX;
  float accelerationY;
  float accelerationZ;
  float gyroX;
  float gyroY;
  float gyroZ;
};

struct LogRecord {
  uint32_t timestampMs;
  uint8_t state;
  bool armed;
  bool barometerValid;
  bool imuValid;
  float pressurePa;
  float absoluteAltitudeM;
  float relativeAltitudeM;
  float maxRelativeAltitudeM;
  float accelerationX;
  float accelerationY;
  float accelerationZ;
  float gyroX;
  float gyroY;
  float gyroZ;
};

struct SystemSnapshot {
  FlightState state;
  bool armed;
  bool recoveryRequestLatched;
  bool bmpReady;
  bool mpuReady;
  bool sdReady;
  bool latestBarometerValid;
  bool latestImuValid;
  float absoluteAltitudeM;
  float relativeAltitudeM;
  float maxRelativeAltitudeM;
  uint32_t droppedSensorSamples;
  uint32_t droppedLogRecords;
  FaultReason faultReason;
  FaultReason previousFaultReason;
  uint32_t faultTimeMs;
  uint32_t previousFaultTimeMs;
  uint32_t lastSampleTimestampMs;
  uint32_t lastBarometerUpdateMs;
  uint32_t lastImuUpdateMs;
  float armRefAltitudeM;
  uint32_t armTimestampMs;
  bool armSensorValid;
};

/* ============================================================================
 * 4. GLOBAL OBJECTS AND RTOS RESOURCES
 * ========================================================================== */

Adafruit_BMP280 bmp;
Adafruit_MPU6050 mpu;

static bool bmpReady = false;
static bool mpuReady = false;
static bool sdReady = false;

static QueueHandle_t sensorQueue = nullptr;
static QueueHandle_t logQueue = nullptr;
static QueueHandle_t commandQueue = nullptr;
static QueueHandle_t eventQueue = nullptr;
static SemaphoreHandle_t snapshotMutex = nullptr;

static portMUX_TYPE counterMux = portMUX_INITIALIZER_UNLOCKED;
static volatile uint32_t droppedSensorSamples = 0;
static volatile uint32_t droppedLogRecords = 0;

static SemaphoreHandle_t startupGateSemaphore = nullptr;
static TaskHandle_t sensorTaskHandle = nullptr;
static TaskHandle_t fsmTaskHandle = nullptr;
static TaskHandle_t loggerTaskHandle = nullptr;
static TaskHandle_t recoveryTaskHandle = nullptr;
static TaskHandle_t indicatorTaskHandle = nullptr;

static SystemSnapshot published = {};

static char commandBuffer[32];
static size_t commandLength = 0;

/* ============================================================================
 * 5. UTILITY FUNCTIONS
 * ========================================================================== */

static const char *stateName(FlightState state) {
  switch (state) {
    case FlightState::STANDBY: return "STANDBY";
    case FlightState::ASCENT:  return "ASCENT";
    case FlightState::DESCENT: return "DESCENT";
    case FlightState::GROUND:  return "GROUND";
    case FlightState::ERROR:   return "ERROR";
    default:                   return "UNKNOWN";
  }
}

static const char *faultReasonName(FaultReason reason) {
  switch (reason) {
    case FaultReason::NONE:           return "NONE";
    case FaultReason::SENSOR_INVALID: return "SENSOR_INVALID";
    case FaultReason::SAMPLE_STALE:   return "SAMPLE_STALE";
    case FaultReason::SENSOR_TIMEOUT: return "SENSOR_TIMEOUT";
    default:                          return "UNKNOWN";
  }
}

static float accelerationMagnitude(const SensorSample &sample) {
  return sqrtf(sample.accelerationX * sample.accelerationX +
               sample.accelerationY * sample.accelerationY +
               sample.accelerationZ * sample.accelerationZ);
}

static bool finiteFloat(float value) {
  return isfinite(value);
}

static void incrementDroppedSensorSamples() {
  portENTER_CRITICAL(&counterMux);
  ++droppedSensorSamples;
  portEXIT_CRITICAL(&counterMux);
}

static void incrementDroppedLogRecords() {
  portENTER_CRITICAL(&counterMux);
  ++droppedLogRecords;
  portEXIT_CRITICAL(&counterMux);
}

static void copyDropCounters(uint32_t &sensorDrops, uint32_t &logDrops) {
  portENTER_CRITICAL(&counterMux);
  sensorDrops = droppedSensorSamples;
  logDrops = droppedLogRecords;
  portEXIT_CRITICAL(&counterMux);
}

static SystemSnapshot readSnapshot() {
  SystemSnapshot copy = {};
  if (snapshotMutex != nullptr &&
      xSemaphoreTake(snapshotMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    copy = published;
    xSemaphoreGive(snapshotMutex);
  }
  return copy;
}

static void publishSnapshot(const SystemSnapshot &value) {
  if (snapshotMutex != nullptr &&
      xSemaphoreTake(snapshotMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    published = value;
    xSemaphoreGive(snapshotMutex);
  }
}

static void printHelp() {
  Serial.println();
  Serial.println(F("=== Small Avionics 1151 commands ==="));
  Serial.println(F("help   - Show this help"));
  Serial.println(F("status - Show system/sensor status"));
  Serial.println(F("arm    - Arm software FSM and begin logging"));
  Serial.println(F("safe   - BENCH ONLY: disarm/reset; preserve previous fault summary"));
  Serial.println(F("go     - BENCH ONLY: force STANDBY -> ASCENT"));
  Serial.println(F("Note: recovery event is telemetry-only; no igniter output."));
  Serial.println();
}

static void printStatus() {
  const SystemSnapshot s = readSnapshot();
  const uint32_t now = millis();
  Serial.println(F("--- SYSTEM STATUS ---"));
  Serial.printf("State: %s | Armed: %s\n", stateName(s.state), s.armed ? "YES" : "NO");
  Serial.printf("BMP280: %s | MPU6050: %s | SD: %s\n",
                s.bmpReady ? "OK" : "FAILED", s.mpuReady ? "OK" : "FAILED",
                s.sdReady ? "OK" : "SERIAL FALLBACK");
  Serial.printf("Latest sample validity: BMP=%s IMU=%s\n",
                s.latestBarometerValid ? "VALID" : "INVALID",
                s.latestImuValid ? "VALID" : "INVALID");
  Serial.printf("Last sample timestamp: %lu | sample age: %lu ms\n",
                static_cast<unsigned long>(s.lastSampleTimestampMs),
                s.lastSampleTimestampMs ? static_cast<unsigned long>(now - s.lastSampleTimestampMs) : 0UL);
  Serial.printf("Last valid updates: BMP=%lu (%lu ms ago), IMU=%lu (%lu ms ago)\n",
                static_cast<unsigned long>(s.lastBarometerUpdateMs),
                s.lastBarometerUpdateMs ? static_cast<unsigned long>(now - s.lastBarometerUpdateMs) : 0UL,
                static_cast<unsigned long>(s.lastImuUpdateMs),
                s.lastImuUpdateMs ? static_cast<unsigned long>(now - s.lastImuUpdateMs) : 0UL);
  Serial.printf("Altitude: %.2f m | Relative: %.2f m | Max relative: %.2f m\n",
                s.absoluteAltitudeM, s.relativeAltitudeM, s.maxRelativeAltitudeM);
  Serial.printf("ARM reference: %.2f m | ARM time: %lu ms | ARM sensors valid: %s\n",
                s.armRefAltitudeM, static_cast<unsigned long>(s.armTimestampMs),
                s.armSensorValid ? "YES" : "NO");
  Serial.printf("Fault: %s at %lu ms | Previous fault: %s at %lu ms\n",
                faultReasonName(s.faultReason), static_cast<unsigned long>(s.faultTimeMs),
                faultReasonName(s.previousFaultReason), static_cast<unsigned long>(s.previousFaultTimeMs));
  Serial.printf("Recovery request latched: %s (telemetry only)\n",
                s.recoveryRequestLatched ? "YES" : "NO");
  Serial.printf("Dropped sensor samples: %lu | Dropped log records: %lu\n",
                static_cast<unsigned long>(s.droppedSensorSamples),
                static_cast<unsigned long>(s.droppedLogRecords));
  Serial.printf("Liftoff switch: %s\n", digitalRead(LIFTOFF_SWITCH_PIN) == HIGH ? "OPEN / HIGH" : "CLOSED / LOW");
  Serial.println(F("---------------------"));
}

/* ============================================================================
 * 6. SERIAL COMMAND PARSER
 * ========================================================================== */

static void handleCompletedCommand() {
  commandBuffer[commandLength] = '\0';

  size_t start = 0;
  while (commandBuffer[start] == ' ' || commandBuffer[start] == '\t') {
    start++;
  }

  while (commandLength > start &&
         (commandBuffer[commandLength - 1] == ' ' ||
          commandBuffer[commandLength - 1] == '\t')) {
    commandBuffer[--commandLength] = '\0';
  }

  const char *cmd = commandBuffer + start;

  if (strcmp(cmd, "help") == 0) {
    printHelp();
  } else if (strcmp(cmd, "status") == 0) {
    printStatus();
  } else if (strcmp(cmd, "arm") == 0) {
    const ControlCommand c = ControlCommand::ARM;
    if (commandQueue == nullptr ||
        xQueueSend(commandQueue, &c, 0) != pdTRUE) {
      Serial.println(F("[ERR] Command queue full/unavailable."));
    } else {
      Serial.println(F("[CMD] ARM queued."));
    }
  } else if (strcmp(cmd, "safe") == 0) {
    const ControlCommand c = ControlCommand::SAFE;
    if (commandQueue == nullptr ||
        xQueueSendToFront(commandQueue, &c, 0) != pdTRUE) {
      Serial.println(F("[ERR] Could not queue SAFE command."));
    } else {
      Serial.println(F("[CMD] SAFE queued with priority."));
    }
  } else if (strcmp(cmd, "go") == 0) {
    const ControlCommand c = ControlCommand::SIM_GO;
    if (commandQueue == nullptr ||
        xQueueSend(commandQueue, &c, 0) != pdTRUE) {
      Serial.println(F("[ERR] Command queue full/unavailable."));
    } else {
      Serial.println(F("[CMD] BENCH GO queued."));
    }
  } else if (cmd[0] != '\0') {
    Serial.println(F("[ERR] Unknown command. Type 'help'."));
  }

  commandLength = 0;
  commandBuffer[0] = '\0';
}

static void pollSerialCommands() {
  while (Serial.available() > 0) {
    const char incoming = static_cast<char>(Serial.read());

    if (incoming == '\r') {
      continue;
    }

    if (incoming == '\n') {
      handleCompletedCommand();
      continue;
    }

    if (commandLength < sizeof(commandBuffer) - 1) {
      commandBuffer[commandLength++] =
        static_cast<char>(tolower(static_cast<unsigned char>(incoming)));
    } else {
      commandLength = 0;
      commandBuffer[0] = '\0';
      Serial.println(F("[ERR] Command too long; line discarded."));
    }
  }
}

/* ============================================================================
 * 7. HARDWARE INITIALIZATION
 * ========================================================================== */

static void initializeSensors() {
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);

  bmpReady = bmp.begin(BMP280_ADDRESS);
  if (bmpReady) {
    bmp.setSampling(Adafruit_BMP280::MODE_FORCED,
                    Adafruit_BMP280::SAMPLING_X2,
                    Adafruit_BMP280::SAMPLING_X16,
                    Adafruit_BMP280::FILTER_X4,
                    Adafruit_BMP280::STANDBY_MS_125);
  }

  mpuReady = mpu.begin();
  if (mpuReady) {
    mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
    mpu.setGyroRange(MPU6050_RANGE_500_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
  }
}

static void initializeSD() {
  sdReady = SD.begin(SD_CS_PIN);

  if (!sdReady) {
    Serial.println(F("[WARN] SD initialization failed; CSV Serial fallback active."));
    return;
  }

  if (!SD.exists(FLIGHT_LOG_PATH)) {
    File file = SD.open(FLIGHT_LOG_PATH, FILE_WRITE);
    if (!file) {
      sdReady = false;
      Serial.println(F("[WARN] Could not create CSV; Serial fallback active."));
      return;
    }

    file.println(F("ms,state,armed,bmp_valid,imu_valid,pressure_pa,absolute_alt_m,relative_alt_m,max_relative_alt_m,ax,ay,az,gx,gy,gz"));
    file.flush();
    file.close();
  }

  Serial.println(F("[INFO] SD card ready."));
}

/* ============================================================================
 * 8. FREERTOS TASKS
 * ========================================================================== */

static void TaskSensors(void *parameter) {
  (void)parameter;

  TickType_t lastWake = xTaskGetTickCount();
  sensors_event_t accelEvent, gyroEvent, tempEvent;

  if (startupGateSemaphore == nullptr ||
      xSemaphoreTake(startupGateSemaphore, portMAX_DELAY) != pdTRUE) {
    vTaskDelete(nullptr);
  }

  while (true) {
    SensorSample sample = {};
    sample.timestampMs = millis();
    sample.pressurePa = NAN;
    sample.absoluteAltitudeM = NAN;

    if (bmpReady) {
      const bool conversionOk = bmp.takeForcedMeasurement();
      if (conversionOk) {
        const float pressure = bmp.readPressure();
        const float altitude = bmp.readAltitude(SEA_LEVEL_HPA);
        if (finiteFloat(pressure) && pressure > 0.0f &&
            finiteFloat(altitude)) {
          sample.barometerValid = true;
          sample.pressurePa = pressure;
          sample.absoluteAltitudeM = altitude;
        }
      }
    }

    if (mpuReady) {
      mpu.getEvent(&accelEvent, &gyroEvent, &tempEvent);

      const bool accelOk =
        finiteFloat(accelEvent.acceleration.x) &&
        finiteFloat(accelEvent.acceleration.y) &&
        finiteFloat(accelEvent.acceleration.z);

      const bool gyroOk =
        finiteFloat(gyroEvent.gyro.x) &&
        finiteFloat(gyroEvent.gyro.y) &&
        finiteFloat(gyroEvent.gyro.z);

      if (accelOk && gyroOk) {
        sample.imuValid = true;
        sample.accelerationX = accelEvent.acceleration.x;
        sample.accelerationY = accelEvent.acceleration.y;
        sample.accelerationZ = accelEvent.acceleration.z;
        sample.gyroX = gyroEvent.gyro.x;
        sample.gyroY = gyroEvent.gyro.y;
        sample.gyroZ = gyroEvent.gyro.z;
      }
    }

    sample.timestampMs = millis();

    if (sensorQueue != nullptr &&
        xQueueSend(sensorQueue, &sample, 0) != pdTRUE) {
      incrementDroppedSensorSamples();
    }

    vTaskDelayUntil(&lastWake, pdMS_TO_TICKS(SENSOR_PERIOD_MS));
  }
}

static void TaskUpdateState(void *parameter) {
  (void)parameter;
  if (startupGateSemaphore == nullptr || xSemaphoreTake(startupGateSemaphore, portMAX_DELAY) != pdTRUE) vTaskDelete(nullptr);

  FlightState state = FlightState::STANDBY;
  bool armed = false;
  bool recoveryRequestLatched = false;
  float baseAltitudeM = NAN, filteredAbsoluteAltitudeM = NAN;
  float relativeAltitudeM = 0.0f, maxRelativeAltitudeM = 0.0f;
  float lastValidAbsoluteAltitudeM = NAN, armRefAltitudeM = NAN;
  uint32_t armTimestampMs = 0, lastSampleTimestampMs = 0;
  uint32_t lastBarometerUpdateMs = 0, lastImuUpdateMs = 0;
  uint32_t faultTimeMs = 0, previousFaultTimeMs = 0;
  FaultReason faultReason = FaultReason::NONE;
  FaultReason previousFaultReason = FaultReason::NONE;
  bool armSensorValid = false;
  uint8_t launchConfirmCount = 0, apogeeConfirmCount = 0, activeSensorFaultCount = 0;
  uint32_t landingStableSince = 0;
  bool latestBarometerValid = false, latestImuValid = false;
  SensorSample sample = {};

  auto latchFault = [&](FaultReason reason, uint32_t nowMs, const char *message) {
    if (state == FlightState::ERROR) return;
    state = FlightState::ERROR;
    armed = false;
    faultReason = reason;
    faultTimeMs = nowMs;
    landingStableSince = 0;
    launchConfirmCount = 0;
    apogeeConfirmCount = 0;
    Serial.printf("[FAULT] %s; software FSM latched ERROR and disarmed.\n", message);
  };

  auto publishState = [&]() {
    if (snapshotMutex != nullptr && xSemaphoreTake(snapshotMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      published.state = state;
      published.armed = armed;
      published.recoveryRequestLatched = recoveryRequestLatched;
      published.latestBarometerValid = latestBarometerValid;
      published.latestImuValid = latestImuValid;
      published.absoluteAltitudeM = filteredAbsoluteAltitudeM;
      published.relativeAltitudeM = relativeAltitudeM;
      published.maxRelativeAltitudeM = maxRelativeAltitudeM;
      published.faultReason = faultReason;
      published.previousFaultReason = previousFaultReason;
      published.faultTimeMs = faultTimeMs;
      published.previousFaultTimeMs = previousFaultTimeMs;
      published.lastSampleTimestampMs = lastSampleTimestampMs;
      published.lastBarometerUpdateMs = lastBarometerUpdateMs;
      published.lastImuUpdateMs = lastImuUpdateMs;
      published.armRefAltitudeM = armRefAltitudeM;
      published.armTimestampMs = armTimestampMs;
      published.armSensorValid = armSensorValid;
      copyDropCounters(published.droppedSensorSamples, published.droppedLogRecords);
      xSemaphoreGive(snapshotMutex);
    }
  };

  while (true) {
    ControlCommand command;
    while (commandQueue != nullptr && xQueueReceive(commandQueue, &command, 0) == pdTRUE) {
      if (command == ControlCommand::SAFE) {
        ControlCommand discarded;
        while (xQueueReceive(commandQueue, &discarded, 0) == pdTRUE) {}
        SystemEvent discardedEvent;
        while (eventQueue != nullptr && xQueueReceive(eventQueue, &discardedEvent, 0) == pdTRUE) {}

        if (faultReason != FaultReason::NONE) {
          previousFaultReason = faultReason;
          previousFaultTimeMs = faultTimeMs;
          Serial.printf("[SAFE] Preserving previous fault: %s at %lu ms.\n",
                        faultReasonName(previousFaultReason), static_cast<unsigned long>(previousFaultTimeMs));
        }
        armed = false;
        state = FlightState::STANDBY;
        recoveryRequestLatched = false;
        faultReason = FaultReason::NONE;
        faultTimeMs = 0;
        launchConfirmCount = apogeeConfirmCount = activeSensorFaultCount = 0;
        landingStableSince = 0;
        maxRelativeAltitudeM = relativeAltitudeM = 0.0f;
        baseAltitudeM = finiteFloat(lastValidAbsoluteAltitudeM) ? lastValidAbsoluteAltitudeM : NAN;
        publishState();
        Serial.println(F("[EVENT] SAFE: bench-only software reset; system disarmed."));
      } else if (command == ControlCommand::ARM) {
        const uint32_t now = millis();
        const bool sensorsFresh = latestBarometerValid && latestImuValid &&
          lastBarometerUpdateMs != 0 && lastImuUpdateMs != 0 &&
          now - lastBarometerUpdateMs <= MAX_SENSOR_SAMPLE_AGE_MS &&
          now - lastImuUpdateMs <= MAX_SENSOR_SAMPLE_AGE_MS;
        if (state == FlightState::ERROR) {
          Serial.println(F("[WARN] ARM rejected: ERROR is latched; use SAFE for bench reset."));
        } else if (!finiteFloat(lastValidAbsoluteAltitudeM) || !sensorsFresh) {
          Serial.println(F("[WARN] ARM rejected: fresh valid BMP280 and MPU6050 samples required."));
        } else if (state == FlightState::ASCENT || state == FlightState::DESCENT) {
          Serial.println(F("[WARN] ARM rejected: FSM is active."));
        } else {
          armed = true;
          state = FlightState::STANDBY;
          baseAltitudeM = filteredAbsoluteAltitudeM = lastValidAbsoluteAltitudeM;
          armRefAltitudeM = baseAltitudeM;
          armTimestampMs = now;
          armSensorValid = true;
          relativeAltitudeM = maxRelativeAltitudeM = 0.0f;
          recoveryRequestLatched = false;
          launchConfirmCount = apogeeConfirmCount = activeSensorFaultCount = 0;
          landingStableSince = 0;
          Serial.printf("[ARM] Reference altitude: %.2f m | timestamp: %lu ms\n",
                        armRefAltitudeM, static_cast<unsigned long>(armTimestampMs));
          Serial.println(F("[EVENT] Software FSM ARMED; fresh BMP280 and MPU6050 data confirmed."));
          publishState();
        }
      } else if (command == ControlCommand::SIM_GO) {
        if (!armed) Serial.println(F("[WARN] GO rejected: send 'arm' first."));
        else if (state != FlightState::STANDBY) Serial.println(F("[WARN] GO rejected: FSM is not in STANDBY."));
        else if (!finiteFloat(lastValidAbsoluteAltitudeM)) Serial.println(F("[WARN] GO rejected: no valid altitude."));
        else {
          baseAltitudeM = filteredAbsoluteAltitudeM = lastValidAbsoluteAltitudeM;
          relativeAltitudeM = maxRelativeAltitudeM = 0.0f;
          state = FlightState::ASCENT;
          launchConfirmCount = apogeeConfirmCount = activeSensorFaultCount = 0;
          Serial.printf("[BENCH] Simulation reference altitude: %.2f m\n", baseAltitudeM);
          Serial.println(F("[BENCH] Manual state transition: STANDBY -> ASCENT."));
          publishState();
        }
      }
    }

    const BaseType_t received = sensorQueue != nullptr
      ? xQueueReceive(sensorQueue, &sample, pdMS_TO_TICKS(50)) : pdFALSE;
    const uint32_t now = millis();

    if (received != pdTRUE) {
      const bool needsBarometer = armed && (state == FlightState::STANDBY || state == FlightState::ASCENT || state == FlightState::DESCENT);
      const bool needsImu = armed && (state == FlightState::STANDBY || state == FlightState::DESCENT);
      if (needsBarometer && (lastBarometerUpdateMs == 0 || now - lastBarometerUpdateMs > SENSOR_UPDATE_TIMEOUT_MS))
        latchFault(FaultReason::SENSOR_TIMEOUT, now, "BMP280 update timeout");
      else if (needsImu && (lastImuUpdateMs == 0 || now - lastImuUpdateMs > SENSOR_UPDATE_TIMEOUT_MS))
        latchFault(FaultReason::SENSOR_TIMEOUT, now, "MPU6050 update timeout");
      publishState();
      continue;
    }

    lastSampleTimestampMs = sample.timestampMs;
    const uint32_t sampleAgeMs = now - sample.timestampMs;
    if (sampleAgeMs > MAX_SENSOR_SAMPLE_AGE_MS) {
      latestBarometerValid = latestImuValid = false;
      if (armed || state == FlightState::ASCENT || state == FlightState::DESCENT)
        latchFault(FaultReason::SAMPLE_STALE, now, "Queued sensor sample exceeded age limit");
      publishState();
      continue;
    }

    latestBarometerValid = sample.barometerValid;
    latestImuValid = sample.imuValid;
    if (sample.barometerValid) lastBarometerUpdateMs = sample.timestampMs;
    if (sample.imuValid) lastImuUpdateMs = sample.timestampMs;

    const FlightState previousState = state;
    const bool requiredSensorsValid =
      state == FlightState::STANDBY ? (sample.barometerValid && sample.imuValid) :
      state == FlightState::ASCENT ? sample.barometerValid :
      state == FlightState::DESCENT ? (sample.barometerValid && sample.imuValid) : true;
    const bool monitoringState = state == FlightState::ASCENT || state == FlightState::DESCENT ||
                                 (state == FlightState::STANDBY && armed);
    if (monitoringState && !requiredSensorsValid) {
      if (activeSensorFaultCount < ACTIVE_SENSOR_FAULT_CONFIRM_SAMPLES) ++activeSensorFaultCount;
      if (activeSensorFaultCount >= ACTIVE_SENSOR_FAULT_CONFIRM_SAMPLES)
        latchFault(FaultReason::SENSOR_INVALID, now, "Required sensor invalid for confirmation samples");
    } else activeSensorFaultCount = 0;

    if (sample.barometerValid) {
      lastValidAbsoluteAltitudeM = sample.absoluteAltitudeM;
      if (!finiteFloat(filteredAbsoluteAltitudeM)) filteredAbsoluteAltitudeM = sample.absoluteAltitudeM;
      else filteredAbsoluteAltitudeM = ALTITUDE_FILTER_ALPHA * sample.absoluteAltitudeM +
                                      (1.0f - ALTITUDE_FILTER_ALPHA) * filteredAbsoluteAltitudeM;
      if (finiteFloat(baseAltitudeM)) relativeAltitudeM = filteredAbsoluteAltitudeM - baseAltitudeM;
    }

    switch (state) {
      case FlightState::STANDBY:
        if (armed && sample.barometerValid && sample.imuValid) {
          const float accel = accelerationMagnitude(sample);
          if (accel >= LAUNCH_ACCEL_THRESHOLD_MS2) ++launchConfirmCount;
          else launchConfirmCount = 0;
          if (launchConfirmCount >= LAUNCH_CONFIRM_SAMPLES) {
            baseAltitudeM = filteredAbsoluteAltitudeM;
            relativeAltitudeM = maxRelativeAltitudeM = 0.0f;
            state = FlightState::ASCENT;
            launchConfirmCount = 0;
            Serial.println(F("[EVENT] Confirmed acceleration: STANDBY -> ASCENT."));
          }
        }
        break;
      case FlightState::ASCENT:
        if (sample.barometerValid && finiteFloat(relativeAltitudeM)) {
          if (relativeAltitudeM > maxRelativeAltitudeM) maxRelativeAltitudeM = relativeAltitudeM;
          const bool reachedMinimum = maxRelativeAltitudeM >= MIN_APOGEE_ALTITUDE_M;
          const bool falling = relativeAltitudeM <= maxRelativeAltitudeM - APOGEE_FALL_DISTANCE_M;
          if (reachedMinimum && falling) ++apogeeConfirmCount;
          else apogeeConfirmCount = 0;
          if (apogeeConfirmCount >= APOGEE_CONFIRM_SAMPLES) {
            state = FlightState::DESCENT;
            apogeeConfirmCount = 0;
            if (!recoveryRequestLatched) {
              recoveryRequestLatched = true;
              const SystemEvent event = SystemEvent::RECOVERY_REQUEST_TELEMETRY_ONLY;
              if (eventQueue != nullptr && xQueueSend(eventQueue, &event, 0) != pdTRUE)
                Serial.println(F("[WARN] Telemetry event queue full."));
            }
            Serial.println(F("[EVENT] Apogee/fall criteria met: ASCENT -> DESCENT."));
          }
        }
        break;
      case FlightState::DESCENT:
        if (sample.barometerValid && sample.imuValid && finiteFloat(relativeAltitudeM)) {
          const float accel = accelerationMagnitude(sample);
          const bool nearAltitude = fabsf(relativeAltitudeM) <= LANDING_ALTITUDE_WINDOW_M;
          const bool nearOneG = accel >= LANDING_ACCEL_MIN_MS2 && accel <= LANDING_ACCEL_MAX_MS2;
          if (nearAltitude && nearOneG) {
            if (landingStableSince == 0) landingStableSince = now;
            else if (now - landingStableSince >= LANDING_STABLE_TIME_MS) {
              state = FlightState::GROUND;
              Serial.println(F("[EVENT] Stable ground criteria met: DESCENT -> GROUND."));
            }
          } else landingStableSince = 0;
        }
        break;
      case FlightState::GROUND:
      case FlightState::ERROR:
      default: break;
    }

    publishState();

    LogRecord record = {};
    record.timestampMs = sample.timestampMs;
    record.state = static_cast<uint8_t>(state);
    record.armed = armed;
    record.barometerValid = sample.barometerValid;
    record.imuValid = sample.imuValid;
    record.pressurePa = sample.pressurePa;
    record.absoluteAltitudeM = sample.absoluteAltitudeM;
    record.relativeAltitudeM = relativeAltitudeM;
    record.maxRelativeAltitudeM = maxRelativeAltitudeM;
    record.accelerationX = sample.accelerationX;
    record.accelerationY = sample.accelerationY;
    record.accelerationZ = sample.accelerationZ;
    record.gyroX = sample.gyroX;
    record.gyroY = sample.gyroY;
    record.gyroZ = sample.gyroZ;
    if (armed && logQueue != nullptr && xQueueSend(logQueue, &record, 0) != pdTRUE)
      incrementDroppedLogRecords();

    if (previousState != state)
      Serial.printf("[FSM] %s -> %s\n", stateName(previousState), stateName(state));
  }
}

static void writeLogRecord(const LogRecord &r, File *file) {
  char line[256];

  snprintf(line, sizeof(line),
           "%lu,%u,%u,%u,%u,%.2f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.5f,%.5f,%.5f",
           static_cast<unsigned long>(r.timestampMs),
           static_cast<unsigned>(r.state),
           r.armed ? 1U : 0U,
           r.barometerValid ? 1U : 0U,
           r.imuValid ? 1U : 0U,
           r.pressurePa,
           r.absoluteAltitudeM,
           r.relativeAltitudeM,
           r.maxRelativeAltitudeM,
           r.accelerationX,
           r.accelerationY,
           r.accelerationZ,
           r.gyroX,
           r.gyroY,
           r.gyroZ);

  if (file != nullptr && *file) {
    file->println(line);
  } else {
    Serial.println(line);
  }
}

static void TaskUpdateData(void *parameter) {
  (void)parameter;

  LogRecord record;
  File file;
  bool fileOpen = false;
  uint32_t recordsSinceFlush = 0;

  if (startupGateSemaphore == nullptr ||
      xSemaphoreTake(startupGateSemaphore, portMAX_DELAY) != pdTRUE) {
    vTaskDelete(nullptr);
  }

  while (true) {
    const BaseType_t received =
      (logQueue != nullptr)
        ? xQueueReceive(logQueue, &record, pdMS_TO_TICKS(LOG_FLUSH_INTERVAL_MS))
        : pdFALSE;

    if (received == pdTRUE) {
      if (sdReady && !fileOpen) {
        file = SD.open(FLIGHT_LOG_PATH, FILE_APPEND);
        fileOpen = static_cast<bool>(file);
        if (!fileOpen) {
          sdReady = false;
          if (snapshotMutex != nullptr &&
              xSemaphoreTake(snapshotMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
            published.sdReady = false;
            xSemaphoreGive(snapshotMutex);
          }
          Serial.println(F("[WARN] SD open failed; switching to Serial CSV."));
        }
      }

      writeLogRecord(record, fileOpen ? &file : nullptr);
      recordsSinceFlush++;
    }

    if (fileOpen &&
        (received != pdTRUE || recordsSinceFlush >= 10)) {
      file.flush();
      file.close();
      fileOpen = false;
      recordsSinceFlush = 0;
    }
  }
}

static void TaskRecoveryMonitor(void *parameter) {
  (void)parameter;

  if (startupGateSemaphore == nullptr ||
      xSemaphoreTake(startupGateSemaphore, portMAX_DELAY) != pdTRUE) {
    vTaskDelete(nullptr);
  }

  SystemEvent event;
  while (true) {
    if (eventQueue != nullptr &&
        xQueueReceive(eventQueue, &event, portMAX_DELAY) == pdTRUE) {
      if (event == SystemEvent::RECOVERY_REQUEST_TELEMETRY_ONLY) {
        Serial.println(F("[RECOVERY SIM] DESCENT event received."));
        Serial.println(F("[RECOVERY SIM] TELEMETRY ONLY - no actuator output."));
      }
    }
  }
}

static void TaskIndicator(void *parameter) {
  (void)parameter;

  uint32_t lastToggle = 0;
  bool ledOn = false;

  if (startupGateSemaphore == nullptr ||
      xSemaphoreTake(startupGateSemaphore, portMAX_DELAY) != pdTRUE) {
    vTaskDelete(nullptr);
  }

  while (true) {
    const SystemSnapshot s = readSnapshot();
    uint32_t halfPeriodMs = 500;

    switch (s.state) {
      case FlightState::STANDBY:
        halfPeriodMs = s.armed ? 250 : 500;
        break;
      case FlightState::ASCENT:
        halfPeriodMs = 100;
        break;
      case FlightState::DESCENT:
        halfPeriodMs = 200;
        break;
      case FlightState::GROUND:
        halfPeriodMs = 1000;
        break;
      case FlightState::ERROR:
      default:
        halfPeriodMs = 50;
        break;
    }

    if (millis() - lastToggle >= halfPeriodMs) {
      lastToggle = millis();
      ledOn = !ledOn;
      digitalWrite(STATUS_LED_PIN, ledOn ? HIGH : LOW);

#if ENABLE_BUZZER
      digitalWrite(BUZZER_PIN, ledOn ? HIGH : LOW);
#endif
    }

    digitalWrite(LIFTOFF_LED_PIN,
                 digitalRead(LIFTOFF_SWITCH_PIN) == HIGH ? HIGH : LOW);

    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

/* ============================================================================
 * 9. SETUP & LOOP
 * ========================================================================== */

static void fatalInitialization(const char *reason) {
  Serial.print(F("[FATAL] "));
  Serial.println(reason);
  Serial.println(F("[FATAL] System remains disarmed. Restart after correction."));

  digitalWrite(STATUS_LED_PIN, LOW);
  digitalWrite(LIFTOFF_LED_PIN, LOW);
#if ENABLE_BUZZER
  digitalWrite(BUZZER_PIN, LOW);
#endif

  bool fatalLedOn = false;
  while (true) {
    fatalLedOn = !fatalLedOn;
    digitalWrite(STATUS_LED_PIN, fatalLedOn ? HIGH : LOW);
    delay(250);
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(500);

  Serial.println();
  Serial.println(F("=== Small Avionics 1151 Firmware ==="));
  Serial.println(F("BENCH / LOGIC VALIDATION BUILD - NO IGNITER OUTPUT"));

  pinMode(STATUS_LED_PIN, OUTPUT);
  pinMode(LIFTOFF_LED_PIN, OUTPUT);
#if ENABLE_BUZZER
  pinMode(BUZZER_PIN, OUTPUT);
#endif
  pinMode(LIFTOFF_SWITCH_PIN, INPUT_PULLUP);

  digitalWrite(STATUS_LED_PIN, LOW);
  digitalWrite(LIFTOFF_LED_PIN, LOW);
#if ENABLE_BUZZER
  digitalWrite(BUZZER_PIN, LOW);
#endif

  // Deliberately do not configure or write RESERVED_IGNITER_PIN.

  initializeSensors();
  initializeSD();

  Serial.printf("BMP280  : %s\n", bmpReady ? "OK" : "FAILED");
  Serial.printf("MPU6050 : %s\n", mpuReady ? "OK" : "FAILED");
  Serial.printf("SD Card : %s\n", sdReady ? "OK" : "FAILED - Serial CSV fallback");
  Serial.println(F("Boot state: STANDBY, DISARMED"));

  snapshotMutex = xSemaphoreCreateMutex();
  if (snapshotMutex == nullptr) {
    fatalInitialization("Could not create snapshot mutex.");
  }

  sensorQueue = xQueueCreate(SENSOR_QUEUE_LENGTH, sizeof(SensorSample));
  logQueue = xQueueCreate(LOG_QUEUE_LENGTH, sizeof(LogRecord));
  commandQueue = xQueueCreate(COMMAND_QUEUE_LENGTH, sizeof(ControlCommand));
  eventQueue = xQueueCreate(EVENT_QUEUE_LENGTH, sizeof(SystemEvent));

  if (sensorQueue == nullptr || logQueue == nullptr ||
      commandQueue == nullptr || eventQueue == nullptr) {
    fatalInitialization("Could not create one or more queues.");
  }

  startupGateSemaphore = xSemaphoreCreateCounting(5, 0);
  if (startupGateSemaphore == nullptr) {
    fatalInitialization("Could not create task startup gate.");
  }

  SystemSnapshot initial = published;
  initial.bmpReady = bmpReady;
  initial.mpuReady = mpuReady;
  initial.sdReady = sdReady;
  initial.state = FlightState::STANDBY;
  initial.armed = false;
  initial.absoluteAltitudeM = NAN;
  initial.armRefAltitudeM = NAN;
  initial.faultReason = FaultReason::NONE;
  initial.previousFaultReason = FaultReason::NONE;
  publishSnapshot(initial);

  const bool tasksCreated =
    xTaskCreate(TaskSensors, "Sensors", 4096, nullptr, 4,
                &sensorTaskHandle) == pdPASS &&
    xTaskCreate(TaskUpdateState, "FSM", 6144, nullptr, 3,
                &fsmTaskHandle) == pdPASS &&
    xTaskCreate(TaskUpdateData, "Logger", 6144, nullptr, 2,
                &loggerTaskHandle) == pdPASS &&
    xTaskCreate(TaskRecoveryMonitor, "RecoveryMonitor", 3072, nullptr, 2,
                &recoveryTaskHandle) == pdPASS &&
    xTaskCreate(TaskIndicator, "Indicator", 2048, nullptr, 1,
                &indicatorTaskHandle) == pdPASS;

  if (!tasksCreated) {
    if (sensorTaskHandle) vTaskDelete(sensorTaskHandle);
    if (fsmTaskHandle) vTaskDelete(fsmTaskHandle);
    if (loggerTaskHandle) vTaskDelete(loggerTaskHandle);
    if (recoveryTaskHandle) vTaskDelete(recoveryTaskHandle);
    if (indicatorTaskHandle) vTaskDelete(indicatorTaskHandle);
    fatalInitialization("Task creation failed; partial task set deleted.");
  }

  for (uint8_t i = 0; i < 5; ++i) {
    xSemaphoreGive(startupGateSemaphore);
  }

  printHelp();
  Serial.println(F("[BOOT] Initialization complete."));
}

void loop() {
  pollSerialCommands();
  vTaskDelay(pdMS_TO_TICKS(10));
}