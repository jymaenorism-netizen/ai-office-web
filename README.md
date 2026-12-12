# AI 비서실 웹 (ai-office-web)

정적 3파일 웹(GitHub Pages 배포용). 피클 AI · 메타 뮤즈와 한 화면에서 대화합니다.
빌드 도구 없음 — `index.html`, `app.js`, `styles.css`, `config.js` 만 있습니다.

## 구조

```
ai-office-web/
├─ index.html      화면 뼈대(로그인 게이트 + 2개 탭)
├─ app.js          로그인·폴링·말풍선 렌더 (프레임워크 없음, ES2017)
├─ styles.css      모바일 우선(390px) · 데스크톱 720px 카드
├─ config.js       GOOGLE_CLIENT_ID · RELAY_BASE_URL (공개 값만)
└─ tests/
   ├─ harness.html 가짜 서버·가짜 Google 로 부트/렌더/전송/401 을 검증하는 개발용 하네스
   └─ README.md
```

## 설정 (config.js)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "xxxx.apps.googleusercontent.com",  // Google Cloud Console
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com", // Render 서비스 주소
  POLL_OFFICE_MS: 25000,
  POLL_ROOM_MS: 28000
};
```

- 비밀값(`RELAY_SHARED_KEY` 등)은 절대 넣지 않습니다. 이 파일은 공개됩니다.
- 두 값이 placeholder 그대로면 로그인 화면에 "config.js 의 ... 값을 채운 뒤 다시 열어 주세요"가 뜹니다.

## 동작

| 영역 | 내용 |
|---|---|
| 로그인 | Google Identity Services 버튼 → `POST /api/auth/google` → 세션 토큰을 `sessionStorage` 에만 저장 |
| 401 | 어떤 API든 401이면 세션 삭제 후 로그인 화면 + "세션이 만료됐어요" 안내 |
| 비서실 지시 | 대상(메타 뮤즈/피클AI) 선택 → 1회 질문, 25초마다 `feed?channel=office` 폴링, 화면에 그리면 즉시 `ack` |
| 에이전트 채팅방 | 28초마다 `feed` 동기화, 말풍선 대화, `정리`/`되돌리기`는 화면에서만(서버 변경 없음) |
| 회의 모드 | `💬 1회 질문 / 🤝 자동 회의` 토글, 회의 켜면 `4턴/6턴/8턴`(기본 4턴) → `meeting_turns` 로 전송. 선택은 `sessionStorage` 유지, 안내·placeholder도 턴 수에 맞춰 변경 |

### 3인 구분

| 누구 | 위치 | 색 |
|---|---|---|
| 나 | 오른쪽 | 노랑 `#FEE500` |
| 피클AI | 왼쪽 | 민트 `#D8F5E6` |
| 메타 뮤즈 | 왼쪽 | 연보라 `#E9E3FB` |

- 각각 아바타·이름표·말풍선이 다릅니다.
- 1턴 머리말 `[자동 회의 n/m] 주제:` 는 떼고 주제 원문만 표시합니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접습니다: `🤝 회의 2/4 · 피클AI에게 전달 중`(답변 전) / `· 피클AI 답변`(답변 후).
- 메시지마다 `회의 n/N` 작은 배지, 상태줄은 `다음 답변을 기다려요 · 피클AI`.

## 배포 (GitHub Pages)

1. GitHub에 **Public** 저장소 `ai-office-web` 생성 후 이 4개 파일을 push(`tests/` 는 없어도 됨).
2. 저장소 Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`.
3. `https://<아이디>.github.io/ai-office-web/` 접속.
4. Google Cloud Console OAuth 클라이언트의 **승인된 JavaScript 원본**에 그 주소를 추가.
5. Render 의 `ALLOWED_ORIGINS` 에 같은 주소(`https://<아이디>.github.io`)를 넣기.

## 검증

- 실제 Chromium(Chrome for Testing 140, headless) 390×844 에서 42개 항목 통과:
  로그인 복원, 이메일 표시, Google 버튼 옵션, office 채널 폴링, Authorization 헤더,
  말풍선 개수/위치, 대기 표시, ack 즉시 호출, 배지 문구, 머리말 제거, 주제 표시,
  상태줄, 세 색상(계산된 스타일), 가로 스크롤 없음(390px), 입력창·버튼이 뷰포트 안,
  회의 토글/턴 알약/문구/placeholder/전송 body(meeting_turns=6, channel=room),
  전송 후 말풍선 추가, 정리·되돌리기(서버 쓰기 없음), 1회 질문(meeting_turns=1),
  401 → 로그인 화면·세션 삭제.
- 데스크톱 1200px: 가운데 720px 카드, 가로 스크롤 없음.
- 스크린샷: `../screenshots/` (room · office · gate · desktop).
