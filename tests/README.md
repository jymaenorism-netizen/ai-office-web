# tests/ — 개발용 브라우저 하네스

`harness.html` 은 **가짜 서버(fetch 스텁)와 가짜 Google**로 앱을 실제로 띄워,
부팅·렌더·전송 payload·401 처리를 검사합니다. 배포에는 필요 없습니다.

## 실행

Chrome/Chromium 이 있으면 아래처럼 결과(JSON)를 받습니다.

```bash
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless --disable-gpu --no-sandbox --hide-scrollbars \
  --window-size=390,844 --virtual-time-budget=6000 --dump-dom \
  "file://$PWD/harness.html?scene=room&assert=1" | python3 -c "
import sys,re,html,json
raw=sys.stdin.read()
block=re.search(r'<pre id=\"results\"[^>]*>(.*?)</pre>', raw, re.S).group(1)
data=json.loads(html.unescape(block))
print(data['total'], 'checks |', data['failed'], 'failed')
[print('FAIL:', r['name'], '|', r['detail']) for r in data['results'] if not r['ok']]"
```

- `?scene=room|office` : 스크린샷용으로 열 탭을 고릅니다.
- `?assert=0` : 검사 없이 화면만 (스크린샷 촬영용).
- `?login=1` : 세션을 지우고 로그인 게이트를 확인합니다.

## 결과 (Chrome for Testing 140, 390×844)

`42 checks | 0 failed` — 2026-12-12 확인.
