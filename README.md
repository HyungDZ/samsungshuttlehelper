# Samsung Shuttle Helper

📢 **[삼성셔틀헬퍼 카카오톡 공지방 참여하기](https://open.kakao.com/o/gxQSEf2i)**

새 버전 출시 소식과 주요 변경 사항을 안내하는 오픈채팅방입니다.

네이버 부동산과 네이버 지도에서 선택한 위치를 기준으로 가까운 사내 통근버스 정류장과 운행 정보를 확인하는 Chrome 확장 프로그램입니다. Python 도구는 UVIS BUS 화면에서 수집한 노선과 정류장 좌표를 병합합니다.

[최신 릴리스](https://github.com/HyungDZ/samsungshuttlehelper/releases/latest) · [1.7.70 설치 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/releases/download/v1.7.70/samsung_shuttle_helper_1.7.70.zip) · [1.7.70 사용 매뉴얼 PDF](docs/samsung-shuttle-helper-user-guide-1.7.70.pdf) · [1.7.70 패치노트](CHANGELOG.md#1770)

[아이폰 실기기 시험 항목과 예상 시각](docs/HANDOFF.md) · Orion 실기기 검증 전입니다. 아이폰에서는 설치 ZIP을 풀지 마세요.

모바일에서는 **통근** 버튼을 끌어 위치를 옮길 수 있습니다. 부동산에서 사업장을 선택한 뒤 출퇴근 카드를 누르면 상세가 열립니다. 카드 아래의 방향 탭으로 주변 정류장을 확인하세요.

## Android에서 UVIS 확인하기

확장 ZIP만 설치하면 지도와 시간표를 사용할 수 있습니다. 정류장 상세에서 **노선명 복사**를 누르고 UVIS BUS에서 출퇴근 방향과 사업장을 선택한 뒤 노선명으로 검색하세요. 기점 출발 시각과 정류장 순번을 확인하세요.

[Android 도우미 2.8 소스](android_uvis/)는 검토용입니다. 창 전환 이벤트 기반 고속화를 반영했으며 S21 Ultra에서 설치 직후 경고 없이 출퇴근 이동(3.7~4.4초)을 확인했으나, 과거 Avast 경고 이력이 남아 있어 일반 APK 배포는 보류합니다. 자세한 안내는 매뉴얼 5쪽을 참고하세요.

## 공지와 새 버전 확인

기존 사용자는 아래 절차에 따라 1.7.70을 직접 설치하세요. 1.7.66 이하에서 업데이트할 때는 GitHub 공개 정보 조회 권한이 추가됩니다. 이 권한은 최신 버전과 공지 확인에 사용합니다.

- 네이버 지도·부동산의 셔틀헬퍼 패널이나 확장 팝업에서 **공지 · 업데이트 · 카카오톡**을 엽니다. 카카오톡 공지방 참여는 선택 사항입니다.
- 실행 시 최신 정식 버전을 확인하고 정상 결과는 6시간 동안 재사용합니다. **업데이트 확인**을 누르면 즉시 다시 조회합니다. 네트워크 오류가 나도 기존 시간표는 계속 사용할 수 있습니다.
- 새 버전 배너에서 **업데이트 안내**를 눌러 변경 사항을 읽고 ZIP을 받아 직접 설치하세요. **24시간 뒤에**와 **이 버전 숨기기**는 배너에만 적용됩니다. 공지는 **확인했어요**를 눌러도 게시 기간 중 메뉴에서 다시 볼 수 있습니다.
- 업데이트 확인은 GitHub 공개 API로만 요청합니다. 검색 위치, 사업장 선택과 시간표는 보내지 않습니다. 저장소 및 확장 통신 지원이 제한된 브라우저에서는 [최신 릴리스](https://github.com/HyungDZ/samsungshuttlehelper/releases/latest)를 직접 확인하세요.

## 설치 및 업데이트

1. GitHub [최신 릴리스](https://github.com/HyungDZ/samsungshuttlehelper/releases/latest)의 **Assets**에서 버전 번호가 붙은 설치 ZIP을 받아 압축을 풉니다. 1.7.70 설치 파일 이름은 `samsung_shuttle_helper_1.7.70.zip`입니다.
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

## 삼성전자 천안 노선 수집과 검토

로그인된 UVIS BUS 홈 화면에서 아래 명령으로 사업장과 검색 범위를 확인할 수 있습니다. `emulator-5562`는 예시입니다. 출근과 퇴근을 각각 UVIS 홈에서 시작합니다.

```powershell
python -m src.cheonan_search --serial emulator-5562 출근
python -m src.cheonan_search --serial emulator-5562 퇴근
```

이 명령은 지정한 기기의 화면을 조작합니다. 사업장 `삼성전자(온양/천안)`, 노선명 전체 검색, 00:00~23:59 조건을 확인한 후 첫 화면의 노선명을 출력합니다. 첫 화면에는 온양 노선도 있을 수 있습니다. 전체 목록과 상세 정류장 자료는 별도로 수집합니다.

수집한 자료는 기존 삼성SDI 자료와 별도 폴더에 둡니다. 목록과 상세 파일의 `workplace` 값은 화면 표기인 `삼성전자(온양/천안)`을 사용합니다. 파일명에서만 슬래시를 가운데점으로 바꿉니다. 예를 들어 평일 출근 목록은 `삼성전자(온양·천안)_출근_평일.json`으로 저장합니다. 상세 목록은 `details/`에 둡니다. 기존 삼성SDI 자료만 들어 있는 마스터 파일을 별도로 보관합니다.

```powershell
python -m src.cheonan_electronics output/sec_ui --cards --trim
python -m src.cheonan_electronics output/sec_ui --cards --trim --previous output/sec_ui/base.json --out output/sec_candidate.json
```

첫 명령은 회차별 출발 시각, 기점, 종점과 제외 사유를 출력합니다. 출근 종점 또는 퇴근 기점에 천안사업장, 천안캠퍼스, 정문·서문이나 해당 승차홈이 명시된 통근편만 선별합니다. 천안아산역이나 아산역 경유만으로는 제외하지 않습니다.

- `--cards`는 `details/출근-평일-0001.json`처럼 목록 순번과 일치하는 상세 파일이 있는 경우 정류장별 시각을 검증합니다. 상세 파일이 없는 회차는 검색 결과의 정류장 순서와 노선 시각만 사용합니다. 이 옵션을 빼면 전체 상세 파일이 필요합니다.
- `--trim`은 천안캠 공동 운행편에서 온양·아산 캠퍼스 정류장을 제외합니다. 제외한 종점의 시각은 천안 도착 시각으로 사용하지 않습니다. 이 옵션을 빼면 공동 운행편 전체를 제외합니다.

두 번째 명령은 평일 양방향 자료와 `points.json`, `regions.json`을 사용해 검토용 파일을 새로 만듭니다. 기존 마스터와 설치용 데이터는 바뀌지 않습니다.

설치한 데이터에 **삼성전자 천안**이 있으면 해당 사업장과 운행일을 고른 뒤 정류장 또는 노선을 검색합니다. 정류장 좌표가 없는 시간표에서는 지도 핀과 거리 추천을 표시하지 않습니다. **삼성SDI 천안**과는 별도로 조회합니다.

## Orion 실기기 검증 방법

아이폰에서 PC 없이 시험하는 절차입니다. 삼성셔틀헬퍼의 Orion 호환성은 아직 확인되지 않았습니다.

[Orion 설치](https://apps.apple.com/kr/app/orion-browser-by-kagi/id1484498200) · [1.7.70 설치 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/releases/download/v1.7.70/samsung_shuttle_helper_1.7.70.zip) · [Orion 공식 안내](https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html)

1. 아이폰에 Orion을 설치하고 iOS와 Orion 버전을 기록합니다. 설치 ZIP을 파일 앱에 저장합니다. 압축을 풀지 마세요.
2. Orion의 ••• → Settings → Extensions에서 Chrome 확장 프로그램을 켭니다.
3. ••• → Extensions → + → Install from File에서 설치 ZIP을 선택합니다. 목록에 Samsung Shuttle Helper가 표시되고 활성화되는지 확인합니다.
4. Orion에서 네이버 지도 웹페이지를 엽니다. 사이트 접근을 허용하고 새로고침한 뒤 ‘통근’를 누릅니다. 네이버 앱으로 넘어가면 Orion으로 돌아옵니다.
5. 천안 · 평일 · 출근을 선택해 ‘망포’를 검색합니다. 정류장을 누르면 승차 예정 시각이 표시되는지 확인합니다. 패밀리데이로 바꾸면 평일 목록이 사라지고 시간표 미확인 안내가 나와야 합니다.
6. 평일로 돌아와 위치가 확인되는 정류장과 노선을 선택합니다. 지도를 이동하거나 확대할 때 핀과 노선이 지도와 함께 움직이는지 확인합니다.
7. 네이버 부동산 웹에서 단지를 선택합니다. ‘통근’을 누르고 다른 지역의 단지로 바꿨을 때 조회 기준과 주변 정류장이 바뀌는지 확인합니다.

설치, 시간표, 지도, 부동산 항목별로 성공·실패·미확인을 기록합니다. 문제가 있으면 기기 모델, iOS와 Orion 버전, 실패한 단계와 오류 문구를 ‘개선 요청’으로 알려 주세요. 집 주소 등 개인 정보는 제외하세요.

## 아이폰 Safari에서 시간표 보기 (대체 방법)

1. PC와 아이폰을 같은 Wi-Fi에 연결합니다. PC에서 [1.7.70 소스 ZIP](https://github.com/HyungDZ/samsungshuttlehelper/archive/refs/tags/v1.7.70.zip)을 받아 압축을 풉니다. `src`와 `mobile_web`가 보이는 폴더에서 `python -m src.serve_mobile --bind 0.0.0.0`을 실행합니다.
2. PC의 `ipconfig`에서 Wi-Fi의 IPv4 주소를 확인합니다. 아이폰 Safari에서 `http://<PC의 IPv4 주소>:8765`를 엽니다. PC의 로컬 서버가 켜져 있어야 합니다.
3. 1.7.70 설치 ZIP의 `data/shuttle_master.json`을 아이폰 **파일** 앱의 **나의 iPhone**에 옮깁니다. Safari에서 **파일 앱의 shuttle_master.json 선택**을 눌러 해당 파일을 선택합니다. 페이지를 새로 열 때 파일을 다시 선택합니다.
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

## UVIS BUS에서 선택한 회차 확인하기

Windows용 로컬 빌드에서는 정류장 상세에서 출발 회차를 고르고 **UVIS BUS에서 확인 → PC 에뮬레이터 또는 USB 기기 → 정류장 목록 또는 지도 → 이 회차 대조하기**를 누릅니다. 조회하는 동안 선택한 기기의 화면이 바뀝니다. 앱의 화면 표시를 읽어 비교하며 운행 여부나 승차 위치 정확도를 보증하지 않습니다. 최근 조회 결과는 확장 로컬 저장소에 남으며 마스터는 바뀌지 않습니다.

1. Chrome 확장 관리에서 압축을 푼 확장 폴더를 로드하거나 새로고침하고 확장 ID를 복사합니다.
2. Windows에 Python과 uiautomator2, PATH에 adb가 필요합니다. UVIS에 로그인하고 연결할 종류의 기기 한 대만 켭니다.
3. uvis_connector.zip을 고정 폴더에 풀거나 프로젝트의 uvis_connector 폴더에서 Windows PowerShell로 아래 명령을 실행합니다. ID를 실제 값으로 바꾸고 Edge는 마지막 인수를 Edge로 바꿉니다. 현재 사용자에 해당 확장 ID만 허용하는 연결 도구를 등록합니다. 폴더를 옮기거나 ID가 바뀌면 다시 등록합니다.

~~~powershell
.\register.ps1 -ExtensionId '확장ID' -Browser Chrome
~~~

무선 태블릿은 PC에서 페어링 후 `adb -P 5038 connect IP:포트`로 연결합니다. `adb -P 5038 devices`에서 IP:포트 형식의 기기 한 대가 device 상태인지 확인하고 헬퍼에서 **무선 ADB (5038)**를 선택합니다. 확장과 연결 도구를 함께 갱신해야 합니다. 지도 전환 후 핀 위치는 직접 확인하세요.

Android에서는 노선명을 복사해 UVIS에서 직접 검색하고 운행일·기점 출발·정류장명을 대조하세요. 공동 운행은 화면 순번이 다를 수 있습니다. Android 실행 도우미 2.8은 검토용 소스만 게시하며, 과거 2.5·2.7에서 Avast 경고가 발생했으므로 일반 APK 배포는 보류합니다. 보안 경고가 나오면 사용을 중단하고 접근성 설정에서 ‘UVIS 정류장 이동’을 끄세요.
