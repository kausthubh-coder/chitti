export type Person = { address: string; name: string };

const NAMED_EMAIL = /(?:"([^"<>\n]{1,80})\\?"|([\p{L}][\p{L}\p{M} .'’-]{0,80}))\s*<([^<>\s@"]+@[^<>\s"]+)>/gu;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const CONTACT = /^- (.{1,80}?): (\+?[\d ()+.-]{7,}.*)$/gm;
const PHONE = /\+?[\d ()+.-]{7,}/g;

const digits = (number: string) => number.replace(/\D/g, "").slice(-10);
export const sameAddress = (address: string) => (address.includes("@") ? address.toLowerCase() : digits(address));

export const nameWords = (text: string) =>
  new Set(
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .match(/\p{L}{3,}/gu) ?? [],
  );

export function peopleIn(text: string): Person[] {
  const named = [...text.matchAll(NAMED_EMAIL)].map(([, quoted, plain, address]) => ({
    address: address!,
    name: (quoted ?? plain ?? "").trim(),
  }));
  const listed = new Set(named.map(({ address }) => sameAddress(address)));
  return [
    ...named,
    ...[...text.matchAll(EMAIL)]
      .filter(([address]) => !listed.has(sameAddress(address)))
      .map(([address]) => ({ address, name: "" })),
  ];
}

export const contactsIn = (text: string): Person[] =>
  [...text.matchAll(CONTACT)].flatMap(([, name, rest]) =>
    [...(rest!.match(PHONE) ?? []), ...(rest!.match(EMAIL) ?? [])].map((address) => ({
      address: address.trim(),
      name: name!,
    })),
  );

const local = (address: string) => (address.includes("@") ? address.split("@")[0]! : "");
const wordsOf = ({ address, name }: Person) => nameWords(`${name} ${local(address)}`);
const sharedWith = (said: ReadonlySet<string>, words: ReadonlySet<string>) =>
  [...words].filter((word) => said.has(word));

export function whoIsUnclear(
  said: string,
  recipients: readonly Person[],
  met: readonly Person[],
  contacts: readonly Person[],
): boolean {
  const words = nameWords(said);
  const known = [...contacts, ...met];
  const plain = said.toLowerCase();
  return recipients.some((person) => {
    if (person.address.includes("@") && plain.includes(person.address.toLowerCase())) return false;
    const atTheirAddress = ({ address }: Person) => sameAddress(address) === sameAddress(person.address);
    const inHisContacts = contacts.filter(atTheirAddress).flatMap((each) => [...wordsOf(each)]);
    const proven = sharedWith(words, new Set([...nameWords(local(person.address)), ...inHisContacts]));
    if (person.name && !proven.length && sharedWith(words, nameWords(person.name)).length) return true;
    const names = sharedWith(
      words,
      new Set([person, ...known.filter(atTheirAddress)].flatMap((each) => [...wordsOf(each)])),
    );
    if (!names.length) return false;
    return known.some((other) => !atTheirAddress(other) && names.every((name) => wordsOf(other).has(name)));
  });
}
