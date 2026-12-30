// 3-5 狀態機：餵寫死的加速度和高度，看狀態有沒有照預期換。不接感測器，也不點火。
// 接線：只要 USB
// 預期：每一組最後都印「符合」
// 時間是算出來的，不用真的等。高度當成已經濾過的，沒有再做 2-4 的中間值。
// 參數的名稱和預設值同正式韌體 protocol.yaml
#define LAUNCH_ACC_MG     2500
#define LAUNCH_HOLD_MS    50
#define LAUNCH_ALT_M      10
#define BURNOUT_ACC_MG    500
#define BURNOUT_HOLD_MS   100
#define APOGEE_LOCKOUT_MS 2000
#define APOGEE_DROP_M     1.0
#define APOGEE_HOLD_MS    100
#define BACKUP_MS         (3400 + 1000)   // APOGEE_PREDICT_MS + BACKUP_DELAY_MS
#define DESCENT_CONFIRM_M 3.0
#define LANDED_ALT_M      5.0
#define LANDED_ACC_TOL_MG 500
#define LANDED_HOLD_MS    3000

struct Point { long t; float acc, alt; };   // 時間 ms、朝上的加速度 mg、離地高度 m；兩點之間用直線連起來
struct Test { const char* name; const char* expect; Point p[12]; };

// 自己加：複製一組，改名稱、預期和數字
const Test TESTS[] = {
  {"正常飛行", "待射 動力飛行 慣性爬升 頂點 下降 落地",
   {{0, 1000, 0}, {1000, 1000, 0}, {1010, 7000, 0}, {2100, 3000, 18}, {2200, 0, 21}, {3200, 0, 37}, {4400, 0, 44}, {5000, 0, 42}, {5400, 1000, 38}, {9300, 1000, 0}, {14000, 1000, 0}}},
  {"有人敲到發射架", "待射",
   {{0, 1000, 0}, {1000, 1000, 0}, {1010, 6000, 0}, {1030, 6000, 0}, {1040, 1000, 0}, {3000, 1000, 0}}},
  {"加速度計壞掉，靠高度判斷起飛", "待射 動力飛行",
   {{0, 1000, 0}, {1000, 1000, 0}, {2000, 1000, 15}, {3000, 1000, 35}}},
  {"高度一直不下降，靠備援計時器", "待射 動力飛行 慣性爬升 頂點",
   {{0, 1000, 0}, {1000, 1000, 0}, {1010, 7000, 0}, {2100, 3000, 18}, {2200, 0, 21}, {3000, 0, 30}, {9000, 0, 30}}},
};

enum State { ARMED, BOOST, COAST, APOGEE, DESCENT, LANDED };
const char* NAME[] = {"待射", "動力飛行", "慣性爬升", "頂點", "下降", "落地"};

State state;
long tBoost, tHold, tHoldAlt, tStill;
float altMax, altRef;
String path;               // 走過的狀態

void setState(State s, long now) {
  state = s;
  tHold = tHoldAlt = 0;
  if (path.length()) path += " ";
  path += NAME[s];
  Serial.printf("  %5ld ms  %s\n", now, NAME[s]);
}

bool held(bool cond, long now, long ms, long& t) {   // 條件要連續成立 ms 毫秒
  if (!cond) { t = 0; return false; }
  if (!t) t = now;
  return now - t >= ms;
}

void step(long now, float acc, float alt) {
  if (state >= BOOST && alt > altMax) altMax = alt;
  float drop = altMax - alt;
  switch (state) {
    case ARMED:
      if (held(acc > LAUNCH_ACC_MG, now, LAUNCH_HOLD_MS, tHold) || held(alt > LAUNCH_ALT_M, now, LAUNCH_HOLD_MS, tHoldAlt)) {
        tBoost = now;
        altMax = alt;
        setState(BOOST, now);
      }
      break;
    case BOOST:
      if (now - tBoost >= BACKUP_MS) setState(APOGEE, now);
      else if (held(acc < BURNOUT_ACC_MG, now, BURNOUT_HOLD_MS, tHold)) setState(COAST, now);
      break;
    case COAST:
      if (now - tBoost >= BACKUP_MS) setState(APOGEE, now);
      else if (now - tBoost >= APOGEE_LOCKOUT_MS && held(drop > APOGEE_DROP_M, now, APOGEE_HOLD_MS, tHold)) setState(APOGEE, now);
      break;
    case APOGEE:   // 正式韌體在這裡決定要不要點火
      if (drop > DESCENT_CONFIRM_M) {
        altRef = alt;
        tStill = now;
        setState(DESCENT, now);
      }
      break;
    case DESCENT:   // 高度變了，或加速度不是 1 g，就重新計時
      if (fabs(alt - altRef) > LANDED_ALT_M || fabs(acc - 1000) > LANDED_ACC_TOL_MG) {
        altRef = alt;
        tStill = now;
      } else if (now - tStill >= LANDED_HOLD_MS) setState(LANDED, now);
      break;
    case LANDED:
      break;
  }
}

void run(const Test& test) {
  Serial.printf("\n%s\n", test.name);
  path = "";
  altMax = 0;
  setState(ARMED, 0);
  const Point* p = test.p;
  for (long now = 10; ; now += 10) {               // 每 10 ms 一步
    while (now > p[1].t) {
      p++;
      if (p == test.p + 11 || p[1].t == 0) {       // 沒有下一點了
        Serial.println(path == test.expect ? "  符合" : "  不符合，預期是：" + String(test.expect));
        return;
      }
    }
    float k = (float)(now - p[0].t) / (p[1].t - p[0].t);
    step(now, p[0].acc + k * (p[1].acc - p[0].acc), p[0].alt + k * (p[1].alt - p[0].alt));
  }
}

void setup() {
  Serial.begin(115200);
  for (const Test& test : TESTS) run(test);
}

void loop() {}
