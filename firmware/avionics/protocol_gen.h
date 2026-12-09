// 由 firmware/avionics/protocol_gen.py 從 protocol.yaml 產生，勿手動修改。
#pragma once
#include <stdint.h>

#define PROTOCOL_VERSION 3
#define PROTO_SYNC 0xA5
#define PROTO_SERIAL_BAUD 921600

// ---- 感測器設定（sensors） ----
#define SENS_IMU_AFS_SEL 3
#define SENS_IMU_ACC_FS_G 16
#define SENS_IMU_ACC_LSB_PER_G 2048
#define SENS_IMU_FS_SEL 3
#define SENS_IMU_GYRO_FS_DPS 2000
#define SENS_IMU_DLPF_CFG 2
#define SENS_IMU_SMPLRT_DIV 0
#define SENS_IMU_ACC_BW_HZ 94
#define SENS_IMU_GYRO_BW_HZ 98
#define SENS_IMU_ACC_NOISE_UG_RTHZ 400
#define SENS_IMU_GYRO_NOISE_MDPS_RTHZ 5
#define SENS_BARO_MODE 3
#define SENS_BARO_OSRS_P 2
#define SENS_BARO_OSRS_T 1
#define SENS_BARO_FILTER 0
#define SENS_BARO_T_SB 0

// ---- 列舉 ----
enum : uint8_t { STATE_IDLE = 0, STATE_STANDBY = 1, STATE_ARMED = 2, STATE_BOOST = 3, STATE_COAST = 4, STATE_APOGEE = 5, STATE_DESCENT_FREEFALL = 6, STATE_DESCENT_CHUTE = 7, STATE_LANDED = 8, STATE_RECOVERED = 9, STATE_COMPLETE = 10 };
#define STATE_COUNT 11
enum : uint8_t { MODE_LIVE = 0, MODE_HIL = 1 };
#define MODE_COUNT 2
enum : uint8_t { LINK_NONE = 0, LINK_SERIAL = 1, LINK_WIFI = 2 };
#define LINK_COUNT 3
enum : uint8_t { LEVEL_OBSERVER = 1, LEVEL_OPERATOR = 2, LEVEL_COMMAND = 3 };
#define LEVEL_COUNT 4
enum : uint8_t { ROLE_RSO = 0, ROLE_MD = 1, ROLE_FD = 2, ROLE_OFC = 3, ROLE_AUTH = 4 };
#define ROLE_COUNT 5
enum : uint8_t { PURPOSE_TEST = 0, PURPOSE_FLIGHT = 1, PURPOSE_SIM = 2, PURPOSE_OTHER = 3 };
#define PURPOSE_COUNT 4
enum : uint8_t { TF_MISSION_NAME = 0, TF_LOCATION = 1, TF_COMMANDER = 2, TF_OPERATOR = 3 };
#define TF_COUNT 4
enum : uint8_t { PSRC_DEFAULT = 0, PSRC_CURRENT = 1 };
#define PSRC_COUNT 2
enum : uint8_t { AXIS_X_POS = 0, AXIS_X_NEG = 1, AXIS_Y_POS = 2, AXIS_Y_NEG = 3, AXIS_Z_POS = 4, AXIS_Z_NEG = 5 };
#define AXIS_COUNT 6
enum : uint8_t { SEVERITY_INFO = 0, SEVERITY_ADVISORY = 1, SEVERITY_CAUTION = 2, SEVERITY_WARNING = 3 };
#define SEVERITY_COUNT 4
enum : uint8_t { DOMAIN_SYS = 0, DOMAIN_PWR = 1, DOMAIN_SENSOR = 2, DOMAIN_SD = 3, DOMAIN_LINK = 4, DOMAIN_PYRO = 5, DOMAIN_FSM = 6, DOMAIN_CONFIG = 7 };
#define DOMAIN_COUNT 8
enum : uint8_t { RES_OK = 0, RES_DENIED = 1, RES_BAD_CONFIRM = 2, RES_LOCKED = 3, RES_OUT_OF_RANGE = 4, RES_BAD_STATE = 5, RES_UNKNOWN = 6, RES_BUSY = 7, RES_SAFETY = 8, RES_NOT_STILL = 9, RES_NO_SD = 10 };
#define RES_COUNT 11

// ---- STATUS.flags ----
enum : uint16_t { SF_LIFTOFF_PIN = 1u << 0, SF_LED_LIFTOFF = 1u << 1, SF_LED_STATUS = 1u << 2, SF_RECOVERY_OUT = 1u << 3, SF_RECOVERY_ENABLE = 1u << 4, SF_LOGGING = 1u << 5, SF_NOGO_LATCHED = 1u << 6, SF_SD_OK = 1u << 7, SF_IMU_OK = 1u << 8, SF_BARO_OK = 1u << 9, SF_CAL_DEFAULT = 1u << 11, SF_PYRO_DONE = 1u << 12 };

// ---- Records ----
enum : uint8_t { REC_HEADER = 0x01, REC_HEADER_TEXT = 0x04, REC_PARAM = 0x02, REC_PARAM_DUMP = 0x03, REC_SENSOR = 0x10, REC_POWER = 0x12, REC_STATUS = 0x13, REC_TLM = 0x14, REC_EVENT = 0x20, REC_TIME_SYNC = 0x21, REC_CMD = 0x80, REC_HEARTBEAT = 0x81, REC_ACK = 0x82, REC_HIL_IMU = 0x83, REC_HIL_BARO = 0x84, REC_FILE_CHUNK = 0x85 };
#define RF_LOG 0x01      // 寫入 SD（並送 serial）
#define RF_WIFI_ALL 0x02 // WiFi：MCC 與觀眾
#define RF_WIFI_MCC 0x04 // WiFi：只送 MCC
#define RF_REPLY 0x08    // 只回給發出指令的連線
static inline uint8_t recFlags(uint8_t type) {
  switch (type) {
    case REC_HEADER: return RF_LOG|RF_WIFI_MCC;
    case REC_HEADER_TEXT: return RF_LOG|RF_WIFI_MCC;
    case REC_PARAM: return RF_LOG|RF_WIFI_MCC;
    case REC_PARAM_DUMP: return RF_LOG|RF_WIFI_MCC;
    case REC_SENSOR: return RF_LOG;
    case REC_POWER: return RF_LOG;
    case REC_STATUS: return RF_LOG|RF_WIFI_ALL;
    case REC_TLM: return RF_WIFI_ALL;
    case REC_EVENT: return RF_LOG|RF_WIFI_ALL;
    case REC_TIME_SYNC: return RF_LOG|RF_WIFI_MCC;
    case REC_ACK: return RF_REPLY;
    case REC_FILE_CHUNK: return RF_REPLY;
    default: return 0;
  }
}
// payload 結構（不含開頭的 t；可變長度欄位之後的部分需手動處理）
struct __attribute__((packed)) RecHeader { uint16_t format_version; uint64_t mission_created; int16_t utc_offset_min; uint8_t purpose; uint8_t auth_enabled; uint8_t acc_fs_g; uint16_t gyro_fs_dps; uint8_t imu_dlpf_cfg; uint8_t baro_ctrl_meas; uint8_t baro_config; };
struct __attribute__((packed)) RecHeaderText { uint8_t field; uint8_t role; };
struct __attribute__((packed)) RecParam { uint8_t param_id; int32_t old; int32_t new_; uint8_t operator_; };
struct __attribute__((packed)) RecSensor { int16_t ax; int16_t ay; int16_t az; int16_t gx; int16_t gy; int16_t gz; uint32_t pressure; int16_t temperature; };
struct __attribute__((packed)) RecPower { uint16_t vbat; };
struct __attribute__((packed)) RecStatus { uint8_t state; uint8_t mode; uint16_t flags; };
struct __attribute__((packed)) RecTlm { int16_t ax; int16_t ay; int16_t az; int16_t gx; int16_t gy; int16_t gz; uint32_t pressure; int16_t temperature; uint16_t vbat; uint8_t state; uint16_t flags; };
struct __attribute__((packed)) RecEvent { uint8_t code; int32_t value; };
struct __attribute__((packed)) RecTimeSync { uint64_t unix_ms; };
struct __attribute__((packed)) RecCmd { uint8_t seq; uint8_t cmd_id; uint8_t operator_; uint32_t password; uint32_t confirm; };
struct __attribute__((packed)) RecHeartbeat { uint8_t link; };
struct __attribute__((packed)) RecAck { uint8_t seq; uint8_t cmd_id; uint8_t result; };
struct __attribute__((packed)) RecHilImu { int16_t ax; int16_t ay; int16_t az; int16_t gx; int16_t gy; int16_t gz; };
struct __attribute__((packed)) RecHilBaro { uint32_t pressure; int16_t temperature; };
struct __attribute__((packed)) RecFileChunk { uint32_t offset; };

// ---- 參數 ----
enum : uint8_t { P_RECOVERY_ENABLE, P_PYRO_FIRE_MS, P_PYRO_DELAY_MS, P_BACKUP_TIMER_ENABLE, P_APOGEE_PREDICT_MS, P_BACKUP_DELAY_MS, P_LAUNCH_ACC_MG, P_LAUNCH_HOLD_MS, P_BURNOUT_ACC_MG, P_BURNOUT_HOLD_MS, P_APOGEE_LOCKOUT_MS, P_APOGEE_DROP_CM, P_APOGEE_HOLD_MS, P_DESCENT_CONFIRM_CM, P_CHUTE_SPEED_CMS, P_CHUTE_HYST_CMS, P_LANDED_ALT_CM, P_LANDED_ACC_TOL_MG, P_LANDED_HOLD_MS, P_RECOVERED_ACC_MG, P_STILL_ACC_TOL_MG, P_BARO_FILTER_ALPHA, P_ACC_FILTER_ALPHA, P_VEL_FUSION_ALPHA, P_LOG_ENABLE, P_IMU_HZ_GROUND, P_BARO_HZ_GROUND, P_IMU_HZ_ARMED, P_BARO_HZ_ARMED, P_IMU_HZ_FLIGHT, P_BARO_HZ_FLIGHT, P_ARMED_LOG_HZ, P_PRETRIGGER_MS, P_FLUSH_GROUND_S, P_FLUSH_FLIGHT_MS, P_WIFI_MAX_CLIENTS, P_TLM_HZ_GROUND, P_TLM_HZ_ARMED, P_TLM_HZ_FLIGHT, P_IMU_AXIS_UP, P_IMU_AXIS_FWD, P_ACC_OFS_X, P_ACC_OFS_Y, P_ACC_OFS_Z, P_ACC_GAIN_X, P_ACC_GAIN_Y, P_ACC_GAIN_Z, P_GYRO_BIAS_X, P_GYRO_BIAS_Y, P_GYRO_BIAS_Z, P_QNH, P_VBAT_R_TOP, P_VBAT_R_BOTTOM, P_VBAT_ADC_GAIN, P_VBAT_ADC_OFS, P_BUZZER_ENABLE, P_SLEEP_WAKE_S, P_VBAT_CAUTION_MV, P_VBAT_WARNING_MV, PARAM_COUNT };
#define PF_LOCK 0x01     // ARMED 後鎖定
#define PF_NVS 0x02      // 存 NVS
#define PF_CONFIRM 0x04  // 修改需確認碼
#define PF_CAL 0x08      // 校準參數
struct ParamDef { uint8_t id; uint8_t level; uint8_t flags; int32_t min; int32_t max; int32_t def; };
static const ParamDef PARAM_DEFS[PARAM_COUNT] = {
  {1, 3, PF_LOCK|PF_NVS|PF_CONFIRM, 0, 1, 0},  // RECOVERY_ENABLE
  {2, 2, PF_LOCK|PF_NVS, 100, 3000, 1000},  // PYRO_FIRE_MS
  {3, 2, PF_LOCK|PF_NVS, 0, 5000, 0},  // PYRO_DELAY_MS
  {4, 2, PF_LOCK|PF_NVS, 0, 1, 1},  // BACKUP_TIMER_ENABLE
  {5, 2, PF_LOCK|PF_NVS, 1000, 60000, 8000},  // APOGEE_PREDICT_MS
  {6, 2, PF_LOCK|PF_NVS, 0, 10000, 2000},  // BACKUP_DELAY_MS
  {20, 2, PF_LOCK|PF_NVS, 1500, 16000, 3000},  // LAUNCH_ACC_MG
  {21, 2, PF_LOCK|PF_NVS, 20, 1000, 100},  // LAUNCH_HOLD_MS
  {22, 2, PF_LOCK|PF_NVS, -2000, 2000, 500},  // BURNOUT_ACC_MG
  {23, 2, PF_LOCK|PF_NVS, 20, 1000, 100},  // BURNOUT_HOLD_MS
  {24, 2, PF_LOCK|PF_NVS, 0, 30000, 1500},  // APOGEE_LOCKOUT_MS
  {25, 2, PF_LOCK|PF_NVS, 10, 2000, 150},  // APOGEE_DROP_CM
  {26, 2, PF_LOCK|PF_NVS, 0, 2000, 200},  // APOGEE_HOLD_MS
  {27, 2, PF_LOCK|PF_NVS, 50, 5000, 300},  // DESCENT_CONFIRM_CM
  {28, 2, PF_LOCK|PF_NVS, 100, 5000, 1500},  // CHUTE_SPEED_CMS
  {29, 2, PF_LOCK|PF_NVS, 0, 1000, 200},  // CHUTE_HYST_CMS
  {30, 2, PF_LOCK|PF_NVS, 20, 2000, 200},  // LANDED_ALT_CM
  {31, 2, PF_LOCK|PF_NVS, 20, 1000, 150},  // LANDED_ACC_TOL_MG
  {32, 2, PF_LOCK|PF_NVS, 500, 30000, 5000},  // LANDED_HOLD_MS
  {33, 2, PF_LOCK|PF_NVS, 50, 2000, 300},  // RECOVERED_ACC_MG
  {34, 2, PF_LOCK|PF_NVS, 5, 200, 30},  // STILL_ACC_TOL_MG
  {50, 2, PF_LOCK|PF_NVS, 1, 255, 51},  // BARO_FILTER_ALPHA
  {51, 2, PF_LOCK|PF_NVS, 1, 255, 128},  // ACC_FILTER_ALPHA
  {52, 2, PF_LOCK|PF_NVS, 1, 255, 230},  // VEL_FUSION_ALPHA
  {60, 2, PF_LOCK|PF_NVS, 0, 1, 0},  // LOG_ENABLE
  {61, 2, PF_LOCK|PF_NVS, 1, 1000, 10},  // IMU_HZ_GROUND
  {62, 2, PF_LOCK|PF_NVS, 1, 100, 10},  // BARO_HZ_GROUND
  {63, 2, PF_LOCK|PF_NVS, 10, 1000, 100},  // IMU_HZ_ARMED
  {64, 2, PF_LOCK|PF_NVS, 10, 100, 50},  // BARO_HZ_ARMED
  {65, 2, PF_LOCK|PF_NVS, 50, 1000, 200},  // IMU_HZ_FLIGHT
  {66, 2, PF_LOCK|PF_NVS, 10, 100, 50},  // BARO_HZ_FLIGHT
  {67, 2, PF_LOCK|PF_NVS, 1, 50, 1},  // ARMED_LOG_HZ
  {68, 2, PF_LOCK|PF_NVS, 0, 5000, 1000},  // PRETRIGGER_MS
  {69, 2, PF_LOCK|PF_NVS, 5, 60, 20},  // FLUSH_GROUND_S
  {70, 2, PF_LOCK|PF_NVS, 200, 5000, 1000},  // FLUSH_FLIGHT_MS
  {81, 2, PF_LOCK|PF_NVS, 1, 8, 4},  // WIFI_MAX_CLIENTS
  {82, 2, PF_LOCK|PF_NVS, 1, 20, 10},  // TLM_HZ_GROUND
  {83, 2, PF_LOCK|PF_NVS, 1, 20, 5},  // TLM_HZ_ARMED
  {84, 2, PF_LOCK|PF_NVS, 1, 10, 2},  // TLM_HZ_FLIGHT
  {90, 2, PF_LOCK|PF_NVS, 0, 5, 2},  // IMU_AXIS_UP
  {91, 2, PF_LOCK|PF_NVS, 0, 5, 0},  // IMU_AXIS_FWD
  {92, 2, PF_LOCK|PF_NVS|PF_CAL, -2000, 2000, 0},  // ACC_OFS_X
  {93, 2, PF_LOCK|PF_NVS|PF_CAL, -2000, 2000, 0},  // ACC_OFS_Y
  {94, 2, PF_LOCK|PF_NVS|PF_CAL, -2000, 2000, 0},  // ACC_OFS_Z
  {95, 2, PF_LOCK|PF_NVS|PF_CAL, 9000, 11000, 10000},  // ACC_GAIN_X
  {96, 2, PF_LOCK|PF_NVS|PF_CAL, 9000, 11000, 10000},  // ACC_GAIN_Y
  {97, 2, PF_LOCK|PF_NVS|PF_CAL, 9000, 11000, 10000},  // ACC_GAIN_Z
  {98, 2, PF_LOCK, -511, 511, 0},  // GYRO_BIAS_X
  {99, 2, PF_LOCK, -511, 511, 0},  // GYRO_BIAS_Y
  {100, 2, PF_LOCK, -511, 511, 0},  // GYRO_BIAS_Z
  {101, 2, PF_LOCK|PF_NVS, 9000, 11000, 10132},  // QNH
  {102, 2, PF_LOCK|PF_NVS|PF_CAL, 100, 65000, 10000},  // VBAT_R_TOP
  {103, 2, PF_LOCK|PF_NVS|PF_CAL, 100, 65000, 4700},  // VBAT_R_BOTTOM
  {104, 2, PF_LOCK|PF_NVS|PF_CAL, 9000, 11000, 10000},  // VBAT_ADC_GAIN
  {105, 2, PF_LOCK|PF_NVS|PF_CAL, -500, 500, 0},  // VBAT_ADC_OFS
  {120, 2, PF_LOCK|PF_NVS, 0, 1, 1},  // BUZZER_ENABLE
  {121, 2, PF_LOCK|PF_NVS, 2, 3600, 10},  // SLEEP_WAKE_S
  {122, 2, PF_LOCK|PF_NVS, 6000, 8400, 7000},  // VBAT_CAUTION_MV
  {123, 2, PF_LOCK|PF_NVS, 6000, 8400, 6600},  // VBAT_WARNING_MV
};

// ---- 指令 ----
enum : uint8_t { CMD_HELLO = 0x01, CMD_GET_ALL = 0x02, CMD_SET_PARAM = 0x03, CMD_PARAM_DEFAULT = 0x04, CMD_PARAM_LAST = 0x05, CMD_MISSION_NEW = 0x10, CMD_MISSION_INFO = 0x13, CMD_MISSION_END = 0x11, CMD_TIME_SYNC = 0x12, CMD_ARM = 0x20, CMD_DISARM = 0x21, CMD_NOGO = 0x22, CMD_TEST_FIRE = 0x23, CMD_REQUEST_CONFIRM = 0x24, CMD_FILE_LIST = 0x30, CMD_FILE_GET = 0x31, CMD_FILE_STOP = 0x32, CMD_SLEEP = 0x40, CMD_SLEEP_TIMED = 0x41, CMD_REBOOT = 0x42, CMD_CAL_GYRO = 0x50, CMD_CAL_ACC_SAMPLE = 0x51, CMD_CAL_VBAT_SAMPLE = 0x52, CMD_HIL_START = 0x60, CMD_HIL_STOP = 0x61 };
#define CF_CONFIRM 0x01      // 需要確認碼
#define CF_PARAM_LEVEL 0x02  // 權限依參數
struct CmdDef { uint8_t id; uint8_t level; uint8_t flags; uint16_t states; };  // states：bit = 狀態 id
#define CMD_COUNT 25
static const CmdDef CMD_DEFS[CMD_COUNT] = {
  {CMD_HELLO, 1, 0, 0xFFFF},
  {CMD_GET_ALL, 1, 0, 0xFFFF},
  {CMD_SET_PARAM, 0, CF_PARAM_LEVEL, 0xFFFF},
  {CMD_PARAM_DEFAULT, 3, CF_CONFIRM, 0x0003},
  {CMD_PARAM_LAST, 2, 0, 0x0003},
  {CMD_MISSION_NEW, 1, 0, 0x0001},
  {CMD_MISSION_INFO, 3, 0, 0x0003},
  {CMD_MISSION_END, 3, CF_CONFIRM, 0x03FE},
  {CMD_TIME_SYNC, 1, 0, 0xFFFF},
  {CMD_ARM, 3, CF_CONFIRM, 0x0002},
  {CMD_DISARM, 3, 0, 0x0004},
  {CMD_NOGO, 1, 0, 0x0004},
  {CMD_TEST_FIRE, 3, CF_CONFIRM, 0x0002},
  {CMD_REQUEST_CONFIRM, 1, 0, 0xFFFF},
  {CMD_FILE_LIST, 2, 0, 0x0703},
  {CMD_FILE_GET, 2, 0, 0x0703},
  {CMD_FILE_STOP, 1, 0, 0xFFFF},
  {CMD_SLEEP, 2, 0, 0x0003},
  {CMD_SLEEP_TIMED, 3, CF_CONFIRM, 0x0003},
  {CMD_REBOOT, 3, CF_CONFIRM, 0x0703},
  {CMD_CAL_GYRO, 2, 0, 0x0003},
  {CMD_CAL_ACC_SAMPLE, 2, 0, 0x0003},
  {CMD_CAL_VBAT_SAMPLE, 2, 0, 0x0003},
  {CMD_HIL_START, 3, CF_CONFIRM, 0x0002},
  {CMD_HIL_STOP, 1, 0, 0xFFFF},
};
struct __attribute__((packed)) ArgsHello { uint16_t protocol_version; };
struct __attribute__((packed)) ReplyHello { uint8_t is_mcc; };
struct __attribute__((packed)) ArgsSetParam { uint8_t param_id; int32_t value; };
struct __attribute__((packed)) ArgsMissionNew { uint64_t unix_ms; int16_t utc_offset_min; uint8_t purpose; uint8_t auth_enabled; uint8_t param_source; };
struct __attribute__((packed)) ArgsMissionInfo { uint8_t field; uint8_t role; };
struct __attribute__((packed)) ArgsTimeSync { uint64_t unix_ms; };
struct __attribute__((packed)) ArgsRequestConfirm { uint8_t for_cmd; };
struct __attribute__((packed)) ReplyRequestConfirm { uint32_t code; };
struct __attribute__((packed)) ArgsFileList { uint8_t start; };
struct __attribute__((packed)) ReplyFileList { uint8_t total; };
struct __attribute__((packed)) ArgsFileGet { uint32_t offset; };
struct __attribute__((packed)) ReplyFileGet { uint32_t size; };
struct __attribute__((packed)) ArgsSleepTimed { uint32_t seconds; };
struct __attribute__((packed)) ReplyCalGyro { int16_t gx; int16_t gy; int16_t gz; };
struct __attribute__((packed)) ArgsCalAccSample { uint8_t face; };
struct __attribute__((packed)) ReplyCalAccSample { int16_t ax; int16_t ay; int16_t az; };
struct __attribute__((packed)) ReplyCalVbatSample { uint16_t pin_mv; uint16_t vbat_mv; };

// ---- 事件 ----
enum : uint8_t { EV_BOOT = 1, EV_STATE_CHANGE = 2, EV_LINK_CHANGE = 3, EV_ERROR = 4, EV_RECOVERY_FIRE = 5, EV_RECOVERY_WOULD_FIRE = 6, EV_TEST_FIRE = 7, EV_NOGO = 8, EV_GROUND_ZERO = 9, EV_GYRO_BIAS = 10, EV_LOG_DROPPED = 11, EV_MISSION_START = 12, EV_MISSION_END = 13, EV_BACKUP_TIMER = 14, EV_HIL_START = 15, EV_HIL_STOP = 16, EV_MCC_CLAIM = 17, EV_FLIGHT_RESUMED = 18, EV_APOGEE_ALT = 19 };

// ---- 錯誤碼：[domain 4][severity 2][code 10] ----
enum : uint8_t { E_RESET_IN_FLIGHT, E_VBAT_LOW, E_VBAT_CRITICAL, E_IMU_INIT_FAIL, E_BARO_INIT_FAIL, E_IMU_READ_FAIL, E_BARO_READ_FAIL, E_NOT_STILL, E_SD_MOUNT_FAIL, E_SD_WRITE_FAIL, E_LOG_OVERFLOW, E_MISSION_FILE_MISSING, E_SD_SPACE_LOW, E_FILE_CRC_ERROR, E_MCC_LOST, E_MCC_CLAIM_REJECTED, E_SERIAL_TX_DROP, E_PYRO_STUCK, E_LIFTOFF_PIN_IN, E_BACKUP_TIMER_FIRED, E_UNEXPECTED_BOOST, E_NVS_INVALID, E_AXIS_INVALID, E_PROTOCOL_MISMATCH, ERR_COUNT };
static const uint16_t ERR_CODES[ERR_COUNT] = {0x0801, 0x1801, 0x1C02, 0x2C01, 0x2C02, 0x2803, 0x2804, 0x2405, 0x3C01, 0x3C02, 0x3803, 0x3804, 0x3405, 0x3806, 0x4401, 0x4402, 0x4003, 0x5C01, 0x5802, 0x6801, 0x6C02, 0x7801, 0x7802, 0x7403};
#define ERR_SEVERITY(code) (((code) >> 10) & 3)
