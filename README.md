# Samsung Shuttle Helper

네이버 부동산과 네이버 지도에서 선택한 위치를 기준으로 가까운 사내 통근버스 정류장과 운행 정보를 확인하는 Chrome 확장 프로그램입니다. Python 도구는 UVIS BUS 화면에서 수집한 노선과 정류장 좌표를 병합합니다.

[최신 릴리스](https://github.com/HyungDZ/samsungshuttlehelper/releases/latest) · [1.7.64 설치 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/releases/download/v1.7.64/samsung_shuttle_helper_1.7.64.zip) · [1.7.64 사용 매뉴얼 PDF](docs/samsung-shuttle-helper-user-guide-1.7.64.pdf) · [1.7.64 패치노트](CHANGELOG.md#1764)

## 설치 및 업데이트

1. GitHub [최신 릴리스](https://github.com/HyungDZ/samsungshuttlehelper/releases/latest)의 **Assets**에서 버전 번호가 붙은 설치 ZIP을 받아 압축을 풉니다. 1.7.64 설치 파일 이름은 `samsung_shuttle_helper_1.7.64.zip`입니다.
2. PC에서 **Vivaldi**는 `vivaldi://extensions`, **Chrome**은 `chrome://extensions`를 엽니다. **Android Vivaldi**는 확장 프로그램 메뉴에서 **확장 프로그램 관리**를 엽니다.
3. **개발자 모드**를 켜고 **압축해제된 확장 프로그램을 로드합니다**(**Load unpacked**)를 누릅니다. `manifest.json`이 바로 보이는 폴더를 선택합니다.
4. 네이버 지도나 부동산 웹페이지를 열어 통근 정보를 확인합니다. 이미 설치한 버전이 목록에 함께 표시되면 이전 버전을 끄고, 열어 둔 네이버 탭을 새로고침합니다.

설치 ZIP에는 통근 노선, 시간표, 정류장 데이터가 들어 있습니다. 기존에 불러온 시간표가 표시되면 확장 프로그램 팝업에서 **내장 데이터로 되돌리기**를 눌러 새 ZIP의 데이터를 사용합니다.

[PC Vivaldi 설치 도움말](https://help.vivaldi.com/desktop/appearance-customization/extensions/) · [Android Vivaldi 설치 도움말](https://help.vivaldi.com/android/android-tools/extensions-on-android/)

## 개발 환경

Python 3.10 이상과 Node.js가 필요합니다. Android 기기와 ADB는 UVIS BUS 화면 수집을 실행할 때만 필요합니다.

```powershell
python -m pip install -r requirements.txt
python -m pytest -q
```

저장소에 포함된 테스트는 실제 휴대전화를 조작하지 않고 실행됩니다. 기존 작업 폴더에서 사내 데이터와 함께 보관 중인 통합 테스트도 같은 명령으로 실행할 수 있습니다.

### 소스에서 확장 프로그램 불러오기

1. 로컬 작업 환경에서 생성한 `shuttle_master.json`을 `chrome_extension/data/shuttle_master.json`에 둡니다. 수집한 입력 파일이 `output/`에 있다면 `python -m src.merger`로 생성할 수 있습니다.
2. Chrome에서 `chrome://extensions`를 열고 개발자 모드를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 선택하고 `chrome_extension` 폴더를 엽니다.

기기 캡처와 수집 원본은 로컬에 보관합니다. 설치용 데이터는 GitHub Releases의 설치 ZIP에 들어 있습니다. `config/service_day_notices.json`에 사업장명과 운행 안내 문구를 JSON 객체로 저장하면 마스터 데이터 생성 시 함께 병합됩니다. 버전 관리에 새 파일을 추가하기 전에는 `git diff --cached`에서 내용을 확인합니다.

## Orion 실기기 검증 방법

아이폰에서 PC 없이 시험하는 절차입니다. 삼성셔틀헬퍼의 Orion 호환성은 아직 확인되지 않았습니다.

[Orion 설치](https://apps.apple.com/kr/app/orion-browser-by-kagi/id1484498200) · [1.7.64 설치 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/releases/download/v1.7.64/samsung_shuttle_helper_1.7.64.zip) · [Orion 공식 안내](https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html)

1. 아이폰에 Orion을 설치하고 iOS와 Orion 버전을 기록합니다. 설치 ZIP을 파일 앱에 저장합니다. 압축을 풀지 마세요.
2. Orion의 ••• → Settings → Extensions에서 Chrome 확장 프로그램을 켭니다.
3. ••• → Extensions → + → Install from File에서 설치 ZIP을 선택합니다. 목록에 Samsung Shuttle Helper가 표시되고 활성화되는지 확인합니다.
4. Orion에서 네이버 지도 웹페이지를 엽니다. 사이트 접근을 허용하고 새로고침한 뒤 ‘주변 통근버스’를 누릅니다. 네이버 앱으로 넘어가면 Orion으로 돌아옵니다.
5. 천안 · 평일 · 출근을 선택해 ‘망포’를 검색합니다. 정류장을 누르면 승차 예정 시각이 표시되는지 확인합니다. 패밀리데이로 바꾸면 평일 목록이 사라지고 시간표 미확인 안내가 나와야 합니다.
6. 평일로 돌아와 위치가 확인되는 정류장과 노선을 선택합니다. 지도를 이동하거나 확대할 때 핀과 노선이 지도와 함께 움직이는지 확인합니다.
7. 네이버 부동산 웹에서 단지를 선택합니다. ‘이 위치에서 통근’을 누르고 다른 지역의 단지로 바꿨을 때 조회 기준과 주변 정류장이 바뀌는지 확인합니다.

설치, 시간표, 지도, 부동산 항목별로 성공·실패·미확인을 기록합니다. 문제가 있으면 기기 모델, iOS와 Orion 버전, 실패한 단계와 오류 문구를 ‘개선 요청’으로 알려 주세요. 집 주소 등 개인 정보는 제외하세요.

## 아이폰 Safari에서 시간표 보기 (대체 방법)

1. PC와 아이폰을 같은 Wi-Fi에 연결합니다. PC에서 [1.7.64 소스 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/archive/refs/tags/v1.7.64.zip)을 받아 압축을 풉니다. `src`와 `mobile_web`가 보이는 폴더에서 `python -m src.serve_mobile --bind 0.0.0.0`을 실행합니다.
2. PC의 `ipconfig`에서 Wi-Fi의 IPv4 주소를 확인합니다. 아이폰 Safari에서 `http://<PC의 IPv4 주소>:8765`를 엽니다. PC의 로컬 서버가 켜져 있어야 합니다.
3. 1.7.64 설치 ZIP의 `data/shuttle_master.json`을 아이폰 **파일** 앱의 **나의 iPhone**에 옮깁니다. Safari에서 **파일 앱의 shuttle_master.json 선택**을 눌러 해당 파일을 선택합니다. 페이지를 새로 열 때 파일을 다시 선택합니다.
4. 정류장 이름이나 노선명으로 검색합니다. 인근 정류장은 위도와 경도 또는 좌표가 들어 있는 네이버 웹 주소를 붙여 넣어 조회합니다. Safari에서는 이 시간표 주소를 직접 열어 사용합니다.

서버는 화면을 구성하는 파일만 제공합니다. 파일 내용과 조회 위치는 아이폰에서 처리합니다.

## 운행일과 시간 검색

사업장을 고르고 **운행일**에서 평일, 날짜 선택, 월요일, 토요일, 휴일, 패밀리데이(디데이)를 선택합니다. 날짜 선택은 한국 기준 요일을 참고하며 공휴일과 패밀리데이는 직접 선택합니다. 특별 운행표가 없으면 평일 추천과 핀을 숨깁니다. **평일 기본표 보기**로 돌아올 수 있습니다.

평일 기본표에는 금요일 한정편이 포함됩니다. 날짜를 지정하면 금요일에만 해당 편이 표시됩니다. 천안 KTX 휴일 다음 날 전용 09:10은 일반 평일 추천에서 제외합니다. 기흥 월요일 탭은 강변·천호 06:00 출발편 안내만 제공합니다. 최신 운행 여부는 UVIS BUS에서 확인하세요.

시간 범위는 출근 정류장의 승차 시각과 퇴근 사업장의 출발 시각을 기준으로 합니다. 하차 시각이 없어도 퇴근편을 찾을 수 있습니다.

## 하단 패널 조작

- 맨 위 손잡이를 위로 밀면 패널이 커집니다. 아래로 밀면 절반 높이로 줄고, 한 번 더 아래로 밀면 닫힙니다.
- 손잡이를 눌러도 패널을 키우거나 절반 높이로 줄일 수 있습니다. 목록은 패널 본문에서 스크롤합니다. 패널을 바로 접으려면 **닫기** 또는 **접기**를 누릅니다.

## 개발자에게 개선 요청

확장 프로그램이나 아이폰 시간표에서 **개선 요청**을 누릅니다. 불편 유형을 고르고 내용을 작성한 뒤 **보내기**를 누르면 Formspree가 개발자에게 메일로 전달합니다.
