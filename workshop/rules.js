export class Refusal extends Error {
  constructor(code, message, status = 409, facts = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.facts = facts;
  }
}

export function demand(condition, code, message, status, facts) {
  if (!condition) throw new Refusal(code, message, status, facts);
}

export function quantity(value, min, max, label) {
  demand(Number.isSafeInteger(value) && min <= value && value <= max,
    'bad_number', label + '超出范围', 422);
  return value;
}

export function text(value, label, limit) {
  demand(typeof value === 'string', 'bad_text', '请填写' + label, 422);
  const clean = value.trim();
  demand(clean.length > 0 && clean.length <= limit && !/[\u0000-\u001f]/u.test(clean),
    'bad_text', label + '长度或格式不正确', 422);
  return clean;
}

export function expectRevision(work, value) {
  demand(Number.isSafeInteger(value) && work.revision === value,
    'stale_group', '小组工作版已改变，请刷新', 409, {revision: work.revision});
}
