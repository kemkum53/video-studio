// Turkish text for the error codes the server reports from the model provider.
const TEXT: Record<string, string> = {
  unreachable: "adrese ulaşılamadı",
  timeout: "45 sn içinde yanıt gelmedi",
  authentication_failed: "anahtar ya da token geçersiz",
  oauth_org_not_allowed: "bu hesap için izin yok",
  account_on_hold: "hesap askıda",
  verification_required: "hesap doğrulaması gerekiyor",
  billing_error: "ödeme sorunu",
  model_not_found: "model bulunamadı",
  invalid_request: "istek reddedildi",
  cloud_credential_error: "bulut kimlik bilgisi hatası",
  rate_limit: "istek sınırı doldu",
  overloaded: "sağlayıcı şu an yoğun",
  server_error: "sağlayıcı hata verdi",
  error_max_turns: "adım sınırına ulaşıldı",
  error_during_execution: "çalışırken hata oluştu",
};

export function providerErrorText(code: string | undefined): string {
  if (!code) return "bilinmeyen hata";
  return TEXT[code] ?? code;
}
