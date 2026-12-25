const pad = (n: number) => String(n).padStart(2, '0');

/** Formats unix seconds in local time. Tokens: yyyy MM dd HH hh h mm ss tt. */
export function formatDate(seconds: number, format: string): string {
  const d = new Date(seconds * 1000);
  const h12 = d.getHours() % 12 || 12;
  return format.replace(/yyyy|MM|dd|HH|hh|h|mm|ss|tt/g, token => {
    switch (token) {
      case 'yyyy': return String(d.getFullYear());
      case 'MM': return pad(d.getMonth() + 1);
      case 'dd': return pad(d.getDate());
      case 'HH': return pad(d.getHours());
      case 'hh': return pad(h12);
      case 'h': return String(h12);
      case 'mm': return pad(d.getMinutes());
      case 'ss': return pad(d.getSeconds());
      default: return d.getHours() < 12 ? 'AM' : 'PM';
    }
  });
}
