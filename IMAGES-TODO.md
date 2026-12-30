# 待補圖片清單

照片放到指定路徑後，把文件中對應的「〔待補照片 Pn〕」那一行換成 Markdown 圖片語法，再從這張表刪掉。全部補完就刪除本檔。

拍攝建議：橫式、背景單純、光線充足，長邊 1600 px 以上；拍電路板時對焦在焊點，字要看得清楚。

## 實體照片（需要人拍）

| No. | 檔案 | 位置 | 拍什麼 | 存成 |
| :-: | :--- | :--- | :--- | :--- |
| P1 | [README.md](README.md) | Overview | 航電完成品（在航電艙內），最好旁邊放火箭 | `docs/images/photos/avionics.jpg` |
| P2 | [electronics/README.md](electronics/README.md#5-board-size) | §5 | 主板正面：先拍不插模組，再拍插好模組 | `docs/images/photos/main-front.jpg` |
| P3 | [electronics/README.md](electronics/README.md#5-board-size) | §5 | 主板背面：焊點與飛線、電池與 SD 模組的位置 | `docs/images/photos/main-back.jpg` |
| P4 | [electronics/README.md](electronics/README.md#5-board-size) | §5 | 艙門板正反面 | `docs/images/photos/hatch.jpg` |
| P5 | [docs/manual.md](docs/manual.md#32-充電) | §3.2 | 充電接線：J2、兩個充電模組、兩個獨立 USB 電源 | `docs/images/photos/charging.jpg` |
| P6 | [bay/README.md](bay/README.md#4-drill-jig) | §4 | 治具貼在箭身上鑽孔 | `docs/images/photos/drill-jig.jpg` |
| P7 | [docs/manual.md](docs/manual.md#34-組裝進航電艙與火箭) | §3.4 | 裝好的箭身：從窗口看到開關與 LED，上下竹筷露出 | `docs/images/photos/installed.jpg` |
| P8 | [docs/manual.md](docs/manual.md#53-上架與-arm) | §5.3 | 離架插銷綁在發射架上 | `docs/images/photos/liftoff-pin.jpg` |
| P9 | [tutorial 1-4](tutorial/1-4-怎麼開傘、怎麼組裝.md) | §2 | 航電艙放進箭身一半，看得到下方竹筷和窗口 | `tutorial/images/1-4-insert.jpg` |
| P10 | [tutorial 2-5](tutorial/2-5-鋰電池與電壓量測.md) | §2 | 電池線用快速接頭接出來，另一條用膠帶包好 | `tutorial/images/2-5-battery.jpg` |
| P11 | [tutorial 4-1](tutorial/4-1-整體設計.md) | §5 | 紙板模型放在箭身旁邊 | `tutorial/images/4-1-mockup.jpg` |
| P12 | [tutorial 4-2](tutorial/4-2-封裝與-3D-模型.md) | §3 | GY-521 與 MicroSD 模組在主板背面的朝向，看得到印字和第 1 腳 | `tutorial/images/4-2-back-modules.jpg` |
| P13 | [tutorial 4-4](tutorial/4-4-切板與練習焊接.md) | §4 | 好的焊點、冷焊、錫線的近照 | `tutorial/images/4-4-solder.jpg` |
| P14 | [tutorial 4-6](tutorial/4-6-完成航電艙.md) | §6 | 板子裝進航電艙，正面和背面 | `tutorial/images/4-6-bay.jpg` |

## 軟體截圖

| No. | 檔案 | 位置 | 截什麼 | 存成 |
| :-: | :--- | :--- | :--- | :--- |
| S4 | [tutorial 2-3](tutorial/2-3-姿態、軌跡與誤差.md) | §3 | `2-3-track` 靜置時的 Serial Plotter，位置曲線越來越彎 | `tutorial/images/2-3-track.png` |
| S6 | [tutorial 4-6](tutorial/4-6-完成航電艙.md) | §2 | **握把若因 2 kg 吊重測試修改**（07 #60），重截握把步驟 | `tutorial/images/4-6-sw-2.png` |

教學也會用到 P1（1-1）、P2–P4（4-5）、P7（1-4），拍一次就好。

地面站截圖、系統方塊圖、爆炸圖、組裝步驟、佈局圖與飛線圖都已完成，不需要補。教學的接線圖與示意圖由 Claude 畫在 `tutorial/images/`；實物照片與軟體截圖列在上表。
