# 미니덱

남는 태블릿에 시계, D-day, 날씨, AI 사용량, 맥 상태를 한 화면으로 보여주는 대시보드예요.

<img src="screenshot.png" width="360" alt="미니덱 화면. 위부터 시계와 D-day, 날씨와 미세먼지, AI 서비스별 남은 사용량, 맥 상태">

AI 사용량의 숫자는 **남은 양**이에요. 사진의 날씨와 D-day는 예시예요.

## 설치

macOS, Node.js 20 이상, [OpenUsage](https://github.com/robinebers/openusage) 앱이 필요해요. 따로 설치할 패키지는 없어요.

1. 지역과 D-day를 설정해요. 설정 파일을 만들지 않으면 예시 값으로 실행돼요.

   ```sh
   mkdir -p ~/.config/mini-deck
   cp config.example.json ~/.config/mini-deck/config.json
   ```

2. `./install.sh`를 실행하고, 나온 주소를 같은 네트워크의 태블릿에서 열어요. 맥에 로그인할 때마다 자동으로 켜져요.
3. 선택: `./set-key.sh`로 [공공데이터포털](https://www.data.go.kr/) 인증키를 넣으면 기상청 날씨와 미세먼지가 나와요. 없으면 날씨만 Open-Meteo에서 가져와요.

| 설정 | 뜻 |
|---|---|
| `latitude`, `longitude` | 위도, 경도 |
| `nx`, `ny` | [기상청 단기예보](https://www.data.go.kr/data/15084084/openapi.do) 격자 좌표 |
| `sido`, `stations` | [에어코리아](https://www.data.go.kr/data/15073861/openapi.do) 시도와 측정소 이름 |
| `dday` | D-day 이름과 날짜 |

설정을 바꾼 뒤에는 `./install.sh`를 다시 실행해요. 설정과 인증키는 이 폴더 밖에 저장돼요.

## 개발

```sh
node --test test.mjs                               # 테스트
FIXTURE=fixtures/openusage.json node server.mjs    # 예시 사용량으로 실행
```

- 사설 IP에서 온 접속만 받아요. 로그인 기능은 없으니 인터넷에 공개하지 마세요.
- 자동 실행 끄기: `launchctl bootout gui/$(id -u)/com.minideck.dashboard`
- 글꼴: 나눔스퀘어라운드 ([SIL OFL 1.1](public/fonts/OFL.txt))
