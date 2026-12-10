# Samsung Shuttle Helper

네이버 부동산과 네이버 지도에서 선택한 위치를 기준으로 가까운 사내 통근버스 정류장과 운행 정보를 확인하는 Chrome 확장 프로그램입니다. Python 도구는 UVIS BUS 화면에서 수집한 노선과 정류장 좌표를 병합합니다.

[1.7.60 패치노트](CHANGELOG.md#1760) · [1.7.60 사용 매뉴얼 PDF](docs/samsung-shuttle-helper-user-guide-1.7.60.pdf)

## 개발 환경

Python 3.10 이상과 Node.js가 필요합니다. Android 기기와 ADB는 UVIS BUS 화면 수집을 실행할 때만 필요합니다.

```powershell
python -m pip install -r requirements.txt
python -m pytest -q
```

저장소에 포함된 테스트는 실제 휴대전화를 조작하지 않고 실행됩니다. 기존 작업 폴더에서 사내 데이터와 함께 보관 중인 통합 테스트도 같은 명령으로 실행할 수 있습니다.

## 확장 프로그램 불러오기

1. 로컬 작업 환경에서 생성한 `shuttle_master.json`을 `chrome_extension/data/shuttle_master.json`에 둡니다. 수집한 입력 파일이 `output/`에 있다면 `python -m src.merger`로 생성할 수 있습니다.
2. Chrome에서 `chrome://extensions`를 열고 개발자 모드를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 선택하고 `chrome_extension` 폴더를 엽니다.

실제 노선, 시간표, 정류장 좌표, 기기 캡처와 이를 포함한 배포 ZIP은 로컬에 보관합니다. `config/service_day_notices.json`에 사업장명과 운행 안내 문구를 JSON 객체로 저장하면 마스터 데이터 생성 시 함께 병합됩니다. 버전 관리에 새 파일을 추가하기 전에는 `git diff --cached`에서 내용을 확인합니다.

## 아이폰 Safari에서 시간표 보기

1. PC와 아이폰을 같은 Wi-Fi에 연결합니다. PC에서 프로젝트 폴더를 열고 `python -m src.serve_mobile --bind 0.0.0.0`을 실행합니다.
2. PC의 `ipconfig`에서 Wi-Fi의 IPv4 주소를 확인합니다. 아이폰 Safari에서 `http://<PC의 IPv4 주소>:8765`를 엽니다. PC의 로컬 서버가 켜져 있어야 합니다.
3. 1.7.60 ZIP의 `data/shuttle_master.json` 또는 로컬에서 생성한 `shuttle_master.json`을 아이폰 **파일** 앱의 **나의 iPhone**에 옮깁니다. Safari에서 **파일 앱의 shuttle_master.json 선택**을 눌러 해당 파일을 선택합니다. 페이지를 새로 열 때 파일을 다시 선택합니다.
4. 정류장 이름이나 노선명으로 검색합니다. 인근 정류장은 위도와 경도 또는 좌표가 들어 있는 네이버 웹 주소를 붙여 넣어 조회합니다. Safari에서는 이 시간표 주소를 직접 열어 사용합니다.

서버는 화면을 구성하는 파일만 제공합니다. 파일 내용과 조회 위치는 아이폰에서 처리합니다.

## 하단 패널 조작

- 맨 위 손잡이를 위로 밀면 패널이 커집니다. 아래로 밀면 절반 높이로 줄고, 한 번 더 아래로 밀면 닫힙니다.
- 손잡이를 눌러도 패널을 키우거나 절반 높이로 줄일 수 있습니다. 목록은 패널 본문에서 스크롤합니다. 패널을 바로 접으려면 **닫기** 또는 **접기**를 누릅니다.

## 개발자에게 개선 요청

확장 프로그램이나 아이폰 시간표의 **개선 요청**을 누릅니다. 기본 메일 앱에서 `sidiv@naver.com`이 수신자로 입력된 작성 화면이 열리면 내용을 적고 **보내기**를 누릅니다.
