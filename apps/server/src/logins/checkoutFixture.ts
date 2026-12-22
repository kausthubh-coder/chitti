export type Order = Record<string, string>;

const page = (title: string, body: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:16px system-ui;max-width:420px;margin:24px auto;padding:0 16px}input,select,button{display:block;font:inherit;margin:6px 0;padding:8px;width:100%;box-sizing:border-box}label{display:block;margin-top:10px}iframe{border:0;width:100%;height:120px;margin:0}</style>${body}`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

const SPACED = `<script>
const number = document.querySelector("[name=number]");
number?.addEventListener("input", () => { number.value = number.value.replace(/\\D/g, "").replace(/(.{4})(?=.)/g, "$1 "); });
</script>`;
const NUMBER =
  '<label>Card number<input name="number" inputmode="numeric" maxlength="19" autocomplete="cc-number"></label>';
const CODE = '<label>Security code<input name="code" inputmode="numeric" maxlength="4" autocomplete="cc-csc"></label>';
const NAME = '<label>Name on card<input name="name" autocomplete="cc-name"></label>';
const EXPIRY = '<label>Expiry<input name="expiry" placeholder="MM/YY" maxlength="5" autocomplete="cc-exp"></label>';
const MONTHS = ["January", "February", "March", "April", "May", "June"].concat([
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);
const DROPDOWNS = `<label>Month<select name="month"><option value="">Month</option>${MONTHS.map((month, index) => `<option value="${index}">${month}</option>`).join("")}</select></label><label>Year<select name="year"><option value="">Year</option>${[2028, 2029, 2030, 2031].map((year) => `<option>${year}</option>`).join("")}</select></label>`;
const CARD_FORM = NUMBER + SPACED + EXPIRY + CODE + NAME;
const withoutHints = (form: string) => form.replace(/ (autocomplete|placeholder)="[^"]*"/g, "");
const FRAME_FIELDS: Record<string, string> = { number: NUMBER + SPACED, expiry: EXPIRY, code: CODE };

export function startCheckoutSite(options: { hostname?: string; payHost?: string } = {}) {
  const orders: Order[] = [];
  const filled: Order = {};
  const shop = (form: string, action = "/pay", note = "") =>
    page(
      "Checkout · Atlas Books",
      `<h1>Checkout</h1>${note}<p>The Atlas guide · 1 copy</p><p><b>Total $24.50</b></p><form method="post" action="${action}">${form}<button>Pay $24.50</button></form>`,
    );
  const server = Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/pay" && request.method === "POST") {
        orders.push({ ...filled, ...(Object.fromEntries(await request.formData()) as Order) });
        return page("Order placed", "<h1>Order placed</h1><p>Order AB-3107. We emailed a receipt.</p>");
      }
      if (url.pathname === "/declined")
        return shop(CARD_FORM, "/declined", request.method === "POST" ? "<p>Your card was declined.</p>" : "");
      if (url.pathname === "/filled" && request.method === "POST") {
        Object.assign(filled, await request.json());
        return new Response(null, { status: 204 });
      }
      const field = FRAME_FIELDS[url.pathname.slice("/field/".length)];
      if (url.pathname.startsWith("/field/") && field)
        return page(
          "Card field",
          `${url.searchParams.has("unhinted") ? withoutHints(field) : field}<script>document.querySelector("input").addEventListener("change", (event) => fetch("/filled", { method: "POST", body: JSON.stringify({ [event.target.name]: event.target.value }) }));</script>`,
        );
      const pay = `http://${options.payHost ?? "pay.localhost"}:${url.port}`;
      if (url.pathname === "/framed" || url.pathname === "/unhinted-framed") {
        const query = url.pathname === "/framed" ? "" : "?unhinted";
        const frames = ["number", "expiry", "code"].map(
          (name) => `<iframe src="${pay}/field/${name}${query}"></iframe>`,
        );
        return shop(NAME + frames.join(""));
      }
      if (url.pathname === "/unhinted") return shop(withoutHints(CARD_FORM));
      if (url.pathname === "/dropdowns") return shop(NUMBER + SPACED + DROPDOWNS + CODE + NAME);
      if (url.pathname === "/account") return shop('<label>Bank account<input name="iban" maxlength="8"></label>');
      return shop(CARD_FORM);
    },
  });
  return { url: `http://${options.hostname ?? "127.0.0.1"}:${server.port}`, orders, stop: () => server.stop(true) };
}
