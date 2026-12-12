/* AI 비서실 — 공개 설정(비밀값 금지)
 *
 * 여기에는 Google OAuth 클라이언트 ID(공개 값)와 릴레이 주소만 둡니다.
 * RELAY_SHARED_KEY 같은 비밀값은 절대 넣지 마세요. 이 파일은 GitHub Pages에 그대로 공개됩니다.
 * 두 값을 채운 뒤 저장소에 커밋하면 됩니다.
 */
window.AI_OFFICE_CONFIG = {
  // Google Cloud Console → OAuth 클라이언트 ID(웹 애플리케이션)
  GOOGLE_CLIENT_ID: "1064045573725-518ac3hpqtqiso3hjriqn4po5ltc9cjt.apps.googleusercontent.com",

  // Render 에 배포한 릴레이 주소(끝에 / 없이)
  RELAY_BASE_URL: "https://ai-office-relay-yqnb.onrender.com",

  // 폴링 주기(ms)
  POLL_OFFICE_MS: 25000,
  POLL_ROOM_MS: 28000
};
