export type LoginFields = { password: boolean; username: boolean; code: boolean };

export type LoginPage = LoginFields & {
  login: boolean;
  sms: boolean;
  phone: boolean;
  number?: string;
  sentTo?: string;
};

const PHONE =
  /approve.*phone|approve sign.?in request|check your phone|check for a duo push|duo push|number match|tap yes|enter the number shown/i;
const NUMBER = /(?:enter|type|match)[^\d]{0,8}(?:the )?number[^\d]{0,40}\b(\d{2,3})\b/i;
const SENT_TO = /(?:sent|texted)[^\n]{0,20}?\bto\s+([^\n]{3,40}?)(?:[.!]|$)/im;

export function readLoginPage(fields: LoginFields, text: string): LoginPage {
  const number = text.match(NUMBER)?.[1];
  const sentTo = text.match(SENT_TO)?.[1];
  return {
    ...fields,
    login: fields.password || fields.username,
    sms: /text message|\bsms\b|texted/i.test(text),
    phone: !fields.code && PHONE.test(text),
    ...(number ? { number } : {}),
    ...(sentTo ? { sentTo } : {}),
  };
}
